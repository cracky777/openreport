const path = require('path');
const { Pool, Client } = require('pg');
const mysql = require('mysql2/promise');
const { decrypt } = require('./secretCrypto');
const { quoteLiteral } = require('./sqlDialect');
const { withSqlTablesConnector } = require('./sqlTables');

// Process-wide DuckDB cache. One open file lock per path — concurrent
// callers share the same resolved Database instance, and concurrent
// FIRST-time callers share the in-flight open promise so the file is
// only opened once even under burst load.
// Module-local (not globalThis) so the cache is testable — require()
// caching already gives module-singleton semantics. The graceful-shutdown
// path in `server/index.js` walks them via `closeAllDuckDB()`.
const _duckdbInstances = new Map();
const _duckdbPromises = new Map();

// Where a DuckDB-backed datasource is allowed to live. `db_name` is a filesystem
// path, and nothing stopped it from naming another user's cube — or any path the
// process can write. The import pipeline is the only thing that should ever pick
// this path, and it always picks one here.
// Under the data directory the metadata DB uses (OPENREPORT_DATA_DIR): the
// test suites point it at a throwaway dir, and each run used to leave its
// imported files in the real server/data/duckdb instead.
const DUCKDB_DIR = path.resolve(process.env.OPENREPORT_DATA_DIR || path.join(__dirname, '..', 'data'), 'duckdb');

// Windows paths ignore case: a file written by a script started from "c:\…"
// is the same file as the server's "C:\…", and was refused as outside.
const sameCase = process.platform === 'win32' ? (p) => p.toLowerCase() : (p) => p;
const MANAGED = sameCase(DUCKDB_DIR);

function isManagedDuckDBPath(dbName) {
  return sameCase(path.resolve(dbName)).startsWith(MANAGED + path.sep);
}

function assertDuckDBPath(dbName) {
  if (!dbName) return ':memory:';
  const resolved = path.resolve(dbName);
  const folded = sameCase(resolved);
  const inside = folded === MANAGED || folded.startsWith(MANAGED + path.sep);
  if (!inside) throw new Error('DuckDB datasource path is outside the managed directory');
  return resolved;
}

// Close and forget ONE DuckDB file. Used when a datasource stops pointing at a
// path (every import writes a new one): the old instance would otherwise hold
// the handle until process exit.
async function closeDuckDBFile(dbPath) {
  const resolved = path.resolve(dbPath);
  const db = _duckdbInstances.get(resolved);
  _duckdbInstances.delete(resolved);
  _duckdbPromises.delete(resolved);
  if (db) { try { await db.close(); } catch { /* already gone */ } }
  // The models' instances holding the file go with it.
  for (const [key, entry] of _combined) {
    if (!entry.paths.includes(resolved)) continue;
    _combined.delete(key);
    try { await (await entry.promise).close(); } catch { /* never opened, or already gone */ }
  }
}

// The instance serving a DuckDB datasource, opened on first use.
// - Read-only: imports write new files in a child process (utils/fileImport.js),
//   and a read-only file can be opened by several instances at once.
// - External access off, for good: the user query path (POST
//   /datasources/:id/query) only reads tables already materialised in the file,
//   never the server FS — read_text/read_csv/read_parquet/glob in a SELECT fail.
function servedDuckDB(dbName) {
  const dbPath = assertDuckDBPath(dbName);
  if (_duckdbInstances.has(dbPath)) return Promise.resolve(_duckdbInstances.get(dbPath));
  if (!_duckdbPromises.has(dbPath)) {
    const duckdb = require('duckdb-async');
    // ':memory:' names no file — and DuckDB crashes the process (segfault)
    // when asked for an in-memory database in read-only mode.
    const opened = dbPath === ':memory:' ? duckdb.Database.create(dbPath) : duckdb.Database.create(dbPath, duckdb.OPEN_READONLY);
    const p = opened.then(async (db) => {
      try { await db.run('SET enable_external_access=false'); } catch (err) { await db.close(); throw err; }
      _duckdbInstances.set(dbPath, db);
      _duckdbPromises.delete(dbPath);
      return db;
    }).catch((err) => {
      _duckdbPromises.delete(dbPath);
      throw err;
    });
    _duckdbPromises.set(dbPath, p);
  }
  return _duckdbPromises.get(dbPath);
}

// A model reading several sources: an in-memory instance attaching each file
// — an imported one, or the copy of a database (utils/sourceCopies.js) — read-only — which DuckDB allows next to the sources' own instances
// — under an internal name, and one view per table: the model's own source's
// tables under their names, a linked source's as `alias__table`. One
// identifier per table, so a sheet called Feuil1 in two files never makes an
// ambiguous reference (imported names never hold "__": fileImport.js folds
// underscores). Locked down like any served instance. Keyed by every file it
// holds: a refreshed source is a new file, hence a new instance —
// closeDuckDBFile retires the old one.
const _combined = new Map(); // key → { paths, promise }

function combinedDuckDB(parts) {
  // An imported file shows its main schema only (fileShape.js keeps a table as
  // imported in `raw`, out of the models' sight); a database's copy shows them all.
  const files = parts.map((p) => ({ prefix: p.prefix || '', file: assertDuckDBPath(p.file), allSchemas: !!p.allSchemas }));
  const key = JSON.stringify(files.map((f) => [f.prefix, f.file, f.allSchemas]));
  if (!_combined.has(key)) {
    const duckdb = require('duckdb-async');
    const q = (ident) => `"${String(ident).replace(/"/g, '""')}"`;
    const promise = duckdb.Database.create(':memory:').then(async (db) => {
      try {
        for (const [i, { prefix, file, allSchemas }] of files.entries()) {
          // Aliases are made identifiers (utils/modelSources.js); checked again
          // here, where they become part of view names.
          if (prefix && !/^[a-z][a-z0-9_]*__$/.test(prefix)) throw new Error(`Invalid source alias: ${prefix}`);
          const catalog = `__src${i}`;
          await db.run(`ATTACH '${file.split(path.sep).join('/').replace(/'/g, "''")}' AS ${catalog} (READ_ONLY)`);
          const tables = await db.all(`SELECT schema_name, table_name FROM duckdb_tables() WHERE database_name = '${catalog}'${allSchemas ? '' : " AND schema_name = 'main'"}`);
          for (const { schema_name: s, table_name: t } of tables) {
            // A table of the main schema is `prefix + table`; one of another
            // schema (a database's copy: utils/sourceCopies.js) is
            // `prefix + schema`.`table`, which is how the model names it.
            if (s === 'main') {
              await db.run(`CREATE VIEW main.${q(prefix + t)} AS SELECT * FROM ${catalog}.${q(s)}.${q(t)}`);
            } else {
              await db.run(`CREATE SCHEMA IF NOT EXISTS ${q(prefix + s)}`);
              await db.run(`CREATE VIEW ${q(prefix + s)}.${q(t)} AS SELECT * FROM ${catalog}.${q(s)}.${q(t)}`);
            }
          }
        }
        await db.run('SET enable_external_access=false');
      } catch (err) {
        await db.close();
        throw err;
      }
      return db;
    });
    promise.catch(() => _combined.delete(key));
    _combined.set(key, { paths: files.map((f) => f.file), promise });
  }
  return _combined.get(key).promise;
}

