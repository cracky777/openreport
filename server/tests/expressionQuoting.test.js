const { requoteQualifiedRefs, backticksToAnsi } = require('../utils/sqlDialect');
const { extractColumnRefsFromExpression } = require('../utils/columnTypeResolver');
const { expressionTables, dimensionTables } = require('../utils/sqlBuilder/dimensionTables');
const { factsForMeasure } = require('../utils/measureType/plan');

// People write field references as "table"."column" whatever the engine (the
// expression editor inserts that form). BigQuery reads "x" as a string and
// refused every such expression; the server now quotes them its own way when
// the query runs.
describe('requoteQualifiedRefs', () => {
  test('BigQuery: qualified refs in backticks', () => {
    expect(requoteQualifiedRefs('SUM("orders"."amount") / COUNT(DISTINCT "ds"."customers"."id")', 'bigquery'))
      .toBe('SUM(`orders`.`amount`) / COUNT(DISTINCT `ds`.`customers`.`id`)');
  });

  test('BigQuery: a lone "France" stays a string', () => {
    expect(requoteQualifiedRefs('CASE WHEN "t"."country" = "France" THEN 1 END', 'bigquery'))
      .toBe('CASE WHEN `t`.`country` = "France" THEN 1 END');
  });

  test('strings, comments and backtick identifiers are left alone', () => {
    const sql = 'CONCAT("t"."a", \'x"."y\\\'s\', `t`.`b`) -- "c"."d"';
    expect(requoteQualifiedRefs(sql, 'bigquery')).toBe('CONCAT(`t`.`a`, \'x"."y\\\'s\', `t`.`b`) -- "c"."d"');
    expect(requoteQualifiedRefs('/* "a"."b" */ "a"."b"', 'bigquery')).toBe('/* "a"."b" */ `a`.`b`');
  });

  test('half-quoted refs and spaces around the dot', () => {
    expect(requoteQualifiedRefs('"t".c + t."c" + "t" . "c"', 'bigquery')).toBe('`t`.c + t.`c` + `t` . `c`');
  });

  test('each engine its own quotes; ANSI engines untouched', () => {
    expect(requoteQualifiedRefs('SUM("t"."a")', 'mssql')).toBe('SUM([t].[a])');
    expect(requoteQualifiedRefs('SUM("t"."we""ird")', 'mysql')).toBe('SUM(`t`.`we"ird`)');
    for (const t of ['postgres', 'duckdb', 'snowflake', 'oracle']) {
      expect(requoteQualifiedRefs('SUM("t"."a")', t)).toBe('SUM("t"."a")');
    }
  });

  test('BigQuery arrays are not read as MSSQL brackets', () => {
    expect(requoteQualifiedRefs('"t"."arr"[OFFSET(0)]', 'bigquery')).toBe('`t`.`arr`[OFFSET(0)]');
  });
});

// Someone writing BigQuery by hand writes `t`.`c`: the parsers that decide
// which tables an expression reads (joins, row-level security, the cache)
// must read it too.
describe('backtick refs are read like ANSI ones', () => {
  test('backticksToAnsi skips string literals', () => {
    expect(backticksToAnsi('SUM(`t`.`a`) + \'`x`\'')).toBe('SUM("t"."a") + \'`x`\'');
  });

  test('column refs, tables of an expression, facts of a measure', () => {
    expect(extractColumnRefsFromExpression('SUM(`ds`.`orders`.`amount`)')).toEqual([{ table: 'ds.orders', column: 'amount' }]);
    expect(expressionTables('SUM(`orders`.`amount`) / COUNT(`customers`.`id`)', []).sort()).toEqual(['customers', 'orders']);
    expect(dimensionTables({ table: 'orders', expression: 'CONCAT(`customers`.`name`, "!")' }, []).sort()).toEqual(['customers', 'orders']);
    const m = { name: 'm', aggregation: 'custom', expression: 'SUM(`ds`.`orders`.`amount`) * 2' };
    expect(factsForMeasure(m, [m])).toEqual(['ds.orders']);
  });
});

