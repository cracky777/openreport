// A model combining sources runs every query on one DuckDB instance
// (utils/dbConnector.js combinedDuckDB). Imported files are DuckDB files
// already; a database is not, so the model reads a COPY of the tables it uses,
// written to a DuckDB file of its own and made again on a schedule
// (models.copy_refresh). One copy per model and source: unlinking the source or
// deleting the model takes it away, and nobody else reads it.
//
// A table keeps its name: "sales.orders" lands as schema sales, table orders,
// so the model's SQL (quoteTable splits on the dot) finds it unchanged.
const fs = require('fs');
const path = require('path');
const { fork } = require('child_process');
const db = require('../db');
const { createConnection, DUCKDB_DIR } = require('./dbConnector');
const { quoteTable, quoteIdent, capabilities } = require('./sqlDialect');
const { retireDuckDBFile } = require('./duckdbFiles');

const COPIES_DIR = path.join(DUCKDB_DIR, 'copies');

// Rows copied per table at most. Past it the table is cut, and the model says so.
const maxRows = () => {
  const n = Number(process.env.OPENREPORT_COPY_MAX_ROWS);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1_000_000;
};

const REFRESH = { manual: null, hourly: 3600e3, daily: 86400e3, weekly: 7 * 86400e3 };
const REFRESH_CHOICES = Object.keys(REFRESH);

const parse = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };

// The DuckDB type a source column lands as. Wide on purpose: a value that does
// not fit would fail the whole copy, a wider type only costs a little room.
function duckTypeOf(dataType) {
  const t = String(dataType || '').toLowerCase().trim();
  if (/^(bool|boolean|bit)$/.test(t)) return 'BOOLEAN';
  if (/^(tinyint|smallint|mediumint|int|integer|bigint|int2|int4|int8|int64|serial|bigserial|smallserial)\b/.test(t)) return 'BIGINT';
  if (/^(decimal|numeric|number|float|double|real|money|smallmoney|bignumeric|float4|float8|float64|double precision)\b/.test(t)) return 'DOUBLE';
  if (t === 'date') return 'DATE';
  if (/^(timestamp|datetime|datetime2|smalldatetime|datetimeoffset|timestamptz|timestamp_ntz|timestamp_ltz|timestamp_tz)\b/.test(t)) return 'TIMESTAMP';
  return 'VARCHAR';
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

// One value as JSON DuckDB reads into `type`. Drivers hand back Dates, BigInts,
// numeric strings and wrapper objects (BigQuery's { value }); all become plain.
function plainValue(v, type) {
  if (v === null || v === undefined) return null;
  if (v && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v) && 'value' in v) v = v.value;
  // A number object — BigQuery hands NUMERIC and BIGNUMERIC as Big.js — is
  // its text: JSON.stringify would write it quoted ("123.45"), which no
  // number column reads, and the whole copy failed.
  if (v && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v) && !Array.isArray(v)
    && typeof v.toString === 'function' && v.toString !== Object.prototype.toString) v = v.toString();
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    // A DATE the driver read as local midnight keeps its local day.
    if (type === 'DATE') {
      const local = v.getHours() === 0 && v.getMinutes() === 0 && v.getSeconds() === 0;
      return local
        ? `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`
        : `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
    }
    return v.toISOString().replace('T', ' ').replace('Z', '');
  }
  if (Buffer.isBuffer(v)) return type === 'VARCHAR' ? v.toString('base64') : null;
  if (typeof v === 'object') return JSON.stringify(v);
  if (type === 'VARCHAR') return String(v);
  if (type === 'BOOLEAN') return typeof v === 'boolean' ? v : ['1', 'true', 't', 'yes'].includes(String(v).toLowerCase());
  return v;
}

// "sales.orders" → { schema: 'sales', name: 'orders' }; a plain name lives in main.
function splitName(table) {
  const parts = String(table).split('.');
  if (parts.length > 2) throw new Error(`"${table}" cannot be copied: name it with at most one dot (schema.table).`);
  return parts.length === 2 ? { schema: parts[0], name: parts[1] } : { schema: 'main', name: parts[0] };
}

// SELECT of every column, at most n rows, in the source's own SQL.
function selectAll(table, columns, dbType, n) {
  const list = columns.map((c) => quoteIdent(c, dbType)).join(', ');
  const from = quoteTable(table, dbType);
  const caps = capabilities(dbType);
  // SQL Server's OFFSET … FETCH needs an ORDER BY; TOP does not.
  if (caps.quoting === 'bracket') return `SELECT TOP (${n}) ${list} FROM ${from}`;
  if (caps.pagination === 'fetch') return `SELECT ${list} FROM ${from} FETCH FIRST ${n} ROWS ONLY`;
  return `SELECT ${list} FROM ${from} LIMIT ${n}`;
}

const slash = (p) => p.split(path.sep).join('/');

// Write the DuckDB file in a child process (copyWorker.js): only its exit
// releases the file for the read-only instances that serve it.
function writeInChild(job) {
  return new Promise((resolve, reject) => {
    // No inherited flags: under `node --watch` the child would watch and never exit.
    const child = fork(path.join(__dirname, 'copyWorker.js'), [], { execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    let stderr = '';
    let reply = null;
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('message', (m) => { reply = m; });
    child.on('error', reject);
    // 'close' waits for the process to end AND for its last message.
    child.on('close', (code) => {
      if (reply?.ok) return resolve();
      reject(new Error(reply?.error || `The copy process stopped (code ${code})${stderr ? `: ${stderr.slice(0, 300)}` : ''}`));
    });
    child.send(job);
  });
}

// Copy the tables of `source` into a new DuckDB file. Returns where, how many
// rows each table holds, and which were cut at the row cap. The rows are read
// here, where the source's connection lives; the child only writes them.
async function writeCopy({ modelId, source, tables, connect = createConnection }) {
  const dir = path.join(COPIES_DIR, modelId);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${source.id}-${Date.now()}.duckdb`);
  const conn = connect(source);
  const cap = maxRows();
  const rowCounts = {};
  const truncated = [];
  const job = { file: slash(file), tables: [] };
  const scratch = [];
  try {
    for (const [i, table] of tables.entries()) {
      const { schema, name } = splitName(table);
      const cols = (await conn.getColumns(table)) || [];
      if (!cols.length) throw new Error(`Table "${table}" was not found in ${source.name}.`);
      const columns = cols.map((c) => ({ name: c.column_name, type: duckTypeOf(c.data_type) }));
      let rows = await conn.query(selectAll(table, columns.map((c) => c.name), source.db_type, cap + 1));
      if (rows.length > cap) { rows = rows.slice(0, cap); truncated.push(table); }
      rowCounts[table] = rows.length;
      let rowsFile = null;
      if (rows.length) {
        rowsFile = `${file}.${i}.ndjson`;
        scratch.push(rowsFile);
        fs.writeFileSync(rowsFile, rows.map((r) => JSON.stringify(Object.fromEntries(columns.map((c) => [c.name, plainValue(r[c.name], c.type)])))).join('\n'));
      }
      rows = null;
      job.tables.push({ schema, name, columns, rows: rowsFile && slash(rowsFile) });
    }
    await writeInChild(job);
  } catch (err) {
    for (const f of [file, `${file}.wal`]) fs.rmSync(f, { force: true });
    throw err;
  } finally {
    for (const f of scratch) fs.rmSync(f, { force: true });
  }
  return { file, rowCounts, truncated };
}

function copyRow(modelId, datasourceId) {
  const row = db.prepare('SELECT * FROM model_source_copies WHERE model_id = ? AND datasource_id = ?').get(modelId, datasourceId);
  return row && { ...row, tables: parse(row.tables, []), row_counts: parse(row.row_counts, {}), truncated: parse(row.truncated, []) };
}

function copiesOf(modelId) {
  return db.prepare('SELECT datasource_id FROM model_source_copies WHERE model_id = ?').all(modelId)
    .map((r) => copyRow(modelId, r.datasource_id));
}

// After a copy changes, nothing cached from the old one may be served.
async function forgetCachedRows(modelId) {
  try { require('./queryCache').invalidateModel(modelId); } catch { /* no cache */ }
  const orgs = db.prepare('SELECT DISTINCT organization_id FROM rollups WHERE model_id = ?').all(modelId);
  for (const { organization_id: orgId } of orgs) {
    try { await require('./rollupBuilder').dropAllRollups({ modelId, orgId }); } catch { /* rebuilt later */ }
  }
}

