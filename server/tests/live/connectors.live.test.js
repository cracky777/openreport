// Live connector check: runs only when LIVE_CONNECTORS names the engines to
// reach, e.g.
//
//   LIVE_CONNECTORS=postgres,mysql npx jest tests/live
//
// Each engine is a throwaway database (see LIVE below: the docker run lines
// in its comment). The test goes through the API the app uses — test,
// create, list tables, columns, relationships, then widget queries — over
// tables and columns whose names mix capitals, spaces, an apostrophe, an
// accent, a reserved word and a double quote, and values with quotes and a
// backslash. What the unit tests cannot see: what each real engine answers.
const request = require('supertest');
const { buildApp, seedUser, seedModel, db } = require('../helpers/testApp');
const { createConnection } = require('../../utils/dbConnector');

process.env.OPENREPORT_PREVIEW_CONNECTORS = 'all';

const PASSWORD = 'Test_pass1';
const LIVE = {
  // docker run -d -e POSTGRES_PASSWORD=Test_pass1 -p 15432:5432 postgres:16
  postgres: { dbType: 'postgres', host: '127.0.0.1', port: 15432, dbName: 'postgres', dbUser: 'postgres', dbPassword: PASSWORD, extraConfig: { disableSsl: true } },
  // docker run -d -e MYSQL_ROOT_PASSWORD=Test_pass1 -e MYSQL_DATABASE=shop -p 13306:3306 mysql:8.4
  mysql: { dbType: 'mysql', host: '127.0.0.1', port: 13306, dbName: 'shop', dbUser: 'root', dbPassword: PASSWORD, extraConfig: { allowSelfSignedCert: true } },
  // docker run -d -e MARIADB_ROOT_PASSWORD=Test_pass1 -e MARIADB_DATABASE=shop -p 13307:3306 mariadb:11
  mariadb: { dbType: 'mysql', host: '127.0.0.1', port: 13307, dbName: 'shop', dbUser: 'root', dbPassword: PASSWORD, extraConfig: { disableSsl: true } },
  // docker run -d -e ACCEPT_EULA=Y -e MSSQL_SA_PASSWORD=Test_pass1 -p 11433:1433 mcr.microsoft.com/mssql/server:2022-latest
  mssql: { dbType: 'mssql', host: '127.0.0.1', port: 11433, dbName: 'master', dbUser: 'sa', dbPassword: PASSWORD, extraConfig: { allowSelfSignedCert: true } },
  // docker run -d -e CLICKHOUSE_PASSWORD=Test_pass1 -e CLICKHOUSE_DB=shop -p 18123:8123 clickhouse/clickhouse-server
  clickhouse: { dbType: 'clickhouse', host: '127.0.0.1', port: 18123, dbName: 'shop', dbUser: 'default', dbPassword: PASSWORD, extraConfig: {} },
  // docker run -d -e ORACLE_PASSWORD=Test_pass1 -e APP_USER=shop -e APP_USER_PASSWORD=Test_pass1 -p 11521:1521 gvenzl/oracle-free:slim-faststart
  oracle: { dbType: 'oracle', host: '127.0.0.1', port: 11521, dbName: 'FREEPDB1', dbUser: 'shop', dbPassword: PASSWORD, extraConfig: {} },
};

