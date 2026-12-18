// The sources a model reads. Its own (models.datasource_id) serves the tables
// named plainly; each LINKED source serves tables named `alias__table`, so two
// files that both hold a Feuil1 sheet never collide and nothing existing is
// renamed. A model combining sources runs its queries on one DuckDB instance
// attaching a file per source (utils/dbConnector.js combinedDuckDB): an
// imported file as it is, a database through a copy of the tables the model
// uses (utils/sourceCopies.js).
const db = require('../db');
const { createConnection, createModelConnection } = require('./dbConnector');
const sourceCopies = require('./sourceCopies');
const { parseSqlTables } = require('./sqlTables');

const isFileSource = (ds) => !!ds && ds.db_type === 'duckdb' && String(ds.extra_config || '').includes('sourceFile');

// What a source is, in words the assistant can repeat to a business user:
// 'imported files', 'the PostgreSQL database "shop"', 'the BigQuery dataset "x.y"'.
// Never the host nor the credentials.
const KINDS = { postgres: 'PostgreSQL', mysql: 'MySQL', mssql: 'SQL Server', bigquery: 'BigQuery', databricks: 'Databricks', snowflake: 'Snowflake' };
function describeSource(ds) {
  if (!ds) return 'its data source';
  if (isFileSource(ds)) return 'imported files';
  let extra = {};
  try { extra = JSON.parse(ds.extra_config || '{}'); } catch { /* an old row: the kind alone */ }
  const kind = KINDS[ds.db_type] || ds.db_type || 'a';
  if (ds.db_type === 'bigquery') return extra.dataset ? `the BigQuery dataset "${extra.dataset}"` : 'a BigQuery dataset';
  return ds.db_name ? `the ${kind} database "${ds.db_name}"` : `a ${kind} database`;
}

// [{ datasource_id, alias, name, db_name }] in the order they were linked.
function linkedSourcesOf(modelId) {
  return db.prepare(`
    SELECT md.datasource_id, md.alias, d.name, d.db_name FROM model_datasources md
    JOIN datasources d ON d.id = md.datasource_id
    WHERE md.model_id = ? ORDER BY md.created_at, md.alias
  `).all(modelId);
}

// Every model reading the source, as its own or as a linked one.
function modelIdsUsing(datasourceId) {
  return db.prepare(`
    SELECT id FROM models WHERE datasource_id = ?
    UNION SELECT model_id FROM model_datasources WHERE datasource_id = ?
  `).all(datasourceId, datasourceId).map((r) => r.id);
}

// Catalog names DuckDB keeps for itself: an alias there would shadow them.
const RESERVED_ALIASES = new Set(['main', 'temp', 'system', 'memory', 'information_schema', 'pg_catalog']);

// A free alias for `name` in the model: lowercase letters, digits and single
// underscores, starting with a letter. It prefixes table names before "__",
// which therefore must never appear in it.
function aliasFor(modelId, name) {
  let base = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30).replace(/_+$/, '');
  if (!/^[a-z]/.test(base)) base = `s_${base}`.replace(/_+$/, '');
  const taken = new Set(linkedSourcesOf(modelId).map((l) => l.alias));
  let alias = base, i = 2;
  while (taken.has(alias) || RESERVED_ALIASES.has(alias)) alias = `${base}_${i++}`;
  return alias;
}

// Every source a model's rows come from: its own first, then the linked ones.
function sourceIdsOf(model) {
  return [model.datasource_id, ...linkedSourcesOf(model.id).map((l) => l.datasource_id)];
}

const isCombined = (model) => linkedSourcesOf(model.id).length > 0;

function selectedTablesOf(model) {
  const raw = model.selected_tables;
  if (Array.isArray(raw)) return raw;
  try { return JSON.parse(raw || '[]') || []; } catch { return []; }
}

const sourceRow = (id) => db.prepare('SELECT * FROM datasources WHERE id = ?').get(id);

