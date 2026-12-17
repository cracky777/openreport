// Dimensions the report assistant may define from the conversation, in a
// CLOSED form (never SQL of its own), as it does measures (reportMeasures.js):
// the values of a field put into groups (countries into regions, products into
// families) or a number cut into bands (order amounts into size bands). Each
// becomes a calculated dimension in the model's own shape — the one the model
// editor's + Dimension writes — compiled here from field names the server
// resolves: the provider never sees a table or a column.
//
// Saved on the MODEL only: a report's own SQL expression is stripped for
// whoever cannot write the model (routes/models.js), so on a report it would
// show to its author and to no reader. Who cannot edit the model is told who can.
//
// A calculated dimension bounced between the model assistant ("a column made
// for one report") and the report assistant ("the model's"): neither made it.

const { plainName } = require('./plainName');

const KINDS = ['groups', 'bands'];
const MAX_DIMENSIONS = 6;
const MAX_GROUPS = 20;
const MAX_VALUES = 200;
const MAX_BOUNDS = 20;

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : (typeof v === 'number' && Number.isFinite(v) ? String(v) : ''));
const NUMERIC = /int|dec|num|float|double|real|money/i;

// "_calcdim.tranche_de_ca", free among the names in use.
function nameFor(label, taken) {
  const slug = label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'dimension';
  let name = `_calcdim.${slug}`;
  for (let i = 2; taken.has(name); i += 1) name = `_calcdim.${slug}_${i}`;
  return name;
}

// "table"."column" — the portable form the expression editor writes; the
// server quotes it the engine's way when the query runs (sqlDialect.js).
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;
const refOf = (f) => `${String(f.table).split('.').map(ident).join('.')}.${ident(f.column)}`;
const literal = (s) => `'${String(s).replace(/'/g, "''")}'`;

// A field read on its column: a calculated one (an expression of its own) is
// not taken, nor a measure the model computes.
function columnOf(name, effective, { measures }) {
  const dim = (effective.dimensions || []).find((d) => d.name === name);
  if (dim) return dim.table && dim.column && typeof dim.expression !== 'string' ? { field: dim, numeric: NUMERIC.test(String(dim.type || '')) } : null;
  if (!measures) return null;
  const m = (effective.measures || []).find((x) => x.name === name);
  if (m && m.table && m.column && typeof m.expression !== 'string' && ['sum', 'avg', 'min', 'max'].includes(m.aggregation)) return { field: m, numeric: true };
  return null;
}

/**
 * @param {object[]} raw   the tool's `dimensions`
 * @param {object} ctx     the proposal context: effective model, canEditModel
 * @returns {{ dimensions: object[], errors: string[] }} the dimensions compiled, in order
 */
function validateDimensions(raw, ctx) {
  const list = Array.isArray(raw) ? raw.slice(0, MAX_DIMENSIONS) : [];
  if (!list.length) return { dimensions: [], errors: [] };
  if (!ctx.canEditModel) {
    return { dimensions: [], errors: ['dimensions: this user cannot change the data model, where a calculated dimension is saved — define none; say in one sentence that the model\'s owner or an admin can add it (model editor, + Dimension)'] };
  }
  const errors = [];
  const dimensions = [];
  const taken = new Set([...(ctx.effective.dimensions || []), ...(ctx.effective.measures || [])].map((f) => f.name));

  list.forEach((d, i) => {
    const at = `Dimension ${i + 1}`;
    const a = d && typeof d === 'object' ? d : {};
    const label = plainName(text(a.label, 80));
    if (!label) { errors.push(`${at}: label is required`); return; }
    if (!KINDS.includes(a.kind)) { errors.push(`${at}: kind must be one of ${KINDS.join(', ')}`); return; }
    const from = columnOf(a.from, ctx.effective, { measures: a.kind === 'bands' });
    if (!from) {
      errors.push(a.kind === 'bands'
        ? `${at}: from must be a numeric dimension or a measure summing a column, by its exact name — not "${a.from}"`
        : `${at}: from must be a dimension read on a column, by its exact name — not "${a.from}"`);
      return;
    }
    const ref = refOf(from.field);
    const other = plainName(text(a.other, 60));
    let cases;
    if (a.kind === 'groups') {
      const groups = Array.isArray(a.groups) ? a.groups.slice(0, MAX_GROUPS) : [];
      if (!groups.length) { errors.push(`${at}: groups — one group at least, each a label and the values it takes`); return; }
      const seen = new Set();
      cases = [];
      for (const [k, g] of groups.entries()) {
        const gl = plainName(text(g && g.label, 60));
        const values = (Array.isArray(g && g.values) ? g.values.slice(0, MAX_VALUES) : []).map((v) => text(v, 200)).filter(Boolean);
        if (!gl || !values.length) { errors.push(`${at}: group ${k + 1} needs a label and values`); return; }
        if (from.numeric && values.some((v) => !Number.isFinite(Number(v)))) { errors.push(`${at}: ${from.field.label || a.from} holds numbers — the values of group "${gl}" must be numbers`); return; }
        const twice = values.find((v) => seen.has(v));
        if (twice) { errors.push(`${at}: "${twice}" is in two groups — one group per value`); return; }
        values.forEach((v) => seen.add(v));
        cases.push(`WHEN ${ref} IN (${values.map((v) => (from.numeric ? String(Number(v)) : literal(v))).join(', ')}) THEN ${literal(gl)}`);
      }
      // Values in no group keep their own (a text field only: a number
      // beside labels is not one type), or take `other`.
      const rest = other ? literal(other) : (from.numeric ? literal('Other') : ref);
      cases.push(`ELSE ${rest}`);
    } else {
      const bounds = Array.isArray(a.bounds) ? a.bounds.slice(0, MAX_BOUNDS) : [];
      if (!bounds.length) { errors.push(`${at}: bounds — one bound at least, in ascending order, each a number (below) and a label`); return; }
      cases = [];
      let last = -Infinity;
      for (const [k, b] of bounds.entries()) {
        const below = Number(b && b.below);
        const bl = plainName(text(b && b.label, 60));
        if (!Number.isFinite(below) || !bl) { errors.push(`${at}: bound ${k + 1} needs a number (below) and a label`); return; }
        if (below <= last) { errors.push(`${at}: bounds must go up — ${below} comes after ${last}`); return; }
        last = below;
        cases.push(`WHEN ${ref} < ${below} THEN ${literal(bl)}`);
      }
      cases.push(`ELSE ${literal(other || `${last} and more`)}`);
    }
    const name = nameFor(label, taken);
    taken.add(name);
    const description = text(a.description, 300);
    dimensions.push({
      name, label, type: 'string', table: from.field.table, column: '',
      // An empty value stays empty: compared, NULL fell into the last band.
      expression: `CASE WHEN ${ref} IS NULL THEN NULL ${cases.join(' ')} END`,
      ...(description ? { description } : {}),
    });
  });
  return { dimensions, errors };
}

// The proposal context with what the call defines, for its visuals to use.
function withDefined(ctx, measures = [], dimensions = []) {
  if (!measures.length && !dimensions.length) return ctx;
  return {
    ...ctx,
    effective: {
      ...ctx.effective,
      measures: [...ctx.effective.measures, ...measures],
      dimensions: [...ctx.effective.dimensions, ...dimensions],
    },
  };
}

module.exports = { validateDimensions, withDefined, DIMENSION_KINDS: KINDS };
