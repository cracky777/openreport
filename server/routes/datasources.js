const express = require('express');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { authFor } = require('../middleware/auth');
const db = require('../db');
const { retireDuckDBFile } = require('../utils/duckdbFiles');
const { createConnection, invalidateDatasource, DUCKDB_DIR } = require('../utils/dbConnector');
const sqlTables = require('../utils/sqlTables');
const { PREVIEW, isAvailable, unavailableMessage } = require('../utils/connectorStatus');
const queryCache = require('../utils/queryCache');
const rollupBuilder = require('../utils/rollupBuilder');
const { encrypt } = require('../utils/secretCrypto');
const cloudHooks = require('../cloudHooks');
const { rejectIfNameTaken } = require('../utils/nameUniqueness');
const { blockListEnforced, hostIsBlocked, hostResolvesInternally } = require('../utils/ssrfGuard');
const wsAccess = require('../utils/workspaceAccess');
const { detectRelationships } = require('../utils/relationships');
const { modelIdsUsing } = require('../utils/modelSources');

const router = express.Router();

// Access scoping: decided by workspace role, inside the active organization in
// the cloud (utils/workspaceAccess.js). getDatasource answers for STRUCTURE (a reader of
// the source); rows, credentials and deletion re-check below. It returns the
// FULL row (secrets included) for the connection paths — callers that return
// it to the client must project the safe columns.
function getDatasource(id, req) {
  const row = db.prepare('SELECT * FROM datasources WHERE id = ?').get(id);
  return row && wsAccess.canReadDatasource(row, wsAccess.actorOf(req)) ? row : null;
}
function listDatasources(req) {
  return wsAccess.listVisibleDatasources(wsAccess.actorOf(req));
}
function stampNewDatasource(req, id) {
  if (typeof cloudHooks.onDatasourceCreate === 'function') cloudHooks.onDatasourceCreate(req, id);
}
// Every model reading the source blocks its deletion, whoever built it — as
// its own source or a linked one.
function countModelsUsingDatasource(req, id) {
  if (typeof cloudHooks.countModelsUsingDatasource === 'function') return cloudHooks.countModelsUsingDatasource(req, id);
  return modelIdsUsing(id).length;
}
// Sends the 403 itself and returns true when denied.
function denyUnless(allowed, res, message) {
  if (allowed) return false;
  res.status(403).json({ error: message });
  return true;
}

// Encrypt the sensitive field(s) inside a datasource's extra_config (currently
// the BigQuery service-account key) without touching the non-secret keys, so
// the blob stays readable for display fields (dataset, fileSize, …).
function encryptExtraConfig(extraConfig) {
  const cfg = { ...(extraConfig || {}) };
  if (cfg.credentials) cfg.credentials = encrypt(cfg.credentials);
  return cfg;
}

// Merge an incoming extra_config over the stored one, keeping the secret when
// the caller did not supply a new one.
//
// The service-account key is withheld from every read — as it should be — so an
// edit form has nothing to send back for it. Replacing the blob wholesale
// therefore DELETED the key on any save that touched the connection, and the
// datasource stopped authenticating with no visible cause. Same rule the
// password already follows: empty means keep.
function mergeExtraConfig(incoming, storedRaw) {
  let stored = storedRaw;
  if (typeof stored === 'string') {
    try { stored = JSON.parse(stored); } catch { stored = {}; }
  }
  stored = (stored && typeof stored === 'object') ? stored : {};
  const next = encryptExtraConfig(incoming);
  // Already encrypted at rest, so it is carried over as-is.
  if (!next.credentials && stored.credentials) next.credentials = stored.credentials;
  return next;
}

// What the client is allowed to read off extra_config. A whitelist, not a
// blacklist: the same blob carries the BigQuery service-account key, and a
// field added later must be withheld until someone decides it is safe.
const PUBLIC_EXTRA_KEYS = [
  'sourceFile', 'tableName', 'tables', 'rowCount', 'fileSize', 'importedAt', 'files',
  // Connection settings, not secrets — and the edit form has to be able to send
  // them back unchanged. Withholding them blanked the dataset on every save.
  'dataset', 'location', 'projectId', 'allowSelfSignedCert', 'disableSsl',
  // Snowflake, Databricks, Oracle, SQL Server, ClickHouse: the form sends the
  // whole extra_config back on save, so one withheld here was erased by it.
  'account', 'warehouse', 'role', 'schema', 'catalog', 'httpPath',
  'connectString', 'instanceName', 'secure',
];
function publicExtraConfig(raw) {
  let cfg = raw;
  if (typeof cfg === 'string') {
    try { cfg = JSON.parse(cfg); } catch { return {}; /* malformed row — no display fields, not a 500 */ }
  }
  if (!cfg || typeof cfg !== 'object') return {};
  const out = {};
  for (const key of PUBLIC_EXTRA_KEYS) if (cfg[key] !== undefined) out[key] = cfg[key];
  return out;
}

