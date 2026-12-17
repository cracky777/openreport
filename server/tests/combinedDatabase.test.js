// A model combining a database with an imported file: the database is read
// through a copy of the tables the model uses (utils/sourceCopies.js), and one
// query joins both. The database is a stand-in here — a connector answering
// from rows in memory — since the suite has no PostgreSQL server.
const request = require('supertest');

jest.setTimeout(60000);

// The rows of the stand-in database, and how many times it was read.
const mockPg = {
  reads: 0,
  tables: {
    'sales.orders': {
      columns: [
        { column_name: 'article', data_type: 'integer' },
        { column_name: 'qte', data_type: 'numeric' },
        { column_name: 'day', data_type: 'date' },
        { column_name: 'note', data_type: 'jsonb' },
      ],
      rows: [
        { article: 1, qte: '3', day: new Date(2024, 0, 2), note: { a: 1 } },
        { article: 1, qte: '2', day: new Date(2024, 0, 3), note: null },
        { article: 2, qte: '5', day: new Date(2024, 1, 1), note: null },
      ],
    },
    customers: { columns: [{ column_name: 'id', data_type: 'bigint' }], rows: [{ id: 9007199254740993n }] },
    // As the BigQuery client hands them: NUMERIC as a Big.js number, TIMESTAMP
    // as a { value } holding an ISO text in UTC.
    payments: {
      columns: [{ column_name: 'amount', data_type: 'numeric' }, { column_name: 'code', data_type: 'string' }, { column_name: 'at', data_type: 'timestamp' }],
      rows: [{ amount: new (require('big.js'))('123.45'), code: new (require('big.js'))('7'), at: { value: '2024-03-04T05:06:07.123456Z' } }],
    },
  },
};

jest.mock('../utils/dbConnector', () => {
  const real = jest.requireActual('../utils/dbConnector');
  const fake = {
    getTables: async () => Object.keys(mockPg.tables),
    getColumns: async (t) => (mockPg.tables[t] ? mockPg.tables[t].columns : []),
    query: async (sql) => {
      mockPg.reads++;
      const name = Object.keys(mockPg.tables).find((t) => sql.includes(`FROM ${t.split('.').map((p) => `"${p}"`).join('.')}`));
      if (!name) throw new Error(`relation not found: ${sql}`);
      const n = Number((sql.match(/LIMIT (\d+)/) || [])[1]) || Infinity;
      return mockPg.tables[name].rows.slice(0, n);
    },
    close: () => {},
  };
  return { ...real, createConnection: (ds) => (ds && ds.db_type === 'postgres' ? fake : real.createConnection(ds)) };
});

const { buildApp, seedUser, seedDatasource, db } = require('./helpers/testApp');
const sourceCopies = require('../utils/sourceCopies');
const copyScheduler = require('../utils/copyScheduler');

const app = buildApp();
const as = (uid) => (r) => r.set('x-test-user', uid);

// A file retired is gone, or — Windows still holding it — queued for deletion.
const retired = (file) => !require('fs').existsSync(file)
  || !!db.prepare('SELECT 1 FROM pending_file_deletions WHERE path = ?').get(require('path').resolve(file));

async function importFile(uid, name, content) {
  const res = await request(app).post('/api/upload').use(as(uid)).attach('file', Buffer.from(content), name);
  expect(res.status).toBe(201);
  return res.body.datasource.id;
}

