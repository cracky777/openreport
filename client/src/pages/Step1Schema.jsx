import { TbWand, TbLayoutGrid, TbSparkles } from 'react-icons/tb';
import AddFileMenu from '../components/AddFilesButton/AddFileMenu';
import SchemaCanvas from '../components/SchemaCanvas/SchemaCanvas';
import RLSDialog from '../components/SchemaCanvas/RLSDialog';
import { useIsCompact } from '../hooks/useMediaQuery';

// Step 1 of the model wizard: the visual schema (SchemaCanvas) + the RLS
// dialog. Extracted verbatim from pages/ModelEditor.jsx (LOT 6.3). Thin
// wrapper — mostly a pass-through of the wizard's shared state to SchemaCanvas,
// so it is prop-heavy by nature (assumed). Owns only its two layout styles.
const _hs41 = { flex: 1, position: 'relative', overflow: 'hidden' };
// On a phone the floating bar would cover the first card and run off the
// screen: it becomes a row above the canvas, wrapping instead of overflowing
// (a scrolling row would clip the Add a source menu), and the canvas gets
// what is left.
const compactWrap = { ..._hs41, display: 'flex', flexDirection: 'column' };
const compactBar = {
  display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: '8px 10px',
  background: 'var(--bg-panel)', borderBottom: '1px solid var(--border-default)',
  fontSize: 13, color: 'var(--text-muted)', flexShrink: 0, position: 'relative', zIndex: 10,
};
const compactCanvas = { flex: 1, minHeight: 0, position: 'relative' };
const compactHint = { flexBasis: '100%', fontSize: 12, lineHeight: 1.4 };
const _hs42 = {
  position: 'absolute', top: 12, left: 12, zIndex: 10,
  display: 'flex', alignItems: 'center', gap: 10,
  background: 'var(--bg-panel)', borderRadius: 6, padding: '6px 6px 6px 12px',
  boxShadow: '0 1px 3px rgba(0,0,0,0.1)', fontSize: 12, color: 'var(--text-muted)',
};
// The buttons of the main page (components/PageHeader): adding a source is
// the one way to bring new data in from here, filled as "+ New Report"; the
// canvas tools beside it are tinted as Import.
const addFileBtn = {
  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 14px',
  fontSize: 13, fontWeight: 600, borderRadius: 8, cursor: 'pointer',
  border: '1px solid var(--accent-primary)', background: 'var(--accent-primary)', color: '#fff',
  boxShadow: '0 1px 3px rgba(124,58,237,0.2)',
};
const detectBtn = {
  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px',
  fontSize: 13, fontWeight: 500, borderRadius: 8, cursor: 'pointer',
  border: '1px solid #ddd6fe', background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)',
};

export default function Step1Schema({
  schemaTablesData,
  tablePositions, setTablePositions,
  joins, setJoins,
  dimensions,
  measures,
  addDimension, addMeasure, flagMatches,
  modelId, datasourceId, linkedTables, tableSources,
  isNumeric, isDateType,
  columnTypes, setColumnType,
  validateColumnType, validatingColumn, validationResults,
  rls, setRls,
  rlsDialogTable, setRlsDialogTable,
  onRemoveTable, tableColumns,
  onDetectRelationships, detecting, onArrange, onCardHeights,
  // Only when an AI is configured: the same detection, the AI reading the names.
  onDetectWithAi = null, detectingWithAi = false,
  addFile,
}) {
  const compact = useIsCompact();
  const btn = compact ? { ...detectBtn, minHeight: 36, padding: '6px 12px', fontSize: 13 } : detectBtn;
  const addFileMenu = addFile && (
    <AddFileMenu buttonStyle={compact ? { ...addFileBtn, minHeight: 36, padding: '6px 12px', fontSize: 13 } : addFileBtn} sources={addFile.sources}
      onImport={addFile.onImport} onPick={addFile.onPick}
      connections={addFile.connections} onPickConnection={addFile.onPickConnection}
      label={addFile.connections?.length ? 'Add a source' : 'Add a file'} />
  );
  const canvas = (
      <SchemaCanvas
        tables={schemaTablesData}
        positions={tablePositions}
        joins={joins}
        dimensions={dimensions}
        measures={measures}
        onPositionsChange={setTablePositions}
        onCardHeights={onCardHeights}
        onJoinsChange={setJoins}
        onAddDimension={addDimension}
        onAddMeasure={addMeasure}
        onFlagColumns={flagMatches}
        modelId={modelId}
        datasourceId={datasourceId}
        linkedTables={linkedTables}
        tableSources={tableSources}
        isNumeric={isNumeric}
        isDateType={isDateType}
        columnTypes={columnTypes}
        onColumnTypeChange={setColumnType}
        onValidateColumnType={validateColumnType}
        validatingColumn={validatingColumn}
        validationResults={validationResults}
        rlsTable={rls?.enabled ? rls?.table : null}
        onOpenRLS={(tableName) => setRlsDialogTable(tableName)}
        onRemoveTable={onRemoveTable}
      />
  );
  return (
    <div style={compact ? compactWrap : _hs41}>
      <div style={compact ? compactBar : _hs42}>
        {compact ? (
          <>
            <span style={compactHint}>Drag a column dot onto another to join. Tap D or M to mark a dimension or a measure.</span>
            {/* First of the buttons, so its menu opens towards the screen rather than off it. */}
            {addFileMenu}
          </>
        ) : 'Drag column dots to create joins. Click D/M to mark dimensions/measures, or search a table\'s fields to mark them all at once.'}
        <button
          type="button"
          className="btn-hover btn-hover-accent"
          style={btn}
          onClick={onDetectRelationships}
          disabled={detecting}
          title="Join the tables through the foreign keys the database declares and key column names (customer_id, id_customer, FK_customer…), from fact to dimension tables, without loops"
        >
          <TbWand size={16} /> {detecting ? 'Detecting…' : 'Detect relationships'}
        </button>
        {onDetectWithAi && (
          <button
            type="button"
            className="btn-hover btn-hover-accent"
            style={btn}
            onClick={onDetectWithAi}
            disabled={detectingWithAi}
            title="Ask the AI which columns join the tables: it reads the table and column names and types, never a row. What it finds goes through the same checks — from fact to dimension tables, without loops"
          >
            <TbSparkles size={16} /> {detectingWithAi ? 'Asking the AI…' : 'Detect relationships with AI'}
          </button>
        )}
        {onArrange && (
          <button type="button" className="btn-hover btn-hover-accent" style={btn} onClick={onArrange}
            title="Lay the tables out by their joins: the facts in the middle, their dimensions around them, the rest below">
            <TbLayoutGrid size={16} /> Arrange tables
          </button>
        )}
        {!compact && addFileMenu}
      </div>
      {compact ? <div style={compactCanvas}>{canvas}</div> : canvas}
      {rlsDialogTable && (
        <RLSDialog
          modelId={modelId}
          tableName={rlsDialogTable}
          tableColumns={tableColumns[rlsDialogTable] || []}
          rls={rls}
          onChange={setRls}
          onClose={() => setRlsDialogTable(null)}
        />
      )}
    </div>
  );
}
