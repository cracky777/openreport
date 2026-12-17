// Dimensions the report assistant defines (groups, bands): compiled by the
// server from field names, saved on the model, refused to who cannot edit it.
// A calculated dimension bounced between the model assistant and the report
// assistant: neither made it.
const { Database } = require('duckdb-async');
const { validateDimensions } = require('../utils/ai/reportDimensions');
const { validateReportChanges } = require('../utils/ai/reportChanges');

const effective = {
  dimensions: [
    { name: 'customers.country', label: 'Country', table: 'customers', column: 'country', type: 'string' },
    { name: 'orders.quantity', label: 'Quantity', table: 'orders', column: 'quantity', type: 'integer' },
    { name: '_calcdim.region', label: 'Region', table: 'customers', column: '', type: 'string', expression: 'x' },
  ],
  measures: [
    { name: 'orders.amount_sum', label: 'Amount', table: 'orders', column: 'amount', aggregation: 'sum' },
    { name: '_calc.margin', label: 'Margin', table: '', column: '', aggregation: 'custom', expression: 'y' },
  ],
};
const ctx = { effective, canEditModel: true };

const REGIONS = { label: 'Zone (Europe)', kind: 'groups', from: 'customers.country', groups: [{ label: 'Europe', values: ['France', "Côte d'Ivoire"] }, { label: 'Americas', values: ['USA'] }], other: 'Rest of the world', description: 'Countries by zone' };
const SIZES = { label: 'Taille de commande', kind: 'bands', from: 'orders.amount_sum', bounds: [{ below: 100, label: '1. Small' }, { below: 1000, label: '2. Medium' }], other: '3. Large' };

describe('validateDimensions', () => {
  test('groups and bands compile to a CASE on the field, saved as model dimensions', () => {
    const r = validateDimensions([REGIONS, SIZES], ctx);
    expect(r.errors).toEqual([]);
    const [zone, size] = r.dimensions;
    // The aside in parentheses goes, as for every name the assistant gives.
    // Its arguments go with it: on a report, the server compiles it again (closedFields.js).
    expect(zone.closed).toEqual(REGIONS);
    const { closed: _c, ...compiled } = zone;
    expect(compiled).toEqual({
      name: '_calcdim.zone', label: 'Zone', type: 'string', table: 'customers', column: '', description: 'Countries by zone',
      expression: `CASE WHEN "customers"."country" IS NULL THEN NULL WHEN "customers"."country" IN ('France', 'Côte d''Ivoire') THEN 'Europe' WHEN "customers"."country" IN ('USA') THEN 'Americas' ELSE 'Rest of the world' END`,
    });
    expect(size).toMatchObject({ name: '_calcdim.taille_de_commande', table: 'orders', column: '' });
    expect(size.expression).toBe(`CASE WHEN "orders"."amount" IS NULL THEN NULL WHEN "orders"."amount" < 100 THEN '1. Small' WHEN "orders"."amount" < 1000 THEN '2. Medium' ELSE '3. Large' END`);
  });

  test('values in no group keep their own on a text field; a name taken gets a free one', () => {
    const r = validateDimensions([{ label: 'Region', kind: 'groups', from: 'customers.country', groups: [{ label: 'EU', values: ['France'] }] }], ctx);
    expect(r.dimensions[0].name).toBe('_calcdim.region_2');
    expect(r.dimensions[0].expression).toMatch(/ELSE "customers"\."country" END$/);
  });

  test('what is refused, and said', () => {
    const r = validateDimensions([
      { label: 'A', kind: 'formula', from: 'customers.country' },
      { label: 'B', kind: 'groups', from: '_calcdim.region', groups: [{ label: 'x', values: ['y'] }] },
      { label: 'C', kind: 'bands', from: '_calc.margin', bounds: [{ below: 1, label: 'x' }] },
      { label: 'D', kind: 'bands', from: 'orders.quantity', bounds: [{ below: 10, label: 'x' }, { below: 5, label: 'y' }] },
      { label: 'E', kind: 'groups', from: 'customers.country', groups: [{ label: 'x', values: ['FR'] }, { label: 'y', values: ['FR'] }] },
      { label: 'F', kind: 'groups', from: 'orders.quantity', groups: [{ label: 'x', values: ['one'] }] },
    ], ctx);
    expect(r.dimensions).toEqual([]);
    expect(r.errors).toEqual([
      expect.stringMatching(/Dimension 1: kind must be one of groups, bands/),
      expect.stringMatching(/Dimension 2: from must be a dimension read on a column/),
      expect.stringMatching(/Dimension 3: from must be a numeric dimension or a measure summing a column/),
      expect.stringMatching(/Dimension 4: bounds must go up/),
      expect.stringMatching(/Dimension 5: "FR" is in two groups/),
      expect.stringMatching(/Dimension 6: .* must be numbers/),
    ]);
    expect(validateDimensions([{ label: 'G', kind: 'groups', from: 'customers.country', groups: [] }], ctx).errors[0]).toMatch(/groups — one group at least/);
  });

  test('who cannot edit the model gets one too: the card saves it on the report', () => {
    const r = validateDimensions([REGIONS], { effective, canEditModel: false });
    expect(r.errors).toEqual([]);
    expect(r.dimensions[0].name).toBe('_calcdim.zone');
  });

  test('the SQL runs: groups, bands, NULL kept empty, a quote in a value', async () => {
    const db = await Database.create(':memory:');
    try {
      await db.exec(`CREATE TABLE customers (country VARCHAR); INSERT INTO customers VALUES ('France'), ('Côte d''Ivoire'), ('USA'), ('Japan'), (NULL);
        CREATE TABLE orders (amount DOUBLE); INSERT INTO orders VALUES (50), (100), (999.5), (5000), (NULL);`);
      const [zone, size] = validateDimensions([REGIONS, SIZES], ctx).dimensions;
      const zones = (await db.all(`SELECT ${zone.expression} AS v FROM "customers"`)).map((x) => x.v);
      expect(zones).toEqual(['Europe', 'Europe', 'Americas', 'Rest of the world', null]);
      const sizes = (await db.all(`SELECT ${size.expression} AS v FROM "orders"`)).map((x) => x.v);
      expect(sizes).toEqual(['1. Small', '2. Medium', '2. Medium', '3. Large', null]);
    } finally {
      await db.close();
    }
  });
});

describe('with the report changes (the studio)', () => {
  const page = { width: 1140, height: 760 };
  const changesCtx = { ...ctx, page, pageContext: { widgets: [], theme: 'light', pageId: 'p1', pageName: 'Overview' }, mode: 'report' };

  test('a dimension asked alone: a card with no page', () => {
    const r = validateReportChanges({ summary: 's', dimensions: [REGIONS], pages: [] }, changesCtx);
    expect(r.errors).toEqual([]);
    expect(r.payload).toMatchObject({ kind: 'reportChanges', pages: [], dimensions: [{ name: '_calcdim.zone' }] });
  });

  test('the visuals of the same call use it', () => {
    const r = validateReportChanges({
      summary: 's', dimensions: [REGIONS],
      pages: [{ page: 'p1', add: [{ type: 'bar', answers: 'comparison', title: 'Amount by zone', rationale: 'r', binding: { selectedDimensions: ['_calcdim.zone'], selectedMeasures: ['orders.amount_sum'] } }] }],
    }, changesCtx);
    expect(r.errors).toEqual([]);
    expect(r.payload.pages[0].add[0].dataBinding.selectedDimensions).toEqual(['_calcdim.zone']);
  });
});
