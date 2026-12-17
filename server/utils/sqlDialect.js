/**
 * The dialect table — one row per capability, one column per engine.
 *
 * Every backend difference the SQL compiler cares about used to live as a
 * scattered `dbType === '…'` test at the point of use. The same predicate then
 * existed in several copies (`supportsExtractEpoch` was written out three
 * times), and adding an engine meant finding all of them: the ones missed fell
 * through to PostgreSQL silently, which is how BigQuery ended up emitting
 * PostgreSQL's `TO_CHAR` and `DOW`.
 *
 * So the differences are stated once, as data. Adding an engine is adding one
 * entry to CAPABILITIES and reading the empty cells.
 *
 * Two axes are shaped like code rather than values and stay next to the code
 * that uses them — they are named here so the checklist stays complete:
 *   - date parts (year / month / week / day-of-week / month name / day name)
 *     → utils/sqlBuilder/datePart.js
 *   - parsing a text column into a DATE with an explicit format
 *     → utils/sqlBuilder/casts.js  (castToDate)
 *
 * Dialect-aware identifier quoting.
 *
 * Each supported backend has its own quoting convention. Using `"name"`
 * everywhere works on PG/MSSQL/DuckDB but breaks on MySQL (treats it as a
 * string literal unless ANSI_QUOTES is on — and many shared-hosting MySQL
 * servers run without it) and BigQuery (always a string literal there).
 *
 * Pattern is the same as Cube.js / Metabase / SQLAlchemy / Calcite:
 *   - one map { dbType → { open, close, escape } }
 *   - one `quoteIdent` function that walks it
 *
 * Default falls back to PostgreSQL conventions, so any code path that
 * forgets to pass `dbType` still produces valid PG/DuckDB SQL.
 */

