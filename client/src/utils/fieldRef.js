// A field as the expression names it, in the engine's quotes: `t`.`c` where
// "c" would be a text (BigQuery, MySQL, Databricks, ClickHouse), "t"."c"
// elsewhere. A schema-qualified table quotes each part.
const BACKTICK_ENGINES = new Set(['bigquery', 'mysql', 'databricks', 'clickhouse']);
export function fieldRef(table, column, dbType) {
  const q = BACKTICK_ENGINES.has(dbType)
    ? (p) => `\`${String(p).replace(/`/g, '``')}\``
    : (p) => `"${String(p).replace(/"/g, '""')}"`;
  return [...String(table).split('.'), column].map(q).join('.');
}
