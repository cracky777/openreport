import SqlExpressionInput from '../components/SqlExpressionInput/SqlExpressionInput';
import ValidationBadge from '../components/ValidationBadge';
import { EditIcon, DeleteIcon, ICON_SIZE } from '../components/actionIcons';
import { readOverride, normalizeStoredType, chevronSvg } from '../utils/modelEditorHelpers';
import { PERIOD_UNITS, periodShiftOf } from '../utils/periodShift';
import GlossaryCard from '../components/Glossary/GlossaryCard';

// Step 2 of the model wizard: review/edit the flagged dimensions & measures
// (types, formats, labels, calculated measures) and the joins summary.
// Extracted verbatim from pages/ModelEditor.jsx (LOT 6.3). Presentational:
// all state + mutators come in via props. Every style/const below is used
// only by this step (moved with it); `badge` is duplicated (ModelEditor keeps
// the shared copy). It is prop-heavy by nature — the step touches a large slab
// of the wizard's shared state.
const AGG_OPTIONS = [
  { value: 'sum', label: 'Sum' },
  { value: 'avg', label: 'Average' },
  { value: 'count', label: 'Count' },
  { value: 'count_distinct', label: 'Count distinct' },
  { value: 'min', label: 'Min' },
  { value: 'max', label: 'Max' },
];
const _hs43 = { flex: 1, overflow: 'auto', padding: 24 };
const _hs44 = { maxWidth: 1000, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 };
const _hs45 = { width: '100%', border: 'none', outline: 'none', fontSize: 14, color: 'var(--text-secondary)' };
const _hs46 = { color: 'var(--text-disabled)', fontSize: 13 };
const _hs47 = { marginRight: 4 };
const _hs48 = { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' };
const _hs49 = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 };
const _hs50 = { padding: 12, background: 'var(--bg-subtle)', borderRadius: 6, marginBottom: 12, border: '1px solid var(--border-default)' };
const _hs51 = { fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 8 };
const _hs52 = { display: 'flex', gap: 6, justifyContent: 'flex-end' };
const _hs53 = { color: 'var(--text-disabled)', fontSize: 13 };
const _hs54 = { marginRight: 4 };
const _hs55 = { color: 'var(--accent-primary)', fontSize: 11 };
const _hs56 = { fontFamily: 'monospace', fontSize: 11, color: 'var(--text-muted)' };
const _hs57 = { fontSize: 11, color: 'var(--accent-primary)', fontWeight: 600 };
const _hs58 = { color: 'var(--text-disabled)', fontSize: 13 };
const _hs59 = { display: 'flex', flexDirection: 'column', gap: 6 };
const _hs60 = { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', background: 'var(--bg-subtle)', borderRadius: 6, fontSize: 13 };
const _hs61 = { fontWeight: 600 };
const _hs62 = { color: 'var(--text-muted)' };
const _hs63 = { fontWeight: 600 };
const _hs64 = { color: 'var(--text-muted)' };
const cardStyle = { backgroundColor: 'var(--bg-panel)', padding: 20, borderRadius: 8, border: '1px solid var(--border-default)' };
const cardTitle = { fontSize: 15, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 12 };
const tableStyleCSS = { width: '100%', borderCollapse: 'collapse', fontSize: 13 };
const thStyle = { textAlign: 'left', padding: '8px 10px', borderBottom: '2px solid #e2e8f0', color: 'var(--text-muted)', fontWeight: 600, fontSize: 12 };
const tdStyle = { padding: '6px 10px', borderBottom: '1px solid #f1f5f9', color: 'var(--text-secondary)' };
const inlineInput = {
  padding: '4px 6px', border: '1px solid var(--border-default)', borderRadius: 4,
  fontSize: 13, outline: 'none', width: '100%', boxSizing: 'border-box',
};
const editableSelectStyle = {
  appearance: 'none', WebkitAppearance: 'none', MozAppearance: 'none',
  padding: '3px 22px 3px 8px', borderRadius: 4, fontSize: 12,
  border: '1px solid var(--border-default)', outline: 'none',
  cursor: 'pointer', boxSizing: 'border-box',
  transition: 'border-color 0.12s, background-color 0.12s',
};
const editableInputStyle = {
  padding: '4px 8px', border: '1px solid var(--border-default)', borderRadius: 4,
  fontSize: 13, outline: 'none', width: '100%', boxSizing: 'border-box',
  background: 'var(--bg-panel)', cursor: 'text',
  transition: 'border-color 0.12s',
};
const badge = { padding: '2px 8px', borderRadius: 4, fontSize: 11, fontWeight: 600 };
const warnIcon = { fontSize: 13, cursor: 'help', lineHeight: 1 };
// Row actions: the shared glyphs (actionIcons), drawn light so a table of
// fifty rows does not become a wall of buttons.
const rowIconBtn = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  padding: 4, borderRadius: 6, background: 'transparent', border: '1px solid transparent',
  cursor: 'pointer', color: 'var(--text-secondary)',
};
const removeBtn = { ...rowIconBtn, color: 'var(--state-danger)' };
const shiftBtn = { ...rowIconBtn, marginRight: 2, fontSize: 11, fontWeight: 700, width: 'auto', padding: '0 6px' };
const PERIOD_TITLE = 'The same selection moved back in time: the report\'s date filters shift by a year, a quarter, a month or a day for this measure alone (Power BI\'s SAMEPERIODLASTYEAR).';
const editBtn = { ...rowIconBtn, marginRight: 2 };
const addCalcBtn = {
  fontSize: 13, fontWeight: 600, padding: '5px 12px', border: '1px solid #ddd6fe',
  borderRadius: 8, background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)', cursor: 'pointer',
};
const calcInput = {
  width: '100%', padding: '6px 8px', border: '1px solid var(--border-default)', borderRadius: 4,
  fontSize: 13, outline: 'none', marginBottom: 8, boxSizing: 'border-box',
};
const calcCancelBtn = {
  fontSize: 13, padding: '5px 12px', border: '1px solid var(--border-default)',
  borderRadius: 8, background: 'var(--bg-panel)', color: 'var(--text-muted)', cursor: 'pointer',
};
const calcSaveBtn = {
  fontSize: 13, fontWeight: 600, padding: '5px 12px', border: 'none',
  borderRadius: 8, background: 'var(--accent-primary)', color: '#fff', cursor: 'pointer',
  boxShadow: '0 1px 3px rgba(124,58,237,0.2)',
};