// List datasources (write-gated: an org-viewer can't enumerate connections).
// extra_config comes back sanitised: an imported file is a file whatever engine
// ends up reading it, and `sourceFile` is the only thing that still says so
// once db_type has become 'duckdb'.
router.get('/', authFor('write'), (req, res) => {
  const datasources = listDatasources(req).map((ds) => ({
    ...ds,
    extra_config: publicExtraConfig(ds.extra_config),
  }));
  res.json({ datasources });
});

// Get single datasource — project the safe columns (never secrets).
// Quels connecteurs sont en préversion, et lesquels le déploiement autorise
// malgré tout. Déclaré AVANT `/:id`, sinon Express lirait « connectors » comme
// un identifiant. Le client s'en sert pour griser ; l'autorité reste les
// contrôles de /test, POST / et PUT /:id — une UI ne ferme pas une API.
router.get('/connectors', authFor('write'), (req, res) => {
  const preview = [...PREVIEW];
  res.json({ preview, unavailable: preview.filter((t) => !isAvailable(t)) });
});

router.get('/:id', authFor('write'), (req, res) => {
  const s = getDatasource(req.params.id, req);
  if (!s) {
    return res.status(404).json({ error: 'Datasource not found' });
  }
  res.json({ datasource: { id: s.id, name: s.name, db_type: s.db_type, host: s.host, port: s.port, db_name: s.db_name, db_user: s.db_user, created_at: s.created_at, extra_config: publicExtraConfig(s.extra_config), sql_tables: sqlTables.parseSqlTables(s.sql_tables), workspace_id: wsAccess.datasourceHome(s), access: wsAccess.datasourceAccess(s, wsAccess.actorOf(req)), shared_in: wsAccess.sharedWorkspaceIdsOfDatasource(s.id) } });
});

// The workspaces a source is shared into: their editors see its tables and
// build models on it. Read and replaced by whoever manages the source; a share
// goes to a workspace the caller holds a role in (the global admin: any).
router.get('/:id/shares', authFor('write'), (req, res) => {
  const source = getDatasource(req.params.id, req);
  if (!source) return res.status(404).json({ error: 'Datasource not found' });
  if (!wsAccess.canManageDatasource(source, wsAccess.actorOf(req))) return res.status(403).json({ error: 'Forbidden' });
  const ids = wsAccess.sharedWorkspaceIdsOfDatasource(source.id);
  const workspaces = ids.length
    ? db.prepare(`SELECT id, name FROM workspaces WHERE id IN (${ids.map(() => '?').join(', ')})`).all(...ids)
    : [];
  res.json({ workspaceIds: ids, workspaces, workspace_id: wsAccess.datasourceHome(source) });
});

router.put('/:id/shares', authFor('write'), (req, res) => {
  const source = getDatasource(req.params.id, req);
  if (!source) return res.status(404).json({ error: 'Datasource not found' });
  if (!wsAccess.canManageDatasource(source, wsAccess.actorOf(req))) return res.status(403).json({ error: 'Only a workspace admin can share this data source' });
  const { workspaceIds } = req.body || {};
  if (!Array.isArray(workspaceIds) || workspaceIds.some((id) => typeof id !== 'string')) {
    return res.status(400).json({ error: 'workspaceIds must be a list of workspace ids' });
  }
  for (const wsId of workspaceIds) {
    if (!db.prepare('SELECT 1 FROM workspaces WHERE id = ?').get(wsId)) return res.status(400).json({ error: `Unknown workspace ${wsId}` });
    if (!wsAccess.workspaceRoleFor(wsId, wsAccess.actorOf(req))) {
      return res.status(403).json({ error: 'You can only share a data source with a workspace you belong to' });
    }
  }
  res.json({ workspaceIds: wsAccess.setDatasourceShares(source.id, workspaceIds) });
});