// Each source of a combined model, with the tables of it the model uses
// (named as in the source) and the prefix its tables carry in the model.
// `extra` adds model table names a caller is about to read, not saved yet.
function sourcePlan(model, extra = []) {
  const linked = linkedSourcesOf(model.id);
  const wanted = [...new Set([...selectedTablesOf(model), ...extra.filter(Boolean)])];
  const linkOf = (name) => linked.find((l) => name.startsWith(`${l.alias}__`));
  const plan = [{ source: sourceRow(model.datasource_id), prefix: '', tables: wanted.filter((t) => !linkOf(t)) }];
  for (const l of linked) {
    const prefix = `${l.alias}__`;
    plan.push({ source: sourceRow(l.datasource_id), prefix, alias: l.alias, tables: wanted.filter((t) => t.startsWith(prefix)).map((t) => t.slice(prefix.length)) });
  }
  return plan.filter((p) => p.source);
}

// The files the model's instance attaches: an imported file as it is, a
// database's copy — made first when it lacks a table. A database the model
// takes nothing from yet attaches nothing.
async function partsFor(model, extra = []) {
  const parts = [];
  for (const p of sourcePlan(model, extra)) {
    if (isFileSource(p.source)) { parts.push({ prefix: p.prefix, file: p.source.db_name }); continue; }
    if (!p.tables.length) continue;
    const have = sourceCopies.copyRow(model.id, p.source.id);
    const tables = [...new Set([...(have?.tables || []), ...p.tables])];
    let copy;
    try {
      copy = await sourceCopies.buildCopy(model.id, p.source, tables);
    } catch (err) {
      // A failed refresh leaves the last copy serving, when it has the tables.
      if (have?.file && p.tables.every((t) => have.tables.includes(t))) copy = have;
      else throw new Error(`The copy of ${p.source.name} could not be made: ${err.message}`);
    }
    parts.push({ prefix: p.prefix, file: copy.file, allSchemas: true });
  }
  return parts;
}

// The source row the model's SQL is written for. A combined model runs on
// DuckDB whatever its own source is: its dialect is DuckDB's.
function querySourceOf(model) {
  const ds = sourceRow(model.datasource_id);
  if (!ds || isFileSource(ds) || !isCombined(model)) return ds;
  return { ...ds, db_type: 'duckdb' };
}

// The connection a model's queries run on: its source's own, or — when it
// combines sources — one instance over all of them. `opts.tables` names model
// tables about to be read that the saved model may not hold yet.
function connectionForModel(model, datasource, opts = {}) {
  if (!isCombined(model)) return createConnection(datasource || sourceRow(model.datasource_id));
  return createModelConnection(() => partsFor(model, opts.tables || []));
}

// The tables a model can pick from, read in each source itself: a database
// lists all of its tables, copied or not. [{ name, table, sourceId, sourceName,
// sqlTable }] — `sqlTable`: a query written in the connection (sqlTables.js),
// not a table of the database; the model editor says which is which.
async function tablesOf(model) {
  const listed = async (source, prefix = '') => {
    const sql = new Set(parseSqlTables(source.sql_tables).map((t) => t.name.toLowerCase()));
    return (await createConnection(source).getTables()).map((table) => ({
      name: prefix + table, table, sourceId: source.id, sourceName: source.name,
      // What the table's source is, for its mark in the editor: a file or a
      // connection, and the engine it speaks (an imported file: DuckDB).
      sourceType: source.db_type,
      ...(isFileSource(source) ? { sourceFile: true } : {}),
      ...(sql.has(String(table).toLowerCase()) ? { sqlTable: true } : {}),
    }));
  };
  if (!isCombined(model)) return listed(sourceRow(model.datasource_id));
  const out = [];
  for (const p of sourcePlan(model)) out.push(...await listed(p.source, p.prefix));
  return out;
}

// The columns of a model table, read where it lives — a database's table
// before any copy of it exists.
function columnsOf(model, name) {
  if (!isCombined(model)) return createConnection(sourceRow(model.datasource_id)).getColumns(name);
  const link = linkedSourcesOf(model.id).find((l) => String(name).startsWith(`${l.alias}__`));
  const source = sourceRow(link ? link.datasource_id : model.datasource_id);
  return createConnection(source).getColumns(link ? name.slice(link.alias.length + 2) : name);
}

// Make the copies a combined model needs now, rather than at its first query.
function prepareCopies(model) {
  if (!isCombined(model)) return Promise.resolve([]);
  return partsFor(model);
}

module.exports = {
  isFileSource, describeSource, linkedSourcesOf, modelIdsUsing, aliasFor, sourceIdsOf,
  isCombined, sourcePlan, querySourceOf, connectionForModel, prepareCopies, tablesOf, columnsOf,
};