// The connector of a model combining sources: `getParts` resolves the files
// ([{ prefix, file }]) when a query first needs them — a database's copy may
// have to be made first.
function createModelConnection(getParts) {
  return duckDbConnector(async () => combinedDuckDB(await getParts()), { allSchemas: true });
}

async function closeAllDuckDB(log = () => {}) {
  for (const [path, db] of _duckdbInstances.entries()) {
    try { await db.close(); log(`closed ${path}`); }
    catch (err) { log(`failed to close ${path}: ${err.message}`); }
  }
  _duckdbInstances.clear();
  _duckdbPromises.clear();
  for (const [key, entry] of _combined) {
    try { await (await entry.promise).close(); log(`closed model instance ${key}`); } catch { /* never opened */ }
  }
  _combined.clear();
}

// How long a Snowflake login may take before OpenReport gives up. The SDK
// itself retries an account that does not answer for five minutes, silently.
const SNOWFLAKE_LOGIN_MS = 30000;

// What people paste as the account: the whole URL from Snowsight, or the
// host. The SDK wants the identifier alone (myorg-myaccount, or a locator
// with its region: xy12345.eu-west-1.aws).
function snowflakeAccount(value) {
  return String(value || '').trim()
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/[/?#].*$/, '')
    .replace(/\.snowflakecomputing\.com$/i, '');
}

// A Snowflake error in words that say what to check. The SDK answers an
// unknown account with "Request to Snowflake failed." and an HTTP 404.
function snowflakeError(err) {
  const status = err?.response?.status;
  const timedOut = err?.code === 'SNOWFLAKE_TIMEOUT' || err?.name === 'TimeoutError'
    || /ResourceRequest timed out/i.test(err?.message || '');
  let message = null;
  if (timedOut) {
    message = `Snowflake did not answer within ${SNOWFLAKE_LOGIN_MS / 1000}s. Check the account identifier `
      + '(myorg-myaccount, or a locator with its region such as xy12345.eu-west-1.aws), that the server can reach '
      + '*.snowflakecomputing.com, and that no multi-factor approval is waiting on your phone.';
  } else if (status === 404 || status === 403) {
    message = 'Snowflake does not know this account identifier. Use myorg-myaccount (Snowsight › Admin › Accounts), '
      + 'or a locator with its region and cloud, such as xy12345.eu-west-1.aws.';
  } else if (/^Request to Snowflake failed/i.test(err?.message || '') && status) {
    message = `Snowflake refused the request (HTTP ${status}).`;
  }
  if (!message) return err instanceof Error ? err : new Error(String(err?.message || err));
  const e = new Error(message);
  e.code = timedOut ? 'TIMEOUT' : err?.code;
  return e;
}

// How long opening a Databricks session may take. Its driver retries a host
// that does not answer for minutes, silently. Opening a session does not wait
// for the warehouse to start: a statement does, and has no such limit.
const DATABRICKS_SESSION_MS = 30000;

// What people paste as the server hostname: often the workspace URL. The
// driver wants the host alone, and builds https://https//… from a URL.
function databricksHost(value) {
  return String(value || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '');
}

// The HTTP path from the warehouse's Connection details, with its leading
// slash whether or not it was copied.
function databricksPath(value) {
  const p = String(value || '').trim();
  return p && !p.startsWith('/') ? `/${p}` : p;
}

// A promise that rejects with `makeError()` once `ms` pass.
function withDeadline(promise, ms, makeError) {
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(makeError()), ms); });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

