// SQL tables: tables of a database connection written as a query
// (datasources.sql_tables = [{ name, sql }]). Models pick them like any table;
// they are read live — each query that names one gets it as a common table
// expression (`WITH name AS (…)`), so the database runs it as a view would be,
// and nothing is stored or created in the database.
//
// Only a read query is taken: one statement, SELECT or WITH. The database
// account of the connection still decides what it may read.

const { quoteIdent, capabilities } = require('./sqlDialect');

const MAX_TABLES = 50;
const MAX_SQL = 100_000;
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;

function parseSqlTables(raw) {
  if (Array.isArray(raw)) return raw;
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list.filter((t) => t && typeof t.name === 'string' && typeof t.sql === 'string') : [];
  } catch { return []; }
}

// The SQL with its literals, quoted names and comments blanked out: what is
// left is the structure — keywords and the semicolons that end statements.
function structureOf(sql) {
  return String(sql)
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""')
    .replace(/`[^`]*`/g, '``')
    .replace(/\[[^\]]*\]/g, '[]');
}

// Words that change the database or lock it, wherever they stand — a
// PostgreSQL WITH can hide a DELETE … RETURNING, SELECT … INTO creates a table,
// INTO OUTFILE writes a file, FOR UPDATE locks rows. Read on the structure
// (structureOf): a quoted "update" column or a 'delete' text is no word of it.
const WRITE_WORDS = /\b(INSERT|UPDATE|DELETE|MERGE|UPSERT|REPLACE\s+INTO|INTO|DROP|CREATE|ALTER|TRUNCATE|RENAME|GRANT|REVOKE|CALL|EXEC|EXECUTE|COPY|VACUUM|ANALYZE|LOCK|UNLOCK|SET|DECLARE|BEGIN|COMMIT|ROLLBACK|FOR\s+SHARE|FOR\s+NO\s+KEY|LOAD|ATTACH|DETACH|PRAGMA)\b/i;

function writeWordOf(sql) {
  const m = WRITE_WORDS.exec(structureOf(sql));
  return m ? m[1].replace(/\s+/g, ' ').toUpperCase() : null;
}

// One read query, its trailing semicolon dropped; or an error in words.
function cleanSql(sql) {
  const text = String(sql || '').trim().replace(/;\s*$/, '').trim();
  if (!text) return { error: 'The query is empty.' };
  if (text.length > MAX_SQL) return { error: `The query is longer than ${MAX_SQL.toLocaleString('en-US')} characters.` };
  const shape = structureOf(text).trim();
  if (shape.includes(';')) return { error: 'Write one query only: no semicolon between statements.' };
  if (!/^\(?\s*(select|with)\b/i.test(shape)) return { error: 'A SQL table is a read query: it starts with SELECT or WITH.' };
  const word = writeWordOf(text);
  if (word) return { error: `A SQL table only reads: ${word} is not allowed in it. (A column with that name goes in quotes.)` };
  return { sql: text };
}

// ─── Where a SQL table may read ───
// A SQL table reads the connection's own data: the BigQuery dataset, the
// database of the others. Its account may well reach further — another
// project, another database — but a table of this connection that quietly
// reads elsewhere is confusing (and, in BigQuery, billed to this project): the
// other data gets its own connection. The account still decides what it may read.

// Where the connection's tables are, by the qualifier a query may give them.
// { kind: 'database'|'catalog', name, parts } — `parts`: how many parts of a
// name stand before the table when it names that container (db.table = 1,
// db.schema.table = 2); null: nothing to check.
function scopeOf(row) {
  if (!row) return null;
  const extra = (() => {
    if (!row.extra_config) return {};
    if (typeof row.extra_config === 'object') return row.extra_config;
    try { return JSON.parse(row.extra_config) || {}; } catch { return {}; }
  })();
  const t = row.db_type;
  if (t === 'bigquery') {
    // Mirrors dbConnector: a dataset written `project.dataset` names its project.
    const raw = String(extra.dataset || row.db_name || '');
    const dot = raw.indexOf('.');
    const project = dot > 0 ? raw.slice(0, dot) : String(extra.projectId || row.db_name || '');
    const dataset = dot > 0 ? raw.slice(dot + 1) : raw;
    return dataset ? { kind: 'bigquery', project, dataset } : null;
  }
  if (t === 'mysql') return row.db_name ? { kind: 'database', name: row.db_name, parts: 1 } : null;
  if (t === 'clickhouse') return { kind: 'database', name: row.db_name || 'default', parts: 1 };
  if (['postgres', 'azure_postgres', 'redshift', 'mssql', 'azure_sql', 'snowflake'].includes(t)) {
    return row.db_name ? { kind: 'database', name: row.db_name, parts: 2 } : null;
  }
  if (t === 'databricks') return extra.catalog ? { kind: 'catalog', name: extra.catalog, parts: 2 } : null;
  if (t === 'oracle') return { kind: 'oracle' };
  return null;
}

// The SQL with comments and texts blanked out, quoted names kept.
const withoutTexts = (sql) => String(sql)
  .replace(/--[^\n]*/g, ' ')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/'(?:[^'\\]|''|\\.)*'/g, "''");

const PART = /^(`[^`]+`|"[^"]+"|\[[^\]]+\]|[A-Za-z_][\w$-]*\*?)/;
const unquote = (p) => p.replace(/^[`"[]|[`"\]]$/g, '');

// The table names a query reads — after FROM, JOIN, and the commas of a FROM
// list — each as its parts ([project, dataset, table] …). A FROM inside a
// function — EXTRACT(YEAR FROM day), TRIM(x FROM y) — or IS DISTINCT FROM is
// no table.
function tableRefsOf(sql) {
  const text = withoutTexts(sql);
  // Where each parenthesis opens, to tell a subquery from a function's FROM.
  const opens = [];
  const inner = new Array(text.length).fill(-1);
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') opens.push(i);
    else if (text[i] === ')') opens.pop();
    inner[i] = opens.length ? opens[opens.length - 1] : -1;
  }
  const refs = [];
  const read = (at) => {
    let i = at;
    while (/\s/.test(text[i] || '')) i += 1;
    const parts = [];
    for (;;) {
      const m = PART.exec(text.slice(i));
      if (!m) break;
      parts.push(...(m[1][0] === '`' ? unquote(m[1]).split('.') : [unquote(m[1])]));
      i += m[1].length;
      if (text[i] !== '.') break;
      i += 1;
    }
    if (text[i] === '@') parts.push('@'); // an Oracle database link: t@link
    while (/\s/.test(text[i] || '')) i += 1;
    return parts.length && text[i] !== '(' ? { parts, end: i } : null;
  };
  const re = /\b(FROM|JOIN)\b/gi;
  let m;
  while ((m = re.exec(text))) {
    if (m[1].toUpperCase() === 'FROM') {
      if (/\bDISTINCT\s*$/i.test(text.slice(0, m.index))) continue;
      const open = inner[m.index];
      if (open >= 0 && !/^\(\s*(SELECT|WITH)\b/i.test(text.slice(open))) continue;
    }
    let ref = read(m.index + m[0].length);
    while (ref) {
      refs.push(ref.parts);
      if (m[1].toUpperCase() !== 'FROM') break;
      // An alias, then a comma: the FROM list goes on.
      const rest = text.slice(ref.end);
      const next = /^(?:(?:AS\s+)?(?!(?:WHERE|GROUP|ORDER|HAVING|LIMIT|JOIN|LEFT|RIGHT|INNER|FULL|CROSS|ON|UNION|WINDOW|QUALIFY)\b)[A-Za-z_]\w*\s*)?,/i.exec(rest);
      ref = next ? read(ref.end + next[0].length) : null;
    }
  }
  return refs;
}

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/**
 * The first table a query reads outside the connection, as a sentence; null
 * when it reads only the connection's data. `row`: the datasource.
 */
function outsideOf(sql, row) {
  const scope = scopeOf(row);
  if (!scope) return null;
  for (const parts of tableRefsOf(sql)) {
    const name = parts.filter((p) => p !== '@').join('.');
    if (scope.kind === 'oracle') {
      if (parts.includes('@')) return `${name} is read through a database link: a SQL table reads this connection's database only.`;
      continue;
    }
    if (scope.kind === 'bigquery') {
      if (parts.length >= 3 && (!same(parts[parts.length - 3], scope.project) || !same(parts[parts.length - 2], scope.dataset))) {
        return `${name} is outside this connection: a SQL table reads the dataset ${scope.project}.${scope.dataset} only. Another project or dataset gets its own connection.`;
      }
      if (parts.length === 2 && !same(parts[0], scope.dataset)) {
        return `${name} is outside this connection: a SQL table reads the dataset ${scope.project}.${scope.dataset} only. Another dataset gets its own connection.`;
      }
      continue;
    }
    if (parts.length > scope.parts + 1) return `${name} is outside this connection: a SQL table reads the ${scope.kind} ${scope.name} only.`;
    if (parts.length === scope.parts + 1 && !same(parts[0], scope.name)) {
      return `${name} is outside this connection: a SQL table reads the ${scope.kind} ${scope.name} only. Another ${scope.kind} gets its own connection.`;
    }
  }
  return null;
}

/**
 * Checks a list sent by the editor. `existing`: the names of the database's own
 * tables, which a SQL table may not hide. `source`: the datasource, whose
 * dataset or database the queries must stay in (outsideOf).
 * @returns {{ tables: {name, sql}[], errors: string[] }}
 */
function validateSqlTables(list, { existing = [], source = null } = {}) {
  const errors = [];
  if (!Array.isArray(list)) return { tables: [], errors: ['sqlTables must be a list'] };
  if (list.length > MAX_TABLES) errors.push(`At most ${MAX_TABLES} SQL tables per connection.`);
  const taken = new Set(existing.map((n) => String(n).toLowerCase()));
  const seen = new Set();
  const tables = [];
  for (const [i, t] of list.slice(0, MAX_TABLES).entries()) {
    const name = String((t && t.name) || '').trim();
    const label = name || `SQL table ${i + 1}`;
    if (!NAME.test(name)) { errors.push(`${label}: a name starts with a letter and holds letters, digits and _ only (64 at most).`); continue; }
    const key = name.toLowerCase();
    if (seen.has(key)) { errors.push(`${name}: two SQL tables have this name.`); continue; }
    if (taken.has(key)) { errors.push(`${name}: the database already has a table of this name.`); continue; }
    seen.add(key);
    const { sql, error } = cleanSql(t && t.sql);
    if (error) { errors.push(`${name}: ${error}`); continue; }
    const outside = outsideOf(sql, source);
    if (outside) { errors.push(`${name}: ${outside}`); continue; }
    tables.push({ name, sql });
  }
  return { tables, errors };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The SQL tables a statement names (a word of it, quoted or not).
function namedIn(sql, tables) {
  const shape = String(sql);
  return tables.filter((t) => new RegExp(`(^|[^A-Za-z0-9_])${escapeRe(t.name)}($|[^A-Za-z0-9_])`, 'i').test(shape));
}

// `sql` with the SQL tables it names put first as common table expressions.
// A statement opening on its own WITH gets them added to its list; a
// CREATE TABLE … AS (a rollup kept in the source) gets them after its AS.
function withSqlTables(sql, tables, dbType) {
  const used = namedIn(sql, tables);
  if (!used.length) return sql;
  const ctes = used.map((t) => `${quoteIdent(t.name, dbType)} AS (${t.sql})`).join(', ');
  const ddl = /^(\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+)?TABLE\s+\S+\s+AS\s+)([\s\S]*)$/i.exec(sql);
  if (ddl) return ddl[1] + withSqlTables(ddl[2], used, dbType);
  const own = /^(\s*WITH\s+(?:RECURSIVE\s+)?)([\s\S]*)$/i.exec(sql);
  if (own) return `${own[1]}${ctes}, ${own[2]}`;
  return `WITH ${ctes} ${sql}`;
}

// At most `n` rows of a SQL table, in the database's own SQL.
function previewSql(table, dbType, n = 20) {
  const name = quoteIdent(table.name, dbType);
  const caps = capabilities(dbType);
  if (caps.quoting === 'bracket') return withSqlTables(`SELECT TOP (${n}) * FROM ${name}`, [table], dbType);
  if (caps.pagination === 'fetch') return withSqlTables(`SELECT * FROM ${name} FETCH FIRST ${n} ROWS ONLY`, [table], dbType);
  return withSqlTables(`SELECT * FROM ${name} LIMIT ${n}`, [table], dbType);
}

// The type a value reads as, for a SQL table's columns (read from its rows:
// the drivers do not all say the types of a query's columns).
function typeOfValue(v) {
  if (v === null || v === undefined) return null;
  if (v && typeof v === 'object' && 'value' in v && !(v instanceof Date)) v = v.value;
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'bigint' || (typeof v === 'number' && Number.isInteger(v))) return 'bigint';
  if (typeof v === 'number') return 'double';
  if (v instanceof Date) return 'timestamp';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return 'date';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v)) return 'timestamp';
  return 'varchar';
}