// Un connecteur peut désigner sa cible ailleurs que dans `host` : la chaîne de
// connexion Oracle porte le sien, et passait donc sous la garde — un membre
// d'organisation pouvait sonder le réseau interne avec un `host` innocent et
// connectString=«169.254.169.254:1521/x». On extrait donc les hôtes que la
// chaîne désigne et on leur applique la même liste. Trois formes :
//   - Easy Connect «host:port/service» ou «host/service» — l'hôte est devant ;
//   - descripteur «(DESCRIPTION=…(HOST=x)…)» — chaque HOST= est contrôlé, et un
//     descripteur où aucun ne se lit est refusé plutôt que cru sur parole ;
//   - alias TNS nu — aucun hôte dedans : il se résout via la configuration du
//     SERVEUR (tnsnames.ora), que l'appelant ne contrôle pas. Laissé passer.
function oracleConnectStringHosts(raw) {
  const s = String(raw || '').trim().replace(/^\/\//, '');
  if (!s) return { hosts: [], opaque: false };
  if (s.includes('(')) {
    const hosts = [...s.matchAll(/host\s*=\s*([^)\s]+)/gi)].map((m) => m[1]);
    return { hosts, opaque: hosts.length === 0 };
  }
  if (s.includes(':') || s.includes('/')) return { hosts: [s.split(/[:/]/)[0]], opaque: false };
  return { hosts: [], opaque: false };
}

async function extraConfigTargetsBlocked(dbType, extraConfig) {
  if (dbType !== 'oracle' || !blockListEnforced()) return false;
  const { hosts, opaque } = oracleConnectStringHosts(extraConfig?.connectString);
  if (opaque) return true;
  for (const h of hosts) {
    if (hostIsBlocked(h) || await hostResolvesInternally(h)) return true;
  }
  return false;
}

// What a failed test says to the person, when the driver's own words would
// send them the wrong way. BigQuery without a key falls back on the server's
// Application Default Credentials; most servers (a Docker container) have
// none, and Google's message points to a page about setting them up on the
// machine — the person's own computer, which is not where it is read.
function explainConnectionError(dbType, err) {
  // A refused connection comes as an AggregateError with no message of its
  // own: what each address answered is in its errors.
  const msg = String(err?.message || err?.errors?.[0]?.message || err?.code || 'The database did not answer.');
  if (dbType === 'bigquery' && /default credentials/i.test(msg)) {
    return 'No Google credentials: paste a Service Account Key (JSON) in the form. Left empty, the key is looked for on the machine the OpenReport server runs on, and none was found there.';
  }
  return msg;
}

// SQL tables sent with a connection (utils/sqlTables.js): checked, and kept
// from hiding a table of the database. null when none were sent; { error }
// when they do not pass. Imported files have none: they are reshaped instead.
async function checkedSqlTables(list, row) {
  if (list === undefined) return null;
  if (row.db_type === 'duckdb') return Array.isArray(list) && list.length ? { error: 'SQL tables are for database connections; an imported file is reshaped instead.' } : { tables: [] };
  let existing = [];
  if (Array.isArray(list) && list.length) {
    let conn;
    try {
      conn = createConnection({ ...row, id: undefined, sql_tables: '[]' });
      existing = await conn.getTables();
    } catch { /* the database unreachable: names are checked when it answers */ } finally {
      try { conn?.close(); } catch { /* already closed */ }
    }
  }
  const { tables, errors } = sqlTables.validateSqlTables(list, { existing, source: row });
  return errors.length ? { error: errors.join(' ') } : { tables };
}

// The first rows and the columns of a SQL table being written.
async function previewSqlTable(row, body, res) {
  const { name = 'sql_table', sql } = body || {};
  const { tables, errors } = sqlTables.validateSqlTables([{ name, sql }], { source: row });
  if (errors.length) return res.status(400).json({ error: errors.join(' ') });
  let conn;
  try {
    conn = createConnection({ ...row, id: undefined, sql_tables: '[]' });
    const rows = await conn.query(sqlTables.previewSql(tables[0], row.db_type, 20));
    res.json({ columns: sqlTables.columnsFromRows(rows), rows });
  } catch (err) {
    res.status(400).json({ error: explainConnectionError(row.db_type, err) });
  } finally {
    try { conn?.close(); } catch { /* already closed */ }
  }
}