// The whole path, on a BigQuery model: the SQL /query builds for an
// expression must name no field in "…", whether the expression is the
// model's or the report's, a measure or a calculated dimension, saved or still
// being edited (the expression editor's Test button). `sqlOnly` returns the
// SQL that would run, the same text the connector gets.
describe('BigQuery /query: model and report expressions alike', () => {
  const request = require('supertest');
  const { buildApp, seedUser, seedDatasource, seedModel, seedReport } = require('./helpers/testApp');
  const app = buildApp();

  const DIMS = [
    { name: 'items.label', table: 'items', column: 'label', type: 'string', label: 'label' },
    { name: 'items.region_up', table: 'items', column: '', type: 'string', label: 'Region', expression: 'UPPER("items"."region")' },
  ];
  const MEASURES = [
    { name: 'items.amt_sum', table: 'items', column: 'amt', aggregation: 'sum', label: 'amt' },
    { name: 'model_margin', label: 'Margin', aggregation: 'custom', expression: 'SUM("items"."amt") - SUM("items"."cost")' },
  ];
  // Outside single-quoted strings, no double quote may remain: on BigQuery
  // that is a string, and "t"."c" is a syntax error.
  const noDoubleQuotedRef = (sql) => expect(sql.replace(/'(?:[^'\\]|\\.)*'/g, "''")).not.toMatch(/"[^"]*"\s*\./);

  let owner, model, report;
  beforeAll(() => {
    owner = seedUser({ role: 'editor' });
    const ds = seedDatasource({ userId: owner, dbType: 'bigquery' });
    model = seedModel({ userId: owner, datasourceId: ds, dimensions: DIMS, measures: MEASURES });
    report = seedReport({ userId: owner, modelId: model });
  });
  const sqlOf = async (body) => {
    const res = await request(app).post(`/api/models/${model}/query`).set('x-test-user', owner).send({ ...body, sqlOnly: true });
    expect(res.status).toBe(200);
    return res.body.sql;
  };

  test('model measure and model calculated dimension', async () => {
    const sql = await sqlOf({ dimensionNames: ['items.region_up'], measureNames: ['model_margin'] });
    expect(sql).toContain('SUM(CAST(`items`.`amt` AS NUMERIC)) - SUM(CAST(`items`.`cost` AS NUMERIC))');
    expect(sql).toContain('UPPER(`items`.`region`)');
    noDoubleQuotedRef(sql);
  });

  test('report measure and report calculated dimension, referencing the model', async () => {
    const sql = await sqlOf({
      reportId: report,
      dimensionNames: ['_calcdim.country'],
      measureNames: ['_calc.share'],
      extraDimensions: [{ name: '_calcdim.country', label: 'Country', type: 'string', table: 'items', column: '', expression: 'LOWER("items"."country")' }],
      extraMeasures: [{ name: '_calc.share', label: 'Share', aggregation: 'custom', expression: 'SAFE_DIVIDE(${model_margin}, SUM("items"."amt"))' }],
    });
    expect(sql).toContain('LOWER(`items`.`country`)');
    expect(sql).toContain('SAFE_DIVIDE((SUM(CAST(`items`.`amt` AS NUMERIC)) - SUM(CAST(`items`.`cost` AS NUMERIC))), SUM(CAST(`items`.`amt` AS NUMERIC)))');
    noDoubleQuotedRef(sql);
  });

  test('a model measure edited but not saved yet (the Test button in the model editor)', async () => {
    const edited = { ...MEASURES[1], expression: 'SUM("items"."amt") * 2' };
    const sql = await sqlOf({
      measureNames: ['_calc.__sql_check'],
      extraMeasures: [...MEASURES.slice(0, 1), edited, { name: '_calc.__sql_check', label: 'SQL check', aggregation: 'custom', expression: '${model_margin} + 1' }],
      measureOverrides: { model_margin: edited },
      limit: 1,
    });
    expect(sql).toContain('(SUM(CAST(`items`.`amt` AS NUMERIC)) * 2) + 1');
    noDoubleQuotedRef(sql);
  });
  test('fields written in backticks, as the expression editor inserts them on BigQuery', async () => {
    const sql = await sqlOf({
      dimensionNames: ['_calcdim.up'],
      measureNames: ['_calc.__sql_check'],
      extraDimensions: [{ name: '_calcdim.up', label: 'Up', type: 'string', table: 'items', column: '', expression: 'UPPER(`items`.`region`)' }],
      extraMeasures: [{ name: '_calc.__sql_check', label: 'SQL check', aggregation: 'custom', expression: "SUM(`items`.`amt`) / COUNT(DISTINCT `items`.`label`) + LENGTH('a`b')" }],
      limit: 1,
    });
    expect(sql).toContain('UPPER(`items`.`region`)');
    expect(sql).toContain('SUM(CAST(`items`.`amt` AS NUMERIC))');
    expect(sql).toContain('COUNT(DISTINCT `items`.`label`)');
    expect(sql).toContain("LENGTH('a`b')");
    noDoubleQuotedRef(sql);
  });
});

describe('backtickRefsToAnsi', () => {
  const { backtickRefsToAnsi } = require('../utils/sqlDialect');
  test('fields in the portable form; texts and whole BigQuery paths as written', () => {
    expect(backtickRefsToAnsi("SUM(`orders`.`amount`) + COUNT(`p.ds.t`) + LENGTH('a`b`')"))
      .toBe("SUM(\"orders\".\"amount\") + COUNT(`p.ds.t`) + LENGTH('a`b`')");
    expect(backtickRefsToAnsi('SUM("t"."c")')).toBe('SUM("t"."c")');
  });
});
