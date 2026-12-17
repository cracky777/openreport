// SQL tables (utils/sqlTables.js): tables of a connection written as a read
// query, read live — each query naming one gets it as a common table
// expression. The database is a stand-in here, recording what it is sent.
const request = require('supertest');

const mockDb = { sent: [], tables: ['orders', 'customers'] };

jest.mock('../utils/dbConnector', () => {
  const real = jest.requireActual('../utils/dbConnector');
  const { withSqlTablesConnector } = jest.requireActual('../utils/sqlTables');
  const fake = () => ({
    getTables: async () => mockDb.tables,
    getColumns: async (t) => (mockDb.tables.includes(t) ? [{ column_name: 'id', data_type: 'integer' }] : []),
    query: async (sql) => {
      mockDb.sent.push(sql);
      if (/boom/.test(sql)) throw new Error('relation "boom" does not exist');
      if (/empty_one/.test(sql)) return [];
      return [{ region: 'North', total: 12.5, n: 3, day: '2024-01-02' }, { region: 'South', total: 4, n: 1, day: '2024-01-03' }];
    },
    testConnection: async () => true,
    close: () => {},
  });
  return {
    ...real,
    createConnection: (ds) => (ds && ds.db_type === 'postgres' ? withSqlTablesConnector(fake(), ds) : real.createConnection(ds)),
  };
});

const sqlTables = require('../utils/sqlTables');
const { buildApp, seedUser, seedDatasource, db } = require('./helpers/testApp');

const app = buildApp();
const as = (uid) => (r) => r.set('x-test-user', uid);
const SALES = { name: 'sales_by_region', sql: 'SELECT region, SUM(amount) AS total, COUNT(*) AS n, MIN(day) AS day FROM orders GROUP BY region;' };

describe('what a SQL table may be', () => {
  test('one read query, named as an identifier, hiding no table of the database', () => {
    const { tables, errors } = sqlTables.validateSqlTables([
      SALES,
      { name: 'with_cte', sql: 'WITH x AS (SELECT 1 AS a) SELECT * FROM x' },
      { name: 'semi_in_text', sql: "SELECT 'a;b' AS v -- a ; in a comment" },
    ]);
    expect(errors).toEqual([]);
    expect(tables[0].sql).toBe('SELECT region, SUM(amount) AS total, COUNT(*) AS n, MIN(day) AS day FROM orders GROUP BY region');

    const bad = sqlTables.validateSqlTables([
      { name: 'drop_it', sql: 'DELETE FROM orders' },
      { name: 'two', sql: 'SELECT 1; DROP TABLE orders' },
      { name: '9lives', sql: 'SELECT 1' },
      { name: 'dup', sql: 'SELECT 1' }, { name: 'DUP', sql: 'SELECT 2' },
      { name: 'orders', sql: 'SELECT 1' },
      { name: 'empty', sql: '  ;' },
    ], { existing: ['orders'] });
    expect(bad.tables.map((t) => t.name)).toEqual(['dup']);
    expect(bad.errors.join('\n')).toMatch(/drop_it: A SQL table is a read query/);
    expect(bad.errors.join('\n')).toMatch(/two: Write one query only/);
    expect(bad.errors.join('\n')).toMatch(/9lives: a name starts with a letter/);
    expect(bad.errors.join('\n')).toMatch(/DUP: two SQL tables have this name/);
    expect(bad.errors.join('\n')).toMatch(/orders: the database already has a table/);
    expect(bad.errors.join('\n')).toMatch(/empty: The query is empty/);
  });
  test('nothing in it may change data, lock rows or write a file, even inside a WITH', () => {
    const writes = {
      'WITH x AS (DELETE FROM orders RETURNING *) SELECT * FROM x': 'DELETE',
      'WITH x AS (INSERT INTO orders VALUES (1) RETURNING *) SELECT * FROM x': 'INSERT',
      'WITH x AS (UPDATE orders SET amount = 0 RETURNING *) SELECT * FROM x': 'UPDATE',
      'SELECT * INTO copy_of_orders FROM orders': 'INTO',
      "SELECT region INTO OUTFILE '/tmp/x' FROM orders": 'INTO',
      'SELECT * FROM orders FOR UPDATE': 'UPDATE',
      'SELECT * FROM orders FOR SHARE': 'FOR SHARE',
      'WITH x AS (SELECT 1) SELECT * FROM x WHERE 1 = (SELECT 1 FROM (MERGE INTO t USING s ON 1 = 1) m)': 'MERGE',
    };
    for (const [sql, word] of Object.entries(writes)) {
      expect(sqlTables.cleanSql(sql).error).toMatch(new RegExp(`only reads: ${word} is not allowed`));
    }
    // Words of the data are no statements: names with an underscore, quoted names, texts, comments, functions.
    for (const sql of [
      'SELECT "update", update_date, created_at, deleted_flag FROM orders',
      "SELECT 'delete me' AS note, REPLACE(region, 'a', 'b') AS r FROM orders -- DROP TABLE orders",
      'SELECT [insert], `into` FROM orders /* TRUNCATE */',
    ]) expect(sqlTables.cleanSql(sql).error).toBeUndefined();
  });
});

