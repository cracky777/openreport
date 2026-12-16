// Child process of a database copy (see sourceCopies.js): loads the rows the
// server read from the source — one newline-delimited JSON file per table —
// into a new DuckDB file, and exits, which is what releases the file: DuckDB
// keeps a file it wrote locked for the life of the process, close() or not.
const duckdb = require('duckdb-async');

const dq = (s) => `"${String(s).replace(/"/g, '""')}"`;
const sq = (s) => `'${String(s).replace(/'/g, "''")}'`;

// job: { file, tables: [{ schema, name, columns: [{ name, type }], rows: path|null }] }
async function writeDatabase(job) {
  const out = await duckdb.Database.create(job.file);
  try {
    for (const t of job.tables) {
      const target = t.schema === 'main' ? dq(t.name) : `${dq(t.schema)}.${dq(t.name)}`;
      if (t.schema !== 'main') await out.run(`CREATE SCHEMA IF NOT EXISTS ${dq(t.schema)}`);
      await out.run(`CREATE TABLE ${target} (${t.columns.map((c) => `${dq(c.name)} ${c.type}`).join(', ')})`);
      if (!t.rows) continue;
      const spec = t.columns.map((c) => `${sq(c.name)}: ${sq(c.type)}`).join(', ');
      await out.run(`INSERT INTO ${target} SELECT * FROM read_json(${sq(t.rows)}, format='newline_delimited', columns={${spec}})`);
    }
  } finally {
    await out.close();
  }
}

process.once('message', async (job) => {
  try {
    await writeDatabase(job);
    process.send({ ok: true }, () => process.exit(0));
  } catch (err) {
    process.send({ ok: false, error: String(err && err.message ? err.message : err) }, () => process.exit(1));
  }
});
