// What a connection cannot be saved (or tested) without, named as the form
// labels it: the form says which fields are missing instead of ignoring the
// click. Mirrors the server's own check (routes/datasources.js: name, host
// unless the engine has none, the database) and adds what each engine cannot
// connect without (Snowflake's account, Databricks' HTTP path).

// Engines reached without a host: BigQuery by project, Snowflake by account,
// DuckDB by file.
const NO_HOST = new Set(['bigquery', 'snowflake', 'duckdb']);

// The label of the field that holds `dbName`: each engine names it its own way.
export function dbNameLabel(dbType) {
  if (dbType === 'bigquery') return 'Project ID';
  if (dbType === 'snowflake') return 'Database';
  if (dbType === 'oracle') return 'Service name';
  return 'Database name';
}

const filled = (v) => String(v ?? '').trim() !== '';

/**
 * Required fields left empty, by their label on the form.
 * @param {object} form  the form's state (name, dbType, host, dbName, extraConfig)
 * @param {{ isFileSource?: boolean, forTest?: boolean }} opts forTest: a test needs no name
 */
export function missingRequired(form, { isFileSource = false, forTest = false } = {}) {
  const f = form || {};
  const extra = f.extraConfig || {};
  const out = [];
  if (!forTest && !filled(f.name)) out.push('Name');
  if (isFileSource) return out;
  if (!NO_HOST.has(f.dbType) && !filled(f.host)) out.push('Host');
  if (f.dbType === 'snowflake' && !filled(extra.account)) out.push('Account identifier');
  if (f.dbType === 'databricks' && !filled(extra.httpPath)) out.push('HTTP path');
  if (!filled(f.dbName)) out.push(dbNameLabel(f.dbType));
  return out;
}

/** "Fill in Name, Host and Project ID to save." */
export function missingMessage(missing, action = 'save') {
  const list = missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}` : missing[0];
  return `Fill in ${list} to ${action}.`;
}
