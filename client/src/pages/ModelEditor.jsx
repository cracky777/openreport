import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { layoutPositions } from '../utils/diagramLayout';
import { useBugReport } from '../components/BugReport/BugReportProvider';
import { TbBug, TbHelp } from 'react-icons/tb';
import RobotHead from '../components/RobotHead';
import ModelAssistant from '../components/ModelAssistant/ModelAssistant';
import { applyModelProposal } from '../utils/modelProposal';
import { takeHandOver, peekHandOver, handOver } from '../utils/assistantHandoff';
import Tour from '../components/Tour/Tour';
import AssistantStrip from '../components/Ask/AssistantStrip';
import { useAuth } from '../hooks/useAuth';
import { useFirstVisitTour } from '../hooks/useFirstVisitTour';
import { useIsCompact } from '../hooks/useMediaQuery';
import { useParams, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import Step1Schema from './Step1Schema';
import api from '../utils/api';
import { autoFlagColumns } from '../utils/autoFlagColumns';
import { toggleRole } from '../utils/bulkFlag';
import { toast } from '../components/Toast/toast';
import { headerShellStyle, BackButton, PrimaryButton, SecondaryButton, headerBadgeStyle } from '../components/PageHeader/PageHeader';
import { useTheme } from '../hooks/useTheme';
import { useGraph } from '../hooks/graphContext';
import ValidationBadge from '../components/ValidationBadge';
import ConfirmDialog from '../components/ConfirmDialog/ConfirmDialog';
import Step2DimensionsMeasures from './Step2DimensionsMeasures';
import Step0Tables from './Step0Tables';
import FileImportDialog from '../components/FileImportDialog/FileImportDialog';
import SourceCopies from '../components/SourceCopies/SourceCopies';
import { DB_TYPE_LABELS } from '../utils/dbTypeLabels';
import { sourceFiles, tablesOfSource, FILE_IMPORT_ACCEPT } from '../utils/sourceFiles';
import { buildableSources } from '../utils/workspaceScope';
import {
  isNumeric, isDateType, getColumnType, readOverride, writeOverride,
} from '../utils/modelEditorHelpers';
import { mergeModelSave, savedModelFields } from '../utils/mergeModelEdits';
import { calculatedFields } from '../utils/calculatedFields';
import { columnTypesOf } from '../utils/joinTypes';

const _hs0 = { padding: 40, color: 'var(--text-disabled)' };
const _hs1 = { height: 'var(--app-h)', display: 'flex', flexDirection: 'column', backgroundColor: 'var(--bg-app)' };
const _hs2 = {
            fontSize: 16, fontWeight: 600, border: '1px solid transparent', outline: 'none',
            background: 'transparent', color: 'var(--text-primary)', minWidth: 180, maxWidth: 320,
            padding: '4px 8px', borderRadius: 6,
            transition: 'background 0.12s, border-color 0.12s',
          };
const _hs3 = { fontSize: 9, color: 'var(--accent-primary)', marginLeft: 2 };
const _hs4 = { flex: 1 };
const _hs5 = {
          display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 2,
          padding: '3px 4px', background: 'var(--bg-subtle)',
          border: '1px solid var(--border-default)', borderRadius: 10, marginRight: 8,
        };
const _hs6 = { marginRight: 8 };
const _hs7 = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.35)', zIndex: 100 };
const _hs8 = {
            position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
            background: 'var(--bg-panel)', borderRadius: 10, padding: 20, minWidth: 400, maxWidth: 480,
            boxShadow: '0 10px 30px rgba(15,23,42,0.25)', zIndex: 101,
          };
const _hs9 = { fontSize: 15, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 4 };
const _hs10 = { fontSize: 12, color: 'var(--text-muted)', marginBottom: 14, lineHeight: 1.5 };
const _hs11 = { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 280, overflowY: 'auto', border: '1px solid var(--border-default)', borderRadius: 6, padding: 4 };
const _hs12 = { fontSize: 13, fontWeight: 500 };
const _hs13 = { fontSize: 10, color: 'var(--accent-primary)', marginLeft: 6 };
const _hs14 = { fontSize: 11, color: 'var(--text-muted)' };
const _hs15 = { padding: 16, fontSize: 12, color: 'var(--text-disabled)', textAlign: 'center' };
const _hs16 = { display: 'flex', justifyContent: 'flex-end', marginTop: 14 };
const _hs17 = { padding: '6px 14px', fontSize: 13, background: 'var(--bg-subtle)', border: '1px solid var(--border-default)', borderRadius: 8, color: 'var(--text-secondary)', cursor: 'pointer' };
const _hs30 = {
          margin: '12px 24px 0', padding: '10px 14px', borderRadius: 8,
          background: 'var(--state-warning-soft)', border: '1px solid #fde68a', color: 'var(--state-warning)',
          fontSize: 13, display: 'flex', alignItems: 'flex-start', gap: 10,
        };
const _hs31 = { fontSize: 18, lineHeight: 1 };
const _hs32 = { flex: 1 };
const _hs33 = { fontWeight: 600, marginBottom: 4 };
const _hs34 = { fontSize: 12, color: 'var(--state-warning)', lineHeight: 1.5 };
const _hs35 = { margin: '6px 0 0 18px', padding: 0, fontSize: 12, color: 'var(--state-warning)' };
const _hs36 = {
          margin: '12px 24px 0', padding: '10px 14px', borderRadius: 8,
          background: 'var(--state-warning-soft)', border: '1px solid #fde68a', color: 'var(--state-warning)',
          fontSize: 13, display: 'flex', alignItems: 'flex-start', gap: 10,
        };
const _hs37 = { fontSize: 18, lineHeight: 1 };
const _hs38 = { flex: 1 };
const _hs39 = { fontWeight: 600, marginBottom: 4 };
const _hs40 = { fontSize: 12, lineHeight: 1.5 };


const STEPS = ['Tables', 'Schema & Joins', 'Dimensions & Measures'];
// A tour anchor around a header button that takes no data attribute of its own.
const tourAnchor = { display: 'inline-flex' };
// components/Ask/AssistantStrip's width.
const STRIP_WIDTH = 34;
// The model editor's tour (components/Tour), from its first screen. Wording
// follows the user guide (server/utils/ai/help.md, models / fields).
const MODEL_TOUR = [
  { target: 'model-step-0', title: '1. Tables', text: 'Pick the tables of your data source this model uses. Search finds them by name.' },
  { target: 'model-step-1', title: '2. Schema & Joins', text: 'Join the tables: drag from a column dot to another, or let Detect relationships do it. Click a table\'s type bar to make it a fact or a dimension, and D or M next to a column to offer it in reports.' },
  { target: 'model-step-2', title: '3. Dimensions & Measures', text: 'Review the fields your reports will offer: rename them, change their type, add SQL dimensions and measures.' },
  { target: 'model-assistant', title: 'Or ask the assistant', text: 'It picks the tables, joins them and marks dimensions and measures: it proposes, you apply.' },
  { target: 'model-new-report', title: 'Build a report on it', text: 'Saves the model and opens a new report bound to it.' },
  { target: 'model-save', title: 'Save', text: 'Save the model. Reports built on it see the change.' },
];