// A model on the database, the articles file linked: quantities per article name.
async function salesModel(u) {
  const pg = seedDatasource({ userId: u });
  const res = await request(app).post('/api/models').use(as(u)).send({ name: `m-${Math.random()}`, datasourceId: pg });
  const id = res.body.model.id;
  const link = await request(app).post(`/api/models/${id}/datasources`).use(as(u))
    .send({ datasourceId: await importFile(u, 'articles.csv', 'id_article,nom\n1,Armoire\n2,Chaise\n') });
  expect(link.status).toBe(201);
  const articles = `${link.body.datasource.alias}__articles`;
  db.prepare('UPDATE models SET selected_tables = ?, dimensions = ?, measures = ?, joins = ? WHERE id = ?').run(
    JSON.stringify(['sales.orders', articles]),
    JSON.stringify([
      { name: `${articles}.nom`, table: articles, column: 'nom', type: 'string', label: 'Article' },
      { name: 'sales.orders.day', table: 'sales.orders', column: 'day', type: 'date', label: 'Day' },
    ]),
    JSON.stringify([{ name: 'sales.orders.qte_sum', table: 'sales.orders', column: 'qte', aggregation: 'sum', label: 'Qte' }]),
    JSON.stringify([{ from_table: 'sales.orders', from_column: 'article', to_table: articles, to_column: 'id_article', cardinality: { from: '*', to: '1' } }]),
    id,
  );
  return { id, pg, articles };
}

async function qtyByArticle(u, m) {
  const res = await request(app).post(`/api/models/${m.id}/query`).use(as(u))
    .send({ dimensionNames: [`${m.articles}.nom`], measureNames: ['sales.orders.qte_sum'], bypassCache: true });
  expect(res.body.error).toBeUndefined();
  return Object.fromEntries(res.body.rows.map((r) => [r.Article, Number(r.Qte)]));
}