// Wrap a `{ promise, cancel }` pair with a timeout safety net so we always
// abort the underlying query when the deadline passes — even if the
// dialect's native timeout doesn't fire (DuckDB has none, BigQuery's
// jobTimeoutMs is best-effort, etc.). When the timeout trips we set
// `timedOut` *before* invoking cancel, so the post-throw branch can
// distinguish a timeout from a user-initiated cancel and surface a
// `TIMEOUT` error code that the UI uses for its warning banner.
function withTimeout({ promise, cancel }, timeoutMs) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return { promise, cancel };
  let timedOut = false;
  let timer = null;
  const wrapped = (async () => {
    timer = setTimeout(() => {
      timedOut = true;
      try { cancel(); } catch { /* best-effort */ }
    }, timeoutMs);
    try {
      return await promise;
    } catch (err) {
      if (timedOut) {
        const e = new Error(`Query timed out after ${Math.round(timeoutMs / 1000)}s`);
        e.code = 'TIMEOUT';
        e.timeoutMs = timeoutMs;
        throw e;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  })();
  return { promise: wrapped, cancel };
}

// Declared foreign keys as [{ table, column, refTable, refColumn }], table names
// spelled as getTables spells them (`name(schema, table)`). Rows carry one
// column pair each, tagged with their constraint; a composite key relates rows
// on several columns at once, which one join cannot say, so it is left out.
function singleColumnKeys(rows, name) {
  const byConstraint = new Map();
  for (const r of rows) {
    const k = `${r.cs || r.s}.${r.t}.${r.cn}`;
    if (!byConstraint.has(k)) byConstraint.set(k, []);
    byConstraint.get(k).push(r);
  }
  const out = [];
  for (const group of byConstraint.values()) {
    if (group.length !== 1) continue;
    const r = group[0];
    out.push({ table: name(r.s, r.t), column: r.c, refTable: name(r.rs, r.rt), refColumn: r.rc });
  }
  return out;
}

// The standard catalog (PostgreSQL, SQL Server): a referencing column and the
// column of the key it points at, matched by position.
const INFORMATION_SCHEMA_FKS = `
  SELECT kcu.constraint_schema AS cs, kcu.constraint_name AS cn,
    kcu.table_schema AS s, kcu.table_name AS t, kcu.column_name AS c,
    rk.table_schema AS rs, rk.table_name AS rt, rk.column_name AS rc
  FROM information_schema.referential_constraints rc
  JOIN information_schema.key_column_usage kcu
    ON kcu.constraint_schema = rc.constraint_schema AND kcu.constraint_name = rc.constraint_name
  JOIN information_schema.key_column_usage rk
    ON rk.constraint_schema = rc.unique_constraint_schema AND rk.constraint_name = rc.unique_constraint_name
    AND rk.ordinal_position = kcu.position_in_unique_constraint
`;

function buildConnector(datasource) {
  const { db_type, host, port, db_name, db_user, extra_config } = datasource;
  // Credentials are encrypted at rest — decrypt here, at the single point of use.
  // decrypt() passes plaintext through, so /test (unsaved, plaintext) still works.
  const db_password = decrypt(datasource.db_password);
  const extra = extra_config ? (typeof extra_config === 'string' ? JSON.parse(extra_config) : extra_config) : {};
  if (extra.credentials) extra.credentials = decrypt(extra.credentials);

  // ─── PostgreSQL / Azure PostgreSQL / Amazon Redshift ───
  // Redshift speaks the PostgreSQL wire protocol, so `pg` drives it unchanged.
  // Only three things differ: the default port, the extra system schemas its
  // catalog exposes, and the SQL dialect (handled in utils/sqlBuilder).
  if (db_type === 'postgres' || db_type === 'azure_postgres' || db_type === 'redshift') {
    const pgConfig = {
      host,
      port: port || (db_type === 'redshift' ? 5439 : 5432),
      database: db_name,
      user: db_user,
      password: db_password,
      // Bumped from 5 → 20 so a multi-widget refresh doesn't starve the
      // pool. Each visual takes one slot for the duration of its query;
      // five was tight as soon as a report had >5 widgets fetching at once.
      max: 20,
      connectionTimeoutMillis: 10_000,
      // Verify the server certificate by default; opt out per-datasource
      // (extra_config.allowSelfSignedCert) for on-prem servers with a
      // self-signed / internal-CA cert.
      // extra_config.disableSsl: a server without TLS (a local or internal
      // PostgreSQL) refuses an encrypted connection outright. Never on Azure.
      ssl: db_type === 'azure_postgres'
        ? { rejectUnauthorized: true }
        : (extra.disableSsl && db_type === 'postgres' ? false : { rejectUnauthorized: !extra.allowSelfSignedCert }),
    };
    const pool = new Pool(pgConfig);
    // Prevent unhandled errors on idle clients (e.g. ECONNRESET) from crashing the Node process
    pool.on('error', (err) => {
      console.error('[pg pool error]', err.message);
    });
    // Cancellable variant — acquires its own client so we know the backend
    // PID and can fire a separate `pg_cancel_backend` against it. Without
    // this the SQL keeps running server-side after a client abort and the
    // DB connection stays busy until the query finishes naturally.
    const queryCancellable = (sqlText, opts = {}) => {
      const timeoutMs = Number(opts.timeoutMs) || 0;
      let client = null;
      let canceled = false;
      // Resolves as soon as the client is acquired, so cancel() can wait for
      // the backend PID without busy-polling.
      let markClientReady;
      const clientReady = new Promise((res) => { markClientReady = res; });
      const promise = (async () => {
        client = await pool.connect();
        markClientReady();
        try {
          if (canceled) throw new Error('Query canceled');
          // Native PG enforcement is best-effort: some hosted/restricted
          // PG accounts (Azure PG read-only roles, RDS Proxy with
          // statement-rewrite filtering, etc.) refuse `SET statement_timeout`
          // and would propagate that error and 500 the visual. We swallow
          // it — the withTimeout wrapper still enforces the deadline by
          // firing pg_cancel_backend.
          if (timeoutMs > 0) {
            try { await client.query(`SET statement_timeout = ${Math.round(timeoutMs)}`); }
            catch (e) { console.warn('[pg statement_timeout]', e.message); }
          }
          const result = await client.query(sqlText);
          return result.rows;
        } finally {
          try { client.release(canceled ? new Error('canceled') : undefined); }
          catch { /* already released */ }
        }
      })();
      const cancel = async () => {
        if (canceled) return;
        canceled = true;
        // Bounded wait for the client to be acquired (else we have no PID to cancel).
        await Promise.race([clientReady, new Promise((r) => setTimeout(r, 500))]);
        const pid = client?.processID;
        if (!pid) return;
        // Use a one-shot pg.Client (NOT the shared pool) so a refresh
        // burst that fires N cancels at once doesn't eat N slots out
        // of the main query pool and starve incoming visual queries.
        const cancelClient = new Client(pgConfig);
        try {
          await cancelClient.connect();
          await cancelClient.query('SELECT pg_cancel_backend($1)', [pid]);
        } catch (e) {
          console.warn('[pg cancel]', e.message);
        } finally {
          try { await cancelClient.end(); } catch { /* already closed */ }
        }
      };
      return withTimeout({ promise, cancel }, timeoutMs);
    };
    return {
      query: async (sql) => { const result = await pool.query(sql); return result.rows; },
      queryCancellable,
      // executeDDL bypasses the SELECT-only gate enforced at the HTTP layer
      // (routes/datasources.js). Reserved for in-process callers — currently
      // the rollup builder, which materialises pre-aggregated tables inside
      // the source DB when the datasource opts into storage_mode = 'source'.
      executeDDL: async (sql) => { await pool.query(sql); },
      testConnection: async () => { const client = await pool.connect(); client.release(); return true; },
      getTables: async () => {
        // Redshift's catalog carries two system schemas PostgreSQL doesn't have;
        // listed here rather than in the shared NOT IN so a real PG database with
        // a user schema called `catalog_history` still shows it. Spectrum
        // external tables live in svv_external_tables, not information_schema,
        // so they are not listed.
        const hidden = db_type === 'redshift'
          ? ['pg_catalog', 'information_schema', 'pg_internal', 'catalog_history']
          : ['pg_catalog', 'information_schema'];
        const placeholders = hidden.map((_, i) => `$${i + 1}`).join(', ');
        const result = await pool.query(`
          SELECT table_schema, table_name FROM information_schema.tables
          WHERE table_schema NOT IN (${placeholders}) AND table_type = 'BASE TABLE'
          ORDER BY table_schema, table_name
        `, hidden);
        return result.rows.map((r) => r.table_schema === 'public' ? r.table_name : `${r.table_schema}.${r.table_name}`);
      },
      getColumns: async (tableName) => {
        const parts = tableName.split('.');
        const schema = parts.length > 1 ? parts[0] : 'public';
        const table = parts.length > 1 ? parts[1] : parts[0];
        const result = await pool.query(`
          SELECT column_name, data_type, is_nullable FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position
        `, [schema, table]);
        return result.rows;
      },
      getForeignKeys: async () => {
        const result = await pool.query(INFORMATION_SCHEMA_FKS);
        return singleColumnKeys(result.rows, (sc, t) => (sc === 'public' ? t : `${sc}.${t}`));
      },
      close: () => pool.end(),
    };
  }

  // ─── MySQL ───
  if (db_type === 'mysql') {
    const mysqlConfig = {
      host, port: port || 3306, database: db_name, user: db_user, password: db_password,
      waitForConnections: true, connectionLimit: 20,
      // Verify the server certificate by default; opt out per-datasource
      // (extra_config.allowSelfSignedCert) for self-signed / internal-CA certs.
      // extra_config.disableSsl: for a server without TLS, as MariaDB ships.
      ...(extra.disableSsl ? {} : { ssl: { rejectUnauthorized: !extra.allowSelfSignedCert } }),
      connectTimeout: 10_000,
    };
    let pool;
    const getPool = () => {
      if (!pool) pool = mysql.createPool(mysqlConfig);
      return pool;
    };
    // Cancellable variant — uses KILL QUERY <threadId> on a sibling
    // connection to abort the in-flight query without taking down the pool.
    const queryCancellable = (sqlText, opts = {}) => {
      const timeoutMs = Number(opts.timeoutMs) || 0;
      let conn = null;
      let canceled = false;
      const promise = (async () => {
        conn = await getPool().getConnection();
        try {
          if (canceled) throw new Error('Query canceled');
          // MySQL 5.7.8+ — kills SELECT statements that exceed the limit.
          // Older servers ignore the SESSION variable silently, so we
          // still rely on the withTimeout safety net for portability.
          if (timeoutMs > 0) {
            try { await conn.query(`SET SESSION MAX_EXECUTION_TIME = ${Math.round(timeoutMs)}`); }
            catch { /* unsupported on old MySQL — fall back to withTimeout */ }
          }
          const [rows] = await conn.query(sqlText);
          return rows;
        } finally {
          try { conn.release(); } catch { /* destroyed */ }
        }
      })();
      const cancel = async () => {
        if (canceled || !conn) return;
        canceled = true;
        const threadId = conn.threadId;
        if (!threadId) return;
        // Same rationale as the PG branch — use a one-shot connection
        // (NOT the shared pool) so a burst of cancels doesn't starve
        // the pool of slots reserved for live visual queries.
        let killConn;
        try {
          killConn = await mysql.createConnection(mysqlConfig);
          await killConn.query(`KILL QUERY ${threadId}`);
        } catch (e) {
          console.warn('[mysql cancel]', e.message);
        } finally {
          try { if (killConn) await killConn.end(); } catch { /* already closed */ }
        }
      };
      return withTimeout({ promise, cancel }, timeoutMs);
    };
    return {
      query: async (sql) => { const [rows] = await getPool().query(sql); return rows; },
      queryCancellable,
      executeDDL: async (sql) => { await getPool().query(sql); },
      testConnection: async () => { const conn = await getPool().getConnection(); conn.release(); return true; },
      getTables: async () => { const [rows] = await getPool().query('SHOW TABLES'); return rows.map((r) => Object.values(r)[0]); },
      getColumns: async (tableName) => {
        // MySQL 8 names information_schema columns in capitals: alias them
        // so every row carries column_name, data_type and is_nullable.
        const [rows] = await getPool().query(`
          SELECT COLUMN_NAME AS column_name, DATA_TYPE AS data_type, IS_NULLABLE AS is_nullable
          FROM information_schema.columns
          WHERE table_schema = ? AND table_name = ? ORDER BY ordinal_position
        `, [db_name, tableName]);
        return rows;
      },
      getForeignKeys: async () => {
        const [rows] = await getPool().query(`
          SELECT constraint_name AS cn, table_name AS t, column_name AS c,
            referenced_table_name AS rt, referenced_column_name AS rc
          FROM information_schema.key_column_usage
          WHERE table_schema = ? AND referenced_table_schema = ? AND referenced_table_name IS NOT NULL
        `, [db_name, db_name]);
        return singleColumnKeys(rows, (_sc, t) => t);
      },
      close: () => pool?.end(),
    };
  }

  // ─── Azure SQL Database (MS SQL) ───
  if (db_type === 'azure_sql' || db_type === 'mssql') {
    const sql = require('mssql');
    // mssql defaults requestTimeout to 15s — way too short for analytical
    // workloads. Allow tuning via env so a slow report doesn't get killed
    // mid-flight, and bump the floor to 10 minutes by default.
    const requestTimeoutMs = parseInt(process.env.MSSQL_REQUEST_TIMEOUT_MS || '600000', 10);
    const connectionTimeoutMs = parseInt(process.env.MSSQL_CONNECTION_TIMEOUT_MS || '15000', 10);
    // An on-prem named instance (SERVER\SQLEXPRESS) listens on a port the SQL
    // Browser hands out at connect time, so there is none to configure — and
    // passing one alongside instanceName makes tedious skip the lookup and dial
    // the wrong port. Azure SQL never has named instances.
    const instanceName = String(extra.instanceName || '').trim();
    const config = {
      server: host,
      ...(instanceName ? {} : { port: port || 1433 }),
      database: db_name,
      user: db_user,
      password: db_password,
      options: {
        // Always encrypt. An on-prem SQL Server ships a self-signed certificate,
        // which is why the trust opt-out exists — but waiving the certificate
        // check is not the same as sending credentials in clear, and only the
        // former is on offer.
        encrypt: true,
        // Same opt-out as pg/mysql, same key. Hardcoded to true, no SQL Server
        // certificate was ever verified: credentials and results travelled to
        // whoever answered, unauthenticated.
        trustServerCertificate: !!extra.allowSelfSignedCert,
        ...(instanceName ? { instanceName } : {}),
      },
      connectionTimeout: connectionTimeoutMs,
      requestTimeout: requestTimeoutMs,
      pool: { max: 5 },
    };
    let poolPromise;
    const getPool = () => { if (!poolPromise) poolPromise = sql.connect(config); return poolPromise; };
    // Cancellable variant — mssql Request has a built-in .cancel() that
    // sends an attention token; the in-flight query unwinds with an
    // ECANCEL error which we translate to a clean "Query canceled".
    const queryCancellable = (sqlText, opts = {}) => {
      const timeoutMs = Number(opts.timeoutMs) || 0;
      let request = null;
      let canceled = false;
      const promise = (async () => {
        const pool = await getPool();
        request = pool.request();
        // Per-request override of the connection-level requestTimeout.
        // Setting 0 means "no driver-level timeout" — fine because
        // withTimeout below still cancels on the configured deadline.
        if (timeoutMs > 0) request.timeout = Math.round(timeoutMs);
        if (canceled) throw new Error('Query canceled');
        const result = await request.query(sqlText);
        return result.recordset;
      })();
      const cancel = () => {
        if (canceled) return;
        canceled = true;
        try { request?.cancel(); } catch (e) {
          console.warn('[mssql cancel]', e.message);
        }
      };
      return withTimeout({ promise, cancel }, timeoutMs);
    };
    return {
      query: async (q) => { const pool = await getPool(); const result = await pool.request().query(q); return result.recordset; },
      queryCancellable,
      executeDDL: async (q) => { const pool = await getPool(); await pool.request().query(q); },
      testConnection: async () => { await getPool(); return true; },
      getTables: async () => {
        const pool = await getPool();
        const result = await pool.request().query(`
          SELECT TABLE_SCHEMA, TABLE_NAME FROM INFORMATION_SCHEMA.TABLES
          WHERE TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_SCHEMA, TABLE_NAME
        `);
        return result.recordset.map((r) => r.TABLE_SCHEMA === 'dbo' ? r.TABLE_NAME : `${r.TABLE_SCHEMA}.${r.TABLE_NAME}`);
      },
      getColumns: async (tableName) => {
        const pool = await getPool();
        const parts = tableName.split('.');
        const schema = parts.length > 1 ? parts[0] : 'dbo';
        const table = parts.length > 1 ? parts[1] : parts[0];
        const result = await pool.request()
          .input('schema', schema).input('table', table)
          .query(`SELECT COLUMN_NAME as column_name, DATA_TYPE as data_type, IS_NULLABLE as is_nullable
            FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @schema AND TABLE_NAME = @table ORDER BY ORDINAL_POSITION`);
        return result.recordset;
      },
      getForeignKeys: async () => {
        const pool = await getPool();
        const result = await pool.request().query(INFORMATION_SCHEMA_FKS);
        return singleColumnKeys(result.recordset, (sc, t) => (sc === 'dbo' ? t : `${sc}.${t}`));
      },
      close: async () => { if (poolPromise) { const p = await poolPromise; await p.close(); poolPromise = null; } },
    };
  }

  // ─── Google BigQuery ───
  if (db_type === 'bigquery') {
    const { BigQuery } = require('@google-cloud/bigquery');
    // extra_config should contain: projectId, keyFilename or credentials JSON
    const bqOptions = { projectId: extra.projectId || db_name };
    if (extra.keyFilename) bqOptions.keyFilename = extra.keyFilename;
    if (extra.credentials) bqOptions.credentials = typeof extra.credentials === 'string' ? JSON.parse(extra.credentials) : extra.credentials;
    const bigquery = new BigQuery(bqOptions);

    // The project that OWNS the data is not always the one that PAYS for the
    // job. Reading `bigquery-public-data.thelook_ecommerce` means running the
    // job in your own project against tables in Google's, and a single project
    // field cannot say that: pointing it at the public project makes BigQuery
    // try to create the job there, where nobody has the right to.
    //
    // So a dataset written `project.dataset` names its own project, and the
    // connection's Project ID keeps its real job: billing and quota. A plain
    // `dataset` still means "in my project", as before.
    const rawDataset = extra.dataset || db_name;
    const dot = String(rawDataset).indexOf('.');
    const dataProject = dot > 0 ? rawDataset.slice(0, dot) : bqOptions.projectId;
    const dataset = dot > 0 ? rawDataset.slice(dot + 1) : rawDataset;
    const datasetRef = () => bigquery.dataset(dataset, { projectId: dataProject });

    // Location is OPTIONAL, and defaulting it to 'US' was wrong: BigQuery
    // refuses a job whose region does not match the dataset's, and it says so
    // with "Not found: Dataset <project>:<name>" — which reads like a missing
    // dataset, not a misplaced query. Any dataset outside the US (a GA4 export
    // in the EU, say) was unreachable, while the connection test passed because
    // `SELECT 1` references no dataset and runs anywhere.
    //
    // Omitted, the API infers the location from the tables the query names.
    // Only pass it when the connection states one.
    //
    // `defaultDataset` is what makes the models portable. Every other backend
    // resolves a bare table name against a current database or schema;
    // BigQuery has no such notion at connection level and refuses the query
    // outright — "Table \"data_2\" must be qualified with a dataset". The
    // models store table names as the introspection returned them (bare, from
    // `dataset(...).getTables()`), so the dataset is stated here instead, once,
    // rather than glued onto every table in every FROM and JOIN. A name that
    // already carries its own `dataset.table` still wins over this default.
    const jobOptions = (opts) => {
      const o = { ...opts };
      if (extra.location) o.location = extra.location;
      if (dataset) o.defaultDataset = { datasetId: dataset, projectId: dataProject };
      return o;
    };

    // Cancellable variant — uses createQueryJob so we have a Job handle to
    // cancel via the BigQuery jobs.cancel API. Without this an aborted
    // request still bills the user for the full job.
    const queryCancellable = (q, opts = {}) => {
      const timeoutMs = Number(opts.timeoutMs) || 0;
      let job = null;
      let canceled = false;
      const promise = (async () => {
        const jobOpts = jobOptions({ query: q });
        if (timeoutMs > 0) jobOpts.jobTimeoutMs = String(Math.round(timeoutMs));
        const [createdJob] = await bigquery.createQueryJob(jobOpts);
        job = createdJob;
        if (canceled) { try { await job.cancel(); } catch {} throw new Error('Query canceled'); }
        const [rows] = await job.getQueryResults();
        return rows;
      })();
      const cancel = async () => {
        if (canceled) return;
        canceled = true;
        if (!job) return;
        try { await job.cancel(); }
        catch (e) { console.warn('[bigquery cancel]', e.message); }
      };
      return withTimeout({ promise, cancel }, timeoutMs);
    };
    return {
      query: async (q) => { const [rows] = await bigquery.query(jobOptions({ query: q })); return rows; },
      queryCancellable,
      // BigQuery `CREATE TABLE AS SELECT` is supported but slow and billed per
      // bytes-scanned. Source-mode rollups on BQ are intentionally allowed for
      // power users who accept the cost; the duckdb default avoids it.
      executeDDL: async (q) => { await bigquery.query(jobOptions({ query: q })); },
      testConnection: async () => { await bigquery.query({ query: 'SELECT 1' }); return true; },
      getTables: async () => {
        const [tables] = await datasetRef().getTables();
        return tables.map((t) => t.id);
      },
      getColumns: async (tableName) => {
        const [metadata] = await datasetRef().table(tableName).getMetadata();
        return (metadata.schema?.fields || []).map((f) => ({
          column_name: f.name,
          data_type: f.type.toLowerCase(),
          is_nullable: f.mode !== 'REQUIRED' ? 'YES' : 'NO',
        }));
      },
      // Constraints are table metadata: read on the tables asked for, never
      // through a (billed) query. Only keys into this same dataset count.
      getForeignKeys: async (tables) => {
        const out = [];
        for (const t of tables || []) {
          const [metadata] = await datasetRef().table(t).getMetadata();
          for (const fk of metadata.tableConstraints?.foreignKeys || []) {
            const ref = fk.referencedTable || {};
            if (ref.datasetId && ref.datasetId !== dataset) continue;
            if ((fk.columnReferences || []).length !== 1) continue;
            const [pair] = fk.columnReferences;
            out.push({ table: t, column: pair.referencingColumn, refTable: ref.tableId, refColumn: pair.referencedColumn });
          }
        }
        return out;
      },
      close: () => {},
    };
  }

  // ─── Oracle ───
  if (db_type === 'oracle') {
    const oracledb = require('oracledb');
    // Mode « thin » : plus besoin d'Instant Client installé sur la machine,
    // c'est ce qui rend ce connecteur livrable dans une image Docker ordinaire.
    // On ne bascule donc JAMAIS en mode épais.
    oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;

    // Un service Oracle se nomme host:port/service. Le nom de service n'est pas
    // le nom de la base : deux services peuvent servir la même, et c'est lui
    // que l'écouteur résout.
    const connectString = String(extra.connectString || '').trim()
      || `${host}:${port || 1521}/${db_name}`;
    const poolConfig = {
      user: db_user,
      password: db_password,
      connectString,
      poolMin: 0,
      poolMax: 10,
    };

    let poolPromise = null;
    const getPool = () => {
      if (!poolPromise) {
        poolPromise = oracledb.createPool(poolConfig)
          .catch((err) => { poolPromise = null; throw err; });
      }
      return poolPromise;
    };

    // `binds` reste un objet nommé : Oracle attend :nom, pas ?.
    // `autoCommit` : Oracle ne valide rien de lui-même, et une connexion rendue
    // au pool annule ce qu'elle n'a pas validé — les écritures d'executeDDL
    // disparaissaient ainsi sans erreur.
    const run = async (sqlText, binds = {}, onConnection, { autoCommit = false } = {}) => {
      const pool = await getPool();
      const conn = await pool.getConnection();
      if (onConnection) onConnection(conn);
      try {
        const res = await conn.execute(sqlText, binds, { autoCommit });
        return res.rows || [];
      } finally {
        try { await conn.close(); } catch { /* déjà rendue au pool */ }
      }
    };

    const queryCancellable = (sqlText, opts = {}) => {
      const timeoutMs = Number(opts.timeoutMs) || 0;
      let conn = null;
      let canceled = false;
      const promise = run(sqlText, {}, (c) => {
        conn = c;
        // callTimeout coupe l'appel côté client ; break() interrompt la requête
        // côté serveur. Les deux, parce que le premier rend la main sans que le
        // serveur cesse pour autant de travailler.
        if (timeoutMs > 0) { try { c.callTimeout = Math.round(timeoutMs); } catch { /* option absente */ } }
        if (canceled) { try { c.break(); } catch { /* déjà finie */ } }
      });
      const cancel = async () => {
        if (canceled) return;
        canceled = true;
        try { if (conn) await conn.break(); } catch (e) { console.warn('[oracle cancel]', e.message); }
      };
      return withTimeout({ promise, cancel }, timeoutMs);
    };

    // Oracle plie les noms non cités en MAJUSCULES, et son catalogue les stocke
    // ainsi. Le schéma par défaut est l'utilisateur de connexion, majuscules
    // comprises — d'où la normalisation avant toute comparaison.
    const defaultSchema = String(extra.schema || db_user || '').toUpperCase();
    return {
      query: (sqlText) => run(sqlText),
      queryCancellable,
      executeDDL: async (sqlText) => { await run(sqlText, {}, null, { autoCommit: true }); },
      testConnection: async () => { await run('SELECT 1 FROM dual'); return true; },
      getTables: async () => {
        // ALL_TABLES plutôt que USER_TABLES : un compte de lecture voit souvent
        // des tables d'un autre schéma, et USER_TABLES les masquerait toutes.
        const rows = await run(`
          SELECT owner AS "table_schema", table_name AS "table_name"
          FROM all_tables
          WHERE owner NOT IN ('SYS', 'SYSTEM', 'OUTLN', 'XDB', 'CTXSYS', 'MDSYS', 'ORDSYS', 'DBSNMP', 'APPQOSSYS', 'AUDSYS', 'WMSYS', 'OJVMSYS', 'GSMADMIN_INTERNAL', 'LBACSYS', 'DVSYS')
          ORDER BY owner, table_name
        `);
        return rows.map((r) => (r.table_schema === defaultSchema ? r.table_name : `${r.table_schema}.${r.table_name}`));
      },
      getColumns: async (tableName) => {
        const parts = String(tableName).split('.');
        // Le nom exact d'abord, tel que getTables le donne : une table créée
        // entre guillemets garde ses minuscules, et la mettre en majuscules la
        // rendait introuvable — aucune colonne. Puis en majuscules, comme
        // Oracle plie un nom saisi sans guillemets.
        const owner = parts.length > 1 ? parts[0] : defaultSchema;
        const table = parts.length > 1 ? parts[1] : parts[0];
        const columnsOf = (o, t) => run(`
          SELECT column_name AS "column_name", data_type AS "data_type", nullable AS "is_nullable"
          FROM all_tab_columns
          WHERE owner = :owner AND table_name = :tbl
          ORDER BY column_id
        `, { owner: o, tbl: t });
        const exact = await columnsOf(owner, table);
        if (exact.length || (owner === owner.toUpperCase() && table === table.toUpperCase())) return exact;
        return columnsOf(owner.toUpperCase(), table.toUpperCase());
      },
      close: async () => {
        if (!poolPromise) return;
        const held = poolPromise;
        poolPromise = null;
        try { const pool = await held; await pool.close(0); } catch { /* déjà fermé */ }
      },
    };
  }

  // ─── Databricks ───
  if (db_type === 'databricks') {
    const { DBSQLClient } = require('@databricks/sql');
    // Le chemin HTTP désigne l'entrepôt SQL (ou le cluster) : deux entrepôts du
    // même workspace ne diffèrent que par lui. Sans, la connexion s'ouvre sur
    // rien. Le jeton d'accès personnel tient lieu de mot de passe.
    const connectOptions = { host: databricksHost(host), path: databricksPath(extra.httpPath), token: db_password || '' };

    // Une session par requête serait payée d'un aller-retour à chaque visuel ;
    // une session partagée, ouverte à la demande et reconstruite si elle tombe.
    let sessionPromise = null;
    const getSession = () => {
      if (!sessionPromise) {
        sessionPromise = withDeadline((async () => {
          const client = new DBSQLClient();
          await client.connect(connectOptions);
          const session = await client.openSession({
            // Unity Catalog nomme en trois niveaux (catalogue.schéma.table).
            // Poser les deux premiers ici, c'est permettre au modèle de ne
            // nommer que la table, comme sur les autres moteurs.
            ...(extra.catalog ? { initialCatalog: extra.catalog } : {}),
            ...(extra.schema ? { initialSchema: extra.schema } : {}),
          });
          return { client, session };
        })(), DATABRICKS_SESSION_MS, () => new Error(
          `Databricks did not answer within ${DATABRICKS_SESSION_MS / 1000}s. Check the server hostname `
          + '(adb-1234567890123456.7.azuredatabricks.net, without https://) and that the server can reach it.',
        )).catch((err) => { sessionPromise = null; throw err; });
      }
      return sessionPromise;
    };

    // `runAsync` rend la main avant la fin : c'est ce qui laisse une prise pour
    // annuler. Sans lui, l'opération ne serait connue qu'une fois terminée.
    const runStatement = async (sqlText, onOperation) => {
      const { session } = await getSession();
      const op = await session.executeStatement(sqlText, { runAsync: true });
      if (onOperation) onOperation(op);
      try {
        return await op.fetchAll();
      } finally {
        try { await op.close(); } catch { /* déjà fermée par un cancel */ }
      }
    };

    const queryCancellable = (sqlText, opts = {}) => {
      const timeoutMs = Number(opts.timeoutMs) || 0;
      let op = null;
      let canceled = false;
      const promise = runStatement(sqlText, (o) => {
        op = o;
        if (canceled) { try { o.cancel(); } catch { /* déjà partie */ } }
      });
      const cancel = async () => {
        if (canceled) return;
        canceled = true;
        // Databricks n'expose pas de délai d'exécution par requête : le seul
        // levier est cette annulation, et le garde-fou JS qui la déclenche.
        try { if (op) await op.cancel(); } catch (e) { console.warn('[databricks cancel]', e.message); }
      };
      return withTimeout({ promise, cancel }, timeoutMs);
    };

    const defaultSchema = extra.schema || 'default';
    return {
      query: (sqlText) => runStatement(sqlText),
      queryCancellable,
      executeDDL: async (sqlText) => { await runStatement(sqlText); },
      testConnection: async () => { await runStatement('SELECT 1'); return true; },
      getTables: async () => {
        const rows = await runStatement(`
          SELECT table_schema, table_name FROM information_schema.tables
          WHERE table_schema <> 'information_schema'
          ORDER BY table_schema, table_name
        `);
        return rows.map((r) => (r.table_schema === defaultSchema ? r.table_name : `${r.table_schema}.${r.table_name}`));
      },
      getColumns: async (tableName) => {
        const parts = String(tableName).split('.');
        const schema = parts.length > 1 ? parts[0] : defaultSchema;
        const table = parts.length > 1 ? parts[1] : parts[0];
        // Le driver Thrift n'expose pas de liaison de paramètres sur laquelle on
        // puisse compter d'une version à l'autre ; l'échappement du dialecte est
        // la garantie qui reste, et c'est celle que le reste du code utilise.
        const rows = await runStatement(
          'SELECT column_name, full_data_type AS data_type, is_nullable'
          + ' FROM information_schema.columns'
          + ` WHERE table_schema = ${quoteLiteral(schema, 'databricks')}`
          + ` AND table_name = ${quoteLiteral(table, 'databricks')}`
          + ' ORDER BY ordinal_position',
        );
        return rows;
      },
      close: async () => {
        if (!sessionPromise) return;
        const held = sessionPromise;
        sessionPromise = null;
        try { const { client, session } = await held; await session.close(); await client.close(); }
        catch { /* déjà tombée */ }
      },
    };
  }

  // ─── ClickHouse ───
  if (db_type === 'clickhouse') {
    const { createClient } = require('@clickhouse/client');
    // ClickHouse écoute l'interface HTTP sur 8123 en clair et 8443 en TLS. Deux
    // ports pour un même serveur : le défaut suit donc la case, sinon activer
    // le TLS ferait taper au mauvais endroit sans autre symptôme qu'un timeout.
    const secure = !!extra.secure;
    const proto = secure ? 'https' : 'http';
    const resolvedPort = port || (secure ? 8443 : 8123);
    const client = createClient({
      url: `${proto}://${host}:${resolvedPort}`,
      username: db_user || 'default',
      password: db_password || '',
      database: db_name || 'default',
      application: 'OpenReport',
    });

    const rowsOf = async (sqlText, opts = {}) => {
      const rs = await client.query({ query: sqlText, format: 'JSONEachRow', ...opts });
      return rs.json();
    };

    const queryCancellable = (sqlText, opts = {}) => {
      const timeoutMs = Number(opts.timeoutMs) || 0;
      const controller = new AbortController();
      const promise = rowsOf(sqlText, {
        abort_signal: controller.signal,
        // Coupure côté serveur en plus de l'abandon côté client : sans elle,
        // abandonner la réponse HTTP laisse la requête finir sur le cluster.
        ...(timeoutMs > 0
          ? { clickhouse_settings: { max_execution_time: Math.max(1, Math.round(timeoutMs / 1000)) } }
          : {}),
      });
      return withTimeout({ promise, cancel: () => controller.abort() }, timeoutMs);
    };

    // La « base » de ClickHouse est ce que les autres moteurs appellent schéma :
    // une table de la base courante se nomme nue, les autres se qualifient.
    const defaultDb = db_name || 'default';
    return {
      query: (sqlText) => rowsOf(sqlText),
      queryCancellable,
      executeDDL: async (sqlText) => { await client.command({ query: sqlText }); },
      testConnection: async () => { await client.ping(); return true; },
      getTables: async () => {
        const rows = await rowsOf(`
          SELECT database, name FROM system.tables
          WHERE database NOT IN ('system', 'INFORMATION_SCHEMA', 'information_schema')
            AND NOT is_temporary
          ORDER BY database, name
        `);
        return rows.map((r) => (r.database === defaultDb ? r.name : `${r.database}.${r.name}`));
      },
      getColumns: async (tableName) => {
        const parts = String(tableName).split('.');
        const database = parts.length > 1 ? parts[0] : defaultDb;
        const table = parts.length > 1 ? parts[1] : parts[0];
        const rows = await rowsOf(
          'SELECT name AS column_name, type AS data_type FROM system.columns'
          + ' WHERE database = {db:String} AND table = {tbl:String} ORDER BY position',
          { query_params: { db: database, tbl: table } },
        );
        // ClickHouse n'a pas de colonne « nullable » : la nullabilité fait
        // partie du type, écrit Nullable(...).
        return rows.map((r) => ({ ...r, is_nullable: /^Nullable\(/.test(r.data_type) ? 'YES' : 'NO' }));
      },
      close: () => client.close(),
    };
  }

  // ─── Snowflake ───
  if (db_type === 'snowflake') {
    const snowflake = require('snowflake-sdk');
    // Le SDK journalise abondamment sur stdout via winston dès le premier
    // appel. Sans ça, une seule requête noie la sortie du serveur.
    try { snowflake.configure({ logLevel: 'OFF' }); } catch { /* SDK trop ancien */ }

    // Snowflake ne se joint pas par hôte/port : l'identifiant de compte porte
    // la région et le cloud. L'entrepôt (warehouse) est le calcul, distinct de
    // la base — sans lui, toute requête est refusée faute de ressource assignée.
    const connOptions = {
      account: snowflakeAccount(extra.account || host),
      username: db_user,
      password: db_password,
      database: db_name,
      application: 'OpenReport',
    };
    if (extra.warehouse) connOptions.warehouse = extra.warehouse;
    if (extra.schema) connOptions.schema = extra.schema;
    if (extra.role) connOptions.role = extra.role;

    // 10 plutôt que les 20 du pool PG : chez Snowflake la concurrence est
    // absorbée par l'entrepôt, pas par le nombre de sessions ouvertes.
    let pool;
    const getPool = () => {
      // acquireTimeoutMillis: an account that never answers would otherwise
      // keep a query waiting for the SDK's five minutes of login retries.
      if (!pool) pool = snowflake.createPool(connOptions, { max: 10, min: 0, acquireTimeoutMillis: SNOWFLAKE_LOGIN_MS });
      return pool;
    };
    // The pool turns a failed login into a bare message, and its own deadline
    // into "ResourceRequest timed out": say what happened instead.
    const usePool = (fn) => getPool().use(fn).catch((err) => { throw snowflakeError(err); });

    // `execute` rend le statement, seul objet porteur du cancel. On le remonte
    // à l'appelant pour que queryCancellable puisse l'annuler côté serveur.
    const exec = (conn, sqlText, { binds, onStatement } = {}) => new Promise((resolve, reject) => {
      const stmt = conn.execute({
        sqlText,
        ...(binds ? { binds } : {}),
        complete: (err, _s, rows) => (err ? reject(err) : resolve(rows || [])),
      });
      if (onStatement) onStatement(stmt);
    });

    const queryCancellable = (sqlText, opts = {}) => {
      const timeoutMs = Number(opts.timeoutMs) || 0;
      let stmt = null;
      let canceled = false;
      const promise = usePool(async (conn) => {
        if (canceled) throw new Error('Query canceled');
        // Best-effort, comme le SET statement_timeout de PG : un rôle restreint
        // peut refuser l'ALTER SESSION, et le garde-fou JS reste la vraie limite.
        if (timeoutMs > 0) {
          try { await exec(conn, `ALTER SESSION SET STATEMENT_TIMEOUT_IN_SECONDS = ${Math.max(1, Math.round(timeoutMs / 1000))}`); }
          catch (e) { console.warn('[snowflake statement_timeout]', e.message); }
        }
        return exec(conn, sqlText, { onStatement: (st) => { stmt = st; } });
      });
      const cancel = () => {
        if (canceled) return;
        canceled = true;
        try { if (stmt && typeof stmt.cancel === 'function') stmt.cancel(() => {}); }
        catch (e) { console.warn('[snowflake cancel]', e.message); }
      };
      return withTimeout({ promise, cancel }, timeoutMs);
    };

    // Snowflake plie les noms non cités en MAJUSCULES : sans alias cités en
    // minuscules, les lignes reviendraient en TABLE_NAME / DATA_TYPE et le
    // reste de l'application, qui lit `table_name`, ne verrait rien.
    const run = (sqlText, binds) => usePool((conn) => exec(conn, sqlText, { binds }));
    return {
      query: run,
      queryCancellable,
      executeDDL: async (sqlText) => { await run(sqlText); },
      // Its own connection rather than the pool's: the login error keeps its
      // HTTP status there, and the test gives up after SNOWFLAKE_LOGIN_MS.
      testConnection: async () => {
        const conn = snowflake.createConnection(connOptions);
        let timer;
        const deadline = new Promise((_, reject) => {
          timer = setTimeout(() => reject(snowflakeError({ code: 'SNOWFLAKE_TIMEOUT' })), SNOWFLAKE_LOGIN_MS);
        });
        try {
          await Promise.race([
            new Promise((resolve, reject) => conn.connect((err) => (err ? reject(snowflakeError(err)) : resolve()))),
            deadline,
          ]);
          await Promise.race([exec(conn, 'SELECT 1'), deadline]);
          return true;
        } finally {
          clearTimeout(timer);
          try { conn.destroy(() => {}); } catch { /* never connected */ }
        }
      },
      getTables: async () => {
        const rows = await run(`
          SELECT table_schema AS "table_schema", table_name AS "table_name"
          FROM information_schema.tables
          WHERE table_type = 'BASE TABLE' AND table_schema <> 'INFORMATION_SCHEMA'
          ORDER BY table_schema, table_name
        `);
        return rows.map((r) => (r.table_schema === 'PUBLIC' ? r.table_name : `${r.table_schema}.${r.table_name}`));
      },
      getColumns: async (tableName) => {
        const parts = String(tableName).split('.');
        const schema = parts.length > 1 ? parts[0] : 'PUBLIC';
        const table = parts.length > 1 ? parts[1] : parts[0];
        return run(`
          SELECT column_name AS "column_name", data_type AS "data_type", is_nullable AS "is_nullable"
          FROM information_schema.columns
          WHERE table_schema = ? AND table_name = ?
          ORDER BY ordinal_position
        `, [schema, table]);
      },
      getForeignKeys: async () => {
        const rows = await run('SHOW IMPORTED KEYS IN DATABASE');
        return singleColumnKeys(rows.map((r) => ({
          cn: r.fk_name, s: r.fk_schema_name, t: r.fk_table_name, c: r.fk_column_name,
          rs: r.pk_schema_name, rt: r.pk_table_name, rc: r.pk_column_name,
        })), (sc, t) => (sc === 'PUBLIC' ? t : `${sc}.${t}`));
      },
      close: async () => { if (pool) { await pool.drain(); await pool.clear(); pool = null; } },
    };
  }

  // ─── DuckDB ───
  if (db_type === 'duckdb') return duckDbConnector(() => servedDuckDB(db_name));

  throw new Error(`Unsupported database type: ${db_type}`);
}

// A connector over a DuckDB instance: a source's own (servedDuckDB) or a
// model's combining several files (combinedDuckDB). Either way its tables are
// the relations of its main schema, named with one identifier.
// `allSchemas`: list the tables of every schema as `schema.table` — a model's
// instance, where a database's copy keeps its schemas. A served file lists
// its main schema only.
function duckDbConnector(getDb, { allSchemas = false } = {}) {
  // Convert BigInt to Number and Date to ISO string in all results
  const convertValues = (rows) => rows.map((r) => {
    const obj = {};
    for (const [k, v] of Object.entries(r)) {
      if (typeof v === 'bigint') obj[k] = Number(v);
      else if (v instanceof Date) obj[k] = v.toISOString().split('T')[0];
      else obj[k] = v;
    }
    return obj;
  });
  // Cancellable variant — duckdb-async exposes interrupt() at the database
  // level which aborts any pending query on shared connections. Best-effort
  // since the interrupt is global (no per-request isolation).
  const queryCancellable = (q, opts = {}) => {
    const timeoutMs = Number(opts.timeoutMs) || 0;
    let canceled = false;
    let db = null;
    const promise = (async () => {
      db = await getDb();
      if (canceled) throw new Error('Query canceled');
      return convertValues(await db.all(q));
    })();
    const cancel = async () => {
      if (canceled) return;
      canceled = true;
      try { if (db && typeof db.interrupt === 'function') db.interrupt(); }
      catch (e) { console.warn('[duckdb cancel]', e.message); }
    };
    // DuckDB has no native statement timeout — the withTimeout wrapper
    // is what actually enforces the deadline by calling interrupt().
    return withTimeout({ promise, cancel }, timeoutMs);
  };
  return {
    query: async (q) => { const db = await getDb(); return convertValues(await db.all(q)); },
    queryCancellable,
    testConnection: async () => { const db = await getDb(); await db.all('SELECT 1'); return true; },
    getTables: async () => {
      const db = await getDb();
      const rows = await db.all(`
        SELECT table_schema, table_name FROM information_schema.tables
        WHERE table_catalog = current_database() AND ${allSchemas ? "table_schema NOT IN ('information_schema', 'pg_catalog')" : "table_schema = 'main'"}
        ORDER BY table_schema <> 'main', table_schema, table_name`);
      return rows.map((r) => (r.table_schema === 'main' ? r.table_name : `${r.table_schema}.${r.table_name}`));
    },
    getColumns: async (tableName) => {
      const db = await getDb();
      // "schema.table" names a table of another schema (a database's copy).
      const dot = allSchemas ? String(tableName).indexOf('.') : -1;
      const [schema, table] = dot > 0 ? [tableName.slice(0, dot), tableName.slice(dot + 1)] : ['main', tableName];
      const rows = await db.all(`
        SELECT column_name, data_type, is_nullable FROM information_schema.columns
        WHERE table_catalog = current_database() AND table_schema = ? AND table_name = ?
        ORDER BY ordinal_position`, schema, table);
      return convertValues(rows);
    },
    getForeignKeys: async () => {
      const db = await getDb();
      const rows = await db.all(`
        SELECT table_name, constraint_column_names, referenced_table, referenced_column_names
        FROM duckdb_constraints() WHERE database_name = current_database() AND schema_name = 'main' AND constraint_type = 'FOREIGN KEY'
      `);
      return rows
        .filter((r) => (r.constraint_column_names || []).length === 1 && (r.referenced_column_names || []).length === 1)
        .map((r) => ({ table: r.table_name, column: r.constraint_column_names[0], refTable: r.referenced_table, refColumn: r.referenced_column_names[0] }));
    },
    close: () => { /* keep cached instance alive */ },
  };
}

// Connector cache — pg/mysql/mssql pools are expensive to spin up, and a single
// dashboard refresh calls createConnection once per widget. Cache the whole
// connector by datasource.id so those share ONE pool instead of opening N.
// Ephemeral connections (no id — the /test endpoint builds from req.body) are
// never cached and keep their real close(). A cached connector's close() is a
// no-op: the pool lives until invalidateDatasource() or process exit. DuckDB is
// already instance-cached internally, so caching its connector is harmless.
const _connectorCache = new Map();

function createConnection(datasource) {
  const id = datasource && datasource.id;
  if (id && _connectorCache.has(id)) return _connectorCache.get(id);
  // A source with SQL tables lists them and hands them to every query that
  // names one (utils/sqlTables.js).
  const conn = withSqlTablesConnector(buildConnector(datasource), datasource || {});
  if (id) {
    conn._teardown = conn.close;
    conn.close = () => {}; // shared pool — real teardown only via invalidateDatasource
    _connectorCache.set(id, conn);
  }
  return conn;
}

// Evict + tear down a datasource's cached connector. Call whenever its
// connection params change or it's deleted. No-op for an uncached id.
function invalidateDatasource(id) {
  const conn = _connectorCache.get(id);
  if (!conn) return;
  _connectorCache.delete(id);
  try {
    const r = conn._teardown && conn._teardown();
    if (r && typeof r.then === 'function') r.catch(() => {});
  } catch { /* already closed */ }
}

module.exports = { createConnection, createModelConnection, invalidateDatasource, closeAllDuckDB, closeDuckDBFile, isManagedDuckDBPath, DUCKDB_DIR, snowflakeAccount, snowflakeError, databricksHost, databricksPath };
