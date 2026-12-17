const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { requireAuth, authFor } = require('../middleware/auth');
const db = require('../db');
const {
  resolveIntervalColumns,
  extractColumnRefsFromExpression,
  preWrapIntervalRefs,
} = require('../utils/columnTypeResolver');
const { canAccessReport, canAccessModel, canWriteModel, canReadModel, canBuildOnModel } = require('./reports');
const { cleanDomains, catalogueForClient } = require('../utils/ai/domains');
const { sanitizeFields, applyGlossaryPatch, stampGlossary } = require('../utils/glossary');
const { getQueryTimeoutMs } = require('../utils/settingsHelper');
const queryCache = require('../utils/queryCache');
const rollupBuilder = require('../utils/rollupBuilder');
const { requoteQualifiedRefs, backtickRefsToAnsi, quoteIdent, quoteAlias, restoreAliases, quoteTable, quoteCol, escapeLiteral, quoteLiteral, normalizeAggregation, capabilities } = require('../utils/sqlDialect');
const {
  castToString,
  castToNumber,
  castToDate,
  buildInList,
  effectiveDimType,
} = require('../utils/sqlBuilder/casts');
const {
  getDateFormat,
  getOverrideType,
  buildDatePartExpr,
  buildDimensionExpr,
  isValidDate,
} = require('../utils/sqlBuilder/datePart');
const {
  transformAggregates,
  applyNumericCast,
  buildMeasureAggExpr,
  aggregateSql,
} = require('../utils/sqlBuilder/measureAgg');
const { buildScalarClause } = require('../utils/sqlBuilder/filterClause');
const { buildMultiFactBody } = require('../utils/sqlBuilder/multiFact');
const { buildFromClause } = require('../utils/sqlBuilder/fromClause');
const { groupedDimMeasure, readsDistinctRows, reachesPerPeriod } = require('../utils/sqlBuilder/dimMeasure');
const { joinTypeMismatch } = require('../utils/joinTypes');
const { trustedExtras, isFreeSql, isClosed } = require('../utils/ai/closedFields');
const { isFileSource, linkedSourcesOf, aliasFor, sourceIdsOf, connectionForModel, querySourceOf, isCombined, prepareCopies, sourcePlan, tablesOf, columnsOf } = require('../utils/modelSources');
const sourceCopies = require('../utils/sourceCopies');
const { buildTopNOrderLimit } = require('../utils/sqlBuilder/orderLimit');
const { dimensionTables, expressionTables, dimensionAggregate, fanOutTables } = require('../utils/sqlBuilder/dimensionTables');
const { normalizeRows } = require('../utils/rowNormalize');
const { sortValueAlias } = require('../utils/sqlBuilder/measureSortValue');
const { computeRealFacts, computeJoinedTables, computeConnectedComponents, conformedDimension } = require('../utils/sqlBuilder/joinGraph');
const { buildOverrideSubquery } = require('../utils/sqlBuilder/overrideSubquery');
const { rejectIfNameTaken } = require('../utils/nameUniqueness');
const { emitMeasureSelects } = require('../utils/sqlBuilder/measureSelect');
const { groupedRuleFields, partitionExprs, windowAgg, canWindow, windowedColumnAgg, runningTotalOver, isPeriodDim } = require('../utils/sqlBuilder/windowMeasure');
const periodShift = require('../utils/sqlBuilder/periodShift');
const lastValue = require('../utils/sqlBuilder/lastValue');
const wsAccess = require('../utils/workspaceAccess');
const { tablesReachableFrom, getAllowedRlsKeys } = require('../utils/rls');
const { parseModel } = require('../db/modelRow');
const modelYaml = require('../utils/modelYaml');

// Drivers expose columns with different shapes: { column_name }, { name },
// or plain strings. Normalise any getColumns() result into a Set of names.
function columnNameSet(cols) {
  return new Set((cols || []).map((c) => {
    if (typeof c === 'string') return c;
    return c?.column_name ?? c?.name ?? c?.Name ?? c?.COLUMN_NAME ?? '';
  }).filter(Boolean));
}

// buildMeasureAggExpr + transformAggregates/applyNumericCast/dialectNumericCast
// (the aggregate-expression assembly) live in utils/sqlBuilder/measureAgg.js —
// imported at the top of this file.

// Cloud extension points live in the shared registry (server/cloudHooks.js).
// All null in OSS → the base behaviour below runs. Cloud assigns them at boot.
const cloudHooks = require('../cloudHooks');

// Resolve the query timeout: cloud may scope it to the request's workspace/org;
// OSS falls back to the global admin setting.
function resolveQueryTimeoutMs(req) {
  if (typeof cloudHooks.resolveQueryTimeoutMs === 'function') {
    try {
      const v = cloudHooks.resolveQueryTimeoutMs(req);
      if (Number.isFinite(v) && v > 0) return v;
    } catch { /* fall through to OSS default */ }
  }
  return getQueryTimeoutMs();
}

// authFor(action) is shared from middleware/auth.js (OSS: requireAuth; cloud
// adds the org role check via cloudHooks.authz).

// May the caller bind this datasource to a model? They read it: an
// admin/editor of its workspace (utils/workspaceAccess.js).
function datasourceUsable(datasourceId, req) {
  const ds = db.prepare('SELECT id, user_id, workspace_id FROM datasources WHERE id = ?').get(datasourceId);
  return !!ds && wsAccess.canReadDatasource(ds, wsAccess.actorOf(req));
}

// A model reads only sources found in its own workspace (living there or
// shared into it): reading a source elsewhere is not enough, the model would
// carry that workspace's data to every reader of its own.
function sourceInWorkspace(datasourceId, workspaceId) {
  const ds = db.prepare('SELECT id, user_id, workspace_id FROM datasources WHERE id = ?').get(datasourceId);
  return wsAccess.datasourceReachableFromWorkspace(ds, workspaceId);
}
const SOURCE_NOT_HERE = "This source is not available in the model's workspace. Share it there first.";

// Where a new model lives: the workspace asked for, else its source's. An
// admin/editor of that workspace (or the global admin) may create there.
// Returns the id, or null after a 403.
function targetWorkspaceForModel(req, res, datasourceId) {
  const ds = db.prepare('SELECT id, user_id, workspace_id FROM datasources WHERE id = ?').get(datasourceId);
  const wsId = req.body.workspaceId || (ds ? wsAccess.datasourceHome(ds) : null) || wsAccess.personalWorkspaceOf(req);
  if (!wsAccess.WRITING_ROLES.has(wsAccess.workspaceRoleFor(wsId, wsAccess.actorOf(req)))) {
    res.status(403).json({ error: 'Only an admin or editor of that workspace can create a model there' });
    return null;
  }
  return wsId;
}
// A model of another organization does not exist for the caller: 404, not 403.
const outOfScope = (model, req) => !wsAccess.inScope('models', model, wsAccess.actorOf(req));
// Sends the 403 and returns true when denied.
function denyUnless(allowed, res, message) {
  if (allowed) return false;
  res.status(403).json({ error: message });
  return true;
}

const router = express.Router();

// Materialise req.embedPrincipal from a signed X-Embed-Token — same mount as
// routes/reports.js so an embed page's widget queries carry the same grant
// (canAccessModel walks the token's report; /query reads its RLS identity
// and locked filters).
router.use(require('../utils/embedToken').middleware);

// In-flight cancellable queries — keyed by client-generated queryId so the
// client can explicitly request cancellation via a separate HTTP endpoint
// (avoids the brittle res.on('close') / req.on('close') listener approach).
// Value: { cancel, userId } so we can refuse cancellation across users.
const inFlightQueries = new Map();

// canAccessModel / canAccessReport live in ./reports (single source of truth
// for report + model authorization) and are imported at the top of this file.

// SQL helpers (castToString/castToDate/buildInList/buildDatePartExpr/…)
// + RLS helpers used to live inline here — extracted to utils/sqlBuilder/
// and utils/rls.js. See the `require` block at the top of this file.

router.get('/', authFor('read'), (req, res) => {
  // The models of the workspaces one edits, plus those shared into them;
  // `access` says what one may do with each (utils/workspaceAccess.js).
  res.json({ models: wsAccess.listVisibleModels(wsAccess.actorOf(req)) });
});

// The business catalogue the glossary picks from. Before /:id, which would
// otherwise take "business-domains" for a model id.
router.get('/business-domains', requireAuth, (_req, res) => {
  res.json({ domains: catalogueForClient() });
});

// Get single model with full details (owner, global admin, or anyone with access to a report using it)
// Anonymous callers go straight to the per-model gate: public-report viewers
// and embed tokens are legitimate readers of a model's METADATA (the Viewer
// needs dims/measures to build its queries), and the blanket authFor 401
// left every widget of an anonymously opened public /view — and any /embed —
// page permanently blank. canReadModel only grants models reachable through
// a public report or the token's own report, so nothing new becomes listable.
router.get('/:id', (req, res, next) => {
  if (req.isAuthenticated && req.isAuthenticated()) return authFor('read')(req, res, next);
  return next();
}, (req, res) => {
  const row = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!row || !canReadModel(row, req.user, req)) return res.status(404).json({ error: 'Model not found' });
  const model = parseModel(row);

  // Strip the RLS rules map (other users' email patterns) from the response for anyone
  // who isn't the owner or a global admin. The viewer's own access is enforced server-side
  // by /query — they don't need to see who else has access.
  const manages = req.isAuthenticated() && wsAccess.canManageModel(row, wsAccess.actorOf(req));
  const safeRls = manages ? model.rls : {};

  res.json({
    model: {
      ...model,
      rls: safeRls,
      dateColumn: model.date_column || null,
      workspace_id: wsAccess.modelHome(row),
      access: req.isAuthenticated() ? wsAccess.modelAccess(row, wsAccess.actorOf(req)) : null,
      shared_in: manages ? wsAccess.sharedWorkspaceIdsOf(row.id) : undefined,
      linked_datasources: linkedSourcesOf(row.id).map((l) => ({ id: l.datasource_id, name: l.name, alias: l.alias })),
      // The engine the model's SQL runs on: the expression editor offers
      // that engine's functions and names it.
      db_type: (row.datasource_id && querySourceOf(row)?.db_type) || null,
    },
  });
});

// Create model
router.post('/', authFor('write'), (req, res) => {
  const { name, datasourceId, description } = req.body;
  if (!name || !datasourceId) return res.status(400).json({ error: 'Name and datasourceId are required' });
  if (rejectIfNameTaken('model', name, req, res)) return;

  if (!datasourceUsable(datasourceId, req)) return res.status(404).json({ error: 'Datasource not found' });
  const targetWs = targetWorkspaceForModel(req, res, datasourceId);
  if (!targetWs) return;
  if (!sourceInWorkspace(datasourceId, targetWs)) return res.status(403).json({ error: SOURCE_NOT_HERE });

  const id = uuidv4();
  db.prepare('INSERT INTO models (id, user_id, datasource_id, name, description, workspace_id) VALUES (?, ?, ?, ?, ?, ?)').run(
    id, req.user.id, datasourceId, name, description || '', targetWs
  );
  // Cloud stamps organization_id (and any other tenant columns) on the new row.
  if (typeof cloudHooks.onModelCreate === 'function') cloudHooks.onModelCreate(req, id);

  res.status(201).json({ model: { id, name, datasource_id: datasourceId, description: description || '' } });
});

// Update model (dimensions, measures, joins, and optionally datasource)
router.put('/:id', authFor('write'), (req, res) => {
  const model = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!model || outOfScope(model, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(model, req.user, req)) return res.status(403).json({ error: 'Forbidden' });

  const { name, description, selected_tables, table_positions, joins, rls, column_types, dateColumn, datasourceId, incrementalMonths, domains } = req.body;
  // Glossary attributes ride on the fields: kept only when they fit the
  // catalogue, and dated when their description or synonyms change.
  const before = parseModel(model);
  const dimensions = stampGlossary(before.dimensions, sanitizeFields(req.body.dimensions, 'dimension'));
  const measures = stampGlossary(before.measures, sanitizeFields(req.body.measures, 'measure'));
  if (rejectIfNameTaken('model', name, req, res, req.params.id)) return;
  // Row-level security decides who sees what: a workspace admin's call, not an editor's.
  if (rls !== undefined && denyUnless(wsAccess.canManageModel(model, wsAccess.actorOf(req)), res, 'Only a workspace admin can change row-level security')) return;

  // If caller is moving the model to a different datasource, verify they may use it
  if (datasourceId && datasourceId !== model.datasource_id) {
    if (!datasourceUsable(datasourceId, req)) return res.status(404).json({ error: 'Target datasource not found' });
    if (!sourceInWorkspace(datasourceId, wsAccess.modelHome(model))) return res.status(403).json({ error: SOURCE_NOT_HERE });
    // A model combining sources does not take one it already links as its own.
    if (linkedSourcesOf(model.id).some((l) => l.datasource_id === datasourceId)) {
      return res.status(409).json({ error: 'This source is already linked to the model.' });
    }
  }

  db.prepare(`
    UPDATE models SET
      name = COALESCE(?, name),
      description = COALESCE(?, description),
      datasource_id = COALESCE(?, datasource_id),
      selected_tables = COALESCE(?, selected_tables),
      table_positions = COALESCE(?, table_positions),
      dimensions = COALESCE(?, dimensions),
      measures = COALESCE(?, measures),
      joins = COALESCE(?, joins),
      rls = COALESCE(?, rls),
      column_types = COALESCE(?, column_types),
      date_column = CASE WHEN ? = 1 THEN ? ELSE date_column END,
      incremental_months = CASE WHEN ? = 1 THEN ? ELSE incremental_months END,
      domains = COALESCE(?, domains),
      updated_at = datetime('now')
    WHERE id = ?
  `).run(
    name || null,
    description !== undefined ? description : null,
    datasourceId || null,
    selected_tables ? JSON.stringify(selected_tables) : null,
    table_positions ? JSON.stringify(table_positions) : null,
    dimensions ? JSON.stringify(dimensions) : null,
    measures ? JSON.stringify(measures) : null,
    joins ? JSON.stringify(joins) : null,
    rls !== undefined ? JSON.stringify(rls || {}) : null,
    column_types !== undefined ? JSON.stringify(column_types || {}) : null,
    dateColumn !== undefined ? 1 : 0,
    dateColumn !== undefined ? (dateColumn || '') : '',
    incrementalMonths !== undefined ? 1 : 0,
    // Clamp to a sane window; null/0 = full rebuilds (historical behaviour).
    incrementalMonths !== undefined
      ? (Number.isFinite(Number(incrementalMonths)) && Number(incrementalMonths) > 0
        ? Math.min(60, Math.round(Number(incrementalMonths)))
        : null)
      : null,
    domains !== undefined ? JSON.stringify(cleanDomains(domains)) : null,
    req.params.id
  );

  // Coherence: an incremental window without a date column is meaningless
  // (the builder would ignore it and silently run full rebuilds) — normalise
  // it away so the UI never shows a window that isn't actually in effect.
  // Runs after the UPDATE to catch every combination of partial PUTs.
  db.prepare(`UPDATE models SET incremental_months = NULL
              WHERE id = ? AND (date_column IS NULL OR date_column = '')`).run(req.params.id);

  // The model's logical shape may have changed (renamed dim, new measure,
  // RLS rules, format overrides). Drop every cached row tied to this model
  // so the next visual refresh hits the DB and rebuilds. Cheap because the
  // index is keyed by modelId.
  queryCache.invalidateModel(req.params.id);
  // Schema change invalidates every materialised rollup for this model.
  // Fire-and-forget: the manifest DELETE + DuckDB DROP run in the
  // background; if a query races the drop, the planner's duckdb-error
  // path just falls through to a live fact query for that one request.
  rollupBuilder.dropAllRollups({ modelId: req.params.id, orgId: req.organizationId || null })
    .catch((err) => console.warn('[rollup] invalidate on model update failed:', err.message));

  const updated = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  // A model combining sources gets the copies of the databases it now reads
  // made in the background, so its first visual does not wait for them; a
  // copy of a source it no longer reads goes.
  if (isCombined(updated)) {
    const reads = new Set(sourcePlan(updated).map((p) => p.source.id));
    (async () => {
      for (const c of sourceCopies.copiesOf(updated.id)) if (!reads.has(c.datasource_id)) await sourceCopies.dropCopies(updated.id, c.datasource_id);
      await prepareCopies(updated);
    })().catch((err) => console.warn('[copies] after model save:', err.message));
  }
  res.json({
    model: {
      ...updated,
      selected_tables: JSON.parse(updated.selected_tables),
      table_positions: JSON.parse(updated.table_positions),
      dimensions: JSON.parse(updated.dimensions),
      measures: JSON.parse(updated.measures),
      joins: JSON.parse(updated.joins),
      rls: JSON.parse(updated.rls || '{}'),
      column_types: JSON.parse(updated.column_types || '{}'),
      domains: JSON.parse(updated.domains || '[]'),
      dateColumn: updated.date_column || null,
    },
  });
});