// One build at a time per model and source; a caller arriving meanwhile waits
// for it, then builds again only if it still lacks a table.
const _building = new Map();

async function buildCopy(modelId, source, tables, opts = {}) {
  const key = `${modelId}:${source.id}`;
  while (_building.has(key)) { try { await _building.get(key); } catch { /* its own caller reports it */ } }
  const before = copyRow(modelId, source.id);
  if (!opts.force && before?.file && before.status === 'ready' && tables.every((t) => before.tables.includes(t))) return before;
  const job = (async () => {
    db.prepare(`
      INSERT INTO model_source_copies (model_id, datasource_id, status) VALUES (?, ?, 'building')
      ON CONFLICT(model_id, datasource_id) DO UPDATE SET status = 'building', error = NULL
    `).run(modelId, source.id);
    try {
      const { file, rowCounts, truncated } = await writeCopy({ modelId, source, tables, connect: opts.connect });
      db.prepare(`
        UPDATE model_source_copies SET file = ?, tables = ?, row_counts = ?, truncated = ?, status = 'ready', error = NULL,
          built_at = strftime('%Y-%m-%d %H:%M:%f','now')
        WHERE model_id = ? AND datasource_id = ?
      `).run(file, JSON.stringify(tables), JSON.stringify(rowCounts), JSON.stringify(truncated), modelId, source.id);
      if (before?.file) await retireDuckDBFile(before.file);
      await forgetCachedRows(modelId);
      return copyRow(modelId, source.id);
    } catch (err) {
      // The last good copy keeps serving; the failure is shown next to it.
      db.prepare("UPDATE model_source_copies SET status = 'failed', error = ? WHERE model_id = ? AND datasource_id = ?")
        .run(String(err.message || err).slice(0, 500), modelId, source.id);
      throw err;
    }
  })();
  _building.set(key, job);
  try { return await job; } finally { _building.delete(key); }
}

// Drop the copies of a model — of one source, or all of them — and their files.
async function dropCopies(modelId, datasourceId = null) {
  const rows = copiesOf(modelId).filter((c) => !datasourceId || c.datasource_id === datasourceId);
  for (const c of rows) {
    db.prepare('DELETE FROM model_source_copies WHERE model_id = ? AND datasource_id = ?').run(modelId, c.datasource_id);
    if (c.file) await retireDuckDBFile(c.file);
  }
  if (rows.length) await forgetCachedRows(modelId);
}

// Files under the copies folder no row names: left by a model or a source
// deleted (the rows went with a cascade), or a build cut short by a restart.
async function sweepOrphans() {
  if (!fs.existsSync(COPIES_DIR)) return;
  const known = new Set(db.prepare('SELECT file FROM model_source_copies WHERE file IS NOT NULL').all().map((r) => path.resolve(r.file)));
  for (const dir of fs.readdirSync(COPIES_DIR)) {
    const full = path.join(COPIES_DIR, dir);
    if (!fs.statSync(full).isDirectory()) continue;
    for (const f of fs.readdirSync(full)) {
      const p = path.join(full, f);
      const base = p.replace(/\.(wal|ndjson)$/, '');
      if (!known.has(path.resolve(base))) { try { fs.rmSync(p, { force: true }); } catch { /* held: next start */ } }
    }
    try { if (!fs.readdirSync(full).length) fs.rmdirSync(full); } catch { /* not empty */ }
  }
}

// Whether a model's copies are due again, by its refresh choice.
function isDue(copy, refresh, now = Date.now()) {
  const every = REFRESH[refresh];
  if (!every || !copy.built_at) return false;
  return now - Date.parse(`${copy.built_at.replace(' ', 'T')}Z`) >= every;
}

module.exports = {
  COPIES_DIR, REFRESH_CHOICES, duckTypeOf, plainValue, splitName, selectAll,
  writeCopy, buildCopy, copyRow, copiesOf, dropCopies, sweepOrphans, isDue,
};