describe('A model combining a database and a file', () => {
  test('joins a copy of the database with the file, in DuckDB', async () => {
    const u = seedUser({ role: 'editor' });
    const m = await salesModel(u);
    expect(await qtyByArticle(u, m)).toEqual({ Armoire: 5, Chaise: 5 });

    const copy = sourceCopies.copyRow(m.id, m.pg);
    expect(copy.status).toBe('ready');
    expect(copy.tables).toEqual(['sales.orders']);
    expect(copy.row_counts).toEqual({ 'sales.orders': 3 });
    // Its SQL is DuckDB's now, whatever the own source is.
    const model = await request(app).get(`/api/models/${m.id}`).use(as(u));
    expect(model.body.model.db_type).toBe('duckdb');
  });

  test('the copy is read once, then served from the file', async () => {
    const u = seedUser({ role: 'editor' });
    const m = await salesModel(u);
    await qtyByArticle(u, m);
    const reads = mockPg.reads;
    await qtyByArticle(u, m);
    expect(mockPg.reads).toBe(reads);
  });

  test('the editor lists every table of the database, copied or not, with its columns', async () => {
    const u = seedUser({ role: 'editor' });
    const m = await salesModel(u);
    const tables = await request(app).get(`/api/models/${m.id}/tables`).use(as(u));
    expect(tables.body.tables.map((t) => t.name)).toEqual(expect.arrayContaining(['sales.orders', 'customers', m.articles]));
    const cols = await request(app).get(`/api/models/${m.id}/tables/customers/columns`).use(as(u));
    expect(cols.body.columns.map((c) => c.column_name)).toEqual(['id']);
    expect(sourceCopies.copyRow(m.id, m.pg)).toBeUndefined();
  });

  test('values keep their kind: dates, big integers, documents', async () => {
    const u = seedUser({ role: 'editor' });
    const m = await salesModel(u);
    db.prepare('UPDATE models SET selected_tables = ? WHERE id = ?').run(JSON.stringify(['sales.orders', 'customers', m.articles]), m.id);
    await request(app).post(`/api/models/${m.id}/copies/refresh`).use(as(u)).expect(200);
    const { connectionForModel, querySourceOf } = require('../utils/modelSources');
    const row = db.prepare('SELECT * FROM models WHERE id = ?').get(m.id);
    const conn = connectionForModel(row, querySourceOf(row));
    const orders = await conn.query('SELECT CAST(day AS VARCHAR) AS day, note FROM sales.orders ORDER BY day');
    expect(orders[0]).toEqual({ day: '2024-01-02', note: '{"a":1}' });
    const [c] = await conn.query('SELECT CAST(id AS VARCHAR) AS id FROM customers');
    expect(c.id).toBe('9007199254740993');
  });

  test('BigQuery values copy: a NUMERIC as its number, a TIMESTAMP as its time', async () => {
    const u = seedUser({ role: 'editor' });
    const m = await salesModel(u);
    db.prepare('UPDATE models SET selected_tables = ? WHERE id = ?').run(JSON.stringify(['sales.orders', 'payments', m.articles]), m.id);
    const refresh = await request(app).post(`/api/models/${m.id}/copies/refresh`).use(as(u));
    expect(refresh.body.error).toBeUndefined();
    expect(refresh.status).toBe(200);
    const { connectionForModel, querySourceOf } = require('../utils/modelSources');
    const row = db.prepare('SELECT * FROM models WHERE id = ?').get(m.id);
    const [p] = await connectionForModel(row, querySourceOf(row)).query('SELECT amount * 2 AS twice, code, CAST("at" AS VARCHAR) AS "at" FROM payments');
    expect(p).toEqual({ twice: 246.9, code: '7', at: '2024-03-04 05:06:07.123456' });
  });

  test('a refresh shows new rows; the copies route says when and how many', async () => {
    const u = seedUser({ role: 'editor' });
    const m = await salesModel(u);
    await qtyByArticle(u, m);
    mockPg.tables['sales.orders'].rows.push({ article: 2, qte: '10', day: new Date(2024, 2, 1), note: null });
    try {
      expect(await qtyByArticle(u, m)).toEqual({ Armoire: 5, Chaise: 5 });
      const res = await request(app).post(`/api/models/${m.id}/copies/refresh`).use(as(u));
      expect(res.status).toBe(200);
      expect(res.body.sources).toEqual([expect.objectContaining({ datasourceId: m.pg, status: 'ready', rows: 4, truncated: [] })]);
      expect(await qtyByArticle(u, m)).toEqual({ Armoire: 5, Chaise: 15 });
    } finally {
      mockPg.tables['sales.orders'].rows.pop();
    }
  });

  test('a table past the row cap is cut, and said so', async () => {
    const u = seedUser({ role: 'editor' });
    const m = await salesModel(u);
    process.env.OPENREPORT_COPY_MAX_ROWS = '2';
    try {
      const res = await request(app).post(`/api/models/${m.id}/copies/refresh`).use(as(u));
      expect(res.body.sources[0]).toEqual(expect.objectContaining({ rows: 2, truncated: ['sales.orders'] }));
    } finally {
      delete process.env.OPENREPORT_COPY_MAX_ROWS;
    }
  });

  test('copies are made again when due, never when manual', async () => {
    const u = seedUser({ role: 'editor' });
    const m = await salesModel(u);
    await qtyByArticle(u, m);
    const first = sourceCopies.copyRow(m.id, m.pg).file;
    const tomorrow = Date.now() + 25 * 3600e3;

    await request(app).put(`/api/models/${m.id}/copies`).use(as(u)).send({ refresh: 'manual' }).expect(200);
    await copyScheduler.refreshDue(tomorrow);
    expect(sourceCopies.copyRow(m.id, m.pg).file).toBe(first);

    await request(app).put(`/api/models/${m.id}/copies`).use(as(u)).send({ refresh: 'daily' }).expect(200);
    await copyScheduler.refreshDue(tomorrow);
    expect(sourceCopies.copyRow(m.id, m.pg).file).not.toBe(first);
    expect(retired(first)).toBe(true);

    expect((await request(app).put(`/api/models/${m.id}/copies`).use(as(u)).send({ refresh: 'often' })).status).toBe(400);
  });

  test('unlinking the last source drops the copy; the model reads its database live again', async () => {
    const u = seedUser({ role: 'editor' });
    const m = await salesModel(u);
    await qtyByArticle(u, m);
    const file = sourceCopies.copyRow(m.id, m.pg).file;
    const linked = db.prepare('SELECT datasource_id FROM model_datasources WHERE model_id = ?').get(m.id).datasource_id;
    db.prepare('UPDATE models SET selected_tables = ? WHERE id = ?').run(JSON.stringify(['sales.orders']), m.id);
    await request(app).delete(`/api/models/${m.id}/datasources/${linked}`).use(as(u)).expect(200);
    expect(sourceCopies.copyRow(m.id, m.pg)).toBeUndefined();
    expect(retired(file)).toBe(true);
    const model = await request(app).get(`/api/models/${m.id}`).use(as(u));
    expect(model.body.model.db_type).toBe('postgres');
  });

  test('a failed copy says why, and the last good one keeps serving', async () => {
    const u = seedUser({ role: 'editor' });
    const m = await salesModel(u);
    await qtyByArticle(u, m);
    const saved = mockPg.tables['sales.orders'];
    delete mockPg.tables['sales.orders'];
    try {
      const res = await request(app).post(`/api/models/${m.id}/copies/refresh`).use(as(u));
      expect(res.status).toBe(502);
      expect(res.body.error).toMatch(/sales\.orders/);
      expect(res.body.sources[0].status).toBe('failed');
      expect(await qtyByArticle(u, m)).toEqual({ Armoire: 5, Chaise: 5 });
    } finally {
      mockPg.tables['sales.orders'] = saved;
    }
  });

  test('only who may edit the model sees or refreshes its copies', async () => {
    const u = seedUser({ role: 'editor' });
    const stranger = seedUser({ role: 'editor' });
    const m = await salesModel(u);
    expect((await request(app).get(`/api/models/${m.id}/copies`).use(as(stranger))).status).toBeGreaterThanOrEqual(403);
    expect((await request(app).post(`/api/models/${m.id}/copies/refresh`).use(as(stranger))).status).toBeGreaterThanOrEqual(403);
  });

  test('deleting the model deletes its copies', async () => {
    const u = seedUser({ role: 'editor' });
    const m = await salesModel(u);
    await qtyByArticle(u, m);
    const file = sourceCopies.copyRow(m.id, m.pg).file;
    await request(app).delete(`/api/models/${m.id}`).use(as(u)).expect(200);
    expect(retired(file)).toBe(true);
  });
});

