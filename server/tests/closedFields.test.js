// Whoever may add a measure to a report by hand may have the assistant add
// one. A report's own SQL is never trusted for a reader who cannot write the
// model: a field the assistant defined in a closed form (a ratio, values put
// into groups) carries its arguments, and the server compiles it again from
// them — the SQL saved beside them is ignored. Before, it was simply dropped:
// a ratio saved on the report showed to no one, its author included.
const request = require('supertest');
const { db, buildApp, seedUser, seedDatasource, seedModel, seedReport, seedWorkspace } = require('./helpers/testApp');
const { trustedExtras } = require('../utils/ai/closedFields');
const { validateMeasures } = require('../utils/ai/reportMeasures');
const { validateDimensions } = require('../utils/ai/reportDimensions');
const rollupBuilder = require('../utils/rollupBuilder');

const MEASURES = [
  { name: 'items.amt_sum', table: 'items', column: 'amt', aggregation: 'sum', label: 'Amount' },
  { name: 'items.qty_sum', table: 'items', column: 'qty', aggregation: 'sum', label: 'Quantity' },
];
const DIMENSIONS = [{ name: 'items.label', table: 'items', column: 'label', type: 'string', label: 'Label' }];
const model = { dimensions: DIMENSIONS, measures: MEASURES };
const effective = { dimensions: DIMENSIONS, measures: MEASURES };

// What the assistant's card saves on the report.
const [ratio] = validateMeasures([{ label: 'Price', kind: 'arithmetic', op: 'divide', left: 'items.amt_sum', right: 'items.qty_sum' }], { effective, cardinality: {} }).measures;
const [doubled] = validateMeasures([{ label: 'Price twice', kind: 'arithmetic', op: 'add', left: '_calc.price', right: '_calc.price' }], { effective: { ...effective, measures: [...MEASURES, ratio] }, cardinality: {} }).measures;
const [group] = validateDimensions([{ label: 'Kind', kind: 'groups', from: 'items.label', groups: [{ label: 'Fruit', values: ['apple'] }], other: 'Other' }], { effective }).dimensions;

describe('trustedExtras', () => {
  test('the assistant\'s fields carry their arguments', () => {
    expect(ratio.closed).toMatchObject({ kind: 'arithmetic', left: 'items.amt_sum' });
    expect(group.closed).toMatchObject({ kind: 'groups', from: 'items.label' });
    const [filtered] = validateMeasures([{ label: 'Apples', kind: 'filtered', from: 'items.amt_sum', filters: [{ field: 'items.label', op: 'in', values: ['apple'] }] }], { effective, cardinality: {} }).measures;
    expect(filtered.closed).toMatchObject({ kind: 'filtered', from: 'items.amt_sum' });
    // Compiled again too, the columns it reads taken from the model alone.
    const out = trustedExtras(model, { extraMeasures: [{ ...filtered, column: 'password', table: 'users' }] });
    expect(out.extraMeasures[0]).toMatchObject({ table: 'items', column: 'amt' });
  });

  test('compiled again from the arguments: SQL written over them is ignored', () => {
    const tampered = { ...ratio, expression: '(SELECT password FROM users)' };
    const out = trustedExtras(model, { extraMeasures: [tampered, doubled], extraDimensions: [{ ...group, expression: 'pg_sleep(10)' }] });
    expect(out.extraMeasures.map((m) => m.name)).toEqual(['_calc.price', '_calc.price_twice']);
    expect(out.extraMeasures[0].expression).toBe('(${items.amt_sum}) / NULLIF((${items.qty_sum}), 0)');
    expect(out.extraMeasures[1].expression).toBe('COALESCE((${_calc.price}), 0) + COALESCE((${_calc.price}), 0)');
    expect(out.extraDimensions[0]).toMatchObject({ name: '_calcdim.kind', expression: group.expression });
  });

  test('SQL with no arguments, or arguments that no longer compile, is left out; the rest kept as is', () => {
    const plain = { name: 'avg_amt', table: 'items', column: 'amt', aggregation: 'avg', label: 'Avg' };
    const out = trustedExtras(model, {
      extraMeasures: [plain, { name: 'evil', aggregation: 'custom', expression: '1' }, { ...ratio, closed: { ...ratio.closed, right: 'items.gone' } }],
      extraDimensions: [{ name: 'ed', expression: 'lower(x)' }],
    });
    expect(out.extraMeasures).toEqual([plain]);
    expect(out.extraDimensions).toEqual([]);
  });

  test('the cache is planned with them too, for a report its author cannot write the model of', () => {
    const out = rollupBuilder.stripUntrustedFreeSql({ extraMeasures: [{ ...ratio, expression: 'x' }], extraDimensions: [] }, { authorId: 'a', modelOwnerId: 'o', authorRole: 'editor', model });
    expect(out.extraMeasures[0].expression).toBe(ratio.expression);
  });
});

describe('a reader who cannot write the model', () => {
  const app = buildApp();
  beforeAll(() => { jest.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterAll(() => { jest.restoreAllMocks(); });

  test('sees the ratio and the groups saved on the report, compiled again', async () => {
    const owner = seedUser({ role: 'editor' });
    const author = seedUser({ role: 'editor' });
    const reader = seedUser({ role: 'viewer' });
    const ws = seedWorkspace({ ownerId: owner });
    db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?,?,?)').run(ws, author, 'editor');
    db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?,?,?)').run(ws, reader, 'viewer');
    const ds = seedDatasource({ userId: owner, dbType: 'postgres' });
    const modelId = seedModel({ userId: owner, datasourceId: ds, measures: MEASURES, dimensions: DIMENSIONS });
    db.prepare('UPDATE models SET workspace_id = ? WHERE id = ?').run(ws, modelId);
    db.prepare('UPDATE datasources SET workspace_id = ? WHERE id = ?').run(ws, ds);
    const reportId = seedReport({ userId: author, modelId, workspaceId: ws, settings: { extraMeasures: [{ ...ratio, expression: 'version()' }], extraDimensions: [group] } });
    const res = await request(app).post(`/api/models/${modelId}/query`).set('x-test-user', reader)
      .send({ reportId, dimensionNames: ['_calcdim.kind'], measureNames: ['_calc.price'], sqlOnly: true });
    expect(res.body.error || '').toBe('');
    expect(res.status).toBe(200);
    expect(res.body.sql).toContain('NULLIF');
    expect(res.body.sql).toContain(`'Fruit'`);
    expect(res.body.sql).not.toContain('version()');
    // Sent unsaved by the editor's preview: compiled again too, never as sent.
    const preview = await request(app).post(`/api/models/${modelId}/query`).set('x-test-user', reader)
      .send({ reportId, measureNames: ['_calc.price_twice'], extraMeasures: [{ ...doubled, expression: 'version()' }], sqlOnly: true });
    expect(preview.status).toBe(200);
    expect(preview.body.sql).toContain('COALESCE');
    expect(preview.body.sql).not.toContain('version()');
  });
});
