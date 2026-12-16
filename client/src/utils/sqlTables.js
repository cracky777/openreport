// What the SQL tables editor checks before the server does
// (server/utils/sqlTables.js holds the rules that count).

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;

// The SQL with its literals, quoted names and comments blanked out.
const structureOf = (sql) => String(sql)
  .replace(/--[^\n]*/g, ' ')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/'(?:[^']|'')*'/g, "''")
  .replace(/"(?:[^"]|"")*"/g, '""')
  .replace(/`[^`]*`/g, '``')
  .replace(/\[[^\]]*\]/g, '[]');

// A free name for a new SQL table: sql_table_1, sql_table_2…
export function nextSqlTableName(tables) {
  const taken = new Set(tables.map((t) => String(t.name).toLowerCase()));
  let i = 1;
  while (taken.has(`sql_table_${i}`)) i++;
  return `sql_table_${i}`;
}

// What stops a SQL table from being saved, in words; null when nothing does.
export function sqlTableProblem(table, all = []) {
  const name = String(table.name || '').trim();
  if (!NAME.test(name)) return 'The name starts with a letter and holds letters, digits and _ only.';
  if (all.filter((t) => String(t.name).trim().toLowerCase() === name.toLowerCase()).length > 1) return 'Another SQL table has this name.';
  const shape = structureOf(String(table.sql || '').trim().replace(/;\s*$/, '')).trim();
  if (!shape) return 'Write the query.';
  if (shape.includes(';')) return 'One query only: no semicolon between statements.';
  if (!/^\(?\s*(select|with)\b/i.test(shape)) return 'A read query starts with SELECT or WITH.';
  return null;
}