// The business glossary (utils/glossary.js), patched field by field. Open to
// whoever may USE the model, not only edit it: a reader who tells the
// assistant which column holds the shipping cost teaches it for everyone.
// Only role, synonyms and description change here — never an expression, a
// join or a type — and nothing is rebuilt: a word added to a field changes no
// query.
router.put('/:id/glossary', authFor('read'), (req, res) => {
  const row = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!row || outOfScope(row, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canBuildOnModel(row, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  const model = parseModel(row);
  const out = applyGlossaryPatch(model, req.body);
  if (out.errors.length && !out.changed) return res.status(400).json({ error: out.errors.join('; ') });
  if (out.changed) {
    db.prepare("UPDATE models SET dimensions = ?, measures = ?, domains = ?, updated_at = datetime('now') WHERE id = ?")
      .run(JSON.stringify(out.dimensions), JSON.stringify(out.measures), JSON.stringify(out.domains), row.id);
  }
  res.json({ domains: out.domains, dimensions: out.dimensions, measures: out.measures, warnings: out.errors });
});

// Models-as-code: export the semantic layer as a versionable YAML file.
// Write-level access — the document carries RLS rules and free-SQL
// expressions, no viewer should be able to read those wholesale.
router.get('/:id/export', authFor('write'), (req, res) => {
  const row = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!row || outOfScope(row, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(row, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  const model = parseModel(row);
  const ds = db.prepare('SELECT name FROM datasources WHERE id = ?').get(model.datasource_id);
  const text = modelYaml.modelToYaml(model, ds ? ds.name : null, linkedSourcesOf(model.id));
  const fileName = `${String(model.name || 'model').replace(/[^\w.-]+/g, '_')}.model.yaml`;
  res.setHeader('Content-Type', 'text/yaml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(text);
});

// Models-as-code: create a model from a YAML document. The datasource is
// resolved from an explicit `datasourceId` (checked usable) or by the
// document's `datasource` name among the caller's usable sources —
// credentials are never part of the file. Name collisions 409 like the
// UI creation path, so re-importing is an explicit rename, never a
// silent overwrite.
router.post('/import', authFor('write'), (req, res) => {
  const { yaml: yamlText, datasourceId } = req.body || {};
  let fields;
  try {
    fields = modelYaml.yamlToModelFields(yamlText);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  let dsId = null;
  if (datasourceId) {
    if (!datasourceUsable(datasourceId, req)) return res.status(404).json({ error: 'Datasource not found' });
    dsId = datasourceId;
  } else if (fields.datasourceName) {
    const candidates = db.prepare('SELECT id FROM datasources WHERE name = ?').all(fields.datasourceName);
    const usable = candidates.find((c) => datasourceUsable(c.id, req));
    if (usable) dsId = usable.id;
  }
  if (!dsId) {
    return res.status(400).json({
      error: fields.datasourceName
        ? `Datasource "${fields.datasourceName}" not found — pick one to import into`
        : 'No datasource in the document — pick one to import into',
      needsDatasource: true,
    });
  }
  // The files the model links, found by name like its own source, each under
  // the alias its tables carry. All of them or no model: a missing one would
  // leave tables that exist nowhere.
  const links = [];
  if (fields.linkedSources.length) {
    for (const l of fields.linkedSources) {
      const found = db.prepare('SELECT id FROM datasources WHERE name = ?').all(l.datasourceName)
        .find((c) => c.id !== dsId && datasourceUsable(c.id, req));
      if (!found) return res.status(400).json({ error: `Data source "${l.datasourceName}" not found — create or import it first, then import the model again.` });
      if (links.some((x) => x.alias === l.alias || x.id === found.id)) return res.status(400).json({ error: `"${l.datasourceName}" is linked twice` });
      links.push({ id: found.id, alias: l.alias });
    }
  }
  if (rejectIfNameTaken('model', fields.name, req, res)) return;
  const targetWs = targetWorkspaceForModel(req, res, dsId);
  if (!targetWs) return;
  if (![dsId, ...links.map((l) => l.id)].every((id) => sourceInWorkspace(id, targetWs))) return res.status(403).json({ error: SOURCE_NOT_HERE });

  const id = uuidv4();
  db.prepare(`
    INSERT INTO models (id, user_id, datasource_id, name, description, selected_tables,
                        table_positions, dimensions, measures, joins, rls, column_types,
                        date_column, incremental_months, domains, workspace_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, req.user.id, dsId, fields.name, fields.description,
    JSON.stringify(fields.selected_tables), JSON.stringify(fields.table_positions),
    JSON.stringify(stampGlossary([], sanitizeFields(fields.dimensions, 'dimension'))), JSON.stringify(stampGlossary([], sanitizeFields(fields.measures, 'measure'))),
    JSON.stringify(fields.joins), JSON.stringify(fields.rls), JSON.stringify(fields.column_types),
    fields.date_column || '',
    // Same coherence rule as PUT: a window without a date column is inert.
    fields.date_column ? fields.incremental_months : null,
    JSON.stringify(cleanDomains(fields.domains)),
    targetWs
  );
  if (typeof cloudHooks.onModelCreate === 'function') cloudHooks.onModelCreate(req, id);
  const link = db.prepare('INSERT INTO model_datasources (model_id, datasource_id, alias) VALUES (?, ?, ?)');
  for (const l of links) link.run(id, l.id, l.alias);

  const created = parseModel(db.prepare('SELECT * FROM models WHERE id = ?').get(id));
  res.status(201).json({ model: { ...created, dateColumn: created.date_column || null } });
});

// Move a model to another workspace: whoever manages it, towards a workspace
// they may create in. A share into the destination becomes the home itself.
router.put('/:id/workspace', authFor('write'), (req, res) => {
  const model = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!model || !canReadModel(model, req.user, req)) return res.status(404).json({ error: 'Model not found' });
  const { workspaceId } = req.body || {};
  if (!workspaceId || !db.prepare('SELECT 1 FROM workspaces WHERE id = ?').get(workspaceId)) return res.status(400).json({ error: 'workspaceId is required' });
  if (!wsAccess.canManageModel(model, wsAccess.actorOf(req))) return res.status(403).json({ error: 'Only a workspace admin can move this model' });
  if (!wsAccess.WRITING_ROLES.has(wsAccess.workspaceRoleFor(workspaceId, wsAccess.actorOf(req)))) {
    return res.status(403).json({ error: 'You need to be an admin or editor of the destination workspace' });
  }
  db.transaction(() => {
    db.prepare('UPDATE models SET workspace_id = ? WHERE id = ?').run(workspaceId, req.params.id);
    db.prepare('DELETE FROM workspace_models WHERE model_id = ? AND workspace_id = ?').run(req.params.id, workspaceId);
  })();
  res.json({ message: 'Model moved', workspace_id: workspaceId });
});

// The workspaces a model is shared into. Reading and replacing the set is for
// whoever manages the model; a share goes to a workspace the caller holds a
// role in (the global admin: any).
router.get('/:id/shares', authFor('write'), (req, res) => {
  const model = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!model || !canReadModel(model, req.user, req)) return res.status(404).json({ error: 'Model not found' });
  if (!wsAccess.canManageModel(model, wsAccess.actorOf(req))) return res.status(403).json({ error: 'Forbidden' });
  const ids = wsAccess.sharedWorkspaceIdsOf(model.id);
  const workspaces = ids.length
    ? db.prepare(`SELECT id, name FROM workspaces WHERE id IN (${ids.map(() => '?').join(', ')})`).all(...ids)
    : [];
  res.json({ workspaceIds: ids, workspaces, workspace_id: wsAccess.modelHome(model) });
});

router.put('/:id/shares', authFor('write'), (req, res) => {
  const model = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!model || !canReadModel(model, req.user, req)) return res.status(404).json({ error: 'Model not found' });
  if (!wsAccess.canManageModel(model, wsAccess.actorOf(req))) return res.status(403).json({ error: 'Only a workspace admin can share this model' });
  const { workspaceIds } = req.body || {};
  if (!Array.isArray(workspaceIds) || workspaceIds.some((id) => typeof id !== 'string')) {
    return res.status(400).json({ error: 'workspaceIds must be a list of workspace ids' });
  }
  for (const wsId of workspaceIds) {
    if (!db.prepare('SELECT 1 FROM workspaces WHERE id = ?').get(wsId)) return res.status(400).json({ error: `Unknown workspace ${wsId}` });
    if (!wsAccess.workspaceRoleFor(wsId, wsAccess.actorOf(req))) {
      return res.status(403).json({ error: 'You can only share a model with a workspace you belong to' });
    }
  }
  const saved = wsAccess.setModelShares(model.id, workspaceIds);
  res.json({ workspaceIds: saved });
});

// The tables the model can pick from, across its sources: its own source's
// under their names, a linked one's as `alias__table` — read in each source,
// so a database lists every table, copied for the model or not yet.
router.get('/:id/tables', authFor('write'), async (req, res) => {
  const row = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!row || outOfScope(row, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(row, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  const datasource = db.prepare('SELECT * FROM datasources WHERE id = ?').get(row.datasource_id);
  if (!datasource) return res.status(404).json({ error: 'Datasource not found' });
  try {
    res.json({ tables: await tablesOf(row) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Columns of one of the model's tables, read in its source (as above).
router.get('/:id/tables/:table/columns', authFor('write'), async (req, res) => {
  const row = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!row || outOfScope(row, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(row, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  const datasource = db.prepare('SELECT * FROM datasources WHERE id = ?').get(row.datasource_id);
  if (!datasource) return res.status(404).json({ error: 'Datasource not found' });
  try {
    res.json({ columns: await columnsOf(row, req.params.table) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Validate model references against the current datasource schema.
// Returns a list of broken references (missing tables, missing columns).
router.get('/:id/validate', authFor('write'), async (req, res) => {
  const row = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!row || outOfScope(row, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(row, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  const model = parseModel(row);

  const source = querySourceOf(model);
  if (!source) return res.status(404).json({ error: 'Datasource not found' });

  const { selected_tables: selectedTables, dimensions, measures, joins } = model;

  let conn;
  const issues = [];
  try {
    conn = connectionForModel(model, source);
    const availableTables = new Set(await conn.getTables());
    const columnsCache = new Map();
    // Column name → database type; null when the table cannot be read.
    const getCols = async (tableName) => {
      if (columnsCache.has(tableName)) return columnsCache.get(tableName);
      if (!availableTables.has(tableName)) { columnsCache.set(tableName, null); return null; }
      try {
        const cols = await conn.getColumns(tableName);
        const types = new Map([...columnNameSet(cols)].map((name) => [name, null]));
        for (const c of cols || []) {
          const name = c?.column_name ?? c?.name ?? c?.Name ?? c?.COLUMN_NAME;
          if (name) types.set(name, c.data_type ?? c.type ?? c.DATA_TYPE ?? null);
        }
        columnsCache.set(tableName, types);
        return types;
      } catch {
        columnsCache.set(tableName, null); // unreadable: reported as a missing table
        return null;
      }
    };

    // Check selected tables
    for (const t of selectedTables) {
      if (!availableTables.has(t)) {
        issues.push({ kind: 'table', name: t, table: t, issue: 'missing_table' });
      }
    }

    // Check dimensions
    for (const d of dimensions) {
      // Calculated dimensions are free SQL over the model, not a table/column reference
      if (d.expression) continue;
      // Date-part synthetic dimensions (name starts with "_date.") depend on the parent date column
      if (d.datePartOf) continue;
      if (!d.table) { issues.push({ kind: 'dimension', name: d.name, issue: 'no_table', label: d.label }); continue; }
      const cols = await getCols(d.table);
      if (cols === null) {
        issues.push({ kind: 'dimension', name: d.name, table: d.table, column: d.column, issue: 'missing_table', label: d.label });
        continue;
      }
      if (d.column && !cols.has(d.column)) {
        issues.push({ kind: 'dimension', name: d.name, table: d.table, column: d.column, issue: 'missing_column', label: d.label });
      }
    }

    // Check measures
    for (const m of measures) {
      if (m.sqlExpression) continue;
      // Custom measures from the report editor (aggregation: 'custom') are free-form SQL
      // expressions over the model, not direct table.column references — skip column checks.
      if (m.aggregation === 'custom') continue;
      if (!m.table) { issues.push({ kind: 'measure', name: m.name, issue: 'no_table', label: m.label }); continue; }
      const cols = await getCols(m.table);
      if (cols === null) {
        issues.push({ kind: 'measure', name: m.name, table: m.table, column: m.column, issue: 'missing_table', label: m.label });
        continue;
      }
      if (m.column && !cols.has(m.column)) {
        issues.push({ kind: 'measure', name: m.name, table: m.table, column: m.column, issue: 'missing_column', label: m.label });
      }
    }

    // Check joins. Two shapes: { from_table, from_column, to_table, to_column }
    // today, { left: { table, column }, right } in older models.
    for (const j of joins) {
      const ends = j.from_table
        ? [{ table: j.from_table, column: j.from_column, side: 'from' }, { table: j.to_table, column: j.to_column, side: 'to' }]
        : [{ ...j.left, side: 'left' }, { ...j.right, side: 'right' }];
      const name = ends.map((e) => `${e.table || '?'}.${e.column || '?'}`).join(' ↔ ');
      const types = [];
      for (const end of ends) {
        if (!end.table) continue;
        const cols = await getCols(end.table);
        if (cols === null) {
          issues.push({ kind: 'join', name, table: end.table, column: end.column, issue: 'missing_table', side: end.side });
        } else if (end.column && !cols.has(end.column)) {
          issues.push({ kind: 'join', name, table: end.table, column: end.column, issue: 'missing_column', side: end.side });
        } else {
          types.push(cols.get(end.column));
        }
      }
      // A text column matched with a number fails on the first row — say so
      // here rather than in the report that runs it.
      const mismatch = types.length === 2 && joinTypeMismatch(types[0], types[1]);
      if (mismatch) issues.push({ kind: 'join', name, issue: 'type_mismatch', fromType: mismatch.from, toType: mismatch.to });
    }

    // Check date column
    if (model.date_column) {
      const dateDim = dimensions.find((d) => d.name === model.date_column);
      if (dateDim && dateDim.table) {
        const cols = await getCols(dateDim.table);
        if (cols === null) {
          issues.push({ kind: 'dateColumn', name: model.date_column, table: dateDim.table, column: dateDim.column, issue: 'missing_table' });
        } else if (dateDim.column && !cols.has(dateDim.column)) {
          issues.push({ kind: 'dateColumn', name: model.date_column, table: dateDim.table, column: dateDim.column, issue: 'missing_column' });
        }
      }
    }

    res.json({ brokenReferences: issues, checkedAt: new Date().toISOString() });
  } catch (err) {
    res.status(500).json({ error: err.message, brokenReferences: [] });
  } finally {
    conn?.close?.();
  }
});

// Link another source to the model: its tables join the model as
// `alias__table`, next to those of the model's own source. Files and databases
// combine alike: a database is read through a copy (utils/sourceCopies.js).
// Same bar as building a model on a source: the caller reads it.
router.post('/:id/datasources', authFor('write'), (req, res) => {
  const model = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!model || outOfScope(model, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(model, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  const { datasourceId } = req.body || {};
  if (typeof datasourceId !== 'string' || !datasourceUsable(datasourceId, req)) return res.status(404).json({ error: 'Datasource not found' });
  if (!sourceInWorkspace(datasourceId, wsAccess.modelHome(model))) return res.status(403).json({ error: SOURCE_NOT_HERE });

  const other = db.prepare('SELECT id, name FROM datasources WHERE id = ?').get(datasourceId);
  const linked = linkedSourcesOf(model.id).find((l) => l.datasource_id === datasourceId);
  // A link whose tables never reached the model is an attempt cut short (the
  // connection dropped before the model was saved): the next one takes it up.
  if (linked && !parseModel(model).selected_tables.some((t) => t.startsWith(`${linked.alias}__`))) {
    return res.json({ datasource: { id: other.id, name: other.name, alias: linked.alias } });
  }
  if (datasourceId === model.datasource_id || linked) {
    return res.status(409).json({ error: 'This source is already part of the model.' });
  }
  const alias = aliasFor(model.id, other.name);
  db.prepare('INSERT INTO model_datasources (model_id, datasource_id, alias) VALUES (?, ?, ?)').run(model.id, datasourceId, alias);
  res.status(201).json({ datasource: { id: other.id, name: other.name, alias } });
});

// Unlink a source. Refused while the model still holds one of its tables:
// every report built on them would break.
router.delete('/:id/datasources/:datasourceId', authFor('write'), async (req, res) => {
  const row = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!row || outOfScope(row, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(row, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  const link = linkedSourcesOf(row.id).find((l) => l.datasource_id === req.params.datasourceId);
  if (!link) return res.status(404).json({ error: 'This source is not linked to the model' });
  const prefix = `${link.alias}__`;
  if (parseModel(row).selected_tables.some((t) => t.startsWith(prefix))) {
    return res.status(409).json({ error: `Remove the tables of ${link.name} from the model first.` });
  }
  db.prepare('DELETE FROM model_datasources WHERE model_id = ? AND datasource_id = ?').run(row.id, link.datasource_id);
  // Its copy goes; with the last link, the model reads its own source live again.
  await sourceCopies.dropCopies(row.id, isCombined(row) ? link.datasource_id : null);
  queryCache.invalidateModel(row.id);
  res.json({ ok: true });
});

// The copies a combined model reads its databases through: when each was made,
// how many rows, which tables were cut at the row cap, and how often they are
// made again.
function copiesView(row) {
  const plan = isCombined(row) ? sourcePlan(row).filter((p) => !isFileSource(p.source)) : [];
  const sources = plan.map((p) => {
    const c = sourceCopies.copyRow(row.id, p.source.id);
    return {
      datasourceId: p.source.id,
      name: p.source.name,
      tables: p.tables.length,
      status: c ? c.status : 'pending',
      builtAt: c?.built_at ? `${c.built_at.replace(' ', 'T')}Z` : null,
      rows: c ? Object.values(c.row_counts).reduce((a, n) => a + n, 0) : 0,
      truncated: c ? c.truncated : [],
      error: c?.error || null,
    };
  });
  return { refresh: row.copy_refresh || 'daily', choices: sourceCopies.REFRESH_CHOICES, sources };
}

router.get('/:id/copies', authFor('write'), (req, res) => {
  const row = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!row || outOfScope(row, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(row, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  res.json(copiesView(row));
});

// Make the copies again now. Waits for them: the editor shows the outcome.
router.post('/:id/copies/refresh', authFor('write'), async (req, res) => {
  const row = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!row || outOfScope(row, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(row, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  const failed = [];
  for (const p of isCombined(row) ? sourcePlan(row) : []) {
    if (isFileSource(p.source) || !p.tables.length) continue;
    try { await sourceCopies.buildCopy(row.id, p.source, p.tables, { force: true }); }
    catch (err) { failed.push(`${p.source.name}: ${err.message}`); }
  }
  res.status(failed.length ? 502 : 200).json({ ...copiesView(row), error: failed.length ? failed.join(' — ') : undefined });
});

router.put('/:id/copies', authFor('write'), (req, res) => {
  const row = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!row || outOfScope(row, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(row, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  const { refresh } = req.body || {};
  if (!sourceCopies.REFRESH_CHOICES.includes(refresh)) return res.status(400).json({ error: `refresh must be one of ${sourceCopies.REFRESH_CHOICES.join(', ')}` });
  db.prepare('UPDATE models SET copy_refresh = ? WHERE id = ?').run(refresh, row.id);
  res.json(copiesView({ ...row, copy_refresh: refresh }));
});

// Delete model
router.delete('/:id', authFor('write'), async (req, res) => {
  const model = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!model || outOfScope(model, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(model, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  if (denyUnless(wsAccess.canManageModel(model, wsAccess.actorOf(req)), res, 'Only a workspace admin can delete this model')) return;

  // Refuse deletion while any report still uses the model (id-scoped: a model
  // in use by anyone's report blocks deletion).
  // A draft does not count — nobody sees it — and goes with the model.
  const reportCount = db.prepare('SELECT COUNT(*) as count FROM reports WHERE model_id = ? AND draft = 0').get(req.params.id);
  if (reportCount && reportCount.count > 0) {
    return res.status(409).json({ error: `This model is used by ${reportCount.count} report(s). Delete them first.` });
  }

  db.prepare('DELETE FROM reports WHERE model_id = ? AND draft = 1').run(req.params.id);
  await sourceCopies.dropCopies(req.params.id);
  db.prepare('DELETE FROM models WHERE id = ?').run(req.params.id);
  res.json({ message: 'Model deleted' });
});

// Fetch rows from the table designated as the RLS table, so the UI can display them
// for per-row user/pattern mapping. Owner-only.
// Optional `search` param performs a server-side LIKE filter on the primary key column,
// allowing the UI to look up rows beyond the 1000-row display cap.
router.get('/:id/rls/rows', authFor('write'), async (req, res) => {
  const model = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!model || outOfScope(model, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(model, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  // The values of the key column are rows of the source: read where a role was given.
  if (denyUnless(wsAccess.canAccessModelData(model, wsAccess.actorOf(req)), res, 'Reading these values needs a role in the model\'s workspace')) return;

  const { table, primaryKey, columns, search } = req.query;
  if (!table || !primaryKey) return res.status(400).json({ error: 'table and primaryKey are required' });

  const datasource = querySourceOf(model);
  if (!datasource) return res.status(404).json({ error: 'Datasource not found' });

  // Build a SELECT for the requested columns (default: just the primary key).
  // Column names are validated against the actual table schema to prevent injection.
  let conn;
  try {
    conn = connectionForModel(model, datasource, { tables: [table] });
    const cols = await conn.getColumns(table);
    const colSet = columnNameSet(cols);

    if (!colSet.has(primaryKey)) return res.status(400).json({ error: `Primary key column "${primaryKey}" not found in table` });

    const dbType = datasource.db_type;
    const requestedCols = (typeof columns === 'string' ? columns.split(',') : []).map((s) => s.trim()).filter(Boolean);
    const safeCols = [primaryKey, ...requestedCols.filter((c) => c !== primaryKey && colSet.has(c))];
    const selectList = safeCols.map((c) => quoteIdent(c, dbType)).join(', ');

    let sql = `SELECT ${selectList} FROM ${quoteTable(table, dbType)}`;
    const trimmedSearch = (search || '').toString().trim();
    if (trimmedSearch) {
      const escaped = escapeLiteral(trimmedSearch, dbType);
      // CAST to VARCHAR so the LIKE works regardless of the column's native type (number, date, etc.)
      sql += ` WHERE LOWER(${castToString(quoteCol(table, primaryKey, dbType), dbType)}) LIKE LOWER('%${escaped}%')`;
    }
    // A 'fetch' dialect (SQL Server / Azure SQL) has no LIMIT clause.
    const usesTopFetch = capabilities(dbType).pagination === 'fetch';
    sql += ` ORDER BY ${quoteIdent(primaryKey, dbType)}`;
    sql += usesTopFetch ? ` OFFSET 0 ROWS FETCH NEXT 1000 ROWS ONLY` : ` LIMIT 1000`;

    const rawRows = await conn.query(sql);
    // Mirror the /query post-process — empty `{}` from pg for zero
    // intervals must also flatten to 0 seconds instead of rendering as
    // `[object Object]`.
    const INTERVAL_KEYS_EXPLORE = ['years', 'months', 'days', 'hours', 'minutes', 'seconds', 'milliseconds', 'micros', 'fractionalSeconds'];
    const rows = rawRows.map((r) => {
      const obj = {};
      for (const [k, v] of Object.entries(r)) {
        if (v instanceof Date) { obj[k] = v.toISOString().split('T')[0]; continue; }
        if (v == null || typeof v !== 'object' || Array.isArray(v)) { obj[k] = v; continue; }
        const keys = Object.keys(v);
        const isInterval = keys.length === 0 || keys.some((kk) => INTERVAL_KEYS_EXPLORE.includes(kk));
        if (isInterval) {
          obj[k] = (Number(v.years) || 0) * 31557600
            + (Number(v.months) || 0) * 2629800
            + (Number(v.days) || 0) * 86400
            + (Number(v.hours) || 0) * 3600
            + (Number(v.minutes) || 0) * 60
            + (Number(v.seconds) || 0)
            + (Number(v.milliseconds) || 0) / 1000
            + (Number(v.micros) || 0) / 1_000_000
            + (Number(v.fractionalSeconds) || 0);
        } else {
          obj[k] = v;
        }
      }
      return obj;
    });
    res.json({ rows, columns: Array.from(colSet), truncated: rows.length >= 1000 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    conn?.close();
  }
});

// Validate that a column can be safely interpreted as a target type.
// Pulls up to 100k non-null values for the column then runs JS-side coercion
// checks to compute a hit rate. Used by the schema editor when the user
// overrides the inferred type for a column (varchar holding dates, integer
// IDs treated as categorical strings, etc.).
//
// Body: { table, column, type } where type ∈ {'date','number','boolean','string'}
// Returns: { ok, sampleSize, validCount, validRatio, invalidExamples: [...] }
router.post('/:id/validate-column-type', authFor('write'), async (req, res) => {
  const model = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!model || outOfScope(model, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(model, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  // The check samples values of the column: rows, read where a role was given.
  if (denyUnless(wsAccess.canAccessModelData(model, wsAccess.actorOf(req)), res, 'Checking a column type reads its values: it needs a role in its workspace')) return;

  const { table, column, type, dateFormat } = req.body || {};
  if (!table || !column || !type) return res.status(400).json({ error: 'table, column and type are required' });
  // 'number' is kept as a legacy alias for 'decimal' so existing models keep
  // validating; new models should pick integer or decimal explicitly.
  if (!['date', 'number', 'integer', 'decimal', 'boolean', 'string'].includes(type)) {
    return res.status(400).json({ error: `Unsupported type "${type}"` });
  }
  // Date format codes the client may pass alongside type='date'. 'auto'
  // (or unspecified) tries ISO, EU and US in turn — the loose default.
  const ALLOWED_DATE_FORMATS = ['auto', 'iso', 'dd/mm/yyyy', 'mm/dd/yyyy', 'dd-mm-yyyy', 'dd.mm.yyyy', 'yyyymmdd'];
  const fmt = ALLOWED_DATE_FORMATS.includes(dateFormat) ? dateFormat : 'auto';

  const datasource = querySourceOf(model);
  if (!datasource) return res.status(404).json({ error: 'Datasource not found' });

  // Validate that the requested column actually exists on the table — also
  // protects against SQL injection via the column name.
  let conn;
  try {
    conn = connectionForModel(model, datasource, { tables: [table] });
    const cols = await conn.getColumns(table);
    const colSet = columnNameSet(cols);
    if (!colSet.has(column)) return res.status(400).json({ error: `Column "${column}" not found in table` });

    const SAMPLE = 100000;
    const dbType = datasource.db_type;
    const colExpr = quoteCol(table, column, dbType);
    const usesTopFetch = capabilities(dbType).pagination === 'fetch';
    // A 'fetch' dialect caps rows with TOP <n>; everyone else with LIMIT <n>. WHERE filters
    // out NULLs so they don't pollute the validity ratio.
    const sql = usesTopFetch
      ? `SELECT TOP ${SAMPLE} ${colExpr} AS v FROM ${quoteTable(table, dbType)} WHERE ${colExpr} IS NOT NULL`
      : `SELECT ${colExpr} AS v FROM ${quoteTable(table, dbType)} WHERE ${colExpr} IS NOT NULL LIMIT ${SAMPLE}`;

    const rows = await conn.query(sql);
    const sampleSize = rows.length;
    if (sampleSize === 0) {
      return res.json({ ok: true, sampleSize: 0, validCount: 0, validRatio: 1, invalidExamples: [], note: 'No non-null values to sample' });
    }

    // Type-specific JS coercion checks. Each returns a boolean.
    // Coerces any user-supplied numeric (with French/EN decimal separator)
    // into a JS number. Used by the decimal & legacy 'number' checks.
    const parseFlexibleNumber = (s) => {
      if (s == null) return NaN;
      const str = String(s).trim();
      if (!str) return NaN;
      const direct = Number(str);
      if (Number.isFinite(direct)) return direct;
      // Fallback: French-style comma decimal — replace ALL commas with dots
      // (we tolerate a single decimal mark; multi-comma values are unusual
      // here, e.g. thousands grouping is rare in raw column data).
      return Number(str.replace(/,/g, '.'));
    };

    const checks = {
      string: () => true, // anything that ended up in JS can be a string
      // Legacy alias kept for backward-compat with models stored before the
      // integer/decimal split. Equivalent to 'decimal'.
      number: (v) => Number.isFinite(parseFlexibleNumber(v)) || typeof v === 'bigint',
      decimal: (v) => Number.isFinite(parseFlexibleNumber(v)) || typeof v === 'bigint',
      // Strict integer: digits with optional sign, no decimal mark.
      integer: (v) => {
        if (typeof v === 'bigint') return true;
        if (typeof v === 'number') return Number.isInteger(v);
        const s = String(v ?? '').trim();
        return /^-?\d+$/.test(s);
      },
      boolean: (v) => {
        if (typeof v === 'boolean') return true;
        if (typeof v === 'number') return v === 0 || v === 1;
        const s = String(v).trim().toLowerCase();
        return ['true', 'false', '0', '1', 'yes', 'no', 't', 'f', 'y', 'n'].includes(s);
      },
      date: (v) => isValidDate(v, fmt),
    };
    const check = checks[type];

    let validCount = 0;
    const invalidExamples = [];
    const seenInvalid = new Set();
    for (const row of rows) {
      const v = row.v ?? row.V ?? null;
      if (check(v)) {
        validCount += 1;
      } else if (invalidExamples.length < 5) {
        const key = String(v).slice(0, 50);
        if (!seenInvalid.has(key)) {
          seenInvalid.add(key);
          invalidExamples.push(v == null ? null : String(v).slice(0, 80));
        }
      }
    }

    res.json({
      ok: true,
      sampleSize,
      validCount,
      validRatio: validCount / sampleSize,
      invalidExamples,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    conn?.close();
  }
});

// Detect the cardinality of a join column by sampling. Returns "1" if all
// sampled values are unique (likely a PK / unique side), "*" if duplicates
// were found. Used by the SchemaCanvas when the user creates a new join,
// to suggest the cardinality of each end. The sample is intentionally
// small (1000 rows) — fast and good enough for a suggestion. Final word
// belongs to the user; they can override the marker manually.
//
// Body: { table, column }
// Returns: { cardinality: '1'|'*', sampleSize, distinct }
router.post('/:id/detect-cardinality', requireAuth, async (req, res) => {
  const model = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!model || outOfScope(model, req)) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(model, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  const { table, column } = req.body || {};
  if (!table || !column) return res.status(400).json({ error: 'table and column are required' });

  const datasource = querySourceOf(model);
  if (!datasource) return res.status(404).json({ error: 'Datasource not found' });

  let conn;
  try {
    conn = connectionForModel(model, datasource, { tables: [table] });
    // Defensive: column must exist on the table (also blocks SQL injection
    // through the column name since we splice it into the query string).
    const cols = await conn.getColumns(table);
    const colSet = columnNameSet(cols);
    if (!colSet.has(column)) return res.status(400).json({ error: `Column "${column}" not found in table` });

    const SAMPLE = 1000;
    const dbType = datasource.db_type;
    const colExpr = quoteCol(table, column, dbType);
    const usesTopFetch = capabilities(dbType).pagination === 'fetch';
    const sql = usesTopFetch
      ? `SELECT TOP ${SAMPLE} ${colExpr} AS v FROM ${quoteTable(table, dbType)} WHERE ${colExpr} IS NOT NULL`
      : `SELECT ${colExpr} AS v FROM ${quoteTable(table, dbType)} WHERE ${colExpr} IS NOT NULL LIMIT ${SAMPLE}`;

    const rows = await conn.query(sql);
    const sampleSize = rows.length;
    if (sampleSize === 0) {
      return res.json({ cardinality: '1', sampleSize: 0, distinct: 0, note: 'No non-null values to sample' });
    }
    const seen = new Set();
    for (const r of rows) {
      const v = r.v ?? r.V;
      seen.add(String(v));
    }
    const cardinality = seen.size === sampleSize ? '1' : '*';
    res.json({ cardinality, sampleSize, distinct: seen.size });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    conn?.close();
  }
});

// Cancel an in-flight query by its client-generated queryId. The client
// passes the same queryId both in /query (to register) and here (to cancel).
// We only allow cancellation by the same authenticated user who started the
// query — a public report viewer can cancel their own queries but not those
// of other sessions sharing the server.
router.post('/cancel-query', (req, res) => {
  const { queryId } = req.body || {};
  if (!queryId) return res.status(400).json({ error: 'Missing queryId' });
  const entry = inFlightQueries.get(String(queryId));
  if (!entry) return res.json({ canceled: false, reason: 'not-found' });
  // Same-user check. null userId means the original query was public, so
  // anyone can cancel it; authenticated queries require a matching user.
  const requesterId = req.isAuthenticated() ? req.user.id : null;
  if (entry.userId != null && entry.userId !== requesterId) {
    return res.status(403).json({ error: 'Not allowed to cancel this query' });
  }
  try { entry.cancel(); }
  catch (e) { console.warn('[cancel-query] cancel threw', e.message); }
  // Remove eagerly so a duplicate cancel returns 'not-found' instead of
  // double-canceling (the /query finally also deletes, redundant but safe).
  inFlightQueries.delete(String(queryId));
  res.json({ canceled: true });
});

// Query model: build SQL from selected dimensions + measures.
// Accessible if the user has access to any report linked to this model
// (owner, global admin, public report, or workspace member).
// Express 4 does not catch a rejected async handler: the request is simply left
// hanging until the browser gives up, with no status and no error. The /query
// body is ~1200 lines long and throws in places that are hard to enumerate
// (JSON.parse on a report's settings, a cyclic measure reference), so the net
// goes around the whole handler rather than around each of them.
const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const usage = require('../utils/usage');

const queryHandler = asyncRoute(async (req, res) => {
  // Temporary diagnostic — surfaces server-side timing breakdown so we
  // can localise where the 5s perceived latency on cross-filter clicks
  // is actually being spent. The id ties log lines from the same
  // request together; the marks are emitted as we hit each phase.
  // Remove once cross-filter perf is back under 500ms.
  const __qid = `q${Math.random().toString(36).slice(2, 8)}`;
  const __t0 = Date.now();
  const __mark = (label) => {
    if (process.env.QUERY_TIMING === '1') {
      console.log(`[${__qid}] +${Date.now() - __t0}ms ${label}`);
    }
  };

  const rawModel = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.id);
  if (!rawModel || !canAccessModel(rawModel, req.user, req)) return res.status(404).json({ error: 'Model not found' });
  const model = parseModel(rawModel);

  // Usage event — ONE row per /query whatever the exit path (rollup HIT,
  // queryCache HIT, live DB, error, timeout): the branches only stamp
  // req._usage and the 'finish' listener writes it. SQL previews and the
  // rollup builder's own fetches are not user traffic — skipped.
  req._usage = { served: null, rows: null };
  res.on('finish', () => {
    const u = req._usage;
    if (!u || u.skip) return;
    const served = u.served || (res.statusCode === 504 ? 'timeout' : res.statusCode >= 400 ? 'error' : null);
    usage.record({
      kind: 'query',
      userId: req.user ? req.user.id : null,
      reportId: (req.body && req.body.reportId) || null,
      modelId: rawModel.id,
      organizationId: rawModel.organization_id || req.organizationId || null,
      durationMs: Date.now() - __t0,
      served,
      rows: u.rows,
      status: res.statusCode,
      detail: u.detail || null,
    });
  });

  const datasource = querySourceOf(model);
  if (!datasource) return res.status(404).json({ error: 'Datasource not found' });
  const dbType = datasource.db_type;
  // Body summary — tells us which client path fired this request (slicer
  // search / refreshSlicer / main fetch effect / sqlOnly preview).
  // Includes a fingerprint of the filters that helps spot duplicate paths.
  const __body = req.body || {};
  const __wfilterPreview = Array.isArray(__body.widgetFilters)
    ? __body.widgetFilters.slice(0, 3).map((f) => `${f?.field}/${f?.op}`).join(',')
    : '';
  __mark(`model+datasource loaded [dims=${(__body.dimensionNames || []).length} measures=${(__body.measureNames || []).length} wfilters=${(__body.widgetFilters || []).length}(${__wfilterPreview}) bypass=${!!__body.bypassCache} sqlOnly=${!!__body.sqlOnly} distinct=${!!__body.distinct} reportId=${__body.reportId || '∅'}]`);

  let {
    dimensionNames, measureNames, limit, offset, filters, widgetFilters,
    distinct, measureAggOverrides, sqlOnly, timeVariants,
    // First row as the database hands it out: no DISTINCT, no ORDER BY. The
    // SQL editor's Test uses it to show one sample value of a calculated
    // dimension without sorting or de-duplicating the whole table.
    sample,
    // X-grain HAVING — when the client visual has a legend (groupBy) and
    // applies a measure filter, the user expects "filter X values whose
    // TOTAL (across all legend slices) passes the test", not "filter
    // each (X × legend) cell independently". This array names the X-axis
    // dims; when set, measure filters (HAVING-style + top_n / bottom_n)
    // get routed through an IN-subquery aggregated at the X grain
    // instead of HAVING at the (X × legend) grain.
    havingGrainDims,
    // Optional: client-generated UUID. When set, the server registers the
    // running query in inFlightQueries so a sibling POST /cancel-query
    // request can abort it via the dialect's native cancel mechanism.
    queryId,
    // When `true`, skip the cache lookup and force a fresh DB hit. The
    // client sets this on user-initiated refresh; the freshly-fetched
    // rows still get written back into the cache so subsequent requests
    // for the same shape become hot.
    bypassCache,
    // Report-scoped extensions: dims/measures defined ONLY in the calling
    // report (so other reports on the same model don't see them), plus
    // label/type overrides for model-level dims/measures. The model itself
    // stays untouched. The frontend sends these from report.settings.
    extraDimensions, extraMeasures, dimensionOverrides, measureOverrides,
    // Optional: report context. Used here to gate extras (a viewer can't
    // smuggle a custom-SQL measure into a /query they don't own) and by
    // cloud to resolve workspace-scoped timeouts.
    reportId,
    // Pivot totals. The response carries one collapsed number per group, so a
    // client-side total is only exact for an associative aggregation; an
    // average of averages is not. When set, the server appends the SUM/COUNT
    // atoms of every decomposable AVG to the SELECT, and names them in
    // `totalComponents` so the client can rebuild a true weighted mean at any
    // grain — row, column, sub-total or grand total — from the same rows.
    // A flag rather than an always-on: it widens the SELECT, and only the
    // pivot has totals to draw.
    withTotalComponents,
  } = req.body;

  // `cacheOnly` = answer from the rollup store or not at all. The AI assistant
  // reads data through it, and its whole promise is that nothing it asks can
  // open a connection to the source. It therefore outranks every flag that
  // steers a request towards the source, and only the literal boolean arms it.
  const cacheOnly = req.body.cacheOnly === true;
  if (cacheOnly) {
    sqlOnly = false;
    bypassCache = false;
  }
  // The metadata API (utils/metadata/compile.js) compiles a measure: the SQL,
  // never a row and never a connection to the source — the interval probe
  // below then reads its cache only. In-process callers alone may ask it.
  const metadataCompile = req.body.metadataCompile === true && req.internalTokenVerified === true;
  if (metadataCompile) sqlOnly = true;

  // Embed tokens carry locked filters — appended server-side on EVERY query,
  // so the hosting page can't peel them off by editing its own requests.
  if (req.embedPrincipal && req.embedPrincipal.lockedFilters.length > 0) {
    widgetFilters = [...req.embedPrincipal.lockedFilters, ...(Array.isArray(widgetFilters) ? widgetFilters : [])];
  }

  // Gate `extraMeasures` / `extraDimensions` / overrides: these can carry
  // arbitrary SQL (via `aggregation: 'custom'` + `expression`) or arbitrary
  // table/column references. Only the model owner and admins may pass
  // *unpersisted* extras in the request body — that's how the UI preview
  // works for unsaved changes. Everyone else gets either the report's
  // already-saved extras (when reportId points to a report they can read)
  // or nothing at all.
  // Whoever may write the model (canWriteModel) could save the same SQL on it:
  // their preview of a measure the assistant defined in a conversation runs.
  const userIsModelOwner = req.isAuthenticated() && (req.user.id === model.user_id || canWriteModel(rawModel, req.user, req));
  const userIsAdmin = req.isAuthenticated() && req.user.role === 'admin';
  if (!userIsModelOwner && !userIsAdmin) {
    // Load a report's *persisted* extras only when the caller can actually
    // access that report — otherwise any model-reachable user could pull a
    // private report's saved extras just by guessing its id.
    let persisted = {};
    if (reportId) {
      const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(String(reportId));
      if (report && canAccessReport(report, req.user, req)) {
        persisted = JSON.parse(report.settings || '{}');
      }
    }
    // A field the assistant defined in a closed form (a ratio, values put into
    // groups) is compiled again from its arguments, its saved SQL ignored:
    // whoever may add a measure to a report has it shown to every reader.
    // The editor's preview sends them before Save: those, compiled again too.
    const unsaved = (list) => (Array.isArray(list) ? list : []).filter(isClosed);
    const withUnsaved = (saved, sent) => [...(Array.isArray(saved) ? saved : []).filter((x) => !sent.some((y) => y.name === (x && x.name))), ...sent];
    ({ extraMeasures, extraDimensions } = trustedExtras(model, {
      extraMeasures: withUnsaved(persisted.extraMeasures, unsaved(extraMeasures)),
      extraDimensions: withUnsaved(persisted.extraDimensions, unsaved(extraDimensions)),
    }));
    measureOverrides = (persisted.measureOverrides && typeof persisted.measureOverrides === 'object')
      ? persisted.measureOverrides : {};
    dimensionOverrides = (persisted.dimensionOverrides && typeof persisted.dimensionOverrides === 'object')
      ? persisted.dimensionOverrides : {};
    // Free-SQL (`aggregation: 'custom'` / raw `expression`) must originate from
    // the model — which is owner-controlled — never from a report's saved
    // extras/overrides: a report-scoped custom expression is arbitrary SQL and,
    // for a non-owner (esp. anonymous viewers of a public report), a RLS-bypass
    // vector. Stripped (trustedExtras, above: compiled again when closed); model-defined
    // custom measures still run for everyone.
    for (const k of Object.keys(measureOverrides)) if (isFreeSql(measureOverrides[k])) delete measureOverrides[k];
    for (const k of Object.keys(dimensionOverrides)) if (isFreeSql(dimensionOverrides[k])) delete dimensionOverrides[k];
  }
  // dimensionNames: ["orders.customer_name", "orders.status"]
  // measureNames: ["orders.total_amount_sum", "orders.count"]

  // Merge model-level definitions with the report's extras / overrides.
  // Extras: appended to the list. Overrides: shallow-merged into the
  // matching entry (so the user can rename a model dim per-report or
  // re-type it). Shallow-copy here because we push extras into these
  // arrays below — without the spread we'd mutate the parsed `model`
  // object that's cached on the route's local scope.
  const allDimensions = [...model.dimensions];
  const allMeasures = [...model.measures];
  if (dimensionOverrides && typeof dimensionOverrides === 'object') {
    for (const [name, ov] of Object.entries(dimensionOverrides)) {
      const idx = allDimensions.findIndex((d) => d.name === name);
      if (idx >= 0) allDimensions[idx] = { ...allDimensions[idx], ...ov };
    }
  }
  if (Array.isArray(extraDimensions)) {
    for (const d of extraDimensions) {
      if (d && d.name && !allDimensions.find((x) => x.name === d.name)) {
        allDimensions.push(d);
      }
    }
  }
  if (measureOverrides && typeof measureOverrides === 'object') {
    for (const [name, ov] of Object.entries(measureOverrides)) {
      const idx = allMeasures.findIndex((m) => m.name === name);
      if (idx >= 0) allMeasures[idx] = { ...allMeasures[idx], ...ov };
    }
  }
  if (Array.isArray(extraMeasures)) {
    for (const m of extraMeasures) {
      if (m && m.name && !allMeasures.find((x) => x.name === m.name)) {
        allMeasures.push(m);
      }
    }
  }
  // Expressions name fields as "t"."c" or, as the expression editor writes
  // them on BigQuery and MySQL, `t`.`c`: one form from here — the compiler,
  // the cache's DuckDB copy and requoteQualifiedRefs read "t"."c", and the
  // engine's own quotes are put back just before the SQL runs.
  for (const list of [allDimensions, allMeasures]) {
    for (const [i, f] of list.entries()) {
      if (f && typeof f.expression === 'string' && f.expression.includes('`')) list[i] = { ...f, expression: backtickRefsToAnsi(f.expression) };
    }
  }
  // Per-measure time variants: "<base>@@tp:<preset>" entries in
  // measureNames come with a `timeVariants` map resolving each to a date
  // dim + a concrete [from, to] window (the client owns the clock — the
  // window slides daily and must match what the widget displays). Each
  // valid variant becomes a filtered copy of its base measure: the
  // existing intersection path compiles the appended `between` rule into
  // a CASE WHEN wrap, for plain aggregations and custom expressions
  // alike. Every referenced field is validated against the model and the
  // bounds go through the same quoting as any filter value — nothing from
  // the request reaches the SQL raw. Invalid entries are skipped and fail
  // the missing-measure check below with an explicit 400.
  if (timeVariants && typeof timeVariants === 'object' && Array.isArray(measureNames)) {
    let variantBudget = 24; // sanity cap — a widget never carries more
    for (const vName of measureNames) {
      if (typeof vName !== 'string') continue;
      const sep = vName.indexOf('@@tp:');
      if (sep <= 0 || allMeasures.find((x) => x.name === vName)) continue;
      const spec = timeVariants[vName];
      const base = allMeasures.find((x) => x.name === vName.slice(0, sep));
      const dimDef = spec && allDimensions.find((d) => d.name === spec.dim);
      const range = spec && Array.isArray(spec.range) && spec.range.length === 2
        && spec.range.every((b) => (typeof b === 'string' || typeof b === 'number') && String(b).length <= 64)
        ? spec.range.map(String) : null;
      if (!base || !dimDef || !range || variantBudget-- <= 0) continue;
      allMeasures.push({
        ...base,
        name: vName,
        label: (typeof spec.label === 'string' && spec.label.trim() && spec.label.length <= 120)
          ? spec.label
          : `${base.label || base.name} (${vName.slice(sep + 5)})`,
        filterRules: [
          ...(Array.isArray(base.filterRules) ? base.filterRules : []),
          { field: dimDef.name, op: 'between', value: range, values: range },
        ],
      });
    }
  }
  // Per-measure aggregation variants: "<base>@@agg:<fn>" entries let one
  // visual carry the SAME measure several times, each with its own
  // aggregation — the sum and the average of a column side by side. The
  // function travels in the name because it is what tells two entries apart;
  // a map keyed by measure name could only ever hold one value for both.
  // Whitelisted through normalizeAggregation, so nothing from the request
  // reaches the SQL as a function name.
  if (Array.isArray(measureNames)) {
    let aggBudget = 24; // a widget never carries more
    for (const vName of measureNames) {
      if (typeof vName !== 'string') continue;
      const sep = vName.indexOf('@@agg:');
      if (sep <= 0 || allMeasures.find((x) => x.name === vName)) continue;
      const fn = vName.slice(sep + 6);
      // normalizeAggregation is the whitelist; 'custom' is in it but is not
      // an aggregation one can ask for by name.
      if (normalizeAggregation(fn, null) !== fn || fn === 'custom') continue;
      const baseName = vName.slice(0, sep);
      const base = allMeasures.find((x) => x.name === baseName);
      // A custom expression carries its own aggregation inside its SQL —
      // there is nothing to override, and pretending otherwise would emit
      // AVG() around an expression that already aggregates.
      if (base && base.aggregation === 'custom') continue;
      if (aggBudget-- <= 0) continue;
      if (base) {
        allMeasures.push({ ...base, name: vName, aggregation: fn, label: `${base.label || base.name} (${fn})` });
        continue;
      }
      // No measure of that name: a DIMENSION put where a measure goes is read
      // as a measure of its own column (Power BI's implicit aggregation). A
      // column dimension, or a part of a date (the month a text prints, read
      // on the date's own expression: `readsDimension`, never a rollup) — a
      // calculated one has no column to aggregate — and a text column can be
      // counted or bounded, never summed.
      const dim = allDimensions.find((d) => d.name === baseName && d.table && d.column && !d.expression);
      if (!dim) continue;
      const ov = model.column_types && model.column_types[`${dim.table}.${dim.column}`];
      const dimType = dim.datePart ? effectiveDimType(dim) : String((ov && (typeof ov === 'string' ? ov : ov.type)) || dim.type || '');
      const numeric = /int|num|dec|float|double|real/i.test(dimType);
      if (!numeric && (fn === 'sum' || fn === 'avg')) continue;
      allMeasures.push({
        name: vName,
        table: dim.table,
        column: dim.column,
        aggregation: fn,
        label: `${dim.label || dim.name} (${fn})`,
        ...(dim.datePart ? { readsDimension: dim } : {}),
      });
    }
  }

  // Period-shifted measures (utils/sqlBuilder/periodShift.js): the shifts the
  // requested measures reach, and whether an active date filter moves under
  // one of them — only then does the query carry two periods. The client sets
  // `ignorePeriodShift` on the second query it fires when a date-derived
  // dimension is on the axis: it has moved the filter context itself and
  // wants the base of the measure.
  const ignorePeriodShift = req.body.ignorePeriodShift === true;
  const periodShifts = ignorePeriodShift ? [] : periodShift.reachablePeriodShifts(measureNames, allMeasures, allDimensions);
  let periodActive = periodShift.hasMovingFilter(filters, widgetFilters, allDimensions, periodShifts);

  const allJoins = model.joins;
  const rls = model.rls;
  // Per-column overrides (type + optional format). Used by castToDate to
  // pick the right SQL parser when a date column is stored as text in a
  // non-ISO format.
  const columnTypes = model.column_types;

  // INTERVAL safety net. A measure created before `addMeasure` stamped
  // `dataType` (or via a path where `col.data_type` wasn't available)
  // carries no `dataType`, and there's no `column_types` override either —
  // so the SQL builder can't tell its column is a Postgres/DuckDB
  // `interval` and emits `SUM("col")` / `HAVING SUM("col") <= 30`, which
  // the DB rejects ("operator does not exist: interval <= integer").
  // Resolve interval-ness from the source catalog (process-cached,
  // best-effort) and inject a synthetic `{type:'interval'}` override so
  // every existing isInterval / getOverrideType call site flattens it with
  // EXTRACT(EPOCH …) — no model re-save required. Only fills gaps; an
  // explicit user override always wins.
  try {
    // Probe EVERY measure column regardless of existing columnTypes entries.
    // The user-set override is a best-effort interpretation hint — but for
    // an INTERVAL column the source type wins absolutely: Postgres refuses
    // to CAST(interval AS NUMERIC), so a stale 'decimal' / 'number' override
    // (e.g. set manually before the probe knew the column was interval)
    // would crash every SUM/AVG on it. We force type='interval' for any
    // column the catalog confirms is interval, overriding the user's choice.
    const intervalProbe = (allMeasures || [])
      .filter((m) => m && m.table && m.column && m.column !== '*')
      .map((m) => ({ table: m.table, column: m.column }));
    // Also probe columns referenced INSIDE custom-expression measures —
    // otherwise an interval column that appears only in a custom expression
    // (no structured measure on it) wouldn't get its dataType resolved, and
    // the preWrapIntervalRefs pass below couldn't know to wrap it.
    const seenProbeKey = new Set(
      intervalProbe.map((c) => `${c.table}.${c.column}`),
    );
    for (const m of allMeasures || []) {
      if (m && m.aggregation === 'custom' && m.expression) {
        for (const ref of extractColumnRefsFromExpression(m.expression)) {
          const key = `${ref.table}.${ref.column}`;
          if (!seenProbeKey.has(key)) {
            seenProbeKey.add(key);
            intervalProbe.push(ref);
          }
        }
      }
    }
    // The probe reads the source catalog. The planner never looks at
    // column types, so a cacheOnly request loses nothing by skipping it.
    if (intervalProbe.length && !cacheOnly) {
      const intervalSet = await resolveIntervalColumns(datasource, intervalProbe, {
        connect: () => connectionForModel(model, datasource),
        scope: sourceIdsOf(model).join(','),
        cachedOnly: metadataCompile,
      });
      for (const key of intervalSet) {
        // Force type='interval' but preserve any other fields the user set
        // on the entry (e.g. format hints).
        columnTypes[key] = { ...(columnTypes[key] || {}), type: 'interval' };
      }
    }
  } catch (e) {
    console.warn('[columnType] interval probe skipped -', e.message);
  }

  // Inline `${measure_name}` placeholders inside a custom SQL expression by
  // expanding them to the referenced measure's SQL. Lets users compose
  // custom measures from other measures (Power BI's `[Measure]` ref).
  // Resolution rules:
  //   - Regular measure (SUM/AVG/COUNT/MIN/MAX) → `<AGG>("table"."col")`
  //   - Custom measure → `(<recursively-inlined expression>)`
  //   - Filtered measure (intersection) → `<AGG>(CASE WHEN <rules> THEN col END)`
  //   - Filtered measure (override) → emits a placeholder which is resolved to
  //     a scalar subquery after fromClause/whereParts are finalised.
  // Cycle detection: track the resolution path; throw on revisit so a
  // mutually-recursive pair surfaces a clean error rather than blowing the
  // stack.
  // overrideRefInfos collects override-mode references so the post-FROM step
  // can substitute the placeholders with subqueries.
  const overrideRefInfos = [];
  // Measures of a dimension table referenced from an expression (see the inliner).
  const dimRefInfos = [];
  let dimensionTablesOf = null;
  const isDimensionTable = (t) => {
    if (!dimensionTablesOf) {
      const facts = computeRealFacts(allJoins);
      dimensionTablesOf = new Set([...computeJoinedTables(allJoins)].filter((x) => !facts.has(x)));
    }
    return dimensionTablesOf.has(t);
  };
  // Sealed SQL of shifted measures referenced from an expression, spliced
  // back into the final statement (see inlineMeasureRefs).
  const periodRefs = [];
  // Measures read on their last date (utils/sqlBuilder/lastValue.js): the
  // date column of each, its condition a marker until the FROM is built.
  const lastDates = [];
  function lastDateOf(m) {
    if (!m || m.aggregation === 'custom' || m.overrideFilters) return null;
    const d = lastValue.lastDateDim(m, allDimensions);
    if (!d) return null;
    registerDimTables(d);
    const expr = buildDimensionExpr(d, dbType, columnTypes);
    const at = lastDates.indexOf(expr);
    return lastValue.marker(at >= 0 ? at : lastDates.push(expr) - 1);
  }
  // The period rules the handler itself creates below the WHERE. A rule is
  // read as SQL only through this set, so nothing shaped like one in a
  // request body (report extras carry filterRules) can smuggle SQL in.
  const periodRuleSet = new WeakSet();
  function inlineMeasureRefs(expression, pathStack = []) {
    if (!expression) return expression;
    // A referenced running total keeps its window inside the expression it
    // feeds (a cumulative balance is a cumulative debit minus a cumulative credit).
    const resolve = (match, name) => {
      const trimmed = name.trim();
      if (pathStack.includes(trimmed)) {
        throw new Error(`Cyclic measure reference: ${[...pathStack, trimmed].join(' → ')}`);
      }
      // Prefer name match (canonical, stable identifier) over label match —
      // labels are user-editable and can collide between measures.
      const target = allMeasures.find((mm) => mm.name === trimmed)
        || allMeasures.find((mm) => mm.label === trimmed);
      if (!target) return match; // leave unresolved so the SQL error is informative
      // Period rules (see the decoration below the WHERE): a referenced
      // measure is wrapped by whoever references it, so it drops its own
      // period rule and takes the caller's — except a shifted measure, which
      // keeps its moved period and is sealed behind a placeholder so the
      // caller's wrap cannot nest a second CASE WHEN over it.
      const targetShifted = periodActive && periodShifts.some((s) => s.measures.has(target.name));
      const rules = (Array.isArray(target.filterRules) ? target.filterRules : [])
        .filter((r) => targetShifted || !periodRuleSet.has(r));
      const hasRules = rules.length > 0;
      // A stock read on its last date keeps that condition wherever it is referenced.
      const lastDate = lastDateOf(target);
      if (lastDate && !hasRules && target.table && target.column) {
        tablesUsed.add(target.table);
        return target.aggregation === 'count'
          ? `COUNT(CASE WHEN ${lastDate} THEN ${quoteCol(target.table, target.column, dbType)} END)`
          : aggregateSql(target.aggregation, `CASE WHEN ${lastDate} THEN ${quoteCol(target.table, target.column, dbType)} END`);
      }
      // Filtered measure (intersection): wrap aggregate(s) with CASE WHEN.
      // This branch handles BOTH bare aggregations (sum/avg/count/…) AND
      // custom-expression filtered measures — the latter get every
      // aggregate inside their expression wrapped via transformAggregates.
      // Must run BEFORE the "custom expression" fall-through, otherwise a
      // custom measure with filterRules would be inlined without its
      // CASE WHEN context.
      if (hasRules && !target.overrideFilters) {
        const clauses = rules.map(buildRuleClause).filter(Boolean);
        if (clauses.length > 0) {
          const whenSql = [...clauses, ...(lastDate ? [lastDate] : [])].join(' AND ');
          // A rule on a grouped dimension: the figure is spread over the
          // other grouped dimensions, as the SELECT does (windowMeasure.js).
          const ruleFields = groupedRuleFields(rules, selectedDimensions);
          const partition = ruleFields.size ? partitionExprs(selectedDimensions, groupByParts, ruleFields) : null;
          const filtered = (() => {
            if (target.aggregation === 'custom' && target.expression) {
              // Recursively inline any nested refs in the bare expression,
              // then wrap each aggregate with CASE WHEN.
              const inlinedBare = inlineMeasureRefs(target.expression, [...pathStack, trimmed]);
              const wrapped = transformAggregates(
                inlinedBare,
                ['SUM', 'AVG', 'MIN', 'MAX', 'COUNT'],
                (fn, arg) => (partition && canWindow(fn, arg)
                  ? windowAgg(fn, `CASE WHEN ${whenSql} THEN ${arg} END`, partition)
                  : `${fn}(CASE WHEN ${whenSql} THEN ${arg} END)`),
              );
              return `(${wrapped})`;
            }
            if (target.aggregation === 'count' || (target.column === '*' && !target.table)) {
              // Column-aware: COUNT(CASE WHEN … THEN col END) counts non-null
              // matching values, mirroring the unfiltered COUNT(col) semantics.
              let countArg = `CASE WHEN ${whenSql} THEN 1 END`;
              if (target.aggregation === 'count' && target.table && target.column && target.column !== '*') {
                tablesUsed.add(target.table);
                countArg = `CASE WHEN ${whenSql} THEN ${quoteCol(target.table, target.column, dbType)} END`;
              }
              return partition ? windowAgg('COUNT', countArg, partition) : `COUNT(${countArg})`;
            }
            if (target.table && target.column) {
              tablesUsed.add(target.table);
              const windowed = partition ? windowedColumnAgg(target, whenSql, partition, { dbType, columnTypes }) : null;
              return windowed || aggregateSql(target.aggregation, `CASE WHEN ${whenSql} THEN ${quoteCol(target.table, target.column, dbType)} END`);
            }
            return null;
          })();
          if (filtered != null) {
            if (!targetShifted) return filtered;
            // Tables read only inside the sealed SQL still need their JOIN.
            for (const t of expressionTables(filtered, fieldsWithTable)) tablesUsed.add(t);
            return `__PERIOD_REF_${periodRefs.push(filtered) - 1}__`;
          }
        }
        // No clauses survived (rules pointed at unknown fields) → fall through.
      }
      if (hasRules && target.overrideFilters) {
        // Override mode: emit a placeholder; resolved to a scalar subquery
        // after fromClause is built. Register tables now so the JOIN graph
        // picks them up.
        for (const r of target.filterRules) {
          if (!r || r.isMeasure || !r.field) continue;
          const dimDef = allDimensions.find((d) => d.name === r.field);
          if (dimDef) registerDimTables(dimDef);
        }
        if (target.table) tablesUsed.add(target.table);
        const refIdx = overrideRefInfos.length;
        overrideRefInfos.push({ target });
        return `__OVERRIDE_REF_${refIdx}__`;
      }
      // Custom expression (no filterRules): recursively inline.
      if (target.aggregation === 'custom' && target.expression) {
        return `(${inlineMeasureRefs(target.expression, [...pathStack, trimmed])})`;
      }
      // A measure on a dimension table inside an expression: read on the
      // distinct rows each group reaches (sqlBuilder/dimMeasure.js), a marker
      // until the FROM is built. Through the join a product's threshold was
      // counted once per movement (Karim: a gap of −5 919 instead of 1 389).
      if (target.table && target.column && isDimensionTable(target.table) && readsDistinctRows(target, target.table, allJoins)) {
        const known = dimRefInfos.findIndex((r) => r.target.name === target.name);
        return `__DIM_REF_${known >= 0 ? known : dimRefInfos.push({ target }) - 1}__`;
      }
      // Regular measure paths. `count` follows the standalone semantics
      // (measureSelect.js): COUNT(col) — non-null count — when a column was
      // picked, COUNT(*) for the no-column / legacy '*' shapes. The rollup
      // build fires referenced measures through the standalone path, so this
      // keeps the inlined ref, the standalone measure, and the rollup atoms
      // in agreement when the column has NULLs.
      if (target.aggregation === 'count' || (target.column === '*' && !target.table)) {
        if (target.aggregation === 'count' && target.table && target.column && target.column !== '*') {
          tablesUsed.add(target.table);
          return `COUNT(${quoteCol(target.table, target.column, dbType)})`;
        }
        return 'COUNT(*)';
      }
      if (target.table && target.column) {
        tablesUsed.add(target.table);
        if (target.times || target.since || target.readsDimension) return buildMeasureAggExpr(target, { dbType, columnTypes });
        return aggregateSql(target.aggregation, quoteCol(target.table, target.column, dbType));
      }
      return match;
    };
    return String(expression).replace(/\$\{\s*([^}]+?)\s*\}/g, (match, name) => {
      const out = resolve(match, name);
      const target = allMeasures.find((mm) => mm.name === name.trim()) || allMeasures.find((mm) => mm.label === name.trim());
      if (!target || !target.runningTotal || typeof out !== 'string' || /^__/.test(out)) return out;
      return runningTotalOver(out, selectedDimensions, groupByParts) || out;
    });
  }

  // RLS: model owner and global admins bypass. Everyone else (including unauthenticated
  // viewers of public reports) is filtered by the rule set against their email.
  // An embed request never bypasses, even when the owner's own session cookie
  // rides along (same-origin preview): the page must show exactly what the
  // token's audience will see.
  const isEmbed = !!req.embedPrincipal;
  const isOwner = !isEmbed && req.isAuthenticated() && req.user.id === model.user_id;
  // The audience of a model is filtered; its creator and the admins of its
  // home workspace are not. The global admin is nobody special here
  // (utils/workspaceAccess.js): no role, no rows.
  const isAdmin = !isEmbed && !isOwner && req.isAuthenticated() && wsAccess.bypassesRls(rawModel, wsAccess.actorOf(req));
  const rlsApplies = rls && rls.enabled && rls.table && rls.primaryKey && !isOwner && !isAdmin;
  let allowedRlsKeys = null;
  if (rlsApplies) {
    // Identity: the embed token is self-contained (email + groups signed in);
    // a session user brings their email and DB group memberships. Resolved
    // here (one indexed query, only when RLS applies) so utils/rls stays pure.
    const email = isEmbed
      ? req.embedPrincipal.email
      : (req.isAuthenticated() ? req.user.email : '');
    const groupNames = isEmbed
      ? req.embedPrincipal.groups
      : (req.isAuthenticated()
        ? db.prepare(`SELECT g.name FROM groups g
                      JOIN group_members gm ON gm.group_id = g.id
                      WHERE gm.user_id = ?`).all(req.user.id).map((r) => r.name)
        : []);
    allowedRlsKeys = getAllowedRlsKeys(rls, email, groupNames);
  }
  __mark('extras gating + rls resolved');

  // ── Aggregate-aware rollup planner ────────────────────────────────────
  // Before assembling (and running) the fact-table SQL, see if a
  // materialised rollup covers this request. The rollup table IS the
  // persistent cache — no separate in-RAM grain cache layer.
  //
  // Skip the planner for:
  //   - `sqlOnly`: the SQL-preview endpoint wants the fact SQL, not data.
  //   - `_rollupBuilder`: the builder's own /query calls MUST hit the
  //     source fact table — that's how the rollup gets populated. Serving
  //     them from a rollup would build a rollup from itself.
  // The flag alone is NOT enough: it lifts the row cap, stretches the timeout
  // to ten minutes and skips usage metering. Only the in-process builder may
  // claim it, and it proves that with the loopback-only internal token — the
  // route is otherwise reachable anonymously through a public report.
  // The assistant also arrives with the internal token, so cacheOnly has to
  // switch the builder's powers off rather than rely on the flag being absent.
  const isRollupBuilderRequest = !!(req.body && req.body._rollupBuilder) && req.internalTokenVerified === true && !cacheOnly;
  // `bypassCache` = an explicit user refresh of a visual. Per product
  // decision it must be handled by the LIVE query and stored in
  // queryCache — NOT served from the rollup. So skip the rollup planner;
  // the normal path then runs live (queryCache.get is itself skipped
  // when bypassCache, forcing fresh) and writes the result to queryCache.
  // Slicer-distinct shape: distinct=true, exactly one dim, no measures.
  // We want these to try the rollup FIRST (matches the freshly-built
  // rollup state after a cache rebuild) and on MISS fall to LIVE
  // skipping queryCache (whose stale entries would otherwise survive
  // a rebuild within the same server process and feed the slicer with
  // pre-rebuild distinct values).
  const isSlicerDistinct = !!distinct
    && Array.isArray(measureNames) && measureNames.length === 0
    && Array.isArray(dimensionNames) && dimensionNames.length === 1;
  let plannerMissReason = null;
  if (sqlOnly || isRollupBuilderRequest || bypassCache) {
    __mark(`SKIP rollup planner (sqlOnly=${!!sqlOnly}, builder=${isRollupBuilderRequest}, bypassCache=${!!bypassCache})`);
  } else if (isSlicerDistinct) {
    const rollupPlanner = require('../utils/rollupPlanner');
    const __tRollup = Date.now();
    let rollupResult;
    try {
      rollupResult = await rollupPlanner.tryServeSlicerDistinct({
        modelId: model.id,
        orgId: req.organizationId || null,
        reportId,
        dimensionName: dimensionNames[0],
        filters: filters || {},
        widgetFilters: Array.isArray(widgetFilters) ? widgetFilters : [],
        allDimensions,
        limit,
        rlsApplies: !!rlsApplies,
      });
    } catch (err) {
      rollupResult = { hit: false, reason: `planner-error:${err.message}` };
    }
    __mark(`rollupPlanner slicer ${rollupResult.hit ? 'HIT' : 'MISS:' + rollupResult.reason} (${Date.now() - __tRollup}ms, ${rollupResult.rows?.length ?? 0} rows)`);
    if (rollupResult.hit) {
      req._usage = { served: 'rollup', rows: rollupResult.rows.length, detail: 'slicer' };
      return res.json({
        rows: rollupResult.rows,
        rowCount: rollupResult.rows.length,
        maxReached: rollupResult.rows.length >= 1000000,
        sql: rollupResult.sql || null,
        _cache: {
          hit: true,
          fromRollup: rollupResult.tableName,
          rollupMatch: 'slicer',
          serverMs: Date.now() - __t0,
        },
      });
    }
    // MISS: fall through to live SQL below. Mark this request so the
    // queryCache check skips — otherwise a stale entry from before a
    // cache rebuild would be served, undoing the whole "rebuild +
    // refresh" semantics for slicer widgets.
    req._slicerDistinctBypassQueryCache = true;
    plannerMissReason = rollupResult.reason;
  } else {
    const rollupPlanner = require('../utils/rollupPlanner');
    const __tRollup = Date.now();
    let rollupResult;
    // A measure read on its last date asks the data which date that is: never a rollup either.
    // A per-period target reads its periods on the facts (dimMeasure.js): never a rollup either.
    // A product of two columns (`times`), a delay between two (`since`) or a part of a date read as a
    // measure (`readsDimension`) has no atom in a rollup either.
    const windowedMeasure = lastValue.reachesLastValue(measureNames, allMeasures) || reachesPerPeriod(measureNames, allMeasures)
      || lastValue.reachedMeasures(measureNames, allMeasures).some((m) => m.times || m.since || m.readsDimension) || (measureNames || []).some((mn) => {
      const def = allMeasures.find((mm) => mm && mm.name === mn);
      // A running total is a window too: never served by a rollup.
      if (def && def.runningTotal) return true;
      return def && Array.isArray(def.filterRules) && !def.overrideFilters
        && groupedRuleFields(def.filterRules, (dimensionNames || []).map((name) => ({ name }))).size > 0;
    });
    // A period-shifted measure widens the WHERE to two periods: no rollup
    // holds that slice, and the base measures in the same query are filtered
    // per period too.
    const plannerBypass = windowedMeasure ? 'window-measure' : periodActive ? 'period-shift' : null;
    try {
      rollupResult = plannerBypass ? { hit: false, reason: plannerBypass } : await rollupPlanner.tryServeFromRollup({
        model,
        modelId: model.id,
        orgId: req.organizationId || null,
        reportId,
        dimensionNames: dimensionNames || [],
        measureNames: measureNames || [],
        measureAggOverrides: measureAggOverrides || {},
        filters: filters || {},
        widgetFilters: Array.isArray(widgetFilters) ? widgetFilters : [],
        havingGrainDims,
        allDimensions,
        allMeasures,
        limit,
        offset,
        rlsApplies: !!rlsApplies,
      });
    } catch (err) {
      rollupResult = { hit: false, reason: `planner-error:${err.message}` };
    }
    __mark(`rollupPlanner ${rollupResult.hit ? 'HIT ' + rollupResult.match : 'MISS:' + rollupResult.reason} (${Date.now() - __tRollup}ms, ${rollupResult.rows?.length ?? 0} rows)`);
    if (rollupResult.hit) {
      req._usage = { served: 'rollup', rows: rollupResult.rows.length, detail: rollupResult.match || null };
      return res.json({
        rows: rollupResult.rows,
        rowCount: rollupResult.rows.length,
        maxReached: rollupResult.rows.length >= 1000000,
        sql: rollupResult.sql || null,
        _cache: {
          hit: true,
          fromRollup: rollupResult.tableName,
          rollupMatch: rollupResult.match,
          serverMs: Date.now() - __t0,
        },
        _rls: {
          configured: !!(rls && rls.enabled),
          applies: !!rlsApplies,
          bypass: isOwner ? 'owner' : (isAdmin ? 'admin' : null),
          table: rls?.table || null,
          primaryKey: rls?.primaryKey || null,
          ruleCount: rls?.rules ? Object.keys(rls.rules).length : 0,
          userEmail: req.isAuthenticated() ? req.user.email : null,
          allowedKeys: allowedRlsKeys,
        },
      });
    }
    req._preAggMissReason = rollupResult.reason;
    plannerMissReason = rollupResult.reason;
  }
  // Stops before queryCache on purpose: its entries were filled by live
  // queries, so serving them would hand out source rows under a cache label.
  if (cacheOnly) {
    req._usage = { served: 'cache-only-miss', rows: 0, detail: plannerMissReason };
    return res.json({ rows: [], rowCount: 0, _cache: { hit: false, cacheOnly: true, reason: plannerMissReason } });
  }
  // ──────────────────────────────────────────────────────────────────────

  // Detect missing references and report them explicitly instead of silently dropping
  const missingDims = (dimensionNames || []).filter((name) => !allDimensions.find((d) => d.name === name));
  const missingMeas = (measureNames || []).filter((name) => !allMeasures.find((m) => m.name === name));
  if (missingDims.length > 0 || missingMeas.length > 0) {
    const parts = [];
    if (missingDims.length) parts.push(`dimension(s) ${missingDims.map((n) => `"${n}"`).join(', ')}`);
    if (missingMeas.length) parts.push(`measure(s) ${missingMeas.map((n) => `"${n}"`).join(', ')}`);
    return res.status(400).json({ error: `Missing in model: ${parts.join(' and ')}. Update the widget binding or restore the field in the model.` });
  }

  // Preserve the order from the request (axis first, then legend)
  // Measures of two facts or more: a fact's foreign key is read as the key of
  // the dimension it joins, which every fact reaches (joinGraph.conformedDimension).
  const factsMeasured = new Set(lastValue.reachedMeasures(measureNames, allMeasures).map((m) => m.table).filter((t) => computeRealFacts(allJoins).has(t)));
  const selectedDimensions = (dimensionNames
    ? dimensionNames.map((name) => allDimensions.find((d) => d.name === name)).filter(Boolean)
    : []).map((d) => (factsMeasured.size > 1 && conformedDimension(d, allJoins, allDimensions)) || d);
  // Fields that name a table — what a calculated expression is scanned against.
  const fieldsWithTable = [...allDimensions, ...allMeasures].filter((x) => x && x.table);
  // Calculated dimensions are checked where they are used rather than at save
  // time, so a broken one only fails the widgets that reference it.
  {
    const usedDimNames = new Set([
      ...selectedDimensions.map((d) => d.name),
      ...Object.keys(filters && typeof filters === 'object' ? filters : {}),
      ...(Array.isArray(widgetFilters) ? widgetFilters : []).map((f) => f && !f.isMeasure && f.field).filter(Boolean),
    ]);
    for (const name of usedDimNames) {
      const dim = allDimensions.find((d) => d.name === name);
      const agg = dimensionAggregate(dim);
      if (agg) {
        return res.status(400).json({
          error: `Dimension "${(dim && dim.label) || name}" uses an aggregate (${agg}). A calculated dimension is a row-level value; put aggregates in a measure instead.`,
        });
      }
      // Without a home table or a qualified reference the query has no table
      // to read from; the FROM clause would otherwise name "undefined" and the
      // database error would say nothing about the cause.
      if (dim && dim.expression && dimensionTables(dim, fieldsWithTable).length === 0) {
        return res.status(400).json({
          error: `Dimension "${dim.label || name}": attach it to a table, or reference columns as "table"."column", so the query knows which table to read.`,
        });
      }
      // Reading a table on the many side of the home table (or one it is
      // not joined to) would repeat every home row per child row and inflate
      // any measure grouped by the dimension — refused up front rather than
      // served as a silently wrong number.
      const { unjoined, noCardinality, manySide } = fanOutTables(dim, fieldsWithTable, allJoins);
      const quoteList = (ts, sep = ', ') => ts.map((t) => `"${t}"`).join(sep);
      if (unjoined.length > 0) {
        return res.status(400).json({
          error: `Dimension "${dim.label || name}" reads ${quoteList(unjoined)}, which is not joined to "${dim.table}". Add a join in the model, or read only columns of "${dim.table}" and the tables joined to it.`,
        });
      }
      if (noCardinality.length > 0) {
        return res.status(400).json({
          error: `Dimension "${dim.label || name}" reads ${quoteList(noCardinality)}, but the join between it and "${dim.table}" has no cardinality (1 or *) set. Set it on both ends in the model's schema so the query knows which side can be read without repeating rows.`,
        });
      }
      if (manySide.length > 0) {
        return res.status(400).json({
          error: `Dimension "${dim.label || name}" reads ${quoteList(manySide)}, which sits on the many side of "${dim.table}": that would repeat every "${dim.table}" row and fan the numbers out. Attach the dimension to ${quoteList(manySide, ' or ')} instead, or read only tables on the one side.`,
        });
      }
    }
  }
  const selectedMeasures = measureNames
    ? measureNames.map((name) => {
        const m = allMeasures.find((mm) => mm.name === name);
        if (!m) return null;
        // Apply per-widget aggregation override if provided
        if (measureAggOverrides && measureAggOverrides[name] && m.aggregation !== 'custom') {
          return { ...m, aggregation: measureAggOverrides[name] };
        }
        return m;
      }).filter(Boolean)
    : [];

  if (selectedDimensions.length === 0 && selectedMeasures.length === 0) {
    return res.status(400).json({ error: 'Select at least one dimension or measure' });
  }
  // A result row is keyed by label, so a dimension and a measure sharing one
  // land on the same SELECT alias: the database keeps a single column and the
  // visual shows one. Name the clash instead of silently merging the two.
  {
    const dimByLabel = new Map(selectedDimensions.map((d) => [d.label || d.name, d]));
    const clash = selectedMeasures.find((m) => dimByLabel.has(m.label || m.name));
    if (clash) {
      const label = clash.label || clash.name;
      return res.status(400).json({ error: `Dimension and measure share the label "${label}". Rename one of them in the model.` });
    }
  }

  // Total components (see `withTotalComponents` above). Reuses the rollup
  // decomposer, so the two paths agree on which averages are safe to split and
  // on the alias that names each atom. decomposeMeasure already refuses a
  // filtered AVG — its atoms are built from the bare column, which would total
  // the unfiltered mean — so nothing here needs to re-check that.
  //
  // The atoms are derived server-side from measures already resolved against
  // the model; nothing in the request body reaches the SQL. Emitted only on
  // the live path: a rollup hit returns earlier, without declaring components,
  // and the client falls back to blanking the total.
  const totalComponents = {};
  if (withTotalComponents) {
    const { decomposeMeasure, avgAliasBase, parseArithmetic, isAdditive } = require('../utils/measureType');
    const seen = new Set();
    const asked = [...selectedMeasures];
    // A difference, a ratio or a percentage of two additive measures (the
    // form the chat writes): its two parts ride along under hidden aliases,
    // and the pivot rebuilds each total as the operation on the two totals —
    // a column of attainment rates was summed, or blanked, before.
    const partAlias = (ref) => `tc_${ref.name.replace(/\W+/g, '_')}`;
    for (const m of asked) {
      if (m.aggregation !== 'custom' || (m.filterRules || []).length || m.runningTotal || m.periodShift) continue;
      const parts = parseArithmetic(m.expression);
      if (!parts) continue;
      const left = allMeasures.find((x) => x.name === parts.left);
      const right = allMeasures.find((x) => x.name === parts.right);
      if (!isAdditive(left) || !isAdditive(right)) continue;
      totalComponents[m.label || m.name] = { op: parts.op, left: partAlias(left), right: partAlias(right) };
      for (const ref of [left, right]) {
        if (seen.has(partAlias(ref))) continue;
        seen.add(partAlias(ref));
        selectedMeasures.push({ ...ref, name: partAlias(ref), label: partAlias(ref), widenFloat: true });
      }
    }
    for (const m of asked) {
      const spec = decomposeMeasure(m, allMeasures);
      if (!spec || spec.type !== 'avg') continue;
      const base = avgAliasBase(spec);
      totalComponents[m.label || m.name] = { sum: `${base}_sum`, count: `${base}_count` };
      // Two averages over the same column share one pair of atoms.
      if (seen.has(base)) continue;
      seen.add(base);
      const atom = { table: spec.table, column: spec.column, dataType: spec.dataType };
      selectedMeasures.push(
        // widenFloat: the division below amplifies whatever precision the sum
        // comes back with, and PG hands back SUM(real) as a real.
        { ...atom, name: `${base}_sum`, label: `${base}_sum`, aggregation: 'sum', widenFloat: true },
        // COUNT(col), not COUNT(*): SQL AVG skips NULLs, so the divisor must too.
        { ...atom, name: `${base}_count`, label: `${base}_count`, aggregation: 'count_col' },
      );
    }
  }
  const totalComponentsOut = Object.keys(totalComponents).length > 0 ? totalComponents : undefined;

  // Build SQL
  const selectParts = [];
  const groupByParts = [];
  const tablesUsed = new Set();
  // Every dimension site registers its tables through this, so a calculated
  // dimension's referenced tables reach the FROM clause and the RLS
  // reachability check exactly like a column dimension's own table.
  const registerDimTables = (dim) => {
    for (const t of dimensionTables(dim, fieldsWithTable)) tablesUsed.add(t);
  };

  // Pre-register filter tables so they get JOINed.
  // whereParts is an array of `{ field, sql }` objects so that override-mode
  // filtered measures (CALCULATE-style) can selectively drop the clauses on
  // their override fields when building their correlated subquery.
  // `field` is the dimension name (or null for non-dim clauses like RLS).
  const whereParts = [];
  // Original readings of the date filters a period shift moves; each shift
  // collects its own moved readings in `s.parts`. The WHERE takes the union
  // of a moved filter's readings, and the measures pick a side through the
  // period rules built after the WHERE (periodShift.js).
  const periodCurrentParts = [];
  for (const s of periodShifts) s.parts = [];
  // Push one filter clause, widened to its readings under the shifts that
  // move it; `movedClause(shift)` builds the clause of the moved filter.
  const pushWhere = (field, dimDef, sql, movedClause) => {
    if (!sql) return;
    const alts = [];
    for (const s of periodShifts) {
      if (!periodShift.isShiftableDim(dimDef, s.dimDef)) continue;
      const moved = movedClause(s);
      if (!moved) continue;
      alts.push(moved);
      s.parts.push({ field, sql: moved });
    }
    if (alts.length === 0) {
      whereParts.push({ field, sql });
      return;
    }
    periodCurrentParts.push({ field, sql });
    whereParts.push({ field, sql: `(${[sql, ...alts].join(' OR ')})` });
  };
  if (filters && typeof filters === 'object') {
    // Range-shape: `{ op: 'between', value: [start, end] }` — emitted by
    // widgetQueryPayload when the slicer style is dateRange / dateBetween
    // or dateCalendar+between. Routes to a clean BETWEEN clause instead
    // of the discrete-list IN that would otherwise materialise.
    const isRange = (raw) => raw && typeof raw === 'object' && !Array.isArray(raw)
      && raw.op === 'between' && Array.isArray(raw.value) && raw.value.length === 2;
    // One non-empty `filters` entry as a WHERE clause (null when its values
    // cannot be compared to the column).
    const filterMapClause = (dimDef, raw) => {
      const col = buildDimensionExpr(dimDef, dbType, columnTypes);
      if (isRange(raw)) {
        const [startVal, endVal] = raw.value;
        if (dimDef.type === 'date') {
          const fmt = getDateFormat(dimDef.table, dimDef.column, columnTypes);
          return `${castToDate(col, dbType, fmt)} BETWEEN ${quoteLiteral(startVal, dbType)} AND ${quoteLiteral(endVal, dbType)}`;
        }
        if (dimDef.datePart) {
          const expr = buildDatePartExpr(dimDef, dbType, columnTypes);
          return `${expr} BETWEEN ${quoteLiteral(startVal, dbType)} AND ${quoteLiteral(endVal, dbType)}`;
        }
        return `${col} BETWEEN ${quoteLiteral(startVal, dbType)} AND ${quoteLiteral(endVal, dbType)}`;
      }
      const values = raw;
      if (dimDef.datePart) {
        // Drill-down on a date-part dim — filter against the same
        // EXTRACT/YEAR(...) expression used in SELECT. Type-aware IN
        // emits a numeric `IN (2024)` for num_year etc. instead of
        // wrapping a CAST around the EXTRACT.
        const expr = buildDatePartExpr(dimDef, dbType, columnTypes);
        return buildInList(expr, effectiveDimType(dimDef), values, dbType);
      }
      if (dimDef.type === 'date') {
        const fmt = getDateFormat(dimDef.table, dimDef.column, columnTypes);
        const escaped = values.map((v) => quoteLiteral(v, dbType)).join(', ');
        return `${castToDate(col, dbType, fmt)} IN (${escaped})`;
      }
      // Type-aware IN — string columns compared without a CAST so the
      // engine can hit the index, numeric columns compared as numbers.
      return buildInList(col, effectiveDimType(dimDef), values, dbType);
    };
    for (const [dimName, raw] of Object.entries(filters)) {
      if (!isRange(raw) && (!Array.isArray(raw) || raw.length === 0)) continue;
      const dimDef = allDimensions.find((d) => d.name === dimName);
      if (!dimDef) continue;
      registerDimTables(dimDef);
      pushWhere(dimName, dimDef, filterMapClause(dimDef, raw), (s) => {
        const moved = periodShift.shiftRawFilter(raw, dimDef, s.unit, s.n);
        return moved ? filterMapClause(dimDef, moved) : null;
      });
    }
  }

  // Per-widget filters with rich operators. Built here for dimension filters
  // (added to WHERE) and later for measure filters (added to HAVING after the
  // measure aggregation expressions are constructed). Custom-expression
  // measures are not yet supported in HAVING.
  const havingParts = [];
  // buildScalarClause (WHERE/HAVING operator → SQL fragment) lives in
  // utils/sqlBuilder/filterClause.js — dbType is passed as the trailing arg.
  // Apply dimension filters now (WHERE). Measure filters are deferred until
  // the SELECT is built, then pushed onto havingParts below.
  const measureFiltersDeferred = [];
  if (Array.isArray(widgetFilters)) {
    for (const f of widgetFilters) {
      if (!f || typeof f !== 'object' || !f.field || !f.op) continue;
      if (f.isMeasure) { measureFiltersDeferred.push(f); continue; }
      const dimDef = allDimensions.find((d) => d.name === f.field);
      if (!dimDef) continue;
      registerDimTables(dimDef);
      // For date-part dims, the comparison must be against the same
      // EXTRACT/YEAR(...) expression used in SELECT — otherwise filtering
      // by year on a "_date.num_year" dim would never match the raw
      // timestamp column.
      const col = buildDimensionExpr(dimDef, dbType, columnTypes);
      const clauseOf = (rule) => buildScalarClause(
        col, rule.op, rule.value, rule.values,
        // datePart dims aren't date-typed — they're year/month numbers etc.
        !dimDef.datePart && dimDef.type === 'date',
        getDateFormat(dimDef.table, dimDef.column, columnTypes),
        effectiveDimType(dimDef), dbType,
      );
      pushWhere(f.field, dimDef, clauseOf(f), (s) => {
        const moved = periodShift.shiftRule(f, dimDef, s.unit, s.n);
        return moved ? clauseOf(moved) : null;
      });
    }
  }

  // Period rules: each measure's reading of the moved date filters, appended
  // to its own rules so the usual filtered-measure paths (CASE WHEN wrap,
  // override subquery, HAVING) apply it — shifted measures get their moved
  // reading, every other measure the original one. A shift no filter moved
  // has nothing to give: its measures read as their base, on the original
  // period. Built as clauses, since the WHERE just produced them; read back
  // only through periodRuleSet (see buildRuleClause).
  periodActive = periodCurrentParts.length > 0;
  if (periodActive) {
    const asRules = (parts) => parts.map(({ field, sql }) => {
      const rule = { field, op: 'period', _period: true, sql };
      periodRuleSet.add(rule);
      return rule;
    });
    const currentRules = asRules(periodCurrentParts);
    for (const s of periodShifts) s.rules = s.parts.length ? asRules(s.parts) : currentRules;
    const decorate = (m) => {
      if (!m) return m;
      const s = periodShifts.find((x) => x.measures.has(m.name));
      return { ...m, filterRules: [...(Array.isArray(m.filterRules) ? m.filterRules : []), ...(s ? s.rules : currentRules)] };
    };
    allMeasures.forEach((m, i) => { allMeasures[i] = decorate(m); });
    selectedMeasures.forEach((m, i) => { selectedMeasures[i] = decorate(m); });
  }

  selectedDimensions.forEach((d) => {
    // datePart dims emit the dialect EXTRACT/YEAR(...) expression; the SELECT
    // and WHERE/HAVING paths all go through buildDimensionExpr so drill-down
    // filters target the same expression the projection used.
    const expr = buildDimensionExpr(d, dbType, columnTypes);
    selectParts.push(`${expr} AS ${quoteAlias(d.label || d.name, dbType)}`);
    groupByParts.push(expr);
    registerDimTables(d);
  });

  // Helper used by filtered measures to convert a single FilterRule into a
  // SQL fragment. Mirrors the WHERE-loop above but returns the clause
  // instead of pushing it. Skips measure-on-measure filters (no HAVING
  // sense inside a CASE WHEN — would need a subquery), and stamps the
  // referenced field's table on `tablesUsed` so the JOIN graph stays correct.
  const buildRuleClause = (rule) => {
    if (periodRuleSet.has(rule)) return rule.sql;
    if (!rule || rule.isMeasure || !rule.field || !rule.op) return null;
    const dimDef = allDimensions.find((d) => d.name === rule.field);
    if (!dimDef) return null;
    registerDimTables(dimDef);
    const col = buildDimensionExpr(dimDef, dbType, columnTypes);
    return buildScalarClause(
      col, rule.op, rule.value, rule.values,
      !dimDef.datePart && dimDef.type === 'date',
      getDateFormat(dimDef.table, dimDef.column, columnTypes),
      effectiveDimType(dimDef), dbType,
    );
  };

  // Override-mode filtered measures emit a placeholder during the SELECT
  // construction loop and are filled in later (after the FROM clause is
  // assembled) with a scalar subquery. The subquery is uncorrelated: it
  // duplicates the main FROM/JOIN graph and applies its own WHERE clause
  // that drops the visual's filters on the override fields and substitutes
  // the measure's own filterRules. This works perfectly for scorecards (no
  // GROUP BY); for grouped charts the same scalar value is repeated across
  // every group — Power BI's CALCULATE-on-grouped semantics would require
  // a correlated subquery, deferred to a follow-up.
  const overrideMeasureInfos = [];

  // DIM-ONLY measure detection. A measure whose only column reference is
  // on a DIM table (not a real fact in the join graph) is emitted as a
  // scalar subquery that runs against that dim alone, with only the
  // visual's WHERE clauses targeting that same dim. Cross-table filters
  // are dropped — otherwise the regular SELECT path would force a JOIN
  // through the bridge fact and `COUNT(dim.col)` would count fact rows
  // instead of dim rows (observed: `COUNT("d_date"."nom_mois")` jumped
  // from 1 to N appels per date when a destinataire filter forced the
  // f_appel_entrant_fin join). The subquery is uncorrelated (constant
  // per outer row) — for a scorecard this is exactly the value; for a
  // grouped chart the constant repeats across groups, which is the
  // honest "this measure isn't grouped by anything from another table"
  // semantic.
  //
  // Real-facts detection: a `*`-side join target that NEVER appears as a
  // `from_table` is a real fact. Anything else (incl. snowflake dim
  // children that ARE `*` but also parent a fact via their own join)
  // counts as a dim. Mirrors `factConformedDimTables` in rollupBuilder.
  // Join-graph classification (realFacts / joinedTables / measurePrimaryTable)
  // lives in utils/sqlBuilder/joinGraph.js — pure functions of the model shape.
  const realFacts = computeRealFacts(allJoins);
  const joinedTables = computeJoinedTables(allJoins);
  // Connected components of the join graph + the grouping dimensions' tables:
  // lets emitMeasureSelects spot a measure whose table is unrelated to every
  // grouping dim and route it to a scalar-subquery total instead of a cross join.
  const components = computeConnectedComponents(allJoins);
  const dimTables = new Set(selectedDimensions.flatMap((d) => dimensionTables(d, fieldsWithTable)));
  const dimOnlyMeasureInfos = [];

  // Field list used by every "which tables does this inlined expression touch?"
  // scan below. Depends only on the model shape, so build it once instead of
  // rebuilding the spread+filter inside each custom/filtered-measure branch.
  const allFieldsForLookup = fieldsWithTable;

  // Emit the SELECT entry for each measure (dim-only / override / intersection /
  // custom / count / plain agg). Mutates the shared accumulators; returns an
  // error descriptor for a bad custom expression so we emit a single 400.
  const measureErr = emitMeasureSelects({
    selectedMeasures, realFacts, joinedTables, rlsApplies,
    allDimensions, allFieldsForLookup, dbType, columnTypes,
    selectParts, tablesUsed, dimOnlyMeasureInfos, overrideMeasureInfos, groupByParts,
    inlineMeasureRefs, buildRuleClause,
    components, dimTables, selectedDimensions, lastDateOf, allJoins,
  });
  if (measureErr) return res.status(400).json(measureErr);

  // Apply per-widget MEASURE filters as HAVING clauses, now that aggregation
  // expressions are known. Custom-expression measures route through the same
  // SELECT-path pipeline (inlineMeasureRefs → preWrapIntervalRefs →
  // applyNumericCast) so HAVING / top_n / bottom_n operate on EXACTLY the
  // same SQL expression the visual renders.
  //
  // X-grain HAVING (line/column charts with a legend): when the client
  // sends `havingGrainDims` (the X-axis dims only, post-drill), measure
  // filters are routed into `xGrainHavingParts` / `xGrainTopN` instead.
  // The post-loop block downstream wraps these in an IN-subquery that
  // aggregates at the X grain — so "Top 10 countries by revenue" keeps
  // ALL years of each top country, instead of trimming to top 10
  // (country, year) cells. The drill case works naturally because
  // `havingGrainDims` reflects the currently-displayed level only.
  let topNOverride = null; // { aggExpr, n, direction: 'DESC' | 'ASC' }
  const xGrainHavingParts = [];
  let xGrainTopN = null; // { aggExpr, n, direction }
  const useXGrainHaving = Array.isArray(havingGrainDims)
    && havingGrainDims.length > 0
    && Array.isArray(dimensionNames)
    && havingGrainDims.length < dimensionNames.length;
  for (const f of measureFiltersDeferred) {
    const measDef = allMeasures.find((mm) => mm.name === f.field);
    if (!measDef) continue;
    let aggExpr; // set below — used as ORDER BY / HAVING expression
    if (measDef.aggregation === 'custom') {
      if (!measDef.expression) continue;
      let inlined;
      try {
        inlined = inlineMeasureRefs(measDef.expression);
      } catch {
        continue;
      }
      inlined = preWrapIntervalRefs(inlined, columnTypes, dbType);
      // The measure's OWN rules, exactly as the SELECT applies them. Without
      // this the ORDER BY of a Top N ranked by the unfiltered expression while
      // the column displayed the filtered one — a measure defined as "the same
      // count, restricted to lost calls" was ranked on ALL calls, and the
      // widget silently showed the wrong five rows.
      const ownRules = Array.isArray(measDef.filterRules) && !measDef.overrideFilters
        ? measDef.filterRules.map(buildRuleClause).filter(Boolean)
        : [];
      if (ownRules.length > 0) {
        const whenSql = ownRules.join(' AND ');
        inlined = transformAggregates(
          inlined,
          ['SUM', 'AVG', 'MIN', 'MAX', 'COUNT'],
          (fn, arg) => `${fn}(CASE WHEN ${whenSql} THEN ${arg} END)`,
        );
      }
      aggExpr = `(${applyNumericCast(inlined, dbType)})`;
      // Pull tables referenced by the inlined expression into the JOIN
      // graph — same rule as the SELECT path. Without this, a HAVING that
      // references a table not otherwise selected would emit SQL with an
      // unresolved alias.
      for (const t of expressionTables(inlined, allFieldsForLookup)) tablesUsed.add(t);
    } else {
      // The HAVING must aggregate with the SAME function the visual uses.
      // The SELECT path applies the per-widget aggregation override
      // (measureAggOverrides) when building selectedMeasures, so a measure
      // shown as AVG on the widget must be filtered as AVG too — not the
      // measure's base aggregation (which would emit SUM here while the
      // SELECT emits AVG, comparing the filter against the wrong number).
      const effAggH = (measureAggOverrides && measureAggOverrides[f.field]
        && measDef.aggregation !== 'custom')
        ? measureAggOverrides[f.field]
        : measDef.aggregation;
      // Same numeric-cast logic as the SELECT path so HAVING references the
      // exact same expression.
      const rawColH = (measDef.table && measDef.column)
        ? quoteCol(measDef.table, measDef.column, dbType)
        : null;
      const ovTypeH = getOverrideType(measDef.table, measDef.column, columnTypes);
      const colExprH = rawColH && (ovTypeH === 'integer' || ovTypeH === 'decimal' || ovTypeH === 'number')
        ? castToNumber(rawColH, dbType, ovTypeH, measDef.dataType)
        : rawColH;
      // Mirror the SELECT path: COUNT becomes COUNT(table.column) when a
      // column is bound on the measure (non-'*' sentinel), otherwise the
      // classic COUNT(*). HAVING must use the same expression the visual
      // displays, so this matches the COUNT branch in the SELECT loop above.
      // The measure's own rules, same as the SELECT applies them — a measure
      // that means "this count, restricted to X" must be RANKED on X too.
      const ownRulesH = Array.isArray(measDef.filterRules) && !measDef.overrideFilters
        ? measDef.filterRules.map(buildRuleClause).filter(Boolean)
        : [];
      // A stock ranked on its last date, as it is shown.
      const lastDateH = lastDateOf(measDef);
      if (lastDateH) ownRulesH.push(lastDateH);
      const whenH = ownRulesH.length > 0 ? ownRulesH.join(' AND ') : null;
      const wrapH = (inner) => (whenH ? `CASE WHEN ${whenH} THEN ${inner} END` : inner);
      const baseAggExpr = effAggH === 'count'
        ? ((measDef.table && measDef.column && measDef.column !== '*')
            ? `COUNT(${wrapH(quoteCol(measDef.table, measDef.column, dbType))})`
            : `COUNT(${whenH ? wrapH('1') : '*'})`)
        : (colExprH
            ? aggregateSql(effAggH, wrapH(colExprH))
            : null);
      if (!baseAggExpr) continue;
      // Mirror the SELECT path: `interval` aggregates need EXTRACT(EPOCH …)
      // so HAVING comparisons are against a number rather than an interval.
      // PG + DuckDB share the syntax; BigQuery falls back to the row post-
      // processor (and HAVING on intervals there is rare anyway).
      const isIntervalH = String(measDef.dataType || '').toLowerCase() === 'interval'
        || ovTypeH === 'interval';
      const supportsExtractEpochH = capabilities(dbType).extractEpoch;
      aggExpr = (isIntervalH && supportsExtractEpochH && effAggH !== 'count')
        ? `EXTRACT(EPOCH FROM ${baseAggExpr})`
        : baseAggExpr;
      if (measDef.table) tablesUsed.add(measDef.table);
    }

    // Top N / Bottom N — without legend, override ORDER BY + LIMIT
    // directly. With legend (useXGrainHaving), bucket into xGrainTopN so
    // the post-loop IN-subquery wraps it.
    if (f.op === 'top_n' || f.op === 'bottom_n') {
      const n = parseInt(f.value, 10);
      if (!Number.isFinite(n) || n <= 0) continue;
      if (useXGrainHaving) {
        if (!xGrainTopN) {
          xGrainTopN = { aggExpr, n, direction: f.op === 'top_n' ? 'DESC' : 'ASC' };
        }
      } else if (!topNOverride) {
        topNOverride = { aggExpr, n, direction: f.op === 'top_n' ? 'DESC' : 'ASC', measureName: f.field };
      }
      continue;
    }

    // Comparator (>, <, =, between, is_null, …) — route to x-grain bucket
    // when legend is present, otherwise emit as a regular HAVING.
    const clause = buildScalarClause(aggExpr, f.op, f.value, f.values, false, undefined, undefined, dbType);
    if (!clause) continue;
    if (useXGrainHaving) xGrainHavingParts.push(clause);
    else havingParts.push(clause);
  }

  // RLS WHERE injection: must be added after all dim/measure tables are registered
  // (so the JOIN graph picks up the RLS table) but before building the FROM clause.
  if (rlsApplies) {
    // Safety: every table queried must be reachable from the RLS table via joins.
    // Otherwise the SQL would fall back to a cross-join and the unreachable table's
    // rows would all leak through, multiplied by the count of allowed RLS rows.
    const reachable = tablesReachableFrom(rls.table, allJoins);
    const unreachable = Array.from(tablesUsed).filter((t) => !reachable.has(t));
    if (unreachable.length > 0) {
      // Deny everything rather than risk leaking rows from an unconstrained table.
      tablesUsed.add(rls.table);
      whereParts.push({ field: null, sql: '1 = 0' });
    } else {
      tablesUsed.add(rls.table);
      if (!allowedRlsKeys || allowedRlsKeys.length === 0) {
        // No matching rule for this user → deny everything.
        whereParts.push({ field: null, sql: '1 = 0' });
      } else {
        const escaped = allowedRlsKeys.map((v) => quoteLiteral(v, dbType)).join(', ');
        whereParts.push({ field: null, sql: `${castToString(quoteCol(rls.table, rls.primaryKey, dbType), dbType)} IN (${escaped})` });
      }
    }
  }

  // ── Multi-fact fan-out fix ────────────────────────────────────────────
  // When a visual combines measures from ≥2 different fact tables, joining
  // the raw facts to a shared dimension fans out rows (each f1 row × each
  // matching f2 row) and inflates the SUMs. The rollup cache already avoids
  // this — one pre-aggregated subquery per fact, then FULL JOIN USING the
  // grain (see rollupPlanner.js `subFor`). Mirror that on the live path:
  // aggregate each fact independently at the requested grain, then FULL JOIN
  // the per-fact results on the dimension aliases (CROSS JOIN for a grainless
  // scorecard). A measure's own rules and a custom expression are computed
  // inside its fact's subquery; a filter on a dimension a fact cannot reach
  // is left out of that fact's subquery, as the rollup planner does. Anything
  // else exotic (HLL/override measures, a measure spanning two facts, x-grain
  // HAVING, measure HAVING/TopN, RLS, distinct, a grouping dimension not
  // conformed to every fact) falls back to the single-query path below — and
  // so does a measure read on its last date, whose subquery repeats the FROM.
  const multiFactBody = lastDates.length || lastValue.reachesLastValue(selectedMeasures.map((m) => m.name), allMeasures)
    || reachesPerPeriod(selectedMeasures.map((m) => m.name), allMeasures) ? null : buildMultiFactBody({
    selectedMeasures, selectedDimensions, realFacts, whereParts,
    allDimensions, allJoins, dbType, columnTypes,
    rlsApplies, distinct, topNOverride, havingParts,
    measureFiltersDeferred, havingGrainDims, dimOnlyMeasureInfos,
    allMeasures, allFieldsForLookup, tablesOfDimension: (d) => dimensionTables(d, fieldsWithTable),
    inlineMeasureRefs, buildRuleClause,
  });

  // Build FROM + JOINs (greedy join-graph traversal + snowflake bridging) in
  // utils/sqlBuilder/fromClause.js. It reports back the filter-only tables it
  // had to drop (no join path) so we can strip their now-meaningless WHERE
  // clauses here — the one side effect kept in the handler.
  const { fromClause, droppedTables, crossJoined } = buildFromClause({
    tablesUsed, allJoins, selectedDimensions, selectedMeasures, dbType,
  });
  // Required tables with no join path would be comma-cross-joined (Cartesian
  // product → inflated/repeated measures). Common after a multi-sheet file
  // import: grouping by dimensions from two unrelated tables. Fail clearly
  // rather than return wrong numbers.
  if (crossJoined && crossJoined.size > 0) {
    const names = [...crossJoined].map((t) => `"${t}"`).join(', ');
    return res.status(400).json({
      error: `These fields come from unrelated tables (${names}) with no join between them. Add a join in the model, or build the widget from fields of a single table.`,
    });
  }
  if (droppedTables.size > 0) {
    // Strip dim WHERE clauses on the dropped tables. Never drop untagged
    // clauses (field === null): those are RLS / security and unreachable RLS
    // is already handled by deny-all above.
    for (let i = whereParts.length - 1; i >= 0; i--) {
      const w = whereParts[i];
      if (!w.field) continue;
      const dd = allDimensions.find((d) => d.name === w.field);
      if (dd && droppedTables.has(dd.table)) whereParts.splice(i, 1);
    }
    if (process.env.QUERY_TIMING === '1') {
      console.log(`[${__qid}] dropped unjoinable filter table(s): ${Array.from(droppedTables).join(', ')} (no join path to the query — filter would be a Cartesian no-op)`);
    }
  }

  // buildOverrideSubquery (inner scalar subquery for an override-filtered
  // measure) lives in utils/sqlBuilder/overrideSubquery.js. buildRuleClause is
  // passed through because it's a handler closure (mutates the join-graph table
  // set on the pre-FROM paths); here that write is dead but the clause SQL must
  // stay identical.
  const overrideSubqueryDeps = { whereParts, fromClause, buildRuleClause, dbType, columnTypes };
  // The last date's subquery reads the query as it stands now: same FROM,
  // same WHERE (slicers and RLS), before the X-grain test below joins it.
  const lastDateQuery = { fromClause, where: whereParts.map((w) => w.sql), periods: lastValue.periodGroups(selectedDimensions, groupByParts) };

  // Fill in dim-only measure placeholders. Each becomes a scalar subquery
  // that runs against the measure's primary dim table alone, with only
  // the visual's WHERE clauses whose field lives on that SAME table.
  // RLS / untagged clauses are dropped here too — the dim-only subquery
  // is a scope-restricted lookup; security still applies via the outer
  // query's WHERE for the rest of the SELECT. (If the dim itself is
  // RLS-controlled, the model should mark it RLS via a different
  // mechanism; we don't have one today and counts on a public dim are
  // fine.)
  // Grouped by fields it joins to, the measure is read per group instead
  // (sqlBuilder/dimMeasure.js): a join of the main query only.
  let dimMeasureJoins = '';
  // Whether a dimension table's measure reads the whole table (dimMeasure.js
  // `direct`): every filter of the query on its own fields or on a period,
  // none of them a security clause.
  const directRead = (table) => {
    if (rlsApplies) return null;
    const own = [];
    for (const w of whereParts) {
      const d = w.field && allDimensions.find((dd) => dd.name === w.field);
      if (!d) return null;
      if (d.table === table) own.push(w.sql);
      else if (!isPeriodDim(d)) return null;
    }
    return { whereSql: own.join(' AND ') };
  };
  for (const info of dimOnlyMeasureInfos) {
    const { m, index, primaryTable, label } = info;
    const perGroup = info.distinctRows && groupedDimMeasure({
      m, primaryTable, n: index, label, allJoins, tablesUsed, selectedDimensions, selectedMeasures,
      whereSql: whereParts.map((w) => w.sql).join(' AND '), dbType, columnTypes, allDimensions, direct: directRead(primaryTable),
    });
    if (perGroup) {
      dimMeasureJoins += perGroup.join;
      selectParts[index] = perGroup.select;
      continue;
    }
    // The table's total ignores the RLS clause: never for a secured reader
    // (measureSelect only routes one here when distinct rows can be read).
    if (rlsApplies) {
      selectParts[index] = `NULL AS ${quoteAlias(label, dbType)}`;
      continue;
    }
    const sameTableWhere = whereParts
      .filter((w) => {
        if (!w.field) return false;
        const d = allDimensions.find((dd) => dd.name === w.field);
        return d && d.table === primaryTable;
      })
      .map((w) => w.sql);
    let innerAgg;
    if (m.aggregation === 'custom' && m.expression) {
      let inlined;
      try {
        inlined = inlineMeasureRefs(m.expression);
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
      inlined = preWrapIntervalRefs(inlined, columnTypes, dbType);
      innerAgg = applyNumericCast(inlined, dbType);
    } else if (m.aggregation === 'count' || (m.column === '*' && !m.table)) {
      innerAgg = 'COUNT(*)';
    } else if (m.table && m.column) {
      innerAgg = buildMeasureAggExpr(m, { dbType, columnTypes });
    } else {
      innerAgg = 'NULL';
    }
    let subSql = `SELECT ${innerAgg} FROM ${quoteTable(primaryTable, dbType)}`;
    if (sameTableWhere.length > 0) {
      subSql += ` WHERE ${sameTableWhere.join(' AND ')}`;
    }
    selectParts[index] = `(${subSql}) AS ${quoteAlias(label, dbType)}`;
  }

  // Fill in override-mode filtered measure placeholders. Each becomes a
  // scalar subquery that re-runs the same FROM/JOIN graph, drops the
  // visual's WHERE clauses on the override fields, and applies the
  // measure's own filterRules. This runs AFTER fromClause/whereParts are
  // finalised so the subquery has the same join graph as the outer query.
  for (const info of overrideMeasureInfos) {
    const { m, index, label, inlinedExpression } = info;
    const subSql = buildOverrideSubquery(m, inlinedExpression, overrideSubqueryDeps);
    selectParts[index] = `(${subSql}) AS ${quoteAlias(label, dbType)}`;
  }

  // Resolve `__OVERRIDE_REF_<i>__` placeholders left by the inliner when a
  // custom expression referenced an override-mode filtered measure. Each
  // becomes an inline scalar subquery — same shape as the standalone
  // override-mode placeholder. Runs AFTER the overrideMeasureInfos patch-up
  // because those output strings can themselves contain these markers (when
  // an override-mode top-level measure has a custom expression that refs
  // another override-mode filtered measure).
  if (overrideRefInfos.length > 0) {
    for (let i = 0; i < overrideRefInfos.length; i++) {
      const { target } = overrideRefInfos[i];
      const inlinedExpr = target.expression ? inlineMeasureRefs(target.expression) : null;
      const subSql = buildOverrideSubquery(target, inlinedExpr, overrideSubqueryDeps);
      const placeholder = `__OVERRIDE_REF_${i}__`;
      const replacement = `(${subSql})`;
      for (let j = 0; j < selectParts.length; j++) {
        if (typeof selectParts[j] === 'string' && selectParts[j].includes(placeholder)) {
          selectParts[j] = selectParts[j].split(placeholder).join(replacement);
        }
      }
    }
  }

  // X-grain HAVING — build the IN-subquery now that fromClause + whereParts
  // are finalised (RLS injected, JOIN graph closed). The subquery shape:
  //   SELECT <x dims> FROM <same FROM> WHERE <same WHERE>
  //   GROUP BY <x dims> HAVING <x-grain havings>
  //   [ORDER BY <x-grain topN expr> <dir> [NULLS LAST] LIMIT <n>]
  // and we push `<x dim cols> IN (<subSql>)` onto whereParts so the outer
  // query keeps the (X × legend) grain but only for X values that passed
  // the X-grain test. We capture whereParts BEFORE pushing the IN clause
  // so the subquery sees the unmodified WHERE — no self-referential loop.
  // Single-dim case uses `col IN (subSelect)`; multi-dim uses row-value
  // `(col1, col2) IN (subSelect)`, which works on PG / MySQL / DuckDB /
  // BigQuery; MSSQL doesn't support it and would fall through to a no-op
  // unless we ever expand to EXISTS. For now the typical case (one
  // active X axis, possibly drilled) hits the single-dim branch.
  if (useXGrainHaving && (xGrainHavingParts.length > 0 || xGrainTopN)) {
    const grainDimDefs = havingGrainDims
      .map((n) => allDimensions.find((d) => d.name === n))
      .filter((d) => d && (d.expression || (d.table && d.column)));
    if (grainDimDefs.length === havingGrainDims.length && grainDimDefs.length > 0) {
      for (const d of grainDimDefs) registerDimTables(d);
      const dimColExprs = grainDimDefs.map((d) => buildDimensionExpr(d, dbType, columnTypes));
      const capturedWhere = whereParts.length > 0
        ? ` WHERE ${whereParts.map((w) => w.sql).join(' AND ')}`
        : '';
      const subSelect = dimColExprs.join(', ');
      const subGroupBy = dimColExprs.join(', ');
      const subHaving = xGrainHavingParts.length > 0
        ? ` HAVING ${xGrainHavingParts.join(' AND ')}`
        : '';
      const subOrderLimit = xGrainTopN ? buildTopNOrderLimit(xGrainTopN, dbType) : '';
      const subSql = `SELECT ${subSelect} FROM ${fromClause}${capturedWhere} GROUP BY ${subGroupBy}${subHaving}${subOrderLimit}`;
      const inLhs = dimColExprs.length === 1 ? dimColExprs[0] : `(${dimColExprs.join(', ')})`;
      whereParts.push({ field: null, sql: `${inLhs} IN (${subSql})` });
    }
  }

  __mark('SQL parts assembled (selectParts, whereParts, joins, etc.)');
  // A Top N or a measure comparison on a query that shows no measure still
  // needs the aggregate: GROUP BY gives it, DISTINCT cannot ORDER BY it.
  const groupedWithoutMeasures = selectedDimensions.length > 0 && selectedMeasures.length === 0 && (!!topNOverride || havingParts.length > 0);
  const useDistinct = !sample && !groupedWithoutMeasures && (distinct || (selectedDimensions.length > 0 && selectedMeasures.length === 0));
  // Dim-only short-circuit. When EVERY selected measure was emitted as a
  // dim-only scalar subquery AND there are no grain dims to GROUP BY, the
  // outer FROM/JOIN/WHERE is just CPU waste: it forces a cartesian over
  // whatever bridge fact the join graph picked first to connect the
  // filter-only dim tables — and that "first fact" choice is arbitrary
  // (BFS adjacency order), so two equivalent visuals could route through
  // different facts. The subqueries are independent constants either way,
  // so drop the outer query entirely and emit a bare `SELECT (subq),...`
  // — no FROM, no WHERE, no GROUP BY. Returns one row, the scalars.
  const allMeasuresDimOnly = selectedMeasures.length > 0
    && dimOnlyMeasureInfos.length === selectedMeasures.length;
  const dimOnlyShortCircuit = allMeasuresDimOnly && selectedDimensions.length === 0;
  // The dimension-table measures expressions referenced (`__DIM_REF_n__`):
  // read per group, their joins on the main query; spliced in below.
  const dimRefValues = dimRefInfos.map(({ target }, i) => {
    const r = groupedDimMeasure({
      m: target, primaryTable: target.table, n: `r${i}`, label: target.label || target.name, allJoins, tablesUsed, selectedDimensions, selectedMeasures,
      whereSql: whereParts.map((w) => w.sql).join(' AND '), dbType, columnTypes, allDimensions, direct: directRead(target.table),
    });
    if (!r) return 'NULL';
    dimMeasureJoins += r.join;
    return r.value;
  });
  // A computed measure made only of dimension-table measures (patients
  // included / the centres' inclusion target) leaves the main query no table
  // to read: its parts are scalar subqueries, so is the whole ("FROM
  // undefined" on CARDIO-PREV's progress).
  const scalarOnly = dimOnlyShortCircuit || (!multiFactBody && tablesUsed.size === 0 && selectedDimensions.length === 0 && dimRefInfos.length > 0);
  let sql;
  if (scalarOnly) {
    // Scalar subqueries only: no table of its own to read. Oracle still wants
    // one named (DUAL); the others accept the bare SELECT.
    const scalarFrom = capabilities(dbType).scalarFrom;
    sql = `SELECT ${selectParts.join(', ')}${scalarFrom ? ` FROM ${scalarFrom}` : ''}`;
  } else if (multiFactBody) {
    // Per-fact aggregate-then-join body (no outer WHERE/GROUP BY/HAVING —
    // each per-fact subquery already carries them). ORDER BY / LIMIT below.
    sql = multiFactBody.sql;
  } else {
    sql = `SELECT ${useDistinct ? 'DISTINCT ' : ''}${selectParts.join(', ')} FROM ${fromClause}${dimMeasureJoins}`;
    if (whereParts.length > 0) {
      sql += ` WHERE ${whereParts.map((w) => w.sql).join(' AND ')}`;
    }
    if (groupByParts.length > 0 && (selectedMeasures.length > 0 || groupedWithoutMeasures)) {
      sql += ` GROUP BY ${groupByParts.join(', ')}`;
    }
    if (havingParts.length > 0 && (selectedMeasures.length > 0 || groupedWithoutMeasures)) {
      sql += ` HAVING ${havingParts.join(' AND ')}`;
    }
  }

  const MAX_ROWS = 1000000;
  // Rollup-builder fetches may run uncapped (no LIMIT clause at all): a
  // truncated build re-aggregates into silently wrong totals, so the builder
  // must see every grain row. Tracked here so maxReached below reflects the
  // cap actually applied to THIS query, not the runtime MAX_ROWS clamp.
  let builderUncapped = false;
  let builderCapLimit = MAX_ROWS;
  // Top/Bottom N filter (set above) replaces both the default ORDER BY (which
  // is by the first dimension for stability) and the configured LIMIT.
  if (sample) {
    // TOP for the dialect whose OFFSET…FETCH would demand an ORDER BY.
    if (capabilities(dbType).pagination === 'fetch') sql = sql.replace(/^SELECT /, 'SELECT TOP 1 ');
    else sql += ' LIMIT 1';
  } else if (topNOverride) {
    // Top/Bottom N replaces both the default ORDER BY and the configured LIMIT
    // with a dialect-aware ORDER BY <aggExpr> <dir> [NULLS handling] + limit.
    // The drill-across body exposes the measure by its alias: it ranks on that.
    sql += buildTopNOrderLimit(multiFactBody && multiFactBody.rankAlias ? { ...topNOverride, aggExpr: multiFactBody.rankAlias } : topNOverride, dbType);
  } else {
    // Stable ordering across refetches. Every group-by dimension has to be in
    // the ORDER BY, not just the first: two rows sharing the first dimension
    // are otherwise free to come back in either order, and they do — the plan,
    // the parallel workers and the cache state all change it between two runs
    // of the identical query. A grouped bar chart derives its legend order from
    // the row order, so the series silently swapped places on any refetch.
    if (multiFactBody) {
      // Outer query exposes dim aliases (not the dim exprs), so order by alias.
      // A grainless scorecard has no alias to name — it still needs an ORDER BY,
      // because SQL Server's OFFSET…FETCH below is a syntax error without one.
      sql += multiFactBody.orderByAliases ? ` ORDER BY ${multiFactBody.orderByAliases}` : ' ORDER BY 1';
    } else if (groupByParts.length > 0) {
      sql += ` ORDER BY ${groupByParts.join(', ')}`;
    } else if (selectParts.length > 0 && !scalarOnly) {
      // A FROM-less select of scalar subqueries is one row: nothing to order,
      // and BigQuery refuses an ORDER BY there.
      sql += ` ORDER BY 1`;
    }
    // offset/limit arrive straight from the request body, and this route is
    // reachable unauthenticated via public reports — coerce to bounded ints
    // before interpolation (a raw `offset` is otherwise an injection vector).
    // Exception: a rollup-builder request (internal, signed token) with
    // limit ≤ 0 runs UNCAPPED — no LIMIT clause. ROLLUP_MAX_ROWS>0 sends a
    // positive limit instead, honoured even above MAX_ROWS (still an int).
    const parsedLimit = parseInt(limit, 10) || 0;
    if (isRollupBuilderRequest && parsedLimit <= 0) {
      builderUncapped = true;
    } else if (scalarOnly) {
      // One row by construction — and SQL Server's OFFSET…FETCH would need
      // the ORDER BY skipped above.
      builderCapLimit = 1;
    } else {
      const safeLimit = isRollupBuilderRequest
        ? Math.max(1, parsedLimit)
        : Math.min(Math.max(1, parsedLimit || 1000), MAX_ROWS);
      builderCapLimit = safeLimit;
      const safeOffset = Math.max(0, parseInt(offset, 10) || 0);
      if (capabilities(dbType).pagination === 'fetch') {
        sql += ` OFFSET ${safeOffset} ROWS FETCH NEXT ${safeLimit} ROWS ONLY`;
      } else {
        sql += ` LIMIT ${safeLimit}`;
        if (safeOffset > 0) {
          sql += ` OFFSET ${safeOffset}`;
        }
      }
    }
  }

  // Splice the sealed SQL of referenced shifted measures back in. A sealed
  // fragment may itself hold a placeholder (a shift referencing another),
  // hence the loop; the guard only bounds a malformed nesting.
  for (let guard = 0; periodRefs.length && /__PERIOD_REF_\d+__/.test(sql) && guard < 20; guard++) {
    sql = sql.replace(/__PERIOD_REF_(\d+)__/g, (_, i) => periodRefs[Number(i)] || 'NULL');
  }
  sql = lastValue.spliceLastDates(sql, lastDates, lastDateQuery);
  sql = sql.replace(/__DIM_REF_(\d+)__/g, (_, i) => dimRefValues[Number(i)] || 'NULL');
  // People's expressions (model and report measures, calculated dimensions)
  // reference fields as "table"."column" whatever the engine: in the engine's
  // own quotes from here (BigQuery, MySQL, MSSQL), so the SQL shown (sqlOnly),
  // the cache key and the SQL that runs are the same text.
  sql = requoteQualifiedRefs(sql, dbType);

  // sqlOnly mode — return the assembled SQL without executing. Useful for
  // inspecting a slow / hanging query from the editor without waiting for
  // the server to actually run it.
  if (sqlOnly) {
    // The atom columns are in that SQL; the mapping is what makes them readable.
    req._usage.skip = true;
    return res.json({ sql, rows: [], rowCount: 0, sqlOnly: true, totalComponents: totalComponentsOut });
  }

  // Opt-in: dump the exact SQL the rollup builder runs against the source
  // DB (off by default — set ROLLUP_SQL_LOG=1). Pairs with the
  // `queryMs=` timing line so a slow build can be traced to its query.
  if (isRollupBuilderRequest && process.env.ROLLUP_SQL_LOG === '1') {
    console.log(`[rollup] build-sql dims=[${(dimensionNames || []).join(',')}] :: ${sql}`);
  }

  // Opt-in: dump the exact SQL of LIVE (non-builder) queries — set
  // QUERY_SQL_LOG=1. Tagged with dims/measures/distinct so a slicer's
  // distinct-values query (meas=0 distinct=true) is greppable in the
  // Docker logs without hunting the browser Network tab.
  if (!isRollupBuilderRequest && process.env.QUERY_SQL_LOG === '1') {
    console.log(
      `[query-sql] report=${reportId || '∅'} ` +
      `dims=[${(dimensionNames || []).join(',')}] ` +
      `meas=${(measureNames || []).length} distinct=${!!distinct} ` +
      `wf=${Array.isArray(widgetFilters) ? widgetFilters.length : 0} :: ${sql}`
    );
  }

  // Cache key includes the user-RLS context so a viewer with restricted
  // row access never reads a cached payload built for an unrestricted
  // owner. RLS bypass (owner / admin) gets a stable marker so admins
  // share a cache pool too.
  const rlsContextForCache = {
    bypass: isOwner ? 'owner' : (isAdmin ? 'admin' : null),
    allowed: allowedRlsKeys,
  };
  const cacheOpts = {
    datasourceId: datasource.id,
    datasourceIds: sourceIdsOf(model),
    modelId: model.id,
    sql,
    rlsContext: rlsContextForCache,
    // Cloud only: tags the cache entry to an org so queryCache can enforce a
    // per-org RAM quota (setOrgQuotaResolver). null in OSS → no org index, no
    // quota — same behaviour as before. Mirrors the rollup planner calls above.
    orgId: req.organizationId || null,
  };
  // Cloud may disable the result cache per workspace (TTL override of 0). OSS:
  // no hook → the global TTL applies, cache stays on.
  const reqCacheTtlMs = typeof cloudHooks.resolveCacheTtlMs === 'function' ? cloudHooks.resolveCacheTtlMs(req) : null;
  const cacheDisabledForRequest = reqCacheTtlMs != null && reqCacheTtlMs <= 0;
  if (!bypassCache && !req._slicerDistinctBypassQueryCache && !cacheDisabledForRequest) {
    // The rollup planner was already checked at the top of the handler —
    // a hit returned early before SQL build. Reaching here means rollup
    // miss; fall through to the SQL-keyed queryCache, then the DB.
    // `_slicerDistinctBypassQueryCache` set when a slicer-distinct
    // request rollup-MISSed: we want fresh live values, not a stale
    // queryCache entry from before the most recent cache rebuild.
    const cached = queryCache.get(cacheOpts);
    __mark(`queryCache.get ${cached ? 'HIT' : 'MISS'}`);
    if (cached) {
      req._usage = { served: 'cache', rows: cached.rows.length, detail: req._preAggMissReason || null };
      return res.json({
        rows: cached.rows,
        rowCount: cached.rows.length,
        maxReached: cached.rows.length >= MAX_ROWS,
        sql,
        // Safe to reuse: the atom columns are part of the SQL, which is the
        // cache key — an entry built without them can't be served here.
        totalComponents: totalComponentsOut,
        _cache: {
          hit: true,
          builtAt: cached.builtAt,
          // Surface the preAgg miss reason here too — explains why we
          // landed on the SQL-keyed cache instead of the broader preAgg
          // path (which would survive filter changes).
          preAggReason: req._preAggMissReason || undefined,
          preAggDetails: req._preAggMissDetails || undefined,
        },
        _rls: {
          configured: !!(rls && rls.enabled),
          applies: !!rlsApplies,
          bypass: rlsContextForCache.bypass,
          table: rls?.table || null,
          primaryKey: rls?.primaryKey || null,
          ruleCount: rls?.rules ? Object.keys(rls.rules).length : 0,
          userEmail: req.isAuthenticated() ? req.user.email : null,
          allowedKeys: allowedRlsKeys,
        },
      });
    }
  }

  let conn;
  let registeredQueryId = null;
  try {
    __mark('DB phase start (createConnection + execute)');
    conn = connectionForModel(model, datasource);
    // When the client supplies a queryId AND the connector exposes a
    // cancellable variant, register the cancel callback so a sibling
    // /cancel-query call can abort the in-flight DB query. Otherwise fall
    // back to the legacy non-cancellable path.
    //
    // Rollup-builder requests run a full unfiltered aggregation over the
    // source fact table (one grain per call) to materialise a rollup —
    // that can be far slower than a runtime drill. The user-facing
    // default is fine for runtime queries but too tight for the build
    // pass; bump to 10 min for builder requests.
    const baseTimeoutMs = resolveQueryTimeoutMs(req);
    const timeoutMs = isRollupBuilderRequest ? Math.max(baseTimeoutMs, 10 * 60 * 1000) : baseTimeoutMs;
    let rawRows;
    const startedAt = Date.now();
    if (typeof conn.queryCancellable === 'function') {
      // Always go through queryCancellable now — it's the only path that
      // enforces the timeout. If the client provided a queryId we also
      // register the cancel callback so /cancel-query can abort it.
      const { promise, cancel } = conn.queryCancellable(sql, { timeoutMs });
      if (queryId) {
        registeredQueryId = String(queryId);
        const userId = req.isAuthenticated() ? req.user.id : null;
        inFlightQueries.set(registeredQueryId, { cancel, userId });
      }
      try {
        rawRows = await promise;
      } finally {
        if (registeredQueryId) {
          inFlightQueries.delete(registeredQueryId);
          registeredQueryId = null;
        }
      }
    } else {
      rawRows = await conn.query(sql);
    }
    // BigQuery names a result column with letters, digits and underscores
    // only, so the aliases were spelled that way (quoteAlias). The client keys
    // rows on the labels: put them back before anything reads the rows.
    rawRows = restoreAliases(rawRows, [
      ...selectedDimensions.map((d) => d.label || d.name),
      ...selectedMeasures.map((m) => m.label || m.name),
      ...selectedMeasures.filter((m) => m.aggregation === 'custom').map((m) => sortValueAlias(m.label || m.name)),
    ], dbType);
    // Same shape whatever the driver returned — and whatever the rollup cache
    // returns for the same widget (see utils/rowNormalize.js).
    const rows = normalizeRows(rawRows, {
      dimensionKeys: new Set(selectedDimensions.map((d) => d.label || d.name)),
      coerceNumbers: !isRollupBuilderRequest,
    });
    // The rank measure the drill-across carried for its ORDER BY is not a column of the visual.
    if (multiFactBody && multiFactBody.rankAlias === quoteAlias('__rank', dbType)) for (const r of rows) delete r.__rank;
    // Store in cache so the next identical request hits warm. We skip
    // empty / very-large payloads in stats but still cache them — an
    // empty result is still a meaningful answer to the user.
    // Rollup-builder requests pull a full unfiltered aggregation that
    // lands in the rollup table anyway; don't also bloat the in-RAM
    // queryCache with that one-off payload.
    if (!isRollupBuilderRequest && !cacheDisabledForRequest) {
      queryCache.set(cacheOpts, {
        rows,
        builtAt: new Date().toISOString(),
        queryDurationMs: Date.now() - startedAt,
      });
    }
    __mark(`DB done (${rows.length} rows, queryMs=${Date.now() - startedAt})`);
    if (isRollupBuilderRequest) req._usage.skip = true;
    else req._usage = { served: 'live', rows: rows.length, detail: req._preAggMissReason || null };
    res.json({
      rows,
      rowCount: rows.length,
      // For a builder fetch, maxReached means "the applied cap truncated the
      // result" (never true when uncapped) — the builder fails that item's
      // build on it rather than materialise a partial rollup.
      maxReached: isRollupBuilderRequest
        ? (!builderUncapped && rows.length >= builderCapLimit)
        : rows.length >= MAX_ROWS,
      sql,
      totalComponents: totalComponentsOut,
      _cache: {
        hit: false,
        // Same preAgg reason as the queryCache branch — DB hits are the
        // most useful case to diagnose because it means BOTH caches missed.
        preAggReason: req._preAggMissReason || undefined,
        preAggDetails: req._preAggMissDetails || undefined,
      },
      _rls: {
        configured: !!(rls && rls.enabled),
        applies: !!rlsApplies,
        bypass: isOwner ? 'owner' : isAdmin ? 'admin' : null,
        table: rls?.table || null,
        primaryKey: rls?.primaryKey || null,
        ruleCount: rls?.rules ? Object.keys(rls.rules).length : 0,
        userEmail: req.isAuthenticated() ? req.user.email : null,
        allowedKeys: allowedRlsKeys,
      },
    });
  } catch (err) {
    req._usage = { served: err && err.code === 'TIMEOUT' ? 'timeout' : 'error', rows: null, detail: err && err.message };
    if (err && err.code === 'TIMEOUT') {
      return res.status(504).json({
        error: err.message,
        code: 'TIMEOUT',
        timeoutMs: err.timeoutMs,
        sql,
      });
    }
    res.status(500).json({ error: err.message, sql });
  } finally {
    conn?.close();
  }
});
router.post('/:id/query', queryHandler);

module.exports = router;
module.exports.cloudHooks = cloudHooks;
// The same compiler, reused by the public API (routes/v1.js POST /models/:id/query).
module.exports.queryHandler = queryHandler;