// Test connection (without saving). Write-gated: a read-only account has no
// reason to open outbound connections from the server.
router.post('/test', authFor('write'), async (req, res) => {
  const { dbType, host, port, dbName, dbUser, dbPassword, extraConfig } = req.body;

  if (!isAvailable(dbType)) {
    return res.status(400).json({ success: false, message: unavailableMessage(dbType) });
  }

  if (hostIsBlocked(host) || await hostResolvesInternally(host)
      || await extraConfigTargetsBlocked(dbType, extraConfig)) {
    return res.status(400).json({ success: false, message: 'This host is not reachable from the server.' });
  }

  let conn;
  try {
    conn = createConnection({
      db_type: dbType,
      host: host || '',
      port,
      db_name: dbName,
      db_user: dbUser || '',
      db_password: dbPassword || '',
      extra_config: extraConfig || {},
    });
    await conn.testConnection();
    res.json({ success: true, message: 'Connection successful' });
  } catch (err) {
    res.json({ success: false, message: explainConnectionError(dbType, err) });
  } finally {
    conn?.close();
  }
});

// Preview a SQL table on a connection not saved yet: the same guards as /test.
router.post('/sql-tables/preview', authFor('write'), async (req, res) => {
  const { dbType, host, port, dbName, dbUser, dbPassword, extraConfig } = req.body.connection || {};
  if (!isAvailable(dbType) || dbType === 'duckdb') return res.status(400).json({ error: 'SQL tables are for database connections.' });
  if (hostIsBlocked(host) || await hostResolvesInternally(host) || await extraConfigTargetsBlocked(dbType, extraConfig)) {
    return res.status(400).json({ error: 'This host is not reachable from the server.' });
  }
  return previewSqlTable({
    db_type: dbType, host: host || '', port, db_name: dbName, db_user: dbUser || '', db_password: dbPassword || '', extra_config: extraConfig || {},
  }, req.body, res);
});

// Preview a SQL table on a saved connection — whoever may change it, as the
// query runs with its credentials.
router.post('/:id/sql-tables/preview', authFor('write'), async (req, res) => {
  const existing = getDatasource(req.params.id, req);
  if (!existing) return res.status(404).json({ error: 'Datasource not found' });
  if (denyUnless(wsAccess.canManageDatasource(existing, wsAccess.actorOf(req)), res, 'Only a workspace admin can edit this data source')) return;
  if (existing.db_type === 'duckdb') return res.status(400).json({ error: 'SQL tables are for database connections.' });
  return previewSqlTable(existing, req.body, res);
});

