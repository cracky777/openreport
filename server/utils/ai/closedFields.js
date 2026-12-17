// A report's own fields that the assistant defined in a CLOSED form (a ratio,
// a variance, values put into groups, a number cut into bands) carry the
// arguments they were made from (`closed`). Their SQL is never trusted from
// the report — whoever edits a report could write any there — it is compiled
// again here, from those arguments, against the model as it is now.
//
// So whoever may add a measure to a report by hand may have the assistant add
// one: before, a report's own SQL was stripped for every reader who could not
// write the model, and a ratio saved on the report showed to no one, its
// author included.

const { validateMeasures } = require('./reportMeasures');
const { validateDimensions } = require('./reportDimensions');

const isFreeSql = (x) => !!x && (x.aggregation === 'custom' || typeof x.expression === 'string');
const isClosed = (x) => !!x && x.closed && typeof x.closed === 'object' && !Array.isArray(x.closed);

// One field compiled again from its own arguments, under the name it was saved with.
function again(field, validate, effective) {
  const { measures = [], dimensions = [], errors } = validate([field.closed], { effective, cardinality: {}, canEditModel: true });
  const made = measures[0] || dimensions[0];
  if (errors.length || !made) return null;
  const { redefines: _r, ...kept } = made;
  return { ...kept, name: field.name };
}

/**
 * @param {{dimensions: object[], measures: object[]}} model  the model's own fields
 * @param {{extraDimensions?: object[], extraMeasures?: object[]}} extras  a report's own fields, as persisted
 * @returns {{extraDimensions: object[], extraMeasures: object[]}} free SQL compiled again from its closed
 *          arguments, or left out; every other field as it was
 */
function trustedExtras(model, { extraDimensions = [], extraMeasures = [] } = {}) {
  const dims = (Array.isArray(extraDimensions) ? extraDimensions : []).filter(Boolean);
  const meas = (Array.isArray(extraMeasures) ? extraMeasures : []).filter(Boolean);
  // What a closed field may be made from: the model, and the report's fields
  // that carry no SQL — then, in order, those compiled again before it.
  const effective = {
    dimensions: [...(model.dimensions || []), ...dims.filter((d) => !isFreeSql(d) && !isClosed(d))],
    measures: [...(model.measures || []), ...meas.filter((m) => !isFreeSql(m) && !isClosed(m))],
  };
  // The assistant's (closed) compiled again; other SQL left out; the rest as is.
  const sort = (list, validate, into) => {
    const out = [];
    for (const f of list) {
      if (!isClosed(f)) { if (!isFreeSql(f)) out.push(f); continue; }
      const made = again(f, validate, effective);
      if (made) { out.push(made); effective[into].push(made); }
    }
    return out;
  };
  const outDims = sort(dims, validateDimensions, 'dimensions');
  const outMeas = sort(meas, validateMeasures, 'measures');
  return { extraDimensions: outDims, extraMeasures: outMeas };
}

module.exports = { trustedExtras, isFreeSql, isClosed };
