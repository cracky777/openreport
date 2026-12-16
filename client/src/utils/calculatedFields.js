// The measures and dimensions made from other fields — an SQL expression, a
// ratio or variance the report assistant defined — as the model assistant
// reads them: by label and kind only. It does not change them, but without
// the list it proposed again a figure the model already had.
export function calculatedFields({ dimensions = [], measures = [] } = {}) {
  const made = (f) => !!f && (typeof f.expression === 'string' || f.aggregation === 'custom' || !f.table || !f.column);
  return [
    ...measures.filter(made).map((m) => ({ label: m.label || m.name, kind: 'measure' })),
    ...dimensions.filter(made).map((d) => ({ label: d.label || d.name, kind: 'dimension' })),
  ].filter((c) => c.label);
}