// Create datasource
router.post('/', authFor('write'), async (req, res) => {
  const { name, dbType, host, port, dbName, dbUser, dbPassword, extraConfig, workspaceId } = req.body;
  // The source is born in a workspace: the one asked for, else the caller's
  // personal one. Creating one there is a workspace admin's call.
  const targetWs = workspaceId || wsAccess.personalWorkspaceOf(req);
  if (denyUnless(wsAccess.canCreateDatasourceIn(targetWs, wsAccess.actorOf(req)), res, 'Only a workspace admin can add a data source there')) return;

  // BigQuery and DuckDB don't need host/user
  const needsHost = !['bigquery', 'duckdb', 'snowflake'].includes(dbType);
  if (!name || !dbType || (needsHost && !host) || !dbName) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  // Le <select> grise déjà ces types, ce qui n'engage que le navigateur.
  if (!isAvailable(dbType)) return res.status(400).json({ error: unavailableMessage(dbType) });
  // Same guard as /test — enforced HERE too, or the row is saved with an
  // internal host and reached through /:id/tables, /:id/query, etc.
  if (needsHost && (hostIsBlocked(host) || await hostResolvesInternally(host))) {
    return res.status(400).json({ error: 'This host is not reachable from the server.' });
  }
  if (await extraConfigTargetsBlocked(dbType, extraConfig)) {
    return res.status(400).json({ error: 'This connect string is not reachable from the server.' });
  }
  if (rejectIfNameTaken('datasource', name, req, res)) return;
  const sqlChecked = await checkedSqlTables(req.body.sqlTables, {
    db_type: dbType, host: host || '', port, db_name: dbName, db_user: dbUser || '', db_password: dbPassword || '', extra_config: extraConfig || {},
  });
  if (sqlChecked?.error) return res.status(400).json({ error: sqlChecked.error });

  const id = uuidv4();

  // A DuckDB db_name is a path on the server, so the caller does not get to pick
  // it: pointing at someone else's cube would read their tables, and any other
  // path would have the process create a file wherever it can write. The row
  // gets a path derived from its own id, inside the managed directory.
  // ':memory:' stays available — it names no file.
  const storedDbName = dbType === 'duckdb' && dbName !== ':memory:'
    ? path.join(DUCKDB_DIR, `${id}.duckdb`)
    : dbName;

  db.prepare(`
    INSERT INTO datasources (id, user_id, name, db_type, host, port, db_name, db_user, db_password, extra_config, workspace_id, sql_tables)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user.id, name, dbType, host || '', port || 5432, storedDbName, dbUser || '', encrypt(dbPassword || ''), JSON.stringify(encryptExtraConfig(extraConfig)), targetWs, JSON.stringify(sqlChecked?.tables || []));
  stampNewDatasource(req, id);

  res.status(201).json({
    datasource: { id, name, db_type: dbType, host: host || '', port: port || 5432, db_name: storedDbName, workspace_id: targetWs },
  });
});

// Move a source to another workspace: an admin on both sides (or the global
// admin). The models built on it stay where they are.
router.put('/:id/workspace', authFor('write'), (req, res) => {
  const existing = getDatasource(req.params.id, req);
  if (!existing) return res.status(404).json({ error: 'Datasource not found' });
  const { workspaceId } = req.body || {};
  if (!workspaceId || !db.prepare('SELECT 1 FROM workspaces WHERE id = ?').get(workspaceId)) return res.status(400).json({ error: 'workspaceId is required' });
  if (denyUnless(wsAccess.canManageDatasource(existing, wsAccess.actorOf(req)) && wsAccess.canCreateDatasourceIn(workspaceId, wsAccess.actorOf(req)), res, 'Only an admin of both workspaces can move a data source')) return;
  db.transaction(() => {
    db.prepare('UPDATE datasources SET workspace_id = ? WHERE id = ?').run(workspaceId, req.params.id);
    db.prepare('DELETE FROM workspace_datasources WHERE datasource_id = ? AND workspace_id = ?').run(req.params.id, workspaceId);
  })();
  res.json({ message: 'Datasource moved', workspace_id: workspaceId });
});

// Update datasource (edit existing connection)
router.put('/:id', authFor('write'), async (req, res) => {
  const existing = getDatasource(req.params.id, req);
  if (!existing) {
    return res.status(404).json({ error: 'Datasource not found' });
  }
  if (denyUnless(wsAccess.canManageDatasource(existing, wsAccess.actorOf(req)), res, 'Only a workspace admin can edit this data source')) return;

  const { name, dbType, host, port, dbName, dbUser, dbPassword, extraConfig } = req.body;
  const newDbType = dbType || existing.db_type;
  const needsHost = !['bigquery', 'duckdb', 'snowflake'].includes(newDbType);
  // Seulement si le type CHANGE : une datasource déjà enregistrée sur un
  // connecteur passé en préversion doit rester modifiable (renommage, mot de
  // passe), sinon on la rendrait inutilisable rétroactivement.
  if (newDbType !== existing.db_type && !isAvailable(newDbType)) {
    return res.status(400).json({ error: unavailableMessage(newDbType) });
  }
  const newHost = host !== undefined ? host : existing.host;
  // Same reason as on create: for DuckDB the name IS a server path, so it stays
  // whatever the import pipeline set. Everything else on the row is editable.
  const isDuck = newDbType === 'duckdb' || existing.db_type === 'duckdb';
  const newDbName = (!isDuck && dbName !== undefined) ? dbName : existing.db_name;
  if (!name || !newDbType || (needsHost && !newHost) || !newDbName) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  // A host change must clear the same bar as a fresh create — otherwise the
  // guard is a create-time-only formality that an edit walks straight past.
  if (needsHost && (hostIsBlocked(newHost) || await hostResolvesInternally(newHost))) {
    return res.status(400).json({ error: 'This host is not reachable from the server.' });
  }
  // Sur la config FUSIONNÉE : un appel qui ne renvoie pas connectString hérite
  // de la valeur stockée, et c'est elle qui se connectera.
  let mergedExtra = {};
  try {
    mergedExtra = extraConfig !== undefined
      ? mergeExtraConfig(extraConfig, existing.extra_config)
      : JSON.parse(existing.extra_config || '{}');
  } catch { /* ligne corrompue — rien d'exploitable à contrôler */ }
  if (await extraConfigTargetsBlocked(newDbType, mergedExtra)) {
    return res.status(400).json({ error: 'This connect string is not reachable from the server.' });
  }
  if (rejectIfNameTaken('datasource', name, req, res, req.params.id)) return;

  // Empty password means "keep existing" (already encrypted) — non-empty replaces
  // it (encrypt the new one).
  const finalPassword = dbPassword ? encrypt(dbPassword) : existing.db_password;
  // Checked against the database as it will be saved: its tables, its type.
  const sqlChecked = await checkedSqlTables(req.body.sqlTables, {
    ...existing, db_type: newDbType, host: newHost || '', db_name: newDbName, db_password: finalPassword,
    db_user: dbUser !== undefined ? dbUser : existing.db_user,
    extra_config: extraConfig !== undefined ? JSON.stringify(mergeExtraConfig(extraConfig, existing.extra_config)) : existing.extra_config,
  });
  if (sqlChecked?.error) return res.status(400).json({ error: sqlChecked.error });

  db.prepare(`
    UPDATE datasources
    SET name = ?, db_type = ?, host = ?, port = ?, db_name = ?, db_user = ?, db_password = ?, extra_config = ?, sql_tables = ?
    WHERE id = ?
  `).run(
    name,
    newDbType,
    newHost || '',
    port != null ? port : existing.port,
    newDbName,
    dbUser !== undefined ? dbUser : existing.db_user,
    finalPassword,
    extraConfig !== undefined ? JSON.stringify(mergeExtraConfig(extraConfig, existing.extra_config)) : existing.extra_config,
    sqlChecked ? JSON.stringify(sqlChecked.tables) : existing.sql_tables,
    req.params.id,
  );

  // Connection params (host / db / credentials / type) may have changed
  // — every cached row + materialised rollup tied to this datasource is
  // now potentially wrong. queryCache invalidation is synchronous; the
  // rollup drop is fire-and-forget (the planner falls through to a live
  // fact query if it races a half-dropped rollup).
  invalidateDatasource(req.params.id); // drop the cached pool so the new params take effect
  queryCache.invalidateDatasource(req.params.id);
  rollupBuilder.dropAllRollupsForDatasource({ datasourceId: req.params.id, orgId: req.organizationId || null })
    .catch((err) => console.warn('[rollup] invalidate on datasource update failed:', err.message));

  const updated = db.prepare(
    'SELECT id, name, db_type, host, port, db_name, db_user, created_at FROM datasources WHERE id = ?'
  ).get(req.params.id);
  res.json({ datasource: updated });
});

// List tables for a datasource
router.get('/:id/tables', authFor('write'), async (req, res) => {
  const source = getDatasource(req.params.id, req);

  if (!source) {
    return res.status(404).json({ error: 'Datasource not found' });
  }

  let conn;
  try {
    conn = createConnection(source);
    const tables = await conn.getTables();
    res.json({ tables });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    conn?.close();
  }
});

// The joins a model's tables call for: the foreign keys the database declares
// between them and, with `byName`, their key column names (utils/relationships.js).
// Works on the editor's unsaved draft — tables, their columns, the joins
// already drawn, the roles set — and changes nothing: the editor applies.
// Names only, the same bar as listing the tables: no row is read.
const isName = (v) => typeof v === 'string' && v.length > 0 && v.length <= 256;
router.post('/:id/relationships', authFor('write'), async (req, res) => {
  const source = getDatasource(req.params.id, req);
  if (!source) return res.status(404).json({ error: 'Datasource not found' });
  const { tables, columns = {}, joins = [], roles = {}, byName = false, types = {} } = req.body || {};
  const valid = Array.isArray(tables) && tables.length <= 500 && tables.every(isName)
    && columns && typeof columns === 'object' && Object.values(columns).every((c) => Array.isArray(c) && c.every(isName))
    && Array.isArray(joins) && joins.every((j) => j && ['from_table', 'from_column', 'to_table', 'to_column'].every((k) => isName(j[k])))
    && roles && typeof roles === 'object' && Object.values(roles).every((r) => r === null || r === 'fact' || r === 'dimension')
    // Optional: each column's database type, so a number is never offered against text.
    && types && typeof types === 'object' && !Array.isArray(types)
    && Object.values(types).every((t) => t && typeof t === 'object' && Object.values(t).every((v) => typeof v === 'string' && v.length <= 100));
  if (!valid) return res.status(400).json({ error: "tables, columns, joins and roles are required in the model's shape" });

  // A database that cannot say (no such catalog, no right to read it) still
  // gets the name-based detection.
  let foreignKeys = [];
  let keysRead = false;
  let conn;
  try {
    conn = createConnection(source);
    if (typeof conn.getForeignKeys === 'function') {
      foreignKeys = await conn.getForeignKeys(tables);
      keysRead = true;
    }
  } catch { /* keys unreadable: names still apply */ } finally {
    conn?.close();
  }
  const cleanRoles = Object.fromEntries(Object.entries(roles).filter(([, r]) => r));
  const found = detectRelationships({ tables, columns, foreignKeys, joins, roles: cleanRoles, byName: !!byName, types });
  res.json({ ...found, keysRead });
});

// List columns for a table
router.get('/:id/tables/:table/columns', authFor('write'), async (req, res) => {
  const source = getDatasource(req.params.id, req);

  if (!source) {
    return res.status(404).json({ error: 'Datasource not found' });
  }

  let conn;
  try {
    conn = createConnection(source);
    const columns = await conn.getColumns(req.params.table);
    res.json({ columns });
  } catch (err) {
    // Log the full stack so we can diagnose 500s on /columns (e.g. wide DuckDB tables).
    console.error('[GET /datasources/:id/tables/:table/columns] failed for', {
      datasource: req.params.id, table: req.params.table, db_type: source.db_type,
    }, err);
    res.status(500).json({ error: err.message || String(err) });
  } finally {
    conn?.close();
  }
});

// Execute query on a datasource
router.post('/:id/query', authFor('write'), async (req, res) => {
  const source = getDatasource(req.params.id, req);

  if (!source) {
    return res.status(404).json({ error: 'Datasource not found' });
  }

  if (denyUnless(wsAccess.canQueryDatasource(source, wsAccess.actorOf(req)), res, 'Reading rows of this data source needs a role in its workspace')) return;

  const { sql } = req.body;
  if (!sql) {
    return res.status(400).json({ error: 'SQL query is required' });
  }

  // Basic safety: a single SELECT only. Strip one optional trailing semicolon,
  // then reject any remaining ';' — otherwise "SELECT 1; DROP TABLE x" would
  // pass the SELECT-prefix check and run as two statements on multi-statement
  // drivers.
  const safeSql = sql.trim().replace(/;\s*$/, '');
  if (!/^\s*SELECT\b/i.test(safeSql)) {
    return res.status(400).json({ error: 'Only SELECT queries are allowed' });
  }
  if (safeSql.includes(';')) {
    return res.status(400).json({ error: 'Only a single statement is allowed' });
  }

  let conn;
  try {
    conn = createConnection(source);
    const rows = await conn.query(safeSql);
    res.json({ rows, rowCount: rows.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    conn?.close();
  }
});

// Delete datasource
router.delete('/:id', authFor('write'), (req, res) => {
  // Load first so a cross-org / cross-owner delete is a clean 404, not a no-op.
  const source = getDatasource(req.params.id, req);
  if (!source) return res.status(404).json({ error: 'Datasource not found' });
  if (denyUnless(wsAccess.canManageDatasource(source, wsAccess.actorOf(req)), res, 'Only a workspace admin can delete this data source')) return;

  const count = countModelsUsingDatasource(req, req.params.id);
  if (count > 0) {
    return res.status(409).json({ error: `This datasource is used by ${count} model(s). Delete them first.` });
  }

  db.prepare('DELETE FROM datasources WHERE id = ?').run(req.params.id);
  invalidateDatasource(req.params.id); // tear down the cached pool for the removed datasource
  // An imported source's data lives in its file: deleting the source deletes it.
  retireDuckDBFile(source.db_name)
    .catch((e) => console.warn('[datasources] file of deleted source kept:', e.message));
  res.json({ message: 'Datasource deleted' });
});

module.exports = router;
// Shared with routes/alerts.js: outbound webhook URLs face the same
// internal-range probing risk as datasource hosts, under the same policy
// gate (cloud always, OSS via OPENREPORT_BLOCK_INTERNAL_HOSTS=1).
module.exports.hostIsBlocked = hostIsBlocked;
module.exports.explainConnectionError = explainConnectionError;