describe('Copy helpers', () => {
  test('source types land as wide DuckDB types', () => {
    expect(sourceCopies.duckTypeOf('integer')).toBe('BIGINT');
    expect(sourceCopies.duckTypeOf('NUMBER(10,2)')).toBe('DOUBLE');
    expect(sourceCopies.duckTypeOf('timestamp without time zone')).toBe('TIMESTAMP');
    expect(sourceCopies.duckTypeOf('DATETIME2')).toBe('TIMESTAMP');
    expect(sourceCopies.duckTypeOf('date')).toBe('DATE');
    expect(sourceCopies.duckTypeOf('boolean')).toBe('BOOLEAN');
    expect(sourceCopies.duckTypeOf('character varying(20)')).toBe('VARCHAR');
    expect(sourceCopies.duckTypeOf('STRUCT<a INT64>')).toBe('VARCHAR');
  });

  test('each dialect caps the read its own way', () => {
    expect(sourceCopies.selectAll('dbo.t', ['a'], 'mssql', 5)).toBe('SELECT TOP (5) [a] FROM [dbo].[t]');
    expect(sourceCopies.selectAll('t', ['a'], 'oracle', 5)).toMatch(/FETCH FIRST 5 ROWS ONLY$/);
    expect(sourceCopies.selectAll('s.t', ['a'], 'postgres', 5)).toBe('SELECT "a" FROM "s"."t" LIMIT 5');
  });

  test('a name with two dots is refused, plainly', () => {
    expect(() => sourceCopies.splitName('p.d.t')).toThrow(/at most one dot/);
    expect(sourceCopies.splitName('d.t')).toEqual({ schema: 'd', name: 't' });
  });

  test('BigQuery wrappers and buffers become plain values', () => {
    expect(sourceCopies.plainValue({ value: '2024-01-01' }, 'DATE')).toBe('2024-01-01');
    expect(sourceCopies.plainValue(Buffer.from('hi'), 'VARCHAR')).toBe('aGk=');
    expect(sourceCopies.plainValue('t', 'BOOLEAN')).toBe(true);
  });
});