// How each engine quotes a name and spells the column types.
const ENGINES = {
  postgres: { schema: { create: 'CREATE SCHEMA IF NOT EXISTS "Sales"', name: 'Sales' }, q: (n) => `"${n.replace(/"/g, '""')}"`, int: 'INTEGER', dec: 'NUMERIC(10,2)', txt: 'VARCHAR(100)', date: 'DATE', weird: true },
  mysql: { q: (n) => `\`${n}\``, int: 'INT', dec: 'DECIMAL(10,2)', txt: 'VARCHAR(100)', date: 'DATE', weird: true },
  mssql: { schema: { create: "IF SCHEMA_ID('Sales') IS NULL EXEC('CREATE SCHEMA [Sales]')", name: 'Sales' }, q: (n) => `[${n}]`, int: 'INT', dec: 'DECIMAL(10,2)', txt: 'NVARCHAR(100)', date: 'DATE', weird: true, unicode: true },
  clickhouse: { q: (n) => `\`${n}\``, int: 'Int32', dec: 'Decimal(10,2)', txt: 'String', date: 'Date', weird: true, engine: ' ENGINE = MergeTree ORDER BY tuple()' },
  // Oracle allows no double quote inside a quoted name.
  oracle: { q: (n) => `"${n}"`, int: 'NUMBER(10)', dec: 'NUMBER(10,2)', txt: 'VARCHAR2(100)', date: 'DATE', weird: false, oracleDates: true },
};
ENGINES.mariadb = ENGINES.mysql;

const TABLES = {
  Customers: [['CustomerID', 'int'], ['Full Name', 'txt'], ['country', 'txt'], ["Ville d'été", 'txt'], ['select', 'txt']],
  orders: [['id', 'int'], ['customer_id', 'int'], ['Amount', 'dec'], ['order date', 'date'], ['status', 'txt']],
  UPPER_T: [['CODE', 'txt'], ['VALUE', 'int']],
  'Order Lines': [['line id', 'int'], ['Qty', 'int']],
};
const ROWS = {
  Customers: [
    [1, "Zoë O'Neil", 'FR', "L'Haÿ", 'a'],
    [2, 'Bob "Bobby" Smith', 'US', 'Boston', 'b'],
    [3, 'Ann\\Lee', 'FR', 'Paris', 'c'],
  ],
  orders: [
    [1, 1, 10.5, '2026-01-15', "it's"],
    [2, 1, 20, '2026-02-10', 'say "x"'],
    [3, 2, 5.25, '2026-02-20', 'back\\slash'],
    [4, 3, 100, '2026-03-01', 'plain'],
  ],
  UPPER_T: [['A', 1], ['B', 2]],
  'Order Lines': [[1, 3], [2, 4]],
};
const WEIRD = { name: 'weird', cols: [['id', 'int'], ['Say "hi"', 'txt']], rows: [[1, 'ok']] };

const literal = (v, kind, e) => {
  if (typeof v === 'number') return String(v);
  if (kind === 'date' && e.oracleDates) return `DATE '${v}'`;
  const s = `'${String(v).replace(/'/g, "''")}'`;
  return e.unicode ? `N${s}` : s;
};

const app = buildApp();
const wanted = String(process.env.LIVE_CONNECTORS || '').split(',').map((s) => s.trim()).filter(Boolean);
const engines = wanted.filter((n) => LIVE[n]);

if (!engines.length) {
  test.skip('LIVE_CONNECTORS not set: no live connector checked', () => {});
}

