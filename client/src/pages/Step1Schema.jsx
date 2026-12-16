import { TbWand, TbLayoutGrid, TbSparkles } from 'react-icons/tb';
import AddFileMenu from '../components/AddFilesButton/AddFileMenu';
import SchemaCanvas from '../components/SchemaCanvas/SchemaCanvas';
import RLSDialog from '../components/SchemaCanvas/RLSDialog';

// Step 1 of the model wizard: the visual schema (SchemaCanvas) + the RLS
// dialog. Extracted verbatim from pages/ModelEditor.jsx (LOT 6.3). Thin
// wrapper — mostly a pass-through of the wizard's shared state to SchemaCanvas,
// so it is prop-heavy by nature (assumed). Owns only its two layout styles.
const _hs41 = { flex: 1, position: 'relative', overflow: 'hidden' };
const _hs42 = {
  position: 'absolute', top: 12, left: 12, zIndex: 10,
  display: 'flex', alignItems: 'center', gap: 10,
  background: 'var(--bg-panel)', borderRadius: 6, padding: '6px 6px 6px 12px',
  boxShadow: '0 1px 3px rgba(0,0,0,0.1)', fontSize: 12, color: 'var(--text-muted)',
};
// Adding a file is the one way to bring new data in from here: the button
// stands out from the canvas tools beside it.
const addFileBtn = {
  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px',
  fontSize: 12, fontWeight: 600, borderRadius: 6, cursor: 'pointer',
  border: '1px solid var(--accent-primary)', background: 'var(--accent-primary)', color: '#fff',
};
const detectBtn = {
  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px',
  fontSize: 12, fontWeight: 500, borderRadius: 6, cursor: 'pointer',
  border: '1px solid var(--border-default)', background: 'var(--bg-subtle)', color: 'var(--text-primary)',
};

export default function Step1Schema({
  schemaTablesData,
  tablePositions, setTablePositions,
  joins, setJoins,
  dimensions, setDimensions,
  measures, setMeasures,
  addDimension, addMeasure, flagMatches,
  modelId, datasourceId, linkedTables,
  isNumeric, isDateType,
  columnTypes, setColumnType,
  validateColumnType, validatingColumn, validationResults,
  rls, setRls,
  rlsDialogTable, setRlsDialogTable,
  setSelectedTables, tableColumns,
  onDetectRelationships, detecting, onArrange,
  // Only when an AI is configured: the same detection, the AI reading the names.
  onDetectWithAi = null, detectingWithAi = false,
  addFile,
}) {
  return (
    <div style={_hs41}>
      <div style={_hs42}>
        Drag column dots to create joins. Click D/M to mark dimensions/measures, or search a table's fields to mark them all at once.
        <button
          type="button"
          className="btn-hover"
          style={detectBtn}
          onClick={onDetectRelationships}
          disabled={detecting}
          title="Join the tables through the foreign keys the database declares and key column names (customer_id, id_customer, FK_customer…), from fact to dimension tables, without loops"
        >
          <TbWand size={14} /> {detecting ? 'Detecting…' : 'Detect relationships'}
        </button>
        {onDetectWithAi && (
          <button
            type="button"
            className="btn-hover"
            style={detectBtn}
            onClick={onDetectWithAi}
            disabled={detectingWithAi}
            title="Ask the AI which columns join the tables: it reads the table and column names and types, never a row. What it finds goes through the same checks — from fact to dimension tables, without loops"
          >
            <TbSparkles size={14} /> {detectingWithAi ? 'Asking the AI…' : 'Test with AI'}
          </button>
        )}
        {onArrange && (
          <button type="button" className="btn-hover" style={detectBtn} onClick={onArrange}
            title="Lay the tables out by their joins: the facts in the middle, their dimensions around them, the rest below">
            <TbLayoutGrid size={14} /> Arrange tables
          </button>
        )}
        {addFile && (
          <AddFileMenu buttonStyle={addFileBtn} sources={addFile.sources}
            onImport={addFile.onImport} onPick={addFile.onPick} />
        )}
      </div>
      <SchemaCanvas
        tables={schemaTablesData}
        positions={tablePositions}
        joins={joins}
        dimensions={dimensions}
        measures={measures}
        onPositionsChange={setTablePositions}
        onJoinsChange={setJoins}
        onAddDimension={addDimension}
        onAddMeasure={addMeasure}
        onFlagColumns={flagMatches}
        modelId={modelId}
        datasourceId={datasourceId}
        linkedTables={linkedTables}
        isNumeric={isNumeric}
        isDateType={isDateType}
        columnTypes={columnTypes}
        onColumnTypeChange={setColumnType}
        onValidateColumnType={validateColumnType}
        validatingColumn={validatingColumn}
        validationResults={validationResults}
        rlsTable={rls?.enabled ? rls?.table : null}
        onOpenRLS={(tableName) => setRlsDialogTable(tableName)}
        onRemoveTable={(tableName) => {
          setSelectedTables((prev) => prev.filter((t) => t !== tableName));
          setTablePositions((prev) => {
            const next = { ...prev };
            delete next[tableName];
            return next;
          });
          setJoins((prev) => prev.filter((j) => j.from_table !== tableName && j.to_table !== tableName));
          setDimensions((prev) => prev.filter((d) => d.table !== tableName));
          setMeasures((prev) => prev.filter((m) => m.table !== tableName));
          if (rls?.table === tableName) setRls({});
        }}
      />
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