describe('where a SQL table may read', () => {
  const BQ = { db_type: 'bigquery', db_name: 'my-proj', extra_config: JSON.stringify({ projectId: 'my-proj', dataset: 'sales' }) };
  test('BigQuery: the dataset of the connection, in its project', () => {
    for (const sql of [
      'SELECT * FROM orders',
      'SELECT * FROM sales.orders o JOIN `my-proj.sales.customers` c ON c.id = o.cid',
      'SELECT * FROM `my-proj`.sales.orders, sales.customers AS c',
      'SELECT EXTRACT(YEAR FROM o.day) AS y FROM orders o WHERE a IS DISTINCT FROM b.c',
      "SELECT * FROM orders WHERE note = 'from other-proj.x.y'",
      'WITH x AS (SELECT * FROM sales.orders) SELECT * FROM x, UNNEST(x.items) AS i',
    ]) expect(sqlTables.outsideOf(sql, BQ)).toBeNull();
    expect(sqlTables.outsideOf('SELECT * FROM `other-proj.sales.orders`', BQ))
      .toMatch(/other-proj\.sales\.orders is outside this connection: a SQL table reads the dataset my-proj\.sales only/);
    expect(sqlTables.outsideOf('SELECT * FROM orders o JOIN other-proj.ds.t ON 1 = 1', BQ)).toMatch(/other-proj\.ds\.t is outside/);
    expect(sqlTables.outsideOf('SELECT * FROM orders, (SELECT * FROM finance.ledger) l', BQ)).toMatch(/finance\.ledger is outside/);
    expect(sqlTables.outsideOf('SELECT * FROM orders, finance.ledger', BQ)).toMatch(/finance\.ledger is outside/);
    // A dataset written project.dataset names its own project.
    const pub = { db_type: 'bigquery', db_name: 'billing', extra_config: { projectId: 'billing', dataset: 'bigquery-public-data.thelook' } };
    expect(sqlTables.outsideOf('SELECT * FROM `bigquery-public-data.thelook.orders`', pub)).toBeNull();
    expect(sqlTables.outsideOf('SELECT * FROM `billing.thelook.orders`', pub)).toMatch(/outside/);
  });
  test('the other databases: their own database', () => {
    const my = { db_type: 'mysql', db_name: 'shop' };
    expect(sqlTables.outsideOf('SELECT o.id FROM shop.orders o JOIN customers c ON c.id = o.cid', my)).toBeNull();
    expect(sqlTables.outsideOf('SELECT * FROM hr.staff', my)).toMatch(/hr\.staff is outside this connection: a SQL table reads the database shop only/);
    const ms = { db_type: 'mssql', db_name: 'Shop' };
    expect(sqlTables.outsideOf('SELECT * FROM dbo.orders JOIN [shop].[dbo].[customers] c ON 1 = 1', ms)).toBeNull();
    expect(sqlTables.outsideOf('SELECT * FROM [HR].[dbo].[staff]', ms)).toMatch(/HR\.dbo\.staff is outside/);
    expect(sqlTables.outsideOf('SELECT * FROM linked.HR.dbo.staff', ms)).toMatch(/outside/);
    expect(sqlTables.outsideOf('SELECT * FROM other_db.public.t', { db_type: 'redshift', db_name: 'dev' })).toMatch(/outside/);
    expect(sqlTables.outsideOf('SELECT * FROM "DEV".public.t', { db_type: 'snowflake', db_name: 'dev' })).toBeNull();
    expect(sqlTables.outsideOf('SELECT * FROM staff@hr_link', { db_type: 'oracle', db_name: 'x' })).toMatch(/database link/);
    expect(sqlTables.outsideOf('SELECT * FROM hr.staff', { db_type: 'oracle', db_name: 'x' })).toBeNull();
    expect(sqlTables.outsideOf('SELECT * FROM other.s.t', { db_type: 'databricks', extra_config: { catalog: 'main' } })).toMatch(/the catalog main only/);
  });
  test('a connection refuses one, with the reason', () => {
    const { tables, errors } = sqlTables.validateSqlTables(
      [{ name: 'ok', sql: 'SELECT * FROM orders' }, { name: 'away', sql: 'SELECT * FROM `x.y.z`' }],
      { source: { db_type: 'bigquery', db_name: 'p', extra_config: { dataset: 'd' } } },
    );
    expect(tables.map((t) => t.name)).toEqual(['ok']);
    expect(errors).toEqual(['away: x.y.z is outside this connection: a SQL table reads the dataset p.d only. Another project or dataset gets its own connection.']);
  });
});