// Quoting conventions. MySQL treats `"name"` as a string literal unless
// ANSI_QUOTES is on (many shared-hosting servers run without it) and BigQuery
// always does; MSSQL accepts `"name"` only when QUOTED_IDENTIFIER is ON, while
// square brackets are unambiguous.
const QUOTING = {
  ansi:     { open: '"', close: '"', esc: (s) => s.replace(/"/g, '""') },
  bracket:  { open: '[', close: ']', esc: (s) => s.replace(/]/g, ']]') },
  backtick: { open: '`', close: '`', esc: (s) => s.replace(/`/g, '``') },
  // BigQuery escapes a backtick with a backslash instead of doubling it.
  bqtick:   { open: '`', close: '`', esc: (s) => s.replace(/`/g, '\\`') },
};

/**
 * One entry per `dbType`. Aliases (azure_postgres, azure_sql) share the row of
 * the engine they are, so no call site has to test for both.
 *
 *   quoting          how identifiers are delimited — see QUOTING above
 *   escapesBackslash `\` opens an escape sequence inside a string literal, so
 *                    a user-supplied `'` would end the string and inject SQL
 *   quoteEscape      how a single quote is neutralised inside a literal:
 *                    'double'    — '' , the SQL standard
 *                    'backslash' — \' ; BigQuery reads '' as two adjacent
 *                    string literals and refuses the query outright
 *   textCast         CAST target for text — compares values in IN lists
 *   intCast          CAST target for a column overridden to an integer
 *   decimalCast      CAST target for a column overridden to a decimal
 *   wideFloat        CAST that widens SUM(real) before a later division
 *                    amplifies its truncation; null where SUM already widens
 *   nullsLast        'inline'   — accepts `ORDER BY x DESC NULLS LAST`
 *                    'emulated' — needs `ORDER BY x IS NULL, x DESC`
 *                    null       — no NULL ordering available
 *   pagination       'limit' → `LIMIT n OFFSET m`
 *                    'fetch' → `OFFSET m ROWS FETCH NEXT n ROWS ONLY`
 *   extractEpoch     exposes EXTRACT(EPOCH FROM <interval>), which flattens an
 *                    interval column into seconds
 *   joinUsing        has a `JOIN … USING (…)` clause — T-SQL only has ON
 *   scalarFrom       the table a SELECT of scalar subqueries must name when
 *                    nothing else is read — Oracle's DUAL; null where a
 *                    FROM-less SELECT is accepted
 */
const CAPABILITIES = {
  postgres: {
    quoting: 'ansi', escapesBackslash: false,
    quoteEscape: 'double',
    textCast: 'VARCHAR', intCast: 'INTEGER', decimalCast: 'NUMERIC',
    wideFloat: 'DOUBLE PRECISION',
    nullsLast: 'inline', pagination: 'limit', extractEpoch: true, joinUsing: true, scalarFrom: null,
  },
  // Redshift forked PostgreSQL 8.0.2. Two cells diverge: a bare VARCHAR means
  // VARCHAR(256) there and would truncate a longer value before comparing it,
  // and its INTERVAL column type is late and exposes no EPOCH extract.
  redshift: {
    quoting: 'ansi', escapesBackslash: false,
    quoteEscape: 'double',
    textCast: 'VARCHAR(65535)', intCast: 'INTEGER', decimalCast: 'NUMERIC',
    wideFloat: 'DOUBLE PRECISION',
    nullsLast: 'inline', pagination: 'limit', extractEpoch: false, joinUsing: true, scalarFrom: null,
  },
  mysql: {
    quoting: 'backtick', escapesBackslash: true,
    quoteEscape: 'double',
    // MySQL refuses CAST(x AS VARCHAR) and wants CHAR; a bare NUMERIC there
    // truncates to zero decimals, hence the explicit scale.
    textCast: 'CHAR', intCast: 'SIGNED', decimalCast: 'DECIMAL(38,10)',
    wideFloat: null, // SUM already widens, and old MySQL has no CAST AS DOUBLE
    nullsLast: 'emulated', pagination: 'limit', extractEpoch: false, joinUsing: true, scalarFrom: null,
  },
  mssql: {
    quoting: 'bracket', escapesBackslash: false,
    quoteEscape: 'double',
    textCast: 'VARCHAR', intCast: 'INT', decimalCast: 'DECIMAL(38,10)',
    wideFloat: 'FLOAT',
    nullsLast: null, pagination: 'fetch', extractEpoch: false, joinUsing: false, scalarFrom: null,
  },
  bigquery: {
    quoting: 'bqtick', escapesBackslash: true,
    quoteEscape: 'backslash',
    textCast: 'STRING', intCast: 'INT64', decimalCast: 'NUMERIC',
    wideFloat: null, // FLOAT64 already
    nullsLast: 'inline', pagination: 'limit',
    // BigQuery's INTERVAL has no EPOCH extract — those values are flattened by
    // the row post-processor in routes/models.js instead.
    extractEpoch: false, joinUsing: true, scalarFrom: null,
  },
  // Snowflake plie un identifiant non cité en MAJUSCULES ; comme on cite
  // toujours, la casse de l'introspection est celle qu'on émet, et l'aller-retour
  // se referme. Deux cellules valent la peine d'être lues : NUMBER y vaut
  // NUMBER(38,0) — une décimale castée en NUMERIC serait tronquée en silence —
  // et il n'existe pas de type colonne INTERVAL, seulement des littéraux
  // d'arithmétique de dates.
  snowflake: {
    quoting: 'ansi', escapesBackslash: true, quoteEscape: 'double',
    textCast: 'VARCHAR', intCast: 'INTEGER', decimalCast: 'DECIMAL(38,10)',
    wideFloat: null, // FLOAT/REAL/DOUBLE sont tous du 64 bits chez Snowflake
    nullsLast: 'inline', pagination: 'limit', extractEpoch: false, joinUsing: true, scalarFrom: null,
  },
  // ClickHouse cite par accent grave comme MySQL, et l'échappement d'un
  // identifiant y suit les mêmes règles que celui d'un littéral — le doublement
  // vaut donc des deux côtés. L'antislash y est significatif dans une chaîne,
  // d'où escapesBackslash. Son type colonne INTERVAL n'existe pas (INTERVAL n'y
  // sert qu'à l'arithmétique de dates), et sum(Float32) rend déjà du Float64.
  // Databricks parle du Spark SQL. Les guillemets doubles y délimitent une
  // CHAÎNE, pas un identifiant : l'accent grave n'est donc pas une préférence,
  // c'est la seule forme qui désigne une colonne. DECIMAL sans échelle vaut
  // DECIMAL(10,0) — encore une troncature muette, comme MySQL, SQL Server et
  // Snowflake. Et sum(FLOAT) rend déjà du DOUBLE.
  // Oracle est le dialecte le plus éloigné du lot, et sa cellule de cast texte
  // est la seule du tableau qui REFUSE une forme nue : `CAST(x AS VARCHAR2)`
  // est une erreur de syntaxe, il faut une longueur. Même famille de piège que
  // le VARCHAR(256) de Redshift, mais bruyante au lieu d'être silencieuse.
  // SUM(BINARY_FLOAT) rend du BINARY_FLOAT — 32 bits — d'où l'élargissement.
  oracle: {
    quoting: 'ansi', escapesBackslash: false, quoteEscape: 'double',
    textCast: 'VARCHAR2(4000)', intCast: 'INTEGER', decimalCast: 'NUMBER(38,10)',
    wideFloat: 'BINARY_DOUBLE',
    // OFFSET … FETCH NEXT depuis 12c ; les versions antérieures passaient par
    // ROWNUM, qu'on ne vise pas.
    nullsLast: 'inline', pagination: 'fetch', extractEpoch: false, joinUsing: true, scalarFrom: 'DUAL',
  },
  databricks: {
    quoting: 'backtick', escapesBackslash: true, quoteEscape: 'double',
    textCast: 'STRING', intCast: 'BIGINT', decimalCast: 'DECIMAL(38, 10)',
    wideFloat: null,
    nullsLast: 'inline', pagination: 'limit', extractEpoch: false, joinUsing: true, scalarFrom: null,
  },
  clickhouse: {
    quoting: 'backtick', escapesBackslash: true, quoteEscape: 'double',
    textCast: 'String', intCast: 'Int64', decimalCast: 'Decimal(38, 10)',
    wideFloat: null,
    nullsLast: 'inline', pagination: 'limit', extractEpoch: false, joinUsing: true, scalarFrom: null,
  },
  duckdb: {
    quoting: 'ansi', escapesBackslash: false,
    quoteEscape: 'double',
    textCast: 'VARCHAR', intCast: 'INTEGER', decimalCast: 'NUMERIC',
    // DOUBLE rather than NUMERIC: DuckDB's NUMERIC is DECIMAL(18,3), which
    // would both round and overflow on a large sum.
    wideFloat: 'DOUBLE',
    nullsLast: 'inline', pagination: 'limit', extractEpoch: true, joinUsing: true, scalarFrom: null,
  },
};
CAPABILITIES.azure_postgres = CAPABILITIES.postgres;
CAPABILITIES.azure_sql = CAPABILITIES.mssql;

// An unknown dbType falls back to PostgreSQL, exactly as every call site did
// before this table existed. That fallback is what makes a PG-family engine
// cheap to add — and what makes a missing entry invisible. See the header.
function capabilities(dbType) {
  return CAPABILITIES[dbType] || CAPABILITIES.postgres;
}

// Every dbType the table knows. Exported so tests/dialectTable can walk the
// whole table instead of a list that would go stale the day an engine is added.
function dialectTypes() {
  return Object.keys(CAPABILITIES);
}

function dialectFor(dbType) {
  return QUOTING[capabilities(dbType).quoting];
}

// Quote a single identifier (table, column, alias, schema part…).
function quoteIdent(name, dbType) {
  const d = dialectFor(dbType);
  return d.open + d.esc(String(name)) + d.close;
}

// Quote a possibly schema-qualified table name. "schema.table" → split on
// the dot and quote each part. Avoids `"schema.table"` (one identifier
// containing a dot) which would fail on every dialect.
function quoteTable(name, dbType) {
  const s = String(name);
  if (s.includes('.')) {
    return s.split('.').map((p) => quoteIdent(p, dbType)).join('.');
  }
  return quoteIdent(s, dbType);
}

// Shorthand for the very common `<table>.<column>` reference — saves a
// dozen template literals across the SQL builder. Both parts are quoted
// per the dialect.
function quoteCol(table, column, dbType) {
  return `${quoteTable(table, dbType)}.${quoteIdent(column, dbType)}`;
}

// Escape a value for use inside a single-quoted string literal. Dialect-
// aware: MySQL (default mode) and BigQuery interpret backslashes as escape
// sequences, so a user-supplied `\'` would terminate the string and inject
// SQL after — we double backslashes there. PG / DuckDB / MSSQL treat `\`
// as literal (with PG's standard_conforming_strings=on, default since 9.1),
// so we leave them alone and only double the single quotes.
//
// Returns the raw escaped string (no surrounding quotes). Callers wrap
// with their own `'<escaped>'`.
function escapeLiteral(value, dbType) {
  const caps = capabilities(dbType);
  // L'ordre compte : doubler les antislashs d'abord, sinon celui qu'on ajoute
  // pour échapper une apostrophe serait doublé à son tour.
  let s = String(value);
  if (caps.escapesBackslash) s = s.replace(/\\/g, '\\\\');
  return caps.quoteEscape === 'backslash'
    ? s.replace(/'/g, "\\'")
    : s.replace(/'/g, "''");
}

// Convenience wrapper returning a complete quoted literal — `'foo''bar'`.
function quoteLiteral(value, dbType) {
  return `'${escapeLiteral(value, dbType)}'`;
}

// Whitelist of aggregation function names accepted from user input.
// Anything else in `m.aggregation` would be concatenated verbatim into
// the emitted SQL (e.g. `${agg.toUpperCase()}(col)`), which is an
// injection vector — `aggregation: "1) UNION SELECT secret--"` would
// otherwise land directly in the query.
const VALID_AGGREGATIONS = new Set(['sum', 'avg', 'count', 'count_distinct', 'min', 'max', 'custom']);

// The name a result column carries. Every dialect but BigQuery accepts any
// quoted text, and the client keys rows on the label, so the label IS the
// alias. BigQuery names a column with letters, digits and underscores only
// (a label such as "Revenue (avg)" fails the whole query): there the alias
// is a spelling of the label, and `restoreAliases` keys the rows back on the
// label before anything reads them.
function aliasName(label, dbType) {
  const s = String(label);
  if (capabilities(dbType).quoting !== 'bqtick') return s;
  const safe = s.replace(/[^A-Za-z0-9_]/g, '_');
  return /^[0-9]/.test(safe) ? `_${safe}` : safe;
}

function quoteAlias(label, dbType) {
  return quoteIdent(aliasName(label, dbType), dbType);
}

// Rows keyed on the aliases → rows keyed on the labels (identity when the
// dialect kept the labels).
function restoreAliases(rows, labels, dbType) {
  const back = new Map();
  for (const label of labels || []) {
    const alias = aliasName(label, dbType);
    if (alias !== label) back.set(alias, label);
  }
  if (back.size === 0 || !Array.isArray(rows)) return rows;
  return rows.map((row) => {
    const out = {};
    for (const [k, v] of Object.entries(row || {})) out[back.get(k) || k] = v;
    return out;
  });
}

function normalizeAggregation(agg, fallback = 'sum') {
  const lower = String(agg || '').toLowerCase();
  return VALID_AGGREGATIONS.has(lower) ? lower : fallback;
}

// Field references written by people (custom measures, calculated
// dimensions, the expression editor's inserts, PBIT imports) are stored in
// one portable form, ANSI `"table"."column"`: the server's parsers (tables an
// expression reads, cache decomposition) read that form, and a model can move
// between engines. On an engine that does not quote with `"` — BigQuery and
// MySQL read `"x"` as a string, MSSQL may — they are rewritten in its own
// quotes just before the SQL runs.
//
// Only a double-quoted name joined to a dot is rewritten (`"t"."c"`,
// `"s"."t"."c"`, `"t".c`, `t."c"`): never a valid string literal, so a lone
// `"France"`, which BigQuery reads as a string, is left alone. Strings,
// comments and identifiers already in the engine's quotes are skipped.
function requoteQualifiedRefs(sql, dbType) {
  const caps = capabilities(dbType);
  if (caps.quoting === 'ansi' || !sql || !String(sql).includes('"')) return sql;
  const s = String(sql);
  const backslash = caps.escapesBackslash || caps.quoteEscape === 'backslash';
  const out = [];
  let i = 0;
  // A run of characters closed by `close`, `close` doubled or (when
  // `bs`) backslash-escaped staying inside. Returns the index after it.
  const skipQuoted = (start, close, bs) => {
    let j = start + 1;
    while (j < s.length) {
      if (bs && s[j] === '\\') { j += 2; continue; }
      if (s[j] === close) {
        if (s[j + 1] === close) { j += 2; continue; }
        return j + 1;
      }
      j++;
    }
    return s.length;
  };
  // Whether position k (skipping spaces) holds a dot.
  const dotAt = (k, step) => {
    while (k >= 0 && k < s.length && /\s/.test(s[k])) k += step;
    return s[k] === '.';
  };
  while (i < s.length) {
    const c = s[i];
    if (c === "'") {
      const j = skipQuoted(i, "'", backslash);
      out.push(s.slice(i, j)); i = j; continue;
    }
    if (c === '`') {
      const j = skipQuoted(i, '`', caps.quoting === 'bqtick');
      out.push(s.slice(i, j)); i = j; continue;
    }
    if (c === '[' && caps.quoting === 'bracket') {
      const j = skipQuoted(i, ']', false);
      out.push(s.slice(i, j)); i = j; continue;
    }
    if (c === '-' && s[i + 1] === '-') {
      const nl = s.indexOf('\n', i);
      const j = nl === -1 ? s.length : nl;
      out.push(s.slice(i, j)); i = j; continue;
    }
    if (c === '/' && s[i + 1] === '*') {
      const end = s.indexOf('*/', i + 2);
      const j = end === -1 ? s.length : end + 2;
      out.push(s.slice(i, j)); i = j; continue;
    }
    if (c === '"') {
      const j = skipQuoted(i, '"', false);
      const closed = s[j - 1] === '"' && j - 1 > i;
      if (closed && (dotAt(i - 1, -1) || dotAt(j, 1))) {
        out.push(quoteIdent(s.slice(i + 1, j - 1).replace(/""/g, '"'), dbType));
      } else {
        out.push(s.slice(i, j));
      }
      i = j; continue;
    }
    out.push(c); i++;
  }
  return out.join('');
}

// The other way, for the parsers that read an expression's field references
// (which tables it reads, whether a cache can answer it): those know only
// `"t"."c"`, and someone writing BigQuery or MySQL by hand writes `t`.`c`.
// Text only — the SQL that runs keeps what was written. Backticks inside a
// string literal are left as they are.
// The field refs of an expression written in backticks (`t`.`c`, as the
// expression editor writes them on BigQuery and MySQL) in the portable form
// "t"."c" the compiler, the cache and requoteQualifiedRefs read. A backtick
// name holding a dot — BigQuery's `project.dataset.table` — is a whole path,
// not a field, and is left as written.
function backtickRefsToAnsi(text) {
  if (!text || !String(text).includes('`')) return text;
  return String(text).replace(/'(?:[^'\\]|\\.|'')*'|`((?:[^`\\]|\\.|``)*)`/g, (m, ident) => (
    ident === undefined || ident.includes('.') ? m : `"${ident.replace(/\\`/g, '`').replace(/``/g, '`').replace(/"/g, '""')}"`
  ));
}

function backticksToAnsi(text) {
  if (!text || !String(text).includes('`')) return text;
  return String(text).replace(/'(?:[^'\\]|\\.|'')*'|`((?:[^`\\]|\\.|``)*)`/g, (m, ident) => (
    ident === undefined ? m : `"${ident.replace(/\\`/g, '`').replace(/``/g, '`').replace(/"/g, '""')}"`
  ));
}

module.exports = {
  requoteQualifiedRefs,
  backticksToAnsi,
  backtickRefsToAnsi,
  capabilities,
  dialectTypes,
  quoteIdent,
  quoteAlias,
  aliasName,
  restoreAliases,
  quoteTable,
  quoteCol,
  escapeLiteral,
  quoteLiteral,
  normalizeAggregation,
  dialectFor,
};