export default function Step2DimensionsMeasures({
  description, setDescription,
  domains, setDomains, catalogue,
  dimensions, setDimensions,
  measures, setMeasures,
  joins, setJoins,
  columnTypes, validatingColumn, validationResults,
  showCalcMeasure, setShowCalcMeasure,
  calcMeasure, setCalcMeasure,
  showCalcDimension, setShowCalcDimension,
  calcDimension, setCalcDimension,
  addCalculatedDimension, selectedTables,
  brokenRefByKey, dbType = null, modelId = null,
  setColumnType, validateColumnType, removeDimension, addCalculatedMeasure, removeMeasure,
}) {
  // The date columns a period shift can move: what the report filters by.
  const dateDims = dimensions.filter((d) => d.table && d.column && !d.datePart && !d.expression
    && normalizeStoredType(readOverride(columnTypes[`${d.table}.${d.column}`])?.type || d.type) === 'date');
  const periodOptions = dateDims.flatMap((d) => PERIOD_UNITS.map((u) => ({
    value: `${u.value}|${d.name}`,
    label: dateDims.length > 1 ? `${u.label} · ${d.label || d.name}` : u.label,
  })));
  const setPeriodShift = (name, value) => setMeasures((prev) => prev.map((x) => {
    if (x.name !== name) return x;
    const { periodShift: _drop, ...rest } = x;
    if (!value) return rest;
    const [unit, dim] = value.split('|');
    return { ...rest, periodShift: { dim, unit, n: -1 } };
  }));
  // A shifted copy next to the base: "Amount" and "Amount (N-1)" side by side.
  const addShiftedCopy = (m) => setMeasures((prev) => {
    let name = `${m.name}_prev_year`;
    for (let i = 2; prev.some((x) => x.name === name); i++) name = `${m.name}_prev_year_${i}`;
    return [...prev, { ...m, name, label: `${m.label || m.name} (N-1)`, periodShift: { dim: dateDims[0].name, unit: 'year', n: -1 } }];
  });
  return (
    <div style={_hs43}>
      <div style={_hs44}>
        {/* Description */}
        <div style={cardStyle}>
          <input
            type="text" value={description} onChange={(e) => setDescription(e.target.value)}
            placeholder="Model description (optional)"
            style={_hs45}
          />
        </div>

        {/* Dimensions */}
        <div style={cardStyle}>
          <div style={_hs49}>
            <h3 style={{ ...cardTitle, marginBottom: 0 }}>Dimensions ({dimensions.length})</h3>
            <button className="btn-hover btn-hover-accent" onClick={() => setShowCalcDimension(true)} style={addCalcBtn}>+ Dimension</button>
          </div>

          {showCalcDimension && (
            <div style={_hs50}>
              <div style={_hs51}>New calculated dimension</div>
              <input
                type="text" placeholder="Label (e.g. Age group)"
                value={calcDimension.label} onChange={(e) => setCalcDimension({ ...calcDimension, label: e.target.value })}
                style={calcInput}
              />
              <select
                value={calcDimension.table}
                onChange={(e) => setCalcDimension({ ...calcDimension, table: e.target.value })}
                title="Table the dimension belongs to — its columns can be written without a prefix"
                style={calcInput}
              >
                <option value="">— table —</option>
                {(selectedTables || []).map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <select
                value={calcDimension.type}
                onChange={(e) => setCalcDimension({ ...calcDimension, type: e.target.value })}
                style={calcInput}
              >
                <option value="string">string</option>
                <option value="integer">integer</option>
                <option value="decimal">decimal</option>
                <option value="date">date</option>
                <option value="boolean">boolean</option>
              </select>
              <SqlExpressionInput
                value={calcDimension.expression}
                kind="dimension"
                dimensionTable={calcDimension.table}
                onChange={(v) => setCalcDimension({ ...calcDimension, expression: v })}
                onSubmit={addCalculatedDimension}
                model={{ id: modelId, draft: true, dimensions, measures, joins, db_type: dbType }}
              />
              <div style={_hs52}>
                <button className="btn-hover" onClick={() => { setShowCalcDimension(false); setCalcDimension({ label: '', table: '', type: 'string', expression: '' }); }} style={calcCancelBtn}>Cancel</button>
                <button className="btn-hover btn-hover-primary" onClick={addCalculatedDimension} disabled={!calcDimension.label || !calcDimension.table || !calcDimension.expression} style={calcSaveBtn}>Add</button>
              </div>
            </div>
          )}

          {dimensions.length === 0 && !showCalcDimension ? (
            <p style={_hs46}>
              No dimensions yet. Go to "Schema & Joins" and click D next to columns, or add a SQL dimension above.
            </p>
          ) : dimensions.length === 0 ? null : (
            <table className="stack-table" style={tableStyleCSS}>
              <thead>
                <tr>
                  <th style={thStyle}>Table</th>
                  <th style={thStyle}>Column</th>
                  <th style={thStyle}>Type</th>
                  <th style={thStyle}>Label (display name)</th>
                  <th style={thStyle}></th>
                </tr>
              </thead>
              <tbody>
                {dimensions.map((d) => {
                  const broken = brokenRefByKey.get(`dimension\u0000${d.name}`);
                  return (
                  <tr key={d.name} style={broken ? { background: 'var(--state-warning-soft)' } : undefined} title={broken ? (broken.issue === 'missing_table' ? `Table "${broken.table}" not found` : broken.issue === 'missing_column' ? `Column "${broken.column}" missing in "${broken.table}"` : broken.issue) : undefined}>
                    <td data-label="Table" style={tdStyle}>{broken && <span style={_hs47}>⚠️</span>}{d.table}{d.expression && <> <span style={_hs55}>SQL</span></>}</td>
                    <td data-label="Column" style={tdStyle} title={d.expression || ''}>
                      {d.expression ? (
                        <span style={_hs56}>
                          {d.expression.length > 30 ? d.expression.substring(0, 30) + '...' : d.expression}
                        </span>
                      ) : d.column}
                    </td>
                    <td data-label="Type" style={tdStyle}>
                      {d.expression ? (
                        // A calculated dimension declares its own type; there is
                        // no column to sample or to override.
                        <select
                          value={normalizeStoredType(d.type)}
                          onChange={(e) => setDimensions((prev) => prev.map((x) => x.name === d.name ? { ...x, type: e.target.value } : x))}
                          style={{ ...editableSelectStyle, background: `var(--bg-panel) ${chevronSvg('var(--text-muted)')}` }}
                          title="Declared type of the expression's result"
                        >
                          <option value="string">string</option>
                          <option value="integer">integer</option>
                          <option value="decimal">decimal</option>
                          <option value="date">date</option>
                          <option value="boolean">boolean</option>
                        </select>
                      ) : (() => {
                        const key = `${d.table}.${d.column}`;
                        const isOverridden = !!columnTypes[key];
                        const isValidating = validatingColumn === key;
                        const result = validationResults[key];
                        const override = readOverride(columnTypes[key]);
                        const currentFormat = override?.format || 'auto';
                        const isDateType_ = normalizeStoredType(d.type) === 'date';
                        // Column type fits the sample poorly (< 95%). A live
                        // "Test" this session wins; otherwise fall back to the
                        // flag persisted on the dimension at the last save, so
                        // the ⚠ survives reopening the editor. `type === d.type`
                        // skips a stale signal for a type since changed away from.
                        let typeMismatch = false;
                        let mismatchRatio = 0;
                        if (result && !result.error && result.type === d.type && typeof result.validRatio === 'number') {
                          typeMismatch = result.validRatio < 0.95;
                          mismatchRatio = result.validRatio;
                        } else if (d.typeWarning && d.typeWarning.type === d.type && typeof d.typeWarning.ratio === 'number') {
                          typeMismatch = true;
                          mismatchRatio = d.typeWarning.ratio;
                        }
                        return (
                          <div style={_hs48}>
                            <select
                              value={normalizeStoredType(d.type)}
                              onChange={(e) => setColumnType(d.table, d.column, e.target.value, currentFormat)}
                              style={{
                                ...editableSelectStyle,
                                background: isOverridden
                                  ? `var(--accent-primary-soft) ${chevronSvg('var(--accent-primary)')}`
                                  : `var(--bg-panel) ${chevronSvg('var(--text-muted)')}`,
                                borderColor: isOverridden ? 'var(--accent-primary)' : 'var(--border-default)',
                                color: isOverridden ? 'var(--accent-primary-text)' : 'var(--text-secondary)',
                                fontWeight: isOverridden ? 600 : 500,
                              }}
                              title={isOverridden ? 'Type overridden by user — click to change' : 'Inferred from column native type — click to override'}
                            >
                              <option value="string">string</option>
                              <option value="integer">integer</option>
                              <option value="decimal">decimal</option>
                              <option value="date">date</option>
                              <option value="boolean">boolean</option>
                            </select>
                            {typeMismatch && (
                              <span
                                style={warnIcon}
                                title={`This column matches "${d.type}" for only ${Math.round(mismatchRatio * 100)}% of the sampled rows`}
                              >⚠️</span>
                            )}
                            {isDateType_ && (
                              <select
                                value={currentFormat}
                                onChange={(e) => setColumnType(d.table, d.column, 'date', e.target.value)}
                                style={{
                                  ...editableSelectStyle,
                                  fontSize: 11,
                                  background: `var(--bg-panel) ${chevronSvg('var(--text-muted)')}`,
                                }}
                                title="Expected date format in this column — click to change"
                              >
                                <option value="auto">auto</option>
                                <option value="iso">ISO (YYYY-MM-DD)</option>
                                <option value="dd/mm/yyyy">DD/MM/YYYY</option>
                                <option value="mm/dd/yyyy">MM/DD/YYYY</option>
                                <option value="dd-mm-yyyy">DD-MM-YYYY</option>
                                <option value="dd.mm.yyyy">DD.MM.YYYY</option>
                                <option value="yyyymmdd">YYYYMMDD</option>
                              </select>
                            )}
                            <button
                              className="btn-hover btn-hover-accent"
                              type="button"
                              title="Test the format against up to 100k rows"
                              disabled={isValidating}
                              onClick={() => validateColumnType(d.table, d.column, d.type, currentFormat)}
                              style={{ padding: '2px 8px', fontSize: 11, background: 'transparent', border: '1px solid var(--border-default)', borderRadius: 4, cursor: isValidating ? 'wait' : 'pointer' }}
                            >
                              {isValidating ? '…' : 'Test'}
                            </button>
                            {result && (
                              <ValidationBadge result={result} />
                            )}
                          </div>
                        );
                      })()}
                    </td>
                    <td data-label="Label" style={tdStyle}>
                      <input
                        style={editableInputStyle}
                        value={d.label}
                        onChange={(e) => setDimensions((prev) => prev.map((x) => x.name === d.name ? { ...x, label: e.target.value } : x))}
                        title="Display name shown to report users — click to edit"
                      />
                    </td>
                    <td data-label="" data-actions="" style={tdStyle}>
                      <button className="btn-hover btn-hover-danger" onClick={() => removeDimension(d.name)} style={removeBtn} title="Remove this dimension"><DeleteIcon size={ICON_SIZE.modal} /></button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Measures */}
        <div style={cardStyle}>
          <div style={_hs49}>
            <h3 style={{ ...cardTitle, marginBottom: 0 }}>Measures ({measures.length})</h3>
            <button className="btn-hover btn-hover-accent" onClick={() => { setCalcMeasure({ label: '', expression: '' }); setShowCalcMeasure(true); }} style={addCalcBtn}>+ Measure</button>
          </div>

          {showCalcMeasure && (
            <div style={_hs50}>
              <div style={_hs51}>{calcMeasure.editing ? 'Edit calculated measure' : 'New calculated measure'}</div>
              <input
                type="text" placeholder="Label (e.g. Amount per capita)"
                value={calcMeasure.label} onChange={(e) => setCalcMeasure({ ...calcMeasure, label: e.target.value })}
                style={calcInput}
              />
              <SqlExpressionInput
                value={calcMeasure.expression}
                onChange={(v) => setCalcMeasure({ ...calcMeasure, expression: v })}
                onSubmit={addCalculatedMeasure}
                model={{ id: modelId, draft: true, dimensions, measures, joins, db_type: dbType }}
              />
              <div style={_hs52}>
                <button className="btn-hover" onClick={() => { setShowCalcMeasure(false); setCalcMeasure({ label: '', expression: '' }); }} style={calcCancelBtn}>Cancel</button>
                <button className="btn-hover btn-hover-primary" onClick={addCalculatedMeasure} disabled={!calcMeasure.label || !calcMeasure.expression} style={calcSaveBtn}>{calcMeasure.editing ? 'Save' : 'Add'}</button>
              </div>
            </div>
          )}

          {measures.length === 0 && !showCalcMeasure ? (
            <p style={_hs53}>
              No measures yet. Go to "Schema & Joins" and click M, or add a SQL measure above.
            </p>
          ) : (
            <table className="stack-table" style={tableStyleCSS}>
              <thead>
                <tr>
                  <th style={thStyle}>Table</th>
                  <th style={thStyle}>Column</th>
                  <th style={thStyle}>Aggregation</th>
                  <th style={thStyle}>Label (display name)</th>
                  <th style={thStyle} title={PERIOD_TITLE}>Period</th>
                  <th style={thStyle}></th>
                </tr>
              </thead>
              <tbody>
                {measures.map((m) => {
                  const broken = brokenRefByKey.get(`measure\u0000${m.name}`);
                  return (
                  <tr key={m.name} style={broken ? { background: 'var(--state-warning-soft)' } : undefined} title={broken ? (broken.issue === 'missing_table' ? `Table "${broken.table}" not found` : broken.issue === 'missing_column' ? `Column "${broken.column}" missing in "${broken.table}"` : broken.issue) : undefined}>
                    <td data-label="Table" style={tdStyle}>{broken && <span style={_hs54}>⚠️</span>}{m.aggregation === 'custom' ? <span style={_hs55}>SQL</span> : m.table}</td>
                    <td data-label="Column" style={tdStyle} title={m.description ? `${m.description}\n\n${m.expression || ''}` : (m.expression || '')}>
                      {m.aggregation === 'custom' ? (
                        <span style={_hs56}>
                          {m.expression?.length > 30 ? m.expression.substring(0, 30) + '...' : m.expression}
                        </span>
                      ) : m.column}
                    </td>
                    <td data-label="Aggregation" style={tdStyle}>
                      {m.aggregation === 'custom' ? (
                        <span style={_hs57}>custom</span>
                      ) : (
                      <select
                        style={inlineInput}
                        value={m.aggregation}
                        onChange={(e) => setMeasures((prev) => prev.map((x) => x.name === m.name ? {
                          ...x, aggregation: e.target.value,
                          name: m.column === '*' ? `${m.table}.count` : `${m.table}.${m.column}_${e.target.value}`,
                          label: m.column === '*' ? `${m.table} count` : m.column,
                        } : x))}
                      >
                        {AGG_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                      )}
                    </td>
                    <td data-label="Label" style={tdStyle}>
                      <input
                        style={inlineInput}
                        value={m.label}
                        onChange={(e) => setMeasures((prev) => prev.map((x) => x.name === m.name ? { ...x, label: e.target.value } : x))}
                      />
                    </td>
                    <td data-label="Period" style={tdStyle}>
                      {periodOptions.length === 0 ? (
                        <span style={_hs55} title="Add a date dimension to compare periods">—</span>
                      ) : (
                        <select
                          style={inlineInput}
                          title={PERIOD_TITLE}
                          value={(() => { const ps = periodShiftOf(m); return ps ? `${ps.unit}|${ps.dim}` : ''; })()}
                          onChange={(e) => setPeriodShift(m.name, e.target.value)}
                        >
                          <option value="">Current</option>
                          {periodOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      )}
                    </td>
                    <td data-label="" data-actions="" style={{ ...tdStyle, whiteSpace: 'nowrap' }}>
                      {!periodShiftOf(m) && periodOptions.length > 0 && (
                        <button className="btn-hover" title="Add a copy of this measure over the previous year (N-1)"
                          onClick={() => addShiftedCopy(m)} style={shiftBtn}>N-1</button>
                      )}
                      {m.aggregation === 'custom' && (
                        <button className="btn-hover" title="Edit the label and the SQL of this measure"
                          onClick={() => { setCalcMeasure({ label: m.label || '', expression: m.expression || '', editing: m.name }); setShowCalcMeasure(true); }}
                          style={editBtn}><EditIcon size={ICON_SIZE.modal} /></button>
                      )}
                      <button className="btn-hover btn-hover-danger" onClick={() => removeMeasure(m.name)} style={removeBtn} title="Remove this measure"><DeleteIcon size={ICON_SIZE.modal} /></button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <GlossaryCard
          domains={domains} setDomains={setDomains} catalogue={catalogue}
          dimensions={dimensions} setDimensions={setDimensions}
          measures={measures} setMeasures={setMeasures}
        />

        {/* Joins summary */}
        <div style={cardStyle}>
          <h3 style={cardTitle}>Joins ({joins.length})</h3>
          {joins.length === 0 ? (
            <p style={_hs58}>No joins. Go to "Schema & Joins" to drag between column dots.</p>
          ) : (
            <div style={_hs59}>
              {joins.map((j, i) => (
                <div key={i} style={_hs60}>
                  <span style={_hs61}>{j.from_table}</span>
                  <span style={_hs62}>.{j.from_column}</span>
                  <span style={{ ...badge, background: 'var(--bg-active)', color: 'var(--accent-primary)' }}>{j.type}</span>
                  <span style={_hs63}>{j.to_table}</span>
                  <span style={_hs64}>.{j.to_column}</span>
                  <button className="btn-hover btn-hover-danger" onClick={() => setJoins((prev) => prev.filter((_, idx) => idx !== i))} style={{ ...removeBtn, marginLeft: 'auto' }} title="Remove this join"><DeleteIcon size={ICON_SIZE.modal} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