describe('how a query gets the SQL tables it names', () => {
  const t = [{ name: 'sales_by_region', sql: 'SELECT 1 AS a' }, { name: 'other', sql: 'SELECT 2 AS b' }];
  test('first, as common table expressions, only those it names', () => {
    expect(sqlTables.withSqlTables('SELECT * FROM "sales_by_region"', t, 'postgres'))
      .toBe('WITH "sales_by_region" AS (SELECT 1 AS a) SELECT * FROM "sales_by_region"');
    expect(sqlTables.withSqlTables('SELECT * FROM orders', t, 'postgres')).toBe('SELECT * FROM orders');
    // A longer name holding it is not it.
    expect(sqlTables.withSqlTables('SELECT * FROM sales_by_region_2024', t, 'postgres')).toBe('SELECT * FROM sales_by_region_2024');
  });
  test('added to a statement\'s own WITH, and after the AS of a CREATE TABLE', () => {
    expect(sqlTables.withSqlTables('WITH base AS (SELECT * FROM other) SELECT * FROM base', t, 'postgres'))
      .toBe('WITH "other" AS (SELECT 2 AS b), base AS (SELECT * FROM other) SELECT * FROM base');
    expect(sqlTables.withSqlTables('CREATE TABLE r1 AS SELECT * FROM other', t, 'postgres'))
      .toBe('CREATE TABLE r1 AS WITH "other" AS (SELECT 2 AS b) SELECT * FROM other');
  });
  test('quoted and capped in each dialect', () => {
    expect(sqlTables.previewSql(t[0], 'mssql', 5)).toBe('WITH [sales_by_region] AS (SELECT 1 AS a) SELECT TOP (5) * FROM [sales_by_region]');
    expect(sqlTables.previewSql(t[0], 'mysql', 5)).toBe('WITH `sales_by_region` AS (SELECT 1 AS a) SELECT * FROM `sales_by_region` LIMIT 5');
    expect(sqlTables.previewSql(t[0], 'oracle', 5)).toMatch(/FETCH FIRST 5 ROWS ONLY$/);
  });
});