function columnsFromRows(rows) {
  const names = [];
  for (const r of rows) for (const k of Object.keys(r || {})) if (!names.includes(k)) names.push(k);
  return names.map((name) => {
    const found = rows.map((r) => typeOfValue(r[name])).find(Boolean);
    return { column_name: name, data_type: found || 'varchar', is_nullable: 'YES' };
  });
}

/**
 * The connector of a source with SQL tables: lists them with the database's
 * tables, reads their columns from their first rows, and gives every query
 * the ones it names. The rest is the source's own connector.
 */
function withSqlTablesConnector(conn, datasource) {
  const tables = parseSqlTables(datasource.sql_tables);
  if (!tables.length || !conn) return conn;
  const dbType = datasource.db_type;
  const find = (name) => tables.find((t) => t.name.toLowerCase() === String(name).toLowerCase());
  const wrapped = {
    ...conn,
    query: (q, ...rest) => conn.query(withSqlTables(q, tables, dbType), ...rest),
    getTables: async (...args) => {
      const own = await conn.getTables(...args);
      return [...own, ...tables.map((t) => t.name).filter((n) => !own.includes(n))];
    },
    getColumns: async (name, ...rest) => {
      const t = find(name);
      if (!t) return conn.getColumns(name, ...rest);
      const rows = await conn.query(previewSql(t, dbType, 100));
      if (!rows.length) throw new Error(`The SQL table ${t.name} returns no row: its columns cannot be read. Make it return at least one row.`);
      return columnsFromRows(rows);
    },
  };
  if (typeof conn.queryCancellable === 'function') {
    wrapped.queryCancellable = (q, ...rest) => conn.queryCancellable(withSqlTables(q, tables, dbType), ...rest);
  }
  if (typeof conn.executeDDL === 'function') {
    wrapped.executeDDL = (q, ...rest) => conn.executeDDL(withSqlTables(q, tables, dbType), ...rest);
  }
  // Keys a SQL table cannot declare: only the database's own.
  return wrapped;
}

module.exports = {
  parseSqlTables, cleanSql, validateSqlTables, withSqlTables, previewSql,
  columnsFromRows, withSqlTablesConnector, structureOf, writeWordOf, MAX_TABLES,
  tableRefsOf, outsideOf,
};