const suite = (name) => {
  const conf = LIVE[name];
  const e = ENGINES[name];
  const tables = { ...TABLES, ...(e.weird ? { [WEIRD.name]: WEIRD.cols } : {}) };
  const rows = { ...ROWS, ...(e.weird ? { [WEIRD.name]: WEIRD.rows } : {}) };
  let owner;
  let dsId;
  let listed;
  const tableOf = (t) => listed.find((n) => n === t || n.endsWith(`.${t}`));

  beforeAll(async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    owner = seedUser({ role: 'editor' });
    const conn = createConnection({
      db_type: conf.dbType, host: conf.host, port: conf.port, db_name: conf.dbName,
      db_user: conf.dbUser, db_password: conf.dbPassword, extra_config: conf.extraConfig,
    });
    for (const [t, cols] of Object.entries(tables)) {
      try { await conn.executeDDL(`DROP TABLE ${e.q(t)}`); } catch { /* first run */ }
      await conn.executeDDL(`CREATE TABLE ${e.q(t)} (${cols.map(([c, k]) => `${e.q(c)} ${e[k]}`).join(', ')})${e.engine || ''}`);
      for (const r of rows[t]) {
        // MySQL reads a backslash in a literal as an escape: double it there.
        const vals = r.map((v, i) => {
          let lit = literal(v, cols[i][1], e);
          if ((name === 'mysql' || name === 'mariadb' || name === 'clickhouse') && typeof v === 'string') lit = lit.replace(/\\/g, '\\\\');
          return lit;
        });
        await conn.executeDDL(`INSERT INTO ${e.q(t)} (${cols.map(([c]) => e.q(c)).join(', ')}) VALUES (${vals.join(', ')})`);
      }
    }
    if (e.schema) {
      await conn.executeDDL(e.schema.create);
      const t = `${e.q(e.schema.name)}.${e.q('Items')}`;
      try { await conn.executeDDL(`DROP TABLE ${t}`); } catch { /* first run */ }
      await conn.executeDDL(`CREATE TABLE ${t} (${e.q('Item Name')} ${e.txt}, ${e.q('Price')} ${e.dec})`);
      await conn.executeDDL(`INSERT INTO ${t} VALUES ('x''y', 1.5)`);
      await conn.executeDDL(`INSERT INTO ${t} VALUES ('z', 2)`);
    }
    await conn.close();
  }, 120000);

  afterAll(() => { jest.restoreAllMocks(); });

  test('test, then create the connection', async () => {
    const t = await request(app).post('/api/datasources/test').set('x-test-user', owner).send(conf);
    expect(t.body).toMatchObject({ success: true });
    const c = await request(app).post('/api/datasources').set('x-test-user', owner).send({ name: `live-${name}`, ...conf });
    expect(c.status).toBeLessThan(300);
    dsId = c.body.datasource?.id;
    expect(dsId).toBeTruthy();
  });

  test('lists every table, names as written', async () => {
    const r = await request(app).get(`/api/datasources/${dsId}/tables`).set('x-test-user', owner);
    expect(r.status).toBe(200);
    listed = (r.body.tables || r.body).map((x) => (typeof x === 'string' ? x : x.name || x.table));
    for (const t of Object.keys(tables)) expect(tableOf(t)).toBeTruthy();
  });

  test('lists every column with its name and type', async () => {
    for (const [t, cols] of Object.entries(tables)) {
      const r = await request(app).get(`/api/datasources/${dsId}/tables/${encodeURIComponent(tableOf(t))}/columns`).set('x-test-user', owner);
      expect(r.status).toBe(200);
      const got = (r.body.columns || r.body);
      expect(got.map((c) => c.column_name)).toEqual(cols.map(([c]) => c));
      for (const c of got) expect(c.data_type).toBeTruthy();
    }
  });

  if (e.schema) {
    test('a table in another schema, with a space in its columns', async () => {
      const t = listed.find((n) => n === `${e.schema.name}.Items`);
      expect(t).toBeTruthy();
      const r = await request(app).get(`/api/datasources/${dsId}/tables/${encodeURIComponent(t)}/columns`).set('x-test-user', owner);
      expect(r.body.columns.map((c) => c.column_name)).toEqual(['Item Name', 'Price']);
      const m = seedModel({
        userId: owner, datasourceId: dsId, selectedTables: [t],
        dimensions: [{ name: 'i.name', table: t, column: 'Item Name', type: 'string', label: 'Item Name' }],
        measures: [{ name: 'i.price', table: t, column: 'Price', aggregation: 'sum', label: 'Price' }],
      });
      const q = await request(app).post(`/api/models/${m}/query`).set('x-test-user', owner)
        .send({ bypassCache: true, dimensionNames: ['i.name'], measureNames: ['i.price'], filters: { 'i.name': ["x'y"] } });
      expect(q.status).toBe(200);
      expect(q.body.rows.map((x) => [x['Item Name'], Number(x.Price)])).toEqual([["x'y", 1.5]]);
    });
  }

  test('detects the relationships', async () => {
    const r = await request(app).post(`/api/datasources/${dsId}/relationships`).set('x-test-user', owner)
      .send({ tables: [tableOf('Customers'), tableOf('orders')] });
    expect(r.status).toBe(200);
  });

  describe('widget queries', () => {
    let model;
    const C = () => tableOf('Customers');
    const O = () => tableOf('orders');
    const query = (body) => request(app).post(`/api/models/${model}/query`).set('x-test-user', owner).send({ bypassCache: true, ...body });
    const ok = (r) => {
      if (r.status !== 200) throw new Error(`${r.status} ${r.body.error || JSON.stringify(r.body)}\n${r.body.sql || ''}`);
      return r.body.rows || r.body.data;
    };
    const num = (v) => Number(v);

    beforeAll(() => {
      const c = C();
      const o = O();
      model = seedModel({
        userId: owner, datasourceId: dsId,
        selectedTables: [c, o, tableOf('UPPER_T'), ...(e.weird ? [tableOf('weird')] : [])],
        joins: [{ from_table: o, from_column: 'customer_id', to_table: c, to_column: 'CustomerID', join_type: 'left', cardinality: { from: '*', to: '1' } }],
        dimensions: [
          { name: 'c.full', table: c, column: 'Full Name', type: 'string', label: 'Full Name' },
          { name: 'c.country', table: c, column: 'country', type: 'string', label: 'country' },
          { name: 'c.ville', table: c, column: "Ville d'été", type: 'string', label: "Ville d'été" },
          { name: 'c.select', table: c, column: 'select', type: 'string', label: 'select' },
          { name: 'o.status', table: o, column: 'status', type: 'string', label: 'status' },
          { name: 'o.date', table: o, column: 'order date', type: 'date', label: 'order date' },
          { name: 'o.ym', table: o, column: 'order date', type: 'string', label: 'order date (Year-month)', datePartOf: 'o.date', datePart: 'year_month' },
          { name: 'o.year', table: o, column: 'order date', type: 'integer', label: 'order date (Year)', datePartOf: 'o.date', datePart: 'num_year' },
          { name: 'u.code', table: tableOf('UPPER_T'), column: 'CODE', type: 'string', label: 'CODE' },
          ...(e.weird ? [{ name: 'w.say', table: tableOf('weird'), column: 'Say "hi"', type: 'string', label: 'Say "hi"' }] : []),
        ],
        measures: [
          { name: 'o.amount', table: o, column: 'Amount', aggregation: 'sum', label: 'Amount' },
          { name: 'o.avg', table: o, column: 'Amount', aggregation: 'avg', label: 'Average' },
          { name: 'o.count', table: o, column: 'id', aggregation: 'count', label: "Nb d'ordres" },
          { name: 'o.dcount', table: o, column: 'customer_id', aggregation: 'count_distinct', label: 'Clients' },
          { name: 'u.value', table: tableOf('UPPER_T'), column: 'VALUE', aggregation: 'sum', label: 'VALUE' },
          ...(e.weird ? [{ name: 'w.count', table: tableOf('weird'), column: 'Say "hi"', aggregation: 'count', label: 'n' }] : []),
        ],
      });
    });

    test('a measure by a dimension across the join', async () => {
      const rows = ok(await query({ dimensionNames: ['c.full'], measureNames: ['o.amount'] }));
      const byName = Object.fromEntries(rows.map((r) => [r['Full Name'], num(r.Amount)]));
      expect(byName).toEqual({ "Zoë O'Neil": 30.5, 'Bob "Bobby" Smith': 5.25, 'Ann\\Lee': 100 });
    });

    test('columns with an apostrophe, an accent and a reserved name', async () => {
      const rows = ok(await query({ dimensionNames: ['c.ville', 'c.select'], measureNames: ['o.count'] }));
      expect(rows.map((r) => r["Ville d'été"]).sort()).toEqual(['Boston', "L'Haÿ", 'Paris']);
      expect(rows.map((r) => r.select).sort()).toEqual(['a', 'b', 'c']);
      expect(rows.map((r) => num(r["Nb d'ordres"])).sort()).toEqual([1, 1, 2]);
    });

    test('a table and columns in capitals', async () => {
      const rows = ok(await query({ dimensionNames: ['u.code'], measureNames: ['u.value'] }));
      expect(rows.map((r) => [r.CODE, num(r.VALUE)]).sort()).toEqual([['A', 1], ['B', 2]]);
    });

    test('a table with a space in its name', async () => {
      const t = tableOf('Order Lines');
      const m = seedModel({
        userId: owner, datasourceId: dsId, selectedTables: [t],
        dimensions: [{ name: 'l.id', table: t, column: 'line id', type: 'integer', label: 'line id' }],
        measures: [{ name: 'l.qty', table: t, column: 'Qty', aggregation: 'sum', label: 'Qty' }],
      });
      const q = await request(app).post(`/api/models/${m}/query`).set('x-test-user', owner)
        .send({ bypassCache: true, dimensionNames: [], measureNames: ['l.qty'] });
      expect(ok(q).map((x) => Number(x.Qty))).toEqual([7]);
    });

    if (e.weird) {
      test('a column with a double quote in its name', async () => {
        const rows = ok(await query({ dimensionNames: ['w.say'], measureNames: ['w.count'] }));
        expect(rows).toHaveLength(1);
        expect(rows[0]['Say "hi"']).toBe('ok');
      });
    }

    test.each([["it's"], ['say "x"'], ['back\\slash']])('a slicer on the value %s', async (value) => {
      const rows = ok(await query({ dimensionNames: ['o.status'], measureNames: ['o.count'], filters: { 'o.status': [value] } }));
      expect(rows.map((r) => r.status)).toEqual([value]);
    });

    test.each([['contains', "'s"], ['contains', '"x'], ['eq', 'back\\slash'], ['starts_with', 'IT'], ['not_in', ["it's", 'plain']]])(
      'a widget filter %s %p', async (op, value) => {
        const rows = ok(await query({ dimensionNames: ['o.status'], measureNames: ['o.count'], widgetFilters: [{ field: 'o.status', op, value }] }));
        expect(rows.length).toBeGreaterThan(0);
      },
    );

    test('a filter on a name with an apostrophe in a column with a space', async () => {
      const rows = ok(await query({ dimensionNames: ['c.full'], measureNames: ['o.amount'], filters: { 'c.full': ["Zoë O'Neil"] } }));
      expect(rows).toHaveLength(1);
      expect(num(rows[0].Amount)).toBe(30.5);
    });

    test('dates by month and by year, on a column with a space', async () => {
      const ym = ok(await query({ dimensionNames: ['o.ym'], measureNames: ['o.amount'] }));
      expect(ym.map((r) => String(r['order date (Year-month)'])).sort()).toEqual(['2026-01', '2026-02', '2026-03']);
      const y = ok(await query({ dimensionNames: ['o.year'], measureNames: ['o.amount'] }));
      expect(y.map((r) => num(r['order date (Year)']))).toEqual([2026]);
    });

    test('average, distinct count, sort and limit', async () => {
      const rows = ok(await query({ dimensionNames: ['c.country'], measureNames: ['o.avg', 'o.dcount'], limit: 1 }));
      expect(rows).toHaveLength(1);
      const all = ok(await query({ dimensionNames: ['c.country'], measureNames: ['o.avg', 'o.dcount'] }));
      const fr = all.find((r) => r.country === 'FR');
      expect(num(fr.Clients)).toBe(2);
      expect(num(fr.Average)).toBeCloseTo((10.5 + 20 + 100) / 3, 2);
    });

    test('a calculated measure in the engine quotes', async () => {
      const ref = (t, c) => `${e.q(t.includes('.') ? t.split('.').pop() : t)}.${e.q(c)}`;
      const rows = ok(await query({
        dimensionNames: ['c.country'], measureNames: ['_x.double'],
        extraMeasures: [{ name: '_x.double', label: 'Double', table: O(), column: '', aggregation: 'custom', expression: `SUM(${ref(O(), 'Amount')}) * 2` }],
      }));
      expect(num(rows.find((r) => r.country === 'US').Double)).toBeCloseTo(10.5, 2);
    });

    test('a calculated measure in double quotes, as the editor writes it', async () => {
      const rows = ok(await query({
        dimensionNames: ['c.country'], measureNames: ['_x.dq'],
        extraMeasures: [{ name: '_x.dq', label: 'DQ', table: O(), column: '', aggregation: 'custom', expression: `SUM("${O().split('.').pop()}"."Amount")` }],
      }));
      expect(num(rows.find((r) => r.country === 'US').DQ)).toBeCloseTo(5.25, 2);
    });
  });

  // Multi-source: the database is copied into DuckDB and joined to a file.
  // The copy reads every table and column by its name, quotes included.
  test('combined with a file: copied to DuckDB, then joined', async () => {
    const c = tableOf('Customers');
    const o = tableOf('orders');
    const created = await request(app).post('/api/models').set('x-test-user', owner).send({ name: `combined-${name}`, datasourceId: dsId });
    const id = created.body.model.id;
    const up = await request(app).post('/api/upload').set('x-test-user', owner)
      .attach('file', Buffer.from("code,Pays\nFR,France\nUS,États-Unis\n"), 'pays.csv');
    expect(up.status).toBe(201);
    const link = await request(app).post(`/api/models/${id}/datasources`).set('x-test-user', owner).send({ datasourceId: up.body.datasource.id });
    expect(link.status).toBe(201);
    const pays = `${link.body.datasource.alias}__pays`;
    db.prepare('UPDATE models SET selected_tables = ?, dimensions = ?, measures = ?, joins = ? WHERE id = ?').run(
      JSON.stringify([c, o, pays]),
      JSON.stringify([
        { name: 'p.pays', table: pays, column: 'Pays', type: 'string', label: 'Pays' },
        { name: 'c.full', table: c, column: 'Full Name', type: 'string', label: 'Full Name' },
        { name: 'c.ville', table: c, column: "Ville d'été", type: 'string', label: "Ville d'été" },
        { name: 'o.ym', table: o, column: 'order date', type: 'string', label: 'Mois', datePartOf: 'o.date', datePart: 'year_month' },
      ]),
      JSON.stringify([{ name: 'o.amount', table: o, column: 'Amount', aggregation: 'sum', label: 'Amount' }]),
      JSON.stringify([
        { from_table: o, from_column: 'customer_id', to_table: c, to_column: 'CustomerID', join_type: 'left', cardinality: { from: '*', to: '1' } },
        { from_table: c, from_column: 'country', to_table: pays, to_column: 'code', join_type: 'left', cardinality: { from: '*', to: '1' } },
      ]),
      id,
    );
    const q = (body) => request(app).post(`/api/models/${id}/query`).set('x-test-user', owner).send({ bypassCache: true, ...body });
    const r1 = await q({ dimensionNames: ['p.pays'], measureNames: ['o.amount'] });
    if (r1.status !== 200) throw new Error(`${r1.status} ${r1.body.error}`);
    expect(Object.fromEntries(r1.body.rows.map((x) => [x.Pays, Number(x.Amount)]))).toEqual({ France: 130.5, 'États-Unis': 5.25 });
    const r2 = await q({ dimensionNames: ['c.ville', 'o.ym'], measureNames: ['o.amount'], filters: { 'c.full': ["Zoë O'Neil"] } });
    if (r2.status !== 200) throw new Error(`${r2.status} ${r2.body.error}`);
    expect(r2.body.rows.map((x) => [x["Ville d'été"], String(x.Mois), Number(x.Amount)]).sort()).toEqual([["L'Haÿ", '2026-01', 10.5], ["L'Haÿ", '2026-02', 20]]);
  });
};

if (engines.length) describe.each(engines)('%s', suite);