describe('a connection with SQL tables', () => {
  let admin;
  beforeAll(() => { admin = seedUser({ role: 'admin' }); });
  beforeEach(() => { mockDb.sent = []; });

  test('saves them, lists them as tables, reads their columns, and runs them live in each query', async () => {
    const ds = seedDatasource({ userId: admin });
    const save = await request(app).put(`/api/datasources/${ds}`).use(as(admin))
      .send({ name: 'pg', dbType: 'postgres', host: 'db.example.com', dbName: 'shop', sqlTables: [SALES] });
    expect(save.status).toBe(200);
    expect((await request(app).get(`/api/datasources/${ds}`).use(as(admin))).body.datasource.sql_tables)
      .toEqual([{ name: 'sales_by_region', sql: SALES.sql.replace(/;$/, '') }]);

    const tables = await request(app).get(`/api/datasources/${ds}/tables`).use(as(admin));
    expect(JSON.stringify(tables.body)).toContain('sales_by_region');
    const cols = await request(app).get(`/api/datasources/${ds}/tables/sales_by_region/columns`).use(as(admin));
    expect(cols.body.columns).toEqual([
      { column_name: 'region', data_type: 'varchar', is_nullable: 'YES' },
      { column_name: 'total', data_type: 'double', is_nullable: 'YES' },
      { column_name: 'n', data_type: 'bigint', is_nullable: 'YES' },
      { column_name: 'day', data_type: 'date', is_nullable: 'YES' },
    ]);

    // A model on it: the visual's query carries the SQL table.
    const model = await request(app).post('/api/models').use(as(admin)).send({ name: `m-${Math.random()}`, datasourceId: ds });
    // The model editor tells a SQL table from a table of the database.
    const pick = await request(app).get(`/api/models/${model.body.model.id}/tables`).use(as(admin));
    expect(pick.body.tables.find((t) => t.name === 'sales_by_region')).toMatchObject({ sqlTable: true, sourceName: 'pg' });
    expect(pick.body.tables.find((t) => t.name === 'orders').sqlTable).toBeUndefined();
    db.prepare('UPDATE models SET selected_tables = ?, dimensions = ?, measures = ? WHERE id = ?').run(
      JSON.stringify(['sales_by_region']),
      JSON.stringify([{ name: 'sales_by_region.region', table: 'sales_by_region', column: 'region', type: 'string', label: 'Region' }]),
      JSON.stringify([{ name: 'sales_by_region.total_sum', table: 'sales_by_region', column: 'total', aggregation: 'sum', label: 'Total' }]),
      model.body.model.id,
    );
    mockDb.sent = [];
    const q = await request(app).post(`/api/models/${model.body.model.id}/query`).use(as(admin))
      .send({ dimensionNames: ['sales_by_region.region'], measureNames: ['sales_by_region.total_sum'], bypassCache: true });
    expect(q.body.error).toBeUndefined();
    const sent = mockDb.sent.find((s) => /SUM/.test(s) && /"sales_by_region"\./.test(s));
    expect(sent).toMatch(/^WITH "sales_by_region" AS \(SELECT region, SUM\(amount\)/);
  });

  test('refuses a query that writes, a name the database has, and SQL tables on an imported file', async () => {
    const ds = seedDatasource({ userId: admin });
    const put = (sqlTablesList) => request(app).put(`/api/datasources/${ds}`).use(as(admin))
      .send({ name: 'pg2', dbType: 'postgres', host: 'db.example.com', dbName: 'shop', sqlTables: sqlTablesList });
    expect((await put([{ name: 'x', sql: 'UPDATE orders SET a = 1' }])).body.error).toMatch(/read query/);
    expect((await put([{ name: 'orders', sql: 'SELECT 1' }])).body.error).toMatch(/already has a table/);
    expect(db.prepare('SELECT sql_tables FROM datasources WHERE id = ?').get(ds).sql_tables).toBe('[]');
    // Not sent: kept as they are.
    await put([SALES]);
    await request(app).put(`/api/datasources/${ds}`).use(as(admin)).send({ name: 'pg2', dbType: 'postgres', host: 'db.example.com', dbName: 'shop' });
    expect(JSON.parse(db.prepare('SELECT sql_tables FROM datasources WHERE id = ?').get(ds).sql_tables)).toHaveLength(1);
  });

  test('a preview shows the first rows and columns, or the database\'s error', async () => {
    const ds = seedDatasource({ userId: admin });
    const ok = await request(app).post(`/api/datasources/${ds}/sql-tables/preview`).use(as(admin)).send({ name: 'p', sql: 'SELECT region FROM orders' });
    expect(ok.status).toBe(200);
    expect(ok.body.rows).toHaveLength(2);
    expect(mockDb.sent.at(-1)).toBe('WITH "p" AS (SELECT region FROM orders) SELECT * FROM "p" LIMIT 20');
    const ko = await request(app).post(`/api/datasources/${ds}/sql-tables/preview`).use(as(admin)).send({ name: 'p', sql: 'SELECT * FROM boom' });
    expect(ko.status).toBe(400);
    expect(ko.body.error).toMatch(/boom/);
    // Before the connection is saved: from the form's settings.
    const unsaved = await request(app).post('/api/datasources/sql-tables/preview').use(as(admin))
      .send({ name: 'p', sql: 'SELECT 1', connection: { dbType: 'postgres', host: 'db.example.com', dbName: 'shop' } });
    expect(unsaved.status).toBe(200);
  });

  test('a SQL table returning no row says why its columns cannot be read', async () => {
    const ds = seedDatasource({ userId: admin });
    await request(app).put(`/api/datasources/${ds}`).use(as(admin))
      .send({ name: 'pg3', dbType: 'postgres', host: 'db.example.com', dbName: 'shop', sqlTables: [{ name: 'empty_one', sql: 'SELECT 1 WHERE false' }] });
    const cols = await request(app).get(`/api/datasources/${ds}/tables/empty_one/columns`).use(as(admin));
    expect(JSON.stringify(cols.body)).toMatch(/returns no row/);
  });

  test('only who may change the connection writes or previews its SQL tables', async () => {
    const owner = seedUser({ role: 'editor' });
    const other = seedUser({ role: 'editor' });
    const ds = seedDatasource({ userId: owner });
    const res = await request(app).post(`/api/datasources/${ds}/sql-tables/preview`).use(as(other)).send({ name: 'p', sql: 'SELECT 1' });
    expect([403, 404]).toContain(res.status);
    expect(mockDb.sent).toEqual([]);
  });
});