export default function ModelEditor() {
  const openBugReport = useBugReport();
  const { id } = useParams();
  const navigate = useNavigate();
  // The workspace open in the header: a report created from here lands there,
  // as it does from the Reports stage — not in the personal workspace.
  const { selectedWs } = useGraph();
  const { resolved: themeResolved, themes: availableThemes } = useTheme();

  // Back means back. This editor is reached from a report card, from a model
  // card, and from the report editor, and it used to answer "the model list"
  // to all three — so leaving a report dropped you a stage away from it.
  //
  // Nothing behind us means a first entry: a pasted URL, or the new tab the
  // report editor opens. Then we honour the ?from= the opener left, and fall
  // back to the list. The `idx` check is what keeps a plain reload — which
  // turns any arrival into a POP — from forgetting where the user came from.
  const arrivedBy = useNavigationType();
  const goBack = () => {
    if (arrivedBy !== 'POP' || window.history.state?.idx > 0) { navigate(-1); return; }
    // In-app paths only — `from` comes off the URL, so anyone can write it.
    const from = new URLSearchParams(window.location.search).get('from') || '';
    navigate(from.startsWith('/') && !from.startsWith('//') ? from : '/models');
  };

  const [step, setStep] = useState(0);
  const [pendingDsChange, setPendingDsChange] = useState(null); // datasource id awaiting confirmation
  const [saveWarnings, setSaveWarnings] = useState(null);       // advisory lines shown before saving
  const [allTables, setAllTables] = useState([]);
  // Where each pickable table comes from: { name, table, sourceId, sourceName }.
  // A linked file's tables are named `alias__table` (server utils/modelSources.js).
  const [tableInfo, setTableInfo] = useState([]);
  const [selectedTables, setSelectedTables] = useState([]);
  const [tableColumns, setTableColumns] = useState({});
  const [tablePositions, setTablePositions] = useState({});
  const [dimensions, setDimensions] = useState([]);
  const [measures, setMeasures] = useState([]);
  const [joins, setJoins] = useState([]);
  const [rls, setRls] = useState({}); // { enabled, table, primaryKey, rules: { rowKey: [patterns] } }
  // Per-column type override map: { "table.column": "date" | "string" | "number" | "boolean" }.
  // Reinterpret a varchar that holds dates as a real date dimension, etc. Empty
  // entries fall back to the column's native db type returned by getColumns().
  const [columnTypes, setColumnTypes] = useState({});
  // Per-column validation state used by the "test format" button next to the
  // type dropdown. `validatingColumn` holds the currently-running key (or null);
  // `validationResults` caches the most recent result per `table.column`
  // so the badge persists between renders.
  const [validatingColumn, setValidatingColumn] = useState(null);
  const [validationResults, setValidationResults] = useState({});
  const [rlsDialogTable, setRlsDialogTable] = useState(null); // tableName when dialog is open
  const [saving, setSaving] = useState(false);
  const [showCalcMeasure, setShowCalcMeasure] = useState(false);
  const [calcMeasure, setCalcMeasure] = useState({ label: '', expression: '' });
  const [showCalcDimension, setShowCalcDimension] = useState(false);
  const [calcDimension, setCalcDimension] = useState({ label: '', table: '', type: 'string', expression: '' });
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  // The business glossary (server utils/glossary.js): the model's domains; the
  // fields carry their own role, synonyms and description.
  const [domains, setDomains] = useState([]);
  const [catalogue, setCatalogue] = useState([]);
  const [datasource, setDatasource] = useState(null);
  // The model as last read from the server: what a save merges the screen's
  // changes against (utils/mergeModelEdits), so it does not erase what was
  // saved meanwhile from elsewhere.
  const savedBaseRef = useRef(null);
  // (table) → the height of its card on the diagram, as SchemaCanvas draws it.
  const cardHeightRef = useRef(null);
  const onCardHeights = useCallback((heightOf) => { cardHeightRef.current = heightOf; }, []);
  const [model, setModel] = useState(null);
  const [tableSearch, setTableSearch] = useState('');
  const [tablesError, setTablesError] = useState(null);
  const [tablesLoading, setTablesLoading] = useState(false);
  const [brokenRefs, setBrokenRefs] = useState([]);
  const [validating, setValidating] = useState(false);
  const [creatingReport, setCreatingReport] = useState(false);
  // Sent here from the empty Reports stage with a report described: once the
  // model is ready, "+ New Report" carries that request to the report's assistant.
  const [reportWaiting] = useState(() => !!peekHandOver('describe', id));
  const [showDsChange, setShowDsChange] = useState(false);
  const [allDatasources, setAllDatasources] = useState([]);
  const [switchingDs, setSwitchingDs] = useState(false);

  // Tables and columns are read through the model, not its source: a model
  // that links other files sees theirs too, under the names its queries use.
  const columnsUrl = useCallback((table) => `/models/${id}/tables/${encodeURIComponent(table)}/columns`, [id]);
  const loadModelTables = useCallback(async () => {
    setTablesLoading(true);
    try {
      const res = await api.get(`/models/${id}/tables`);
      const tables = res.data.tables || [];
      setTableInfo(tables);
      setAllTables(tables.map((t) => t.name));
      setTablesError(null);
    } catch (err) {
      setTablesError(err.response?.data?.error || 'Failed to load tables from database');
    } finally {
      setTablesLoading(false);
    }
  }, [id]);

  const runValidation = useCallback(async () => {
    if (!id) return;
    setValidating(true);
    try {
      const res = await api.get(`/models/${id}/validate`);
      setBrokenRefs(res.data?.brokenReferences || []);
    } catch (err) {
      console.error('Validation failed:', err);
      setBrokenRefs([]);
    } finally {
      setValidating(false);
    }
  }, [id]);

  const openDsChange = async () => {
    try {
      const res = await api.get('/datasources');
      // Only the sources of the model's workspace, as the server allows.
      setAllDatasources(buildableSources(res.data?.datasources, model?.workspace_id));
      setShowDsChange(true);
    } catch (err) {
      toast(err?.response?.data?.error || 'Failed to load datasources');
    }
  };

  // Asking is one step, doing is another: the dialog needs a render between
  // them, so the id waits in state instead of on the stack.
  const applyDsChange = (newDsId) => {
    if (!newDsId || newDsId === model?.datasource_id) { setShowDsChange(false); return; }
    setPendingDsChange(newDsId);
  };

  const doDsChange = async (newDsId) => {
    setPendingDsChange(null);
    setSwitchingDs(true);
    try {
      await api.put(`/models/${id}`, { datasourceId: newDsId });
      // Reload model (server preserves selected_tables/dimensions/measures/joins via COALESCE)
      const modelRes = await api.get(`/models/${id}`);
      const m = modelRes.data.model;
      savedBaseRef.current = savedModelFields(m);
      // Fully resync local state — the model content itself is unchanged, only the datasource moves
      setModel(m);
      setSelectedTables(m.selected_tables || []);
      setTablePositions(m.table_positions || {});
      setDimensions(m.dimensions || []);
      setMeasures(m.measures || []);
      setJoins(m.joins || []);
      setRls(m.rls || {});
      setColumnTypes(m.column_types || {});
      // Reload datasource meta
      const dsRes = await api.get(`/datasources/${m.datasource_id}`);
      setDatasource(dsRes.data.datasource);
      await loadModelTables();
      // Refresh columns for each selected table. Keep previous columns as a visual fallback
      // when the table still exists — only drop them if the table is outright gone.
      for (const t of (m.selected_tables || [])) {
        try {
          const colRes = await api.get(columnsUrl(t));
          setTableColumns((prev) => ({ ...prev, [t]: colRes.data.columns }));
        } catch {
          // Table missing in new datasource — drop its columns (validation will flag it)
          setTableColumns((prev) => { const n = { ...prev }; delete n[t]; return n; });
        }
      }
      runValidation();
      setShowDsChange(false);
    } catch (err) {
      toast(err?.response?.data?.error || 'Failed to change datasource');
    } finally {
      setSwitchingDs(false);
    }
  };

  // Load model + datasource + tables
  useEffect(() => {
    const load = async () => {
      try {
        const modelRes = await api.get(`/models/${id}`);
        const m = modelRes.data.model;
        savedBaseRef.current = savedModelFields(m);
        setModel(m);
        setName(m.name);
        setDescription(m.description || '');
        setDomains(m.domains || []);
        setSelectedTables(m.selected_tables || []);
        setTablePositions(m.table_positions || {});
        setDimensions(m.dimensions || []);
        setMeasures(m.measures || []);
        setJoins(m.joins || []);
        setRls(m.rls || {});
        setColumnTypes(m.column_types || {});

        const dsRes = await api.get(`/datasources/${m.datasource_id}`);
        setDatasource(dsRes.data.datasource);

        await loadModelTables();

        // If model already has selected tables, jump to step 1. A model that
        // was never laid out (an imported one) has no positions: without these
        // every card would sit on the same spot.
        if ((m.selected_tables || []).length > 0) {
          setTablePositions(layoutPositions(m.table_positions || {}, m.selected_tables, m.joins || [], () => 8));
          setStep(1);
          for (const t of m.selected_tables) {
            try {
              const colRes = await api.get(columnsUrl(t));
              setTableColumns((prev) => ({ ...prev, [t]: colRes.data.columns }));
            } catch (err) {
              console.error(`Failed to load columns for ${t}:`, err);
            }
          }
        }
        // Validate model references against the current datasource schema
        runValidation();
      } catch (err) {
        console.error('Failed to load model:', err);
        navigate('/models');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [id, navigate, runValidation, loadModelTables, columnsUrl]);

  // Joins and roles found (by the database's keys, the names or the AI),
  // added to the draft: a role only where the table had none.
  const applyFound = useCallback((found) => {
    if (found.joins.length) {
      setJoins((prev) => [...prev, ...found.joins.map(({ reason: _r, ...j }) => j)]);
    }
    if (Object.keys(found.roles).length) {
      setTablePositions((prev) => {
        const next = { ...prev };
        for (const [t, role] of Object.entries(found.roles)) {
          if (!next[t]?.tableType) next[t] = { ...next[t], tableType: role };
        }
        return next;
      });
    }
    return found;
  }, []);

  // The joins the draft's tables call for (server: utils/relationships.js):
  // the foreign keys the database declares and, with `byName`, key column
  // names; fact → dimension, no loop, no second path. Applied to the draft —
  // the joins added, and with `byName` the roles of tables that had none.
  // Returns the server's answer for the caller to report.
  // `tables`: the selection about to be committed, when the caller has just set it.
  const applyRelationships = useCallback(async (byName, columnsByTable, tables = selectedTables) => {
    const columns = Object.fromEntries(tables.map((t) => [t, (columnsByTable[t] || []).map((c) => c.column_name)]));
    const roles = Object.fromEntries(Object.entries(tablePositions).filter(([, p]) => p && p.tableType).map(([t, p]) => [t, p.tableType]));
    const res = await api.post(`/datasources/${model.datasource_id}/relationships`, { tables, columns, types: columnTypesOf(tables, columnsByTable), joins, roles, byName });
    return applyFound(res.data);
  }, [selectedTables, tablePositions, joins, model, applyFound]);


  const [detecting, setDetecting] = useState(false);
  const reportFound = (found) => {
    const parts = [];
    parts.push(found.joins.length
      ? `${found.joins.length} relationship${found.joins.length > 1 ? 's' : ''} added`
      : 'No new relationship found');
    const roleCount = Object.keys(found.roles).length;
    if (roleCount) parts.push(`${roleCount} table${roleCount > 1 ? 's' : ''} marked fact or dimension`);
    if (found.skipped.length) {
      parts.push(`skipped: ${found.skipped.map((j) => `${j.from_table} → ${j.to_table} (${j.why})`).join('; ')}`);
    }
    toast(parts.join(' · '), found.joins.length ? 'success' : 'info');
  };
  // The AI reads the draft's table and column names and types (never a row)
  // and says which columns join; the server keeps what passes the same rules
  // as the name detection.
  const [detectingWithAi, setDetectingWithAi] = useState(false);
  const detectWithAi = async () => {
    setDetectingWithAi(true);
    try {
      const columns = Object.fromEntries(selectedTables.map((t) => [t, (tableColumns[t] || []).map((c) => ({ name: c.column_name, type: c.data_type || null }))]));
      const roles = Object.fromEntries(Object.entries(tablePositions).filter(([t, p]) => selectedTables.includes(t) && p && p.tableType).map(([t, p]) => [t, p.tableType]));
      const res = await api.post(`/ai/models/${id}/joins`, { tables: selectedTables, columns, joins, roles });
      reportFound(applyFound(res.data));
    } catch (err) {
      toast(err?.response?.data?.error || 'The AI could not find the relationships');
    } finally {
      setDetectingWithAi(false);
    }
  };
  const detectRelationships = async () => {
    setDetecting(true);
    try {
      const found = await applyRelationships(true, tableColumns);
      reportFound(found);
    } catch (err) {
      toast(err?.response?.data?.error || 'Could not detect the relationships');
    } finally {
      setDetecting(false);
    }
  };

  // When entering step 1, load columns for newly selected tables. `tables`:
  // the selection just set by the model assistant, not yet in this closure.
  // `byName`: also join by key column names, not only by declared keys.
  const enterStep1 = useCallback(async (tables = selectedTables, { byName = false } = {}) => {
    const toLoad = tables.filter((t) => !tableColumns[t]);
    const loaded = { ...tableColumns };
    for (const t of toLoad) {
      const res = await api.get(columnsUrl(t));
      loaded[t] = res.data.columns;
      setTableColumns((prev) => ({ ...prev, [t]: res.data.columns }));
      // A table arrives fully flagged. Leaving it blank made the user click
      // every column before anything could be built, on data they had just
      // chosen to import. Only columns this table has never contributed are
      // added, so re-entering the step never resurrects what was unticked.
      // No effectiveType override here: a table being loaded for the first
      // time has no per-column type overrides yet, and reaching for the
      // memoised resolver (declared below) would be a TDZ in the dep array.
      const auto = autoFlagColumns(t, res.data.columns);
      setDimensions((prev) => (prev.some((d) => d.table === t) ? prev : [...prev, ...auto.dimensions]));
      setMeasures((prev) => (prev.some((m) => m.table === t) ? prev : [...prev, ...auto.measures]));
    }
    setTablePositions((prev) => layoutPositions(prev, tables, joins, (t) => (tableColumns[t] || []).length || 8, { heightOf: cardHeightRef.current }));
    setStep(1);
    // New tables arrive joined as the database declares them.
    if (toLoad.length) {
      try {
        const found = await applyRelationships(byName, loaded, tables);
        if (found.joins.length) {
          toast(`${found.joins.length} relationship${found.joins.length > 1 ? 's' : ''} added ${byName ? 'from the column names' : "from the database's foreign keys"}`, 'success');
        }
      } catch { /* keys unreadable: the joins are drawn by hand or detected by name */ }
    }
  }, [selectedTables, tableColumns, joins, applyRelationships, columnsUrl]);

  // A model can read other sources — imported files and databases alike: each
  // is linked here, and a new file becomes a new source. Their tables join the
  // list; a new file's come in ticked, the user added it to use it. A
  // database is read through a copy of the tables the model uses (SourceCopies).
  const addFileRef = useRef(null);
  const [filesToAdd, setFilesToAdd] = useState(null);
  const [readableSources, setReadableSources] = useState([]);
  const linked = model?.linked_datasources || [];
  const canLinkSources = ['manage', 'edit'].includes(model?.access);
  useEffect(() => {
    if (!canLinkSources) return undefined;
    let live = true;
    api.get('/datasources').then((res) => {
      if (live) setReadableSources(res.data.datasources || []);
    }).catch(() => { /* the picker just stays empty */ });
    return () => { live = false; };
  }, [canLinkSources, linked.length]);
  // Only the sources of the model's workspace (living there or shared into
  // it), as the server allows.
  const linkable = buildableSources(readableSources, model?.workspace_id)
    .filter((d) => d.id !== model?.datasource_id && !linked.some((l) => l.id === d.id));
  const linkableFiles = linkable.filter((d) => sourceFiles(d).length > 0);
  // The database connections a model may combine too, from the schema's Add a source.
  const linkableConnections = linkable.filter((d) => sourceFiles(d).length === 0)
    .map((d) => ({ id: d.id, name: d.name, typeLabel: DB_TYPE_LABELS[d.db_type] || d.db_type }));
  // The copies panel reads again when the saved tables change: a save makes the copies.
  const savedTablesKey = (model?.selected_tables || []).join('|');
  const linkedTables = useMemo(() => Object.fromEntries(
    tableInfo.filter((t) => t.sourceId !== model?.datasource_id).map((t) => [t.name, t]),
  ), [tableInfo, model?.datasource_id]);
  // Every table's source type and name, for the mark on its card.
  const tableSources = useMemo(() => Object.fromEntries(
    tableInfo.filter((t) => t.sourceType).map((t) => [t.name, { type: t.sourceType, file: !!t.sourceFile, name: t.sourceName }]),
  ), [tableInfo]);

  const linkSource = async (datasourceId, tickTables = []) => {
    try {
      const res = await api.post(`/models/${id}/datasources`, { datasourceId });
      const { alias } = res.data.datasource;
      setModel((m) => ({ ...m, linked_datasources: [...(m.linked_datasources || []), res.data.datasource] }));
      await loadModelTables();
      const ticked = tickTables.map((t) => `${alias}__${t}`);
      setSelectedTables((prev) => [...prev, ...ticked.filter((t) => !prev.includes(t))]);
      toast(`${res.data.datasource.name} added to the model`, 'success');
      return ticked;
    } catch (err) {
      toast(err.response?.data?.error || 'Could not add this source');
    }
  };
  const handleFileImported = async (data) => {
    setFilesToAdd(null);
    // Every file imported is linked to the model, its tables ticked.
    const ticked = [];
    for (const d of data.imported || [data]) {
      ticked.push(...((await linkSource(d.datasource.id, (d.datasource.tables || []).map((t) => t.tableName))) || []));
    }
    await onSchema(ticked);
  };
  // A file source already imported, added from the schema's Add a file.
  const linkExisting = async (ds) => onSchema((await linkSource(ds.id, tablesOfSource(ds))) || []);
  // A database connection: it may hold hundreds of tables, so none is ticked
  // for the author — the Tables step opens on them, to pick the ones to join.
  const linkConnection = async (c) => {
    const done = await linkSource(c.id);
    if (!done) return;
    setStep(0);
    toast(`Pick the tables of ${c.name} to add, then go on to the schema`, 'success');
  };
  // Added from the schema: the new tables arrive on it flagged and joined by
  // column names, as on a model made from files.
  const onSchema = async (ticked) => {
    if (step < 1 || !ticked.length) return;
    await enterStep1([...selectedTables, ...ticked.filter((t) => !selectedTables.includes(t))], { byName: true })
      .catch(() => toast('Some tables could not be read'));
  };
  const unlinkSource = async (source) => {
    try {
      await api.delete(`/models/${id}/datasources/${source.id}`);
      setModel((m) => ({ ...m, linked_datasources: (m.linked_datasources || []).filter((l) => l.id !== source.id) }));
      await loadModelTables();
    } catch (err) {
      toast(err.response?.data?.error || 'Could not remove this source');
    }
  };

  // A table taken out of the model takes along what hangs on it: its joins,
  // its place on the diagram, its fields, the row-level security set on it.
  // Unticked in the Tables step, its joins stayed and drew to nowhere.
  const removeTable = (tableName) => {
    setSelectedTables((prev) => prev.filter((t) => t !== tableName));
    setTablePositions((prev) => {
      if (!(tableName in (prev || {}))) return prev;
      const next = { ...prev };
      delete next[tableName];
      return next;
    });
    setJoins((prev) => prev.filter((j) => j.from_table !== tableName && j.to_table !== tableName));
    setDimensions((prev) => prev.filter((d) => d.table !== tableName));
    setMeasures((prev) => prev.filter((m) => m.table !== tableName));
    if (rls?.table === tableName) setRls({});
  };

  const toggleTable = (tableName) => {
    if (selectedTables.includes(tableName)) removeTable(tableName);
    else setSelectedTables((prev) => (prev.includes(tableName) ? prev : [...prev, tableName]));
  };

  // Effective type + optional format for a column. Reads the override map
  // (which can be either a plain type string or an object { type, format })
  // and falls back to the inferred native type. Returns { type, format }.
  const effectiveColumnType = useCallback((table, column, dataType) => {
    const key = `${table}.${column}`;
    const override = readOverride(columnTypes && columnTypes[key]);
    if (override) return override;
    return { type: getColumnType(dataType), format: 'auto' };
  }, [columnTypes]);

  // Set or clear an override for one column. Optional `format` is used when
  // the type is 'date' (and ignored otherwise). After updating the map, we
  // retrofit any existing dimension referencing this column so reports pick
  // up the new type without a manual rebind.
  const setColumnType = useCallback((table, column, nextType, nextFormat) => {
    const key = `${table}.${column}`;
    setColumnTypes((prev) => {
      const copy = { ...(prev || {}) };
      const stored = writeOverride(nextType, nextFormat);
      if (stored == null) delete copy[key];
      else copy[key] = stored;
      return copy;
    });
    // Resolve effective type for the dimension propagation. Format isn't
    // stored on the dimension itself — only `type` is, which is what the
    // SQL builder consults for CAST AS DATE etc.
    const cols = tableColumns[table] || [];
    const dataType = cols.find((c) => c.column_name === column)?.data_type;
    const effective = (!nextType || nextType === 'auto') ? getColumnType(dataType) : nextType;
    setDimensions((prev) => prev.map((d) =>
      d.table === table && d.column === column ? { ...d, type: effective } : d
    ));
  }, [tableColumns]);

  // Run a backend sample query (up to 100k non-null rows) to check how many
  // values can be coerced into the target type. Result is cached per column
  // so the badge stays visible until the user re-tests.
  const validateColumnType = useCallback(async (table, column, type, dateFormat) => {
    const key = `${table}.${column}`;
    setValidatingColumn(key);
    try {
      const res = await api.post(`/models/${id}/validate-column-type`, {
        table, column, type, dateFormat: dateFormat || 'auto',
      });
      setValidationResults((prev) => ({ ...prev, [key]: { ...res.data, type, dateFormat } }));
    } catch (err) {
      setValidationResults((prev) => ({ ...prev, [key]: { error: err?.response?.data?.error || err.message, type, dateFormat } }));
    } finally {
      setValidatingColumn(null);
    }
  }, [id]);

  const addDimension = (table, column) => {
    const col = typeof column === 'string' ? { column_name: column, data_type: 'string' } : column;
    const dimName = `${table}.${col.column_name}`;
    if (dimensions.find((d) => d.name === dimName)) {
      setDimensions((prev) => prev.filter((d) => d.name !== dimName));
      return;
    }
    // dimension.type is a flat string ('date', 'integer', 'decimal', ...) —
    // pull only the type from the {type, format} object effectiveColumnType
    // returns. The format (when present) lives on columnTypes alone.
    const eff = effectiveColumnType(table, col.column_name, col.data_type);
    setDimensions((prev) => [...prev, {
      name: dimName, table, column: col.column_name,
      type: eff.type,
      label: labelTaken(col.column_name) ? `${col.column_name} (dimension)` : col.column_name,
    }]);
  };

  // A query result is keyed by label, so a dimension and a measure cannot share
  // one (the server refuses the query). A column used both ways gets its second
  // field labelled after its role.
  const labelTaken = (label) => [...dimensions, ...measures].some((f) => (f.label || f.name) === label);

  const addMeasure = (table, column) => {
    const col = typeof column === 'string' ? { column_name: column, data_type: 'number' } : column;
    const existing = measures.find((m) => m.table === table && m.column === col.column_name && m.column !== '*');
    if (existing) {
      setMeasures((prev) => prev.filter((m) => m.name !== existing.name));
      return;
    }
    // A number is summed; any other column is a measure too, of its maximum
    // (a text or a date has no sum). Same default as a dimension dropped in a
    // visual's Values well.
    const agg = isNumeric(col.data_type) ? 'sum' : 'max';
    const measName = `${table}.${col.column_name}_${agg}`;
    setMeasures((prev) => [...prev, {
      name: measName, table, column: col.column_name,
      aggregation: agg, label: labelTaken(col.column_name) ? `${col.column_name} (${agg})` : col.column_name,
      // Stamp the source data type so the SQL builder can wrap PostgreSQL
      // `interval` columns with EXTRACT(EPOCH FROM …) — otherwise SUM/AVG
      // returns a JS object that renders as "[object Object]" in widgets.
      dataType: String(col.data_type || '').toLowerCase(),
    }]);
  };

  // The same form adds a SQL measure or edits one (`editing` = its name).
  // An edit keeps the name — widgets are bound to it — and everything the
  // measure carries besides its label and SQL (format, rules, description).
  const addCalculatedMeasure = () => {
    if (!calcMeasure.label || !calcMeasure.expression) return;
    if (calcMeasure.editing) {
      setMeasures((prev) => prev.map((m) => (m.name === calcMeasure.editing
        ? { ...m, label: calcMeasure.label, expression: calcMeasure.expression }
        : m)));
    } else {
      const measName = `_calc.${calcMeasure.label.replace(/\s+/g, '_').toLowerCase()}`;
      if (measures.find((m) => m.name === measName)) return;
      setMeasures((prev) => [...prev, {
        name: measName, table: '', column: '', aggregation: 'custom',
        expression: calcMeasure.expression, label: calcMeasure.label,
      }]);
    }
    setCalcMeasure({ label: '', expression: '' });
    setShowCalcMeasure(false);
  };

  // Calculated dimension: a row-level SQL expression attached to one table,
  // like a Power BI calculated column. No physical column; `expression` is
  // what the server compiles, `table` is where bare column names resolve.
  const addCalculatedDimension = () => {
    if (!calcDimension.label || !calcDimension.table || !calcDimension.expression) return;
    const dimName = `_calcdim.${calcDimension.label.replace(/\s+/g, '_').toLowerCase()}`;
    if (dimensions.find((d) => d.name === dimName)) return;
    setDimensions((prev) => [...prev, {
      name: dimName, table: calcDimension.table, column: '', type: calcDimension.type || 'string',
      expression: calcDimension.expression, label: calcDimension.label,
    }]);
    setCalcDimension({ label: '', table: '', type: 'string', expression: '' });
    setShowCalcDimension(false);
  };

  // The D / M tags applied to every column a field search found.
  const flagMatches = (matches, role) => {
    const next = toggleRole({ dimensions, measures }, matches, role, {
      typeOf: (table, column, dataType) => effectiveColumnType(table, column, dataType).type,
    });
    setDimensions(next.dimensions);
    setMeasures(next.measures);
  };

  const removeDimension = (dimName) => setDimensions((prev) => prev.filter((d) => d.name !== dimName));
  const removeMeasure = (measName) => setMeasures((prev) => prev.filter((m) => m.name !== measName));

  const [saveMsg, setSaveMsg] = useState(null);

  // The model assistant: available as it is in the report editor (on, or on
  // once the user plugs in their own provider). It is shown the draft as it is
  // on screen, unsaved, and a proposal it hands over is applied to that draft.
  const [aiStatus, setAiStatus] = useState(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  // Sent here by the report or Ask assistant (`?assistant=1`): open it, with
  // the request they handed over.
  const [searchParams, setSearchParams] = useSearchParams();
  // The tour, on a wide screen, once the model is loaded — not when the editor
  // opens with its assistant already asked (`?assistant=`).
  const { user } = useAuth();
  const compact = useIsCompact();
  const tour = useFirstVisitTour('model', user?.id, !loading && !compact && !searchParams.get('assistant'));
  const [assistantRequest, setAssistantRequest] = useState('');
  // `ask`: from the empty Reports stage, where the request was already sent.
  const sendAssistantRequest = searchParams.get('assistant') === 'ask';
  useEffect(() => {
    if (!['1', 'ask'].includes(searchParams.get('assistant'))) return;
    setAssistantOpen(true);
    // Read once: a second run (StrictMode) finds nothing and must not clear it.
    const request = takeHandOver('model', id);
    if (request) setAssistantRequest(request);
  }, [searchParams, id]);
  // A model just made from several imported files (`?setup=files`): every
  // table of its sources is ticked, flagged and joined by column names, as if
  // picked here — then the parameter goes, so a reload does not redo it.
  const filesSetUp = useRef(false);
  useEffect(() => {
    if (loading || filesSetUp.current || searchParams.get('setup') !== 'files' || !tableInfo.length) return;
    filesSetUp.current = true;
    const tables = tableInfo.map((t) => t.name);
    setSelectedTables(tables);
    enterStep1(tables, { byName: true }).catch(() => toast('Some tables could not be read'));
    const rest = new URLSearchParams(searchParams);
    rest.delete('setup');
    setSearchParams(rest, { replace: true });
  }, [loading, searchParams, setSearchParams, tableInfo, enterStep1]);
  const headerRef = useRef(null);
  const [assistantTop, setAssistantTop] = useState(0);
  const refreshAiStatus = useCallback(() => (
    api.get('/ai/status').then((res) => setAiStatus(res.data)).catch(() => { /* the button stays hidden */ })
  ), []);
  useEffect(() => { refreshAiStatus(); }, [refreshAiStatus]);
  useEffect(() => {
    api.get('/models/business-domains').then((res) => setCatalogue(res.data.domains || [])).catch(() => { /* the glossary then offers no roles */ });
  }, []);
  const aiAvailable = !!aiStatus && (aiStatus.enabled || aiStatus.reason === 'setup');
  // Opened on arrival (`?assistant=`), it is open before the header exists —
  // the page shows "Loading model…" first: measured again once it is there, or
  // the panel starts at the top and covers the header's buttons.
  useEffect(() => {
    if (headerRef.current) setAssistantTop(headerRef.current.getBoundingClientRect().bottom);
  }, [assistantOpen, loading]);

  const dataTypeOf = useCallback((table, column) => (tableColumns[table] || []).find((c) => c.column_name === column)?.data_type, [tableColumns]);
  const getAssistantDraft = useCallback(() => ({
    tables: Object.fromEntries(selectedTables.filter((t) => tableColumns[t])
      .map((t) => [t, tableColumns[t].map((c) => ({ column: c.column_name, type: String(c.data_type || '') }))])),
    // The source's other tables, by name: the assistant may add some.
    available: allTables.filter((t) => !selectedTables.includes(t)),
    joins,
    roles: Object.fromEntries(Object.entries(tablePositions).filter(([, p]) => p && p.tableType).map(([t, p]) => [t, p.tableType])),
    dimensions: dimensions.filter((d) => d.table && d.column).map((d) => ({ table: d.table, column: d.column, role: d.role, description: d.description, synonyms: d.synonyms })),
    measures: measures.filter((m) => m.table && m.column).map((m) => ({ table: m.table, column: m.column, aggregation: m.aggregation, role: m.role, description: m.description, synonyms: m.synonyms })),
    calculated: calculatedFields({ dimensions, measures }),
    domains,
  }), [selectedTables, tableColumns, allTables, joins, tablePositions, dimensions, measures, domains]);
  const applyAssistantProposal = useCallback(async (proposal) => {
    const next = applyModelProposal({ joins, dimensions, measures, tablePositions, domains }, proposal, {
      typeOf: (t, c) => effectiveColumnType(t, c, dataTypeOf(t, c)).type,
      dataTypeOf,
    });
    setJoins(next.joins);
    setDimensions(next.dimensions);
    setMeasures(next.measures);
    // A card that arranges the tables: laid out by the joins, at the cards' real heights.
    setTablePositions(proposal.positions ? layoutPositions(next.tablePositions, selectedTables, next.joins, (t) => (tableColumns[t] || []).length, { all: true, heightOf: cardHeightRef.current }) : next.tablePositions);
    setDomains(next.domains);
    // The glossary is read in step 3: show it when that is all that changed.
    if ((proposal.domains || (proposal.glossary || []).length) && !(proposal.joins || []).length && !(proposal.fields || []).length && !(proposal.measures || []).length) setStep(2);
    // Joins, roles and positions are drawn on the diagram: show it.
    if ((proposal.joins || []).length || (proposal.removeJoins || []).length || Object.keys(proposal.tableRoles || {}).length || proposal.positions) setStep(1);
    // Added tables come in as if ticked by hand: columns loaded and flagged,
    // joined by the database's foreign keys. After the rest, which the loading
    // builds on rather than overwrites.
    const added = (proposal.addTables || []).filter((t) => allTables.includes(t) && !selectedTables.includes(t));
    if (added.length) {
      const tables = [...selectedTables, ...added];
      setSelectedTables(tables);
      try {
        await enterStep1(tables);
      } catch {
        toast('Some tables could not be read');
      }
    }
    return true;
  }, [joins, dimensions, measures, tablePositions, domains, effectiveColumnType, dataTypeOf, allTables, selectedTables, tableColumns, enterStep1]);

  // Both guards are advisory — the user may legitimately know better than a
  // 100k-row sample. They used to be two blocking prompts in a row, so a model
  // that tripped both asked the same question twice. Gathered into one list,
  // asked once.
  const handleSave = () => {
    const warnings = [];
    // Reports built on a model with nothing flagged can't bind anything.
    if (selectedTables.length > 0 && dimensions.length === 0 && measures.length === 0) {
      warnings.push('• No dimensions, measures or date columns are flagged — reports built on this model will have nothing to display.');
    }
    // A column whose CURRENT type still fits the sampled data poorly. Skips
    // stale results (a type the user changed away from after testing) via r.type.
    const TYPE_MATCH_THRESHOLD = 0.95;
    for (const { d, r } of dimensions.map((d) => ({ d, r: validationResults[`${d.table}.${d.column}`] }))) {
      if (r && !r.error && r.type === d.type
        && typeof r.validRatio === 'number' && r.validRatio < TYPE_MATCH_THRESHOLD) {
        warnings.push(`• ${d.label || d.column}: "${d.type}" fits only ${Math.round(r.validRatio * 100)}% of sampled rows — reports may format or sort it unexpectedly.`);
      }
    }
    if (warnings.length > 0) { setSaveWarnings(warnings); return; }
    performSave();
  };

  // Writes what the screen changed onto the model as saved now, then shows
  // the result: fields added elsewhere since the editor opened (the AI
  // studio's measures, Let's Talk's synonyms, another tab) appear instead of
  // being erased.
  const saveModel = async (screen) => {
    const fresh = savedModelFields((await api.get(`/models/${id}`)).data.model);
    const merged = savedBaseRef.current ? mergeModelSave(savedBaseRef.current, screen, fresh) : screen;
    await api.put(`/models/${id}`, merged);
    const saved = (await api.get(`/models/${id}`)).data.model;
    const fields = savedModelFields(saved);
    savedBaseRef.current = fields;
    setModel(saved);
    setDescription(fields.description);
    setDomains(fields.domains);
    setSelectedTables(fields.selected_tables);
    setTablePositions(fields.table_positions);
    setDimensions(fields.dimensions);
    setMeasures(fields.measures);
    setJoins(fields.joins);
    setRls(fields.rls);
    setColumnTypes(fields.column_types);
  };

  const performSave = async () => {
    setSaveWarnings(null);
    setSaving(true);
    try {
      // Persist a lightweight type-mismatch flag on dimensions so the report
      // editor can flag poorly-typed fields without re-validating on every
      // open. Derived from the current validation cache (same 95% rule);
      // stamped when the CURRENT type validates poorly, cleared otherwise.
      const dimensionsToSave = dimensions.map((d) => {
        const r = validationResults[`${d.table}.${d.column}`];
        const mismatch = r && !r.error && r.type === d.type
          && typeof r.validRatio === 'number' && r.validRatio < 0.95;
        if (mismatch) return { ...d, typeWarning: { ratio: r.validRatio, type: d.type } };
        if (d.typeWarning) { const { typeWarning: _tw, ...rest } = d; return rest; }
        return d;
      });
      await saveModel({
        name, description, domains, selected_tables: selectedTables,
        table_positions: tablePositions, dimensions: dimensionsToSave, measures, joins, rls,
        column_types: columnTypes,
      });
      setSaveMsg('Saved');
      setTimeout(() => setSaveMsg(null), 2000);
      runValidation();
      // If the user came here from the dashboard new-report wizard
      // (?then=newReport), bounce back so they can finish creating the report
      // with the freshly-configured model preselected. Forward any title
      // they had typed so the wizard restores it.
      const params = new URLSearchParams(window.location.search);
      if (params.get('then') === 'newReport') {
        const back = new URLSearchParams();
        back.set('newReport', '1');
        back.set('modelId', id);
        const t = params.get('title');
        if (t) back.set('title', t);
        navigate(`/?${back.toString()}`);
      }
    } catch (err) {
      console.error('Save failed:', err);
      // Surface the server's reason (e.g. a duplicate-name 409) rather than a
      // bare "Save failed" — the toast renders whatever text we set here.
      setSaveMsg(err?.response?.data?.error || 'Save failed');
      setTimeout(() => setSaveMsg(null), 4000);
    } finally {
      setSaving(false);
    }
  };

  // Create a new report bound to this model and jump straight into its
  // editor. Notes:
  //   - The report references the LAST SAVED state of the model (the API
  //     reads from the DB), so unsaved local edits won't be reflected.
  //     We auto-save first to keep the flow seamless.
  //   - Default title is "{model name} — Report" so it's recognisable on the
  //     dashboard without a forced prompt; the user can rename in the editor.
  const handleCreateReport = async () => {
    if (!model || creatingReport) return;
    setCreatingReport(true);
    try {
      // Persist whatever the user has on screen first (so the new report
      // sees the freshly-flagged dimensions / measures, not stale data).
      await saveModel({
        name, description, domains, selected_tables: selectedTables,
        table_positions: tablePositions, dimensions, measures, joins, rls,
        column_types: columnTypes,
      });
      const res = await api.post('/reports', {
        title: `${name || 'New'} — Report`,
        // The title comes from the model, not the user: a second report on the
        // same model becomes "… — Report (2)" instead of failing on a name
        // nobody typed.
        autoTitle: true,
        modelId: id,
        workspaceId: selectedWs || undefined,
        // Blank until its first save: listed nowhere, dropped if left unsaved.
        draft: true,
        // Inherit the user's current theme so the new report doesn't open
        // in the default light scheme when they're working in dark mode.
        settings: {
          theme: availableThemes && availableThemes[themeResolved]
            ? { key: themeResolved, ...availableThemes[themeResolved] }
            : null,
        },
      });
      const reportId = res.data.report.id;
      const described = takeHandOver('describe', id);
      if (described) handOver('report', reportId, described);
      navigate(`/edit/${reportId}${described ? '?assistant=1' : ''}`);
    } catch (err) {
      toast(err?.response?.data?.error || 'Failed to create report');
      setCreatingReport(false);
    }
  };

  if (loading) return <div style={_hs0}>Loading model...</div>;

  // Build table data for SchemaCanvas (only selected tables with loaded columns)
  const schemaTablesData = {};
  selectedTables.forEach((t) => {
    if (tableColumns[t]) schemaTablesData[t] = tableColumns[t];
  });

  // Index broken refs by "kind name" so per-row lookups in the dimension/measure
  // tables are O(1) instead of scanning brokenRefs for every rendered row.
  const brokenRefByKey = new Map();
  brokenRefs.forEach((r) => { if (r.name) brokenRefByKey.set(`${r.kind}\u0000${r.name}`, r); });

  const filteredTables = tableSearch
    ? allTables.filter((t) => t.toLowerCase().includes(tableSearch.toLowerCase()))
    : allTables;

  // The bar docked on the right edge (assistant closed) keeps its width off the
  // steps' content, or it would sit on the schema's zoom controls. The header
  // runs above it, full width.
  const stripShown = aiAvailable && !compact && !assistantOpen;

  return (
    <div style={stripShown ? { ..._hs1, paddingRight: STRIP_WIDTH } : _hs1}>
      {pendingDsChange && (
        <ConfirmDialog
          title="Change the datasource for this model?"
          body="Existing dimensions, measures and joins are preserved. References to tables or columns that no longer exist will be flagged so you can fix them."
          confirmLabel="Change datasource"
          onConfirm={() => doDsChange(pendingDsChange)}
          onCancel={() => setPendingDsChange(null)}
        />
      )}
      {saveWarnings && (
        <ConfirmDialog
          title="Save this model anyway?"
          body={saveWarnings.join('\n')}
          confirmLabel="Save anyway"
          onConfirm={performSave}
          onCancel={() => setSaveWarnings(null)}
        />
      )}
      {/* Header */}
      <header ref={headerRef} style={stripShown ? { ...headerShellStyle, marginRight: -STRIP_WIDTH } : headerShellStyle}>
        <BackButton onClick={goBack} />
        <input
          type="text" value={name} onChange={(e) => setName(e.target.value)}
          style={_hs2}
          onFocus={(e) => { e.currentTarget.style.background = 'var(--bg-subtle)'; e.currentTarget.style.borderColor = 'var(--border-default)'; }}
          onBlur={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.borderColor = 'transparent'; }}
        />
        {datasource?.name && (
          <button
            onClick={openDsChange}
            title="Change datasource"
            style={{ ...headerBadgeStyle, cursor: 'pointer' }}
            onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg-active)'; e.currentTarget.style.borderColor = 'var(--accent-primary)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'var(--accent-primary-soft)'; e.currentTarget.style.borderColor = 'var(--accent-primary-border)'; }}
          >
            {datasource.name}
            <span style={_hs3}>▼</span>
          </button>
        )}
        <div style={_hs4} />
        {/* Steps */}
        <div style={_hs5}>
          {STEPS.map((s, i) => {
            const active = step === i;
            return (
              <button
                key={i}
                data-tour={`model-step-${i}`}
                className="btn-hover"
                onClick={() => {
                  if (i === 1 && step === 0) enterStep1();
                  else setStep(i);
                }}
                style={{
                  padding: '6px 12px', fontSize: 12, fontWeight: active ? 600 : 500,
                  border: 'none', borderRadius: 6,
                  background: active ? 'var(--bg-panel)' : 'transparent',
                  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)', cursor: 'pointer',
                  boxShadow: active ? '0 1px 3px rgba(15,23,42,0.08), inset 0 0 0 1px rgba(124,58,237,0.2)' : 'none',
                  transition: 'background 0.12s, color 0.12s, box-shadow 0.12s',
                }}
              >
                {i + 1}. {s}
              </button>
            );
          })}
        </div>
        {/* Même raison que dans la barre de l'éditeur de rapport : cet écran a
            son propre en-tête et ne passe pas par AppShell. */}
        {/* A phone has no room for the bar docked on the right edge. */}
        {aiAvailable && compact && (
          <button
            type="button"
            aria-label="Model assistant"
            title="Model assistant"
            data-tour="model-assistant"
            aria-pressed={assistantOpen}
            onClick={() => setAssistantOpen((v) => !v)}
            style={{ ...bugBtnStyle, ...(assistantOpen ? { color: 'var(--accent-primary)', background: 'var(--accent-primary-soft)' } : null) }}
          >
            <RobotHead size={19} />
          </button>
        )}
        <button
          type="button"
          aria-label="Report a bug"
          title="Report a bug"
          onClick={() => openBugReport({ Screen: 'Model editor', Model: name || id })}
          style={bugBtnStyle}
        >
          <TbBug size={17} />
        </button>
        <span style={tourAnchor} data-tour="model-new-report">
        {reportWaiting ? (
          <PrimaryButton
            onClick={handleCreateReport}
            disabled={creatingReport || saving || selectedTables.length === 0}
            title={selectedTables.length === 0
              ? 'Pick at least one table first'
              : 'Save the model and open your report, with the assistant asked what you described'}
          >
            {creatingReport ? 'Creating…' : 'Continue to your report →'}
          </PrimaryButton>
        ) : (
          <SecondaryButton
            onClick={handleCreateReport}
            disabled={creatingReport || saving || selectedTables.length === 0}
            title={selectedTables.length === 0
              ? 'Pick at least one table before creating a report'
              : 'Save the model and open a new report bound to it'}
            style={_hs6}
          >
            {creatingReport ? 'Creating…' : '+ New Report'}
          </SecondaryButton>
        )}
        </span>
        <span style={tourAnchor} data-tour="model-save">
          <PrimaryButton onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Save'}
          </PrimaryButton>
        </span>
        {!compact && (
          <button type="button" aria-label="Show me around" title="Show me around" onClick={tour.start} style={bugBtnStyle}>
            <TbHelp size={17} />
          </button>
        )}
      </header>
      {tour.open && <Tour steps={MODEL_TOUR} onClose={tour.close} />}

      {/* Change datasource modal */}
      {showDsChange && (
        <>
          <div onClick={() => setShowDsChange(false)}
            style={_hs7} />
          <div style={_hs8}>
            <div style={_hs9}>Change datasource</div>
            <div style={_hs10}>
              The model's tables, dimensions, measures and joins will be preserved. Any references to tables/columns that don't exist in the new datasource will be flagged on the model editor and on the widgets that use them.
            </div>
            <div style={_hs11}>
              {allDatasources.map((ds) => {
                const isCurrent = ds.id === model?.datasource_id;
                return (
                  <button key={ds.id}
                    disabled={isCurrent || switchingDs}
                    onClick={() => applyDsChange(ds.id)}
                    style={{
                      textAlign: 'left', padding: '8px 12px', border: 'none',
                      borderRadius: 5, cursor: isCurrent ? 'default' : 'pointer',
                      background: isCurrent ? 'var(--bg-active)' : 'transparent',
                      color: isCurrent ? 'var(--accent-primary)' : 'var(--text-primary)',
                      display: 'flex', flexDirection: 'column', gap: 2,
                    }}
                    onMouseEnter={(e) => { if (!isCurrent) e.currentTarget.style.background = 'var(--bg-subtle)'; }}
                    onMouseLeave={(e) => { if (!isCurrent) e.currentTarget.style.background = 'transparent'; }}
                  >
                    <span style={_hs12}>
                      {ds.name} {isCurrent && <span style={_hs13}>current</span>}
                    </span>
                    <span style={_hs14}>
                      {ds.db_type?.toUpperCase()} — {ds.host ? `${ds.host}:${ds.port}/${ds.db_name}` : ds.db_name}
                    </span>
                  </button>
                );
              })}
              {allDatasources.length === 0 && (
                <div style={_hs15}>No datasources available</div>
              )}
            </div>
            <div style={_hs16}>
              <button className="btn-hover" onClick={() => setShowDsChange(false)}
                style={_hs17}>
                Cancel
              </button>
            </div>
          </div>
        </>
      )}

      {/* Step 0: Table selection */}
      {step === 0 && (
        <Step0Tables
          tableSearch={tableSearch} setTableSearch={setTableSearch}
          tablesLoading={tablesLoading} tablesError={tablesError}
          filteredTables={filteredTables} selectedTables={selectedTables}
          toggleTable={toggleTable} enterStep1={enterStep1}
          tableInfo={tableInfo}
          copies={canLinkSources && linked.length > 0 ? <SourceCopies modelId={id} reloadKey={`${linked.length}:${savedTablesKey}`} /> : null}
          sources={canLinkSources ? {
            own: datasource, linked,
            linkable: linkable.map((d) => ({ ...d, label: `${d.name} (${sourceFiles(d).length ? 'file' : DB_TYPE_LABELS[d.db_type] || d.db_type})` })),
            onImportFile: () => addFileRef.current?.click(),
            onLink: (dsId) => linkSource(dsId),
            onUnlink: unlinkSource,
          } : null}
        />
      )}
      <input
        ref={addFileRef} type="file" multiple accept={FILE_IMPORT_ACCEPT} style={{ display: 'none' }}
        onChange={(e) => { const picked = Array.from(e.target.files || []); setFilesToAdd(picked.length ? picked : null); e.target.value = ''; }}
      />
      {filesToAdd && model && (
        <FileImportDialog
          files={filesToAdd} mode="create" workspaceId={model.workspace_id} offerAccountingPack={false} offerCombine={false}
          onDone={handleFileImported} onCancel={() => setFilesToAdd(null)}
        />
      )}

      {/* Step 1: Visual schema */}
      {/* Broken references banner (visible on all steps when there are issues) */}
      {brokenRefs.length > 0 && (
        <div style={_hs30}>
          <span style={_hs31}>⚠️</span>
          <div style={_hs32}>
            <div style={_hs33}>
              {brokenRefs.length} broken reference{brokenRefs.length > 1 ? 's' : ''} detected
            </div>
            <div style={_hs34}>
              Some tables, columns or joins of this model no longer match the datasource. Queries using them will fail. Review and fix them below.
            </div>
            <ul style={_hs35}>
              {brokenRefs.slice(0, 6).map((r, i) => (
                <li key={i}>
                  <strong>{r.kind}</strong>{' '}
                  {r.label ? `"${r.label}" ` : r.name ? `"${r.name}" ` : ''}
                  — {r.issue === 'missing_table' ? `table "${r.table}" not found` :
                     r.issue === 'missing_column' ? `column "${r.column}" missing in "${r.table}"` :
                     r.issue === 'no_table' ? 'has no table reference' :
                     r.issue === 'type_mismatch' ? `links a ${r.fromType} column to a ${r.toType} column — link the key columns instead` : r.issue}
                </li>
              ))}
              {brokenRefs.length > 6 && <li>…and {brokenRefs.length - 6} more</li>}
            </ul>
          </div>
          <button className="btn-hover" onClick={runValidation} disabled={validating}
            style={{
              padding: '4px 10px', fontSize: 12, fontWeight: 500,
              background: 'var(--bg-panel)', color: 'var(--state-warning)', border: '1px solid #fcd34d',
              borderRadius: 6, cursor: validating ? 'wait' : 'pointer', whiteSpace: 'nowrap',
            }}>
            {validating ? 'Checking…' : 'Re-check'}
          </button>
        </div>
      )}

      {/* No fields flagged yet — visible warning so the user doesn't save an
          empty model and end up with widgets that have nothing to bind to. */}
      {selectedTables.length > 0 && dimensions.length === 0 && measures.length === 0 && !(compact && step === 0) && (
        <div style={compact ? { ..._hs36, margin: '8px 12px 0' } : _hs36}>
          <span style={_hs37}>⚠️</span>
          <div style={_hs38}>
            <div style={_hs39}>
              No columns flagged for this model
            </div>
            {/* On a phone the full paragraph took half the screen and squeezed
                the step under it into a box scrolling on its own. */}
            <div style={_hs40}>
              {compact
                ? <>Tap <strong>D</strong> or <strong>M</strong> next to a column in the schema.</>
                : <>You haven't added any dimension, measure or date column yet. Click the <strong>D</strong> (dimension) or <strong>M</strong> (measure) tag next to a column in the schema to flag it. Without flagged columns, reports built on this model won't have anything to display.</>}
            </div>
          </div>
        </div>
      )}

      {/* Closed, the assistant is the bar docked on the right edge, as on the
          journey and in the report editor; open, the panel takes its place. */}
      {stripShown && (
        <AssistantStrip onOpen={() => setAssistantOpen(true)} tour="model-assistant"
          style={{ position: 'fixed', right: 0, top: assistantTop, bottom: 0, height: 'auto', zIndex: 140 }} />
      )}
      {aiAvailable && (
        <ModelAssistant
          open={assistantOpen}
          onClose={() => setAssistantOpen(false)}
          top={assistantTop}
          modelId={id}
          getDraft={getAssistantDraft}
          onApply={applyAssistantProposal}
          status={aiStatus}
          onStatusChange={refreshAiStatus}
          initialRequest={assistantRequest}
          sendInitial={sendAssistantRequest}
        />
      )}

      {step === 1 && (
        <Step1Schema
          schemaTablesData={schemaTablesData}
          tablePositions={tablePositions} setTablePositions={setTablePositions}
          joins={joins} setJoins={setJoins}
          dimensions={dimensions} setDimensions={setDimensions}
          measures={measures} setMeasures={setMeasures}
          addDimension={addDimension} addMeasure={addMeasure} flagMatches={flagMatches}
          modelId={id} datasourceId={model?.datasource_id} linkedTables={linkedTables} tableSources={tableSources}
          isDateType={isDateType}
          columnTypes={columnTypes} setColumnType={setColumnType}
          validateColumnType={validateColumnType} validatingColumn={validatingColumn} validationResults={validationResults}
          rls={rls} setRls={setRls}
          rlsDialogTable={rlsDialogTable} setRlsDialogTable={setRlsDialogTable}
          onRemoveTable={removeTable} tableColumns={tableColumns}
          onDetectRelationships={detectRelationships} detecting={detecting}
          onDetectWithAi={aiStatus?.enabled && selectedTables.length > 1 ? detectWithAi : null} detectingWithAi={detectingWithAi}
          onArrange={() => setTablePositions((prev) => layoutPositions(prev, selectedTables, joins, (t) => (tableColumns[t] || []).length, { all: true, heightOf: cardHeightRef.current }))}
          onCardHeights={onCardHeights}
          addFile={canLinkSources ? {
            sources: linkableFiles, onImport: () => addFileRef.current?.click(), onPick: linkExisting,
            connections: linkableConnections, onPickConnection: linkConnection,
          } : null}
        />
      )}

      {/* Step 2: Dimensions & Measures */}
      {step === 2 && (
        <Step2DimensionsMeasures
          description={description} setDescription={setDescription}
          domains={domains} setDomains={setDomains} catalogue={catalogue}
          dimensions={dimensions} setDimensions={setDimensions}
          measures={measures} setMeasures={setMeasures}
          joins={joins} setJoins={setJoins}
          columnTypes={columnTypes} validatingColumn={validatingColumn} validationResults={validationResults}
          showCalcMeasure={showCalcMeasure} setShowCalcMeasure={setShowCalcMeasure}
          calcMeasure={calcMeasure} setCalcMeasure={setCalcMeasure}
          showCalcDimension={showCalcDimension} setShowCalcDimension={setShowCalcDimension}
          calcDimension={calcDimension} setCalcDimension={setCalcDimension}
          addCalculatedDimension={addCalculatedDimension} selectedTables={selectedTables}
          brokenRefByKey={brokenRefByKey}
          dbType={datasource?.db_type || null}
          modelId={id}
          setColumnType={setColumnType} validateColumnType={validateColumnType}
          removeDimension={removeDimension} addCalculatedMeasure={addCalculatedMeasure} removeMeasure={removeMeasure}
        />
      )}
      {saveMsg && (
        <div style={{
          position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
          padding: '8px 20px', borderRadius: 8, fontSize: 13, fontWeight: 600, zIndex: 9999,
          maxWidth: 420, textAlign: 'center', lineHeight: 1.4,
          backgroundColor: saveMsg === 'Saved' ? 'var(--state-success)' : 'var(--state-danger)', color: '#fff',
          boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
        }}>{saveMsg === 'Saved' ? '✓ Model saved' : `✗ ${saveMsg}`}</div>
      )}
    </div>
  );
}


// Même langage que les boutons-icônes de l'éditeur de rapport : discret, il ne
// dispute pas la place à Save.
const bugBtnStyle = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  width: 32, height: 32, borderRadius: 6, cursor: 'pointer',
  border: '1px solid var(--border-default)', background: 'transparent',
  color: 'var(--text-secondary)',
};
