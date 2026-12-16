import { describe, it, expect } from 'vitest';
import { buildWidgetQueryPayload } from './widgetQueryPayload';

// A date slicer loads at most 1000 dates, oldest first. On data starting
// 01/01/2023 the last one loaded is 26/09/2025: a year 2025 picked in the
// slicer filtered every other visual up to 26/09 only, because the BETWEEN
// was taken from the loaded dates in the range. The slicer now carries the
// days the author picked at both ends of its selection (FilterWidget's
// withBounds), and those make the BETWEEN.

const MODEL = {
  dimensions: [{ name: 'sales.day', table: 'sales', column: 'day', type: 'date' }],
  measures: [{ name: 'sales.amount_sum', label: 'Amount' }],
};
const slicer = (config) => ({ type: 'filter', dataBinding: { selectedDimensions: ['sales.day'] }, config });
const TABLE = { type: 'table', dataBinding: { selectedDimensions: [], selectedMeasures: ['sales.amount_sum'] } };

const filtersFor = (config, selection) => buildWidgetQueryPayload(TABLE, 'w', {
  effectiveModel: MODEL,
  reportFilters: { 'sales.day': selection },
  currentWidgets: { s: slicer(config), w: TABLE },
  crossHighlight: null,
  reportId: 'r1',
  reportLevelFilters: [],
  reportExtras: {},
  bypassCache: false,
}).bodies.main.filters;

// The 2025 dates the slicer had loaded: up to 26/09, some with a time.
const LOADED_2025 = ['2025-01-01', '2025-06-15T08:30:00', '2025-09-26T17:45:00'];

describe('widgetQueryPayload × date range slicers', () => {
  it('filters on the picked days, past the last date the slicer loaded', () => {
    const selection = ['2025-01-01', ...LOADED_2025.slice(1), '2025-12-31'];
    expect(filtersFor({ slicerStyle: 'dateRange' }, selection)['sales.day'])
      .toEqual({ op: 'between', value: ['2025-01-01', '2025-12-31'] });
  });

  it('a last day carrying a time keeps the whole day', () => {
    expect(filtersFor({ slicerStyle: 'dateBetween' }, ['2025-01-01', '2025-09-26T17:45:00'])['sales.day'])
      .toEqual({ op: 'between', value: ['2025-01-01', '2025-09-26'] });
  });

  it('a relative window is open on the recent side', () => {
    expect(filtersFor({ slicerStyle: 'dateRelative' }, ['2025-11-16', '9999-12-31'])['sales.day'])
      .toEqual({ op: 'between', value: ['2025-11-16', '9999-12-31'] });
  });

  it('a list slicer on a date still filters on its values', () => {
    expect(filtersFor({ slicerStyle: 'list' }, ['2025-01-01', '2025-03-01'])['sales.day'])
      .toEqual(['2025-01-01', '2025-03-01']);
  });
});

// A slicer's own list: every value, up to the server's row ceiling — at
// 1000, oldest first, the recent days never showed and a list lost its end.
describe('widgetQueryPayload × how many values a slicer loads', () => {
  const MODEL2 = {
    dimensions: [...MODEL.dimensions, { name: 'sales.client', table: 'sales', column: 'client', type: 'string' }],
    measures: MODEL.measures,
  };
  const limitFor = (dim) => {
    const w = { type: 'filter', dataBinding: { selectedDimensions: [dim] }, config: {} };
    return buildWidgetQueryPayload(w, 'w', {
      effectiveModel: MODEL2, reportFilters: {}, currentWidgets: { w }, crossHighlight: null,
      reportId: 'r1', reportLevelFilters: [], reportExtras: {}, bypassCache: false, filterWidgetMode: 'distinct',
    }).bodies.main.limit;
  };
  it('one million values for every dimension', () => {
    expect(limitFor('sales.day')).toBe(1_000_000);
    expect(limitFor('sales.client')).toBe(1_000_000);
  });
});
