import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { TbChevronDown, TbChevronUp } from 'react-icons/tb';
import { v4 as uuidv4 } from 'uuid';
import ReportCanvas from '../components/Canvas/ReportCanvas';
import Toolbar from '../components/Toolbar/Toolbar';
import ExportMenu from '../components/ExportMenu/ExportMenu';
import { WidgetConfigPanel, DataModelPanel } from '../components/PropertyPanel/PropertyPanel';
import { WIDGET_TYPES } from '../components/Widgets';
import { rectOf, newMergeGroupId } from '../utils/mergeFrames';
import { CONTAINER_KEYS, pickContainer, containerSource, applyContainerToGroup } from '../utils/mergeContainer';
import SettingsPanel from '../components/SettingsPanel/SettingsPanel';
import ReportFilterBar from '../components/ReportFilterBar/ReportFilterBar';
import PagesColumn, { PAGES_COLUMN_TRANSITION_MS } from '../components/PagesColumn/PagesColumn';
import { useHistory } from '../hooks/useHistory';
import { useTheme } from '../hooks/useTheme';
import api from '../utils/api';
import { toast } from '../components/Toast/toast';
import { sanitizeWidgetFilters } from '../utils/widgetFilters';
import { prepareGlobalRulesForWidget } from '../utils/reportFilterRules';
import { parseFiltersFromUrl, syncFiltersToUrl } from '../utils/urlFilters';
import { filterForTarget } from '../utils/crossFilter';
import { computeBindingsSignature } from '../utils/bindingKey';
import { slicerFilters, sameSelections } from '../utils/slicerFilters';
import { syncGroups, sharedSelections, syncedFilters, alignedWidgets } from '../utils/syncedSlicers';
import { convertData, buildSnapshot } from '../utils/editorHelpers';
import { transformBinding } from '../utils/widgetZones';
import { findFreeSlot, topZ } from '../utils/pageBounds';
import { applyWidgetsProposal, applyDesignProposal, applyVisualProposal, applyReportChanges, buildPageContext, withMeasureFormats } from '../utils/aiProposal';
import { CHART_COLORS } from '../utils/chartPalette';
import AiPanel from '../components/AiPanel/AiPanel';
import { DOCK_SLIDE_MS } from '../components/SlidingDock/dockTiming';
import { visualForField, showAsChoices } from '../utils/fieldVisuals';
import Tour from '../components/Tour/Tour';
import { useAuth } from '../hooks/useAuth';
import { useFirstVisitTour } from '../hooks/useFirstVisitTour';
import { takeHandOver } from '../utils/assistantHandoff';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { useIsCompact } from '../hooks/useMediaQuery';
import { useAutoRefreshOnImport } from '../hooks/useAutoRefreshOnImport';
import { useSaveAndDirtyTracking } from '../hooks/useSaveAndDirtyTracking';
import { useDiscardDraftOnExit } from '../hooks/useDiscardDraftOnExit';
import { useWidgetFetch } from '../hooks/useWidgetFetch';
import { useDemo } from '../utils/demo';
import { SLICER_VALUE_LIMIT } from '../utils/slicerLimit';

const _hs0 = { padding: 40, color: 'var(--text-disabled)' };
const _hs1 = { height: 'var(--app-h)', display: 'flex', flexDirection: 'column' };
const _hs2 = { display: 'flex', flex: 1, overflow: 'hidden', position: 'relative' };

// Wide screens: the wrapper leaves the layout so the two panels stay direct
// children of the editor row, exactly as before.
const panelsPassthroughStyle = { display: 'contents' };
// Phone: a sheet over the canvas. The panels keep their own widths and scroll
// sideways inside it — they are built for a fixed column, and reflowing them
// would be a rewrite; swiping between the two is honest and costs nothing.
const panelSheetStyle = (open) => ({
  position: 'absolute', left: 0, right: 0, bottom: 0,
  height: '62%', zIndex: 60,
  display: 'flex', flexDirection: 'column',
  background: 'var(--bg-panel)', borderTop: '1px solid var(--border-default)',
  boxShadow: '0 -8px 24px rgba(0,0,0,0.18)',
  transform: open ? 'translateY(0)' : 'translateY(100%)',
  transition: 'transform 200ms ease',
  // Hidden from the tab order and from taps once it is down.
  visibility: open ? 'visible' : 'hidden',
  overflow: 'hidden',
});
// The pane the tabs switch between: fills what the header leaves, and scrolls
// on its own rather than growing the sheet.
const sheetPaneStyle = (active) => ({
  display: active ? 'flex' : 'none',
  flex: 1, minHeight: 0, minWidth: 0, overflow: 'hidden',
});
const sheetTabsStyle = { display: 'flex', gap: 4 };
const sheetTabBtn = (active) => ({
  padding: '7px 14px', fontSize: 13, fontWeight: active ? 700 : 500,
  border: 'none', borderRadius: 7, cursor: 'pointer',
  background: active ? 'var(--accent-primary-soft)' : 'transparent',
  color: active ? 'var(--accent-primary-text)' : 'var(--text-secondary)',
});
const sheetHandleStyle = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
  padding: '6px 12px', borderBottom: '1px solid var(--border-subtle)',
  position: 'sticky', left: 0, flexShrink: 0,
};
const sheetReopenBtn = {
  position: 'absolute', bottom: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 55,
  display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, padding: '0 18px',
  borderRadius: 22, border: '1px solid var(--accent-primary-border)',
  background: 'var(--bg-panel)', color: 'var(--accent-primary-text)',
  fontSize: 14, fontWeight: 600, cursor: 'pointer', boxShadow: '0 6px 18px rgba(0,0,0,0.18)',
};
const sheetCloseBtn = {
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  width: 36, height: 36, border: 'none', background: 'transparent',
  color: 'var(--text-secondary)', cursor: 'pointer',
};
const _hs3 = {
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.4)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000,
          };
const _hs4 = {
              background: 'var(--bg-panel)', borderRadius: 10, padding: 20,
              minWidth: 380, maxWidth: 480,
              boxShadow: '0 10px 30px rgba(15,23,42,0.25)',
            };
const _hs5 = { fontSize: 16, fontWeight: 600, marginBottom: 8, color: 'var(--text-primary)' };
const _hs6 = { fontSize: 13, color: 'var(--text-muted)', marginBottom: 16 };
const _hs7 = { display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' };
const _hs8 = {
                  padding: '8px 16px', fontSize: 13, fontWeight: 600, borderRadius: 6,
                  background: 'transparent', color: 'var(--text-muted)',
                  border: '1px solid var(--border-default)', cursor: 'pointer',
                };
const _hs9 = {
                  padding: '8px 16px', fontSize: 13, fontWeight: 600, borderRadius: 6,
                  background: 'transparent', color: 'var(--state-danger)',
                  border: '1px solid var(--state-danger)', cursor: 'pointer',
                };
const _hs10 = {
                  padding: '8px 16px', fontSize: 13, fontWeight: 600, border: 'none', borderRadius: 6,
                  background: 'var(--accent-primary)', color: '#fff', cursor: 'pointer',
                };

// Chart types whose renderer draws a legend. A new one starts with it shown;
// the flag is written explicitly so reports saved before this default keep
// their look, and the widgets themselves still fall back to hidden.
const LEGEND_CHART_TYPES = new Set(['bar', 'line', 'pie', 'scatter', 'combo']);

// The editor's tour (components/Tour): where each thing is. Wording follows the
// user guide (server/utils/ai/help.md, editor / visuals / fields).
const EDITOR_TOUR = [
  { target: 'palette', title: 'Add a visual', text: 'Pick a chart, a table, a scorecard or a filter here. The ones with ▼ open more kinds. The visual lands on the page.' },
  { target: 'fields', title: 'Your fields', text: 'Dimensions are what you group or filter by (text, dates…); measures are the numbers. Drag one onto a visual, or into its field wells.' },
  { target: 'new-measure', title: 'Create a measure', text: '+ Measure adds a measure to this report: a sum, an average, a count… of a column, or your own SQL.' },
  { target: 'new-dimension', title: 'Create a dimension', text: '+ Dimension adds a field of your own to group by, written in SQL. Promote to model shares it with every report on the model.' },
  { target: 'canvas', title: 'Your page', text: 'Move and resize visuals here. Click one to configure it: its panel opens on the right, with its fields, filters, colors and labels.' },
  { target: 'ai', title: 'Or ask the assistant', text: 'Describe what you want to see, or the look you want: it proposes visuals and changes, and you apply them.' },
  { target: 'save', title: 'Save', text: 'Save your report. Until its first save, a new report is a draft: leaving without saving drops it.' },
];

// `reportId` comes from the public demo (pages/Demo.jsx), which also turns on
// the demo context: every change stays in the browser, nothing is saved.
export default function Editor({ reportId } = {}) {
  const params = useParams();
  const id = reportId || params.id;
  const demo = useDemo();
  const navigate = useNavigate();
  // A report never saved is not kept: leaving the editor drops it.
  const draft = useDiscardDraftOnExit(demo ? null : id);
  const { user } = useAuth();
  const { getThemeVars, themes: availableThemes } = useTheme();

  const [report, setReport] = useState(null);
  const [model, setModel] = useState(null);
  // Report-level settings (theme, page size, report filters, etc.). Declared
  // early so useEffect dep arrays referencing `settings.reportFilters` don't
  // trip the temporal dead zone.
  const [settings, setSettings] = useState({});

  // Effective model = model + report-scoped extras/overrides applied. The
  // model itself stays untouched; this is what every UI that reads dims /
  // measures (DataPanel, dimension pickers, drill helpers) consults so
  // changes made in the report editor stay scoped to this report. Each
  // entry carries `_source: 'model' | 'report'` so the DataPanel knows
  // whether an action targets settings overrides or settings extras.
  const effectiveModel = useMemo(() => {
    // Always return an object so render code can call `effectiveModel.dimensions`
    // safely during the brief window where the model hasn't loaded yet.
    if (!model) return { dimensions: [], measures: [], dateColumn: null };
    const overD = settings?.dimensionOverrides || {};
    const overM = settings?.measureOverrides || {};
    const baseDims = (model.dimensions || []).map((d) => {
      const ov = overD[d.name];
      return ov ? { ...d, ...ov, _source: 'model' } : { ...d, _source: 'model' };
    });
    const extraDims = (settings?.extraDimensions || []).map((d) => ({ ...d, _source: 'report' }));
    const baseMeas = (model.measures || []).map((m) => {
      const ov = overM[m.name];
      return ov ? { ...m, ...ov, _source: 'model' } : { ...m, _source: 'model' };
    });
    const extraMeas = (settings?.extraMeasures || []).map((m) => ({ ...m, _source: 'report' }));
    return {
      ...model,
      dimensions: [...baseDims, ...extraDims],
      measures: [...baseMeas, ...extraMeas],
      // Report-level dateColumn wins over the model's (the report editor's
      // Date Table toggle now writes to settings, not the model). Null is a
      // choice — the Date Table was removed — and must not fall back.
      dateColumn: settings && settings.dateColumn !== undefined ? settings.dateColumn : model.dateColumn,
    };
  }, [model, settings]);
  const [selectedWidget, setSelectedWidget] = useState(null);

  // On a phone the two side panels would leave the canvas about 170px wide, so
  // they become a bottom sheet over it instead. It opens on the gesture that
  // means "I want to change this" — picking a widget — and gets out of the way
  // the moment nothing is selected.
  const compact = useIsCompact();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTab, setSheetTab] = useState('settings');
  useEffect(() => { if (compact) setSheetOpen(!!selectedWidget); }, [compact, selectedWidget]);

  // The fields live in the Data tab and the drop zones in Settings, and the
  // sheet shows one at a time — so a drag lifted in Data would have nowhere to
  // land. Bring Settings forward the moment a field leaves the ground; the
  // finger is still down and the touch layer owns the payload, so switching
  // what is on screen underneath it is safe.
  useEffect(() => {
    if (!compact) return undefined;
    const onDragStart = () => { setSheetOpen(true); setSheetTab('settings'); };
    window.addEventListener('or:dragstart', onDragStart);
    return () => window.removeEventListener('or:dragstart', onDragStart);
  }, [compact]);
  // Edit Interactions mode — Power BI–style toggle for configuring per-pair
  // cross-filter behaviour. While active, each non-source widget shows a
  // filter / off toggle in its top-right corner. The handler is declared
  // further down because it depends on the history hook.
  const [editInteractions, setEditInteractions] = useState(false);
  // When set, the edit-interactions overlay's source is a report-level
  // global filter rule (settings.reportFilters[idx]) instead of the currently
  // selected widget. Cleared when edit-interactions mode exits or a different
  // source is picked.
  const [interactionsRuleIdx, setInteractionsRuleIdx] = useState(null);
  const [reportFilters, setReportFilters] = useState({});
  // Live mirror so callbacks (refreshSlicer / slicer search) can read the
  // currently-applied filter selections without re-creating on every
  // change. Same pattern as widgetsRef / crossHighlightRef below.
  const reportFiltersRef = useRef(reportFilters);
  reportFiltersRef.current = reportFilters;
  // Live mirror of `settings`. refreshSlicer must read the global filter
  // rules + report extras from HERE, not from its closure: the
  // ReportFilterBar "Save & refresh" path calls onChange (setSettings —
  // async) then onRefresh (handleRefresh → refreshSlicer) SYNCHRONOUSLY
  // in the same tick, so the closure's `settings` is still pre-commit and
  // the slicer query would carry the OLD global filter. The onChange
  // handler updates this ref synchronously (before onRefresh runs) so the
  // synchronous refreshSlicer sees the just-committed rules.
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  // Live mirror of `report` so refreshSlicer can stamp filter widgets
  // with the current rebuild timestamp without taking `report` as a
  // useCallback dep (which would re-create the callback every time
  // the report state changes — defeating the slicer cascade ref
  // pattern below).
  const reportRef = useRef(report);
  reportRef.current = report;
  const urlFiltersAppliedRef = useRef(false);
  // Once the model is loaded, seed `settings.reportFilters` from the URL
  // `?f_<col>=…` params. URL rules win over saved rules for the same field
  // (so a shared link fully reproduces the filtered view); rules on other
  // fields, and non-`in` rules (between, comparisons, …) saved in settings
  // stay untouched. Runs once per model instance; further changes flow
  // back to the URL via the sync effect below.
  useEffect(() => {
    if (!model || urlFiltersAppliedRef.current) return;
    urlFiltersAppliedRef.current = true;
    const fromUrl = parseFiltersFromUrl(window.location.search, model);
    if (Array.isArray(fromUrl) && fromUrl.length > 0) {
      setSettings((prev) => {
        const existing = Array.isArray(prev?.reportFilters) ? prev.reportFilters : [];
        const urlFields = new Set(fromUrl.map((r) => r.field));
        // The URL only carries `field`+`values` (see urlFilters.js) — it
        // does NOT round-trip the editor-only `exclusions` (the per-visual
        // global-filter↔visual interaction config). Carry the existing
        // rule's `exclusions` onto the URL rule that overrides the same
        // field; otherwise every model (re)load silently wipes the
        // interaction and the next save persists the loss.
        const exclByField = new Map(
          existing
            .filter((r) => r && Array.isArray(r.exclusions))
            .map((r) => [r.field, r.exclusions])
        );
        const fromUrlMerged = fromUrl.map((r) =>
          exclByField.has(r.field) ? { ...r, exclusions: exclByField.get(r.field) } : r
        );
        const merged = [...existing.filter((r) => !urlFields.has(r.field)), ...fromUrlMerged];
        return { ...prev, reportFilters: merged };
      });
    }
  }, [model]);
  // Mirror `settings.reportFilters` (the report-level rules configured in
  // the Settings panel) into the URL so a filtered view is bookmarkable.
  // Slicer-driven `reportFilters` are NOT URL-mirrored — only Settings
  // panel rules are, since slicers are a runtime/interactive concern.
  useEffect(() => {
    syncFiltersToUrl(settings?.reportFilters, model);
  }, [settings?.reportFilters, model]);
  const [slicerSelections, setSlicerSelections] = useState({});
  // Cross-highlight: which widget is the source and what value is highlighted
  const [crossHighlight, setCrossHighlight] = useState(null); // { widgetId, dim, value }
  const crossHighlightRef = useRef(null);
  crossHighlightRef.current = crossHighlight;

  // Undo/redo state: tracks layout + widgets together (for current page)
  const history = useHistory({ layout: [], widgets: {} });
  const { layout, widgets } = history.state;

  // Edit Interactions handler (defined after history is initialised). Toggles
  // the target's id in the currently-selected source widget's exclusion list.
  // Scoped-refetch ref consumed by the main fetch loop. When the user
  // toggles a target's interaction (None ↔ Filter), only that target needs
  // to refetch — its cross-filter inclusion just flipped, so its current
  // data could be stale even though no other widget changed.
  const interactionToggleTargetRef = useRef(null);
  const handleToggleCrossFilter = useCallback((targetId) => {
    // Global-filter-rule source: toggle goes to settings.reportFilters[idx].exclusions
    if (interactionsRuleIdx != null) {
      setSettings((prev) => {
        const rules = Array.isArray(prev?.reportFilters) ? [...prev.reportFilters] : [];
        const rule = rules[interactionsRuleIdx];
        if (!rule) return prev;
        const excl = Array.isArray(rule.exclusions) ? rule.exclusions : [];
        const next = excl.includes(targetId)
          ? excl.filter((x) => x !== targetId)
          : [...excl, targetId];
        rules[interactionsRuleIdx] = { ...rule, exclusions: next };
        return { ...prev, reportFilters: rules };
      });
      interactionToggleTargetRef.current = targetId;
      // Filter widgets are skipped by the main fetch effect (slicers
      // refetch via their dedicated refreshSlicer path). When the
      // toggled target IS a filter widget, the scoped-refetch trigger
      // alone would no-op → the slicer keeps its pre-toggle value
      // list (e.g. a date slicer still showing only January after the
      // global January filter's interaction was disabled on it).
      // Defer to next tick so refreshSlicer reads the just-committed
      // settings via settingsRef (setSettings is async).
      const target = history.state.widgets?.[targetId];
      if (target?.type === 'filter') {
        setTimeout(() => refreshSlicerRef.current?.(targetId), 0);
      }
      setRefreshCounter((n) => n + 1);
      return;
    }
    // Widget source (existing flow)
    const sourceId = selectedWidget;
    if (!sourceId || sourceId === targetId) return;
    history.set((prev) => {
      const src = prev.widgets?.[sourceId];
      if (!src) return prev;
      const exclusions = Array.isArray(src.config?.crossFilterExclusions) ? src.config.crossFilterExclusions : [];
      const next = exclusions.includes(targetId)
        ? exclusions.filter((x) => x !== targetId)
        : [...exclusions, targetId];
      return {
        ...prev,
        widgets: {
          ...prev.widgets,
          [sourceId]: { ...src, config: { ...(src.config || {}), crossFilterExclusions: next } },
        },
      };
    });
    // Trigger a scoped refetch of just the target. The main fetch loop
    // reads this ref and filters its widget list down to it.
    interactionToggleTargetRef.current = targetId;
    // Same filter-widget escape hatch as the global-rule branch above
    // — the main fetch loop skips slicers, so a target slicer would
    // otherwise stay stale.
    const target = history.state.widgets?.[targetId];
    if (target?.type === 'filter') {
      setTimeout(() => refreshSlicerRef.current?.(targetId), 0);
    }
    setRefreshCounter((n) => n + 1);
  }, [selectedWidget, history, interactionsRuleIdx]);

  // Reset the rule source whenever edit-interactions mode is turned off so
  // a stale idx doesn't leak into the next session.
  useEffect(() => {
    if (!editInteractions) setInteractionsRuleIdx(null);
  }, [editInteractions]);
  // Ref mirror so click handlers always read the freshest widget state (closures can be stale)
  const widgetsRef = useRef(widgets);
  widgetsRef.current = widgets;
  // Wakes the fetch loop when a widget's own binding moves — see
  // computeBindingsSignature. A ref for the selection so the loop can tell
  // whether the data panel is there to handle the selected widget, without
  // re-running every time the selection moves.
  const bindingsSignature = useMemo(() => computeBindingsSignature(widgets), [widgets]);
  const prevBindingsSignatureRef = useRef(null);
  const prevBindingSignaturesRef = useRef(null);

  // Same mirror for the history object. The cache-warming poll below only reads
  // it when a rebuild finishes, but depending on it re-ran the whole effect on
  // every layout mutation — one GET /warming per resize gesture, one per frame
  // during a drag.
  const historyRef = useRef(history);
  historyRef.current = history;
  // Newest refresh wins, per slicer. Two filter clicks in quick succession leave
  // two queries in flight; without this the slower one lands last and repaints
  // the slicer with the values of a filter the user already moved off.
  const slicerSeqRef = useRef({});
  // Snapshot of the last-saved (or last-loaded) report state — used to detect real modifications
  const savedSnapshotRef = useRef('');

  // Sync slicerSelections from widgets' config.selectedValues (e.g. after undo/redo).
  // Compares content to avoid updates when nothing actually changed.
  useEffect(() => {
    // Track ALL dims bound to a slicer widget — including slicers with no
    // current selection. These are "slicer-managed" dims; clearing the
    // slicer must drop the dim from reportFilters. Previously we built the
    // managed set from `fromWidgets` (only slicers WITH a selection), so
    // clearing a slicer left its old value preserved as if it were a URL
    // filter, and visuals stayed stuck on the previous selection.
    const { fromWidgets, managedDims: slicerManagedDims } = slicerFilters(widgets);
    const sameContent = sameSelections;
    setSlicerSelections((prev) => sameContent(prev, fromWidgets) ? prev : fromWidgets);
    setReportFilters((prev) => {
      // reportFilters = (URL/external for dims without a slicer) ∪ slicer ∪ crossHighlight
      // Preserve prev entries only when the dim is NOT slicer-managed.
      const preserved = {};
      for (const [k, v] of Object.entries(prev || {})) {
        if (!slicerManagedDims.has(k)) preserved[k] = v;
      }
      const next = { ...preserved, ...fromWidgets };
      const ch = crossHighlightRef.current;
      if (ch?.dim) next[ch.dim] = [ch.value];
      return sameContent(prev, next) ? prev : next;
    });
  }, [widgets]);

  // Called by slicers when selection changes — writes to widget config (recorded in history).
  // The useEffect above will auto-sync slicerSelections and reportFilters from widgets.
  const handleSlicerFilter = useCallback((widgetId, dimensionName, selectedValues) => {
    const withValues = (w) => {
      const cfg = { ...(w.config || {}) };
      if (selectedValues && selectedValues.length > 0) cfg.selectedValues = selectedValues;
      else delete cfg.selectedValues;
      return { ...w, config: cfg };
    };
    history.set((prev) => {
      const w = prev.widgets?.[widgetId];
      if (!w) return prev;
      return { ...prev, widgets: { ...prev.widgets, [widgetId]: withValues(w) } };
    });
    // A slicer synced with other pages picks for them too (see spreadSyncedSlicers).
    const cur = historyRef.current.state.widgets || {};
    if (cur[widgetId]) spreadSyncedSlicersRef.current({ ...cur, [widgetId]: withValues(cur[widgetId]) });
    // If a chart cross-highlight was active on the same dim, the slicer
    // change must take precedence — otherwise the slicer-sync effect
    // would overwrite the slicer's new value with the lingering
    // cross-highlight. The user is explicitly asking via the slicer now.
    if (crossHighlightRef.current?.dim === dimensionName) {
      crossFilterSourceRef.current = null;
      setCrossHighlight(null);
    }
  }, [history]);

  // Drill-down handlers — update widget.drillPath silently and trigger refetch
  const DRILLABLE_TYPES = ['bar', 'line', 'combo', 'pie', 'treemap', 'waterfall'];
  const isWidgetDrillable = useCallback((w) => {
    if (!w || !DRILLABLE_TYPES.includes(w.type)) return false;
    const dims = w.dataBinding?.selectedDimensions || [];
    return dims.length > 1;
  }, []);
  // Source of truth for "what level is this widget actually showing right
  // now" is the fetched data's `_dimName` — NOT `drillPath.length`. Those
  // two can fall out of sync: an imported report preserves `drillPath` on
  // the widget root (the export only strips `data`), so a chart that
  // shipped with a stale `drillPath=[{nom_mois, X}]` re-renders at the
  // top level after the post-import auto-refresh (because we capped the
  // raw drillPath in widgetQueryPayload, or because the saved data was
  // fetched at level 0). The click would then route through
  // cross-filter instead of drill-down because `path.length >= dims-1`.
  // Reading `data._dimName` matches the bar widget's own click resolution
  // (it passes the displayed dim back via `onDataClick`), so the two
  // sides agree on which level we are.
  const getDisplayedDimIndex = useCallback((w) => {
    const dims = w?.dataBinding?.selectedDimensions || [];
    if (dims.length === 0) return 0;
    const displayed = w?.data?._dimName;
    if (displayed && dims.includes(displayed)) return dims.indexOf(displayed);
    const path = Array.isArray(w?.drillPath) ? w.drillPath : [];
    return Math.min(path.length, dims.length - 1);
  }, []);
  const isWidgetAtLeaf = useCallback((w) => {
    const dims = w?.dataBinding?.selectedDimensions || [];
    if (dims.length <= 1) return true;
    return getDisplayedDimIndex(w) >= dims.length - 1;
  }, [getDisplayedDimIndex]);
  // Marks a refetch as drill-scoped: the next fetch effect run reads this and
  // narrows toFetch to the drilling widget only, so other visuals stay put.
  // (Cross-filter at leaf level still propagates via reportFilters as before.)
  const drillingWidgetIdRef = useRef(null);
  // Same idea as `drillingWidgetIdRef` but for the per-widget Refresh
  // button (the 🔄 icon on each visual). When clicked, only THAT widget
  // refetches — the others keep their cached data and don't get re-queried.
  const widgetRefreshIdRef = useRef(null);
  const applyDrillMutation = useCallback((widgetId, mutate) => {
    history.setSilent((prev) => {
      const w = prev.widgets?.[widgetId];
      if (!w) return prev;
      const nextPath = mutate(Array.isArray(w.drillPath) ? w.drillPath : []);
      return {
        ...prev,
        widgets: { ...prev.widgets, [widgetId]: { ...w, drillPath: nextPath, _loading: true } },
      };
    });
    // Clear any cross-filter that originated from this widget — drill
    // navigation resets the leaf-level cross-filter. When that happens,
    // OTHER widgets were filtered by reportFilters and now need to
    // refetch too, so we DON'T scope the refresh in that case (clearing
    // the cross-highlight changes reportFilters globally). Otherwise the
    // drill is purely local to this widget and we narrow the refetch to
    // it — sibling visuals stay put.
    const prevCH = crossHighlightRef.current;
    let crossHighlightWasCleared = false;
    if (prevCH && prevCH.widgetId === widgetId) {
      setCrossHighlight(null);
      setReportFilters((p) => {
        const n = { ...p };
        if (slicerSelections[prevCH.dim]) n[prevCH.dim] = slicerSelections[prevCH.dim];
        else delete n[prevCH.dim];
        return n;
      });
      crossHighlightWasCleared = true;
      // Clearing a cross-filter is still a FACT operation (drilling a chart):
      // it must not cascade into the slicers. Mark the run as cross-filter-
      // sourced so useWidgetFetch's slicer re-narrow (which fires on a stale
      // cache) is skipped — filters flow dimension→fact only.
      crossFilterSourceRef.current = widgetId;
    }
    if (!crossHighlightWasCleared) {
      drillingWidgetIdRef.current = widgetId;
    }
    setRefreshCounter((n) => n + 1);
  }, [history, slicerSelections]);
  const handleDrillDown = useCallback((widgetId, dim, value) => {
    applyDrillMutation(widgetId, (cur) => {
      // Trim any drillPath entries beyond the actually displayed level
      // before pushing the new one. A stale drillPath (longer than the
      // displayed level — typical after import preserves the original
      // drill state but the chart re-renders at a higher level) would
      // otherwise let the click land at an out-of-sync position: pushing
      // onto a 1-entry path when the chart shows level 0 gives a 2-entry
      // path that immediately reads as "at leaf" → next click would
      // cross-filter instead of drilling further. Truncating first
      // re-bases the path on what the user actually sees.
      const w = widgetsRef.current?.[widgetId];
      const displayedIdx = getDisplayedDimIndex(w);
      const trimmed = Array.isArray(cur) ? cur.slice(0, displayedIdx) : [];
      return [...trimmed, { dim, value }];
    });
  }, [applyDrillMutation, getDisplayedDimIndex]);
  const handleDrillUp = useCallback((widgetId) => {
    applyDrillMutation(widgetId, (cur) => cur.slice(0, -1));
  }, [applyDrillMutation]);
  const handleDrillReset = useCallback((widgetId) => {
    applyDrillMutation(widgetId, () => []);
  }, [applyDrillMutation]);

  // Slicer search — when the user types into a FilterWidget's search box,
  // we fire a fresh /query with a `contains` filter so they can find values
  // beyond the cap-1000 initial fetch. Results land in `data._searchedValues`
  // (the `_` prefix means it's stripped at save — purely transient state).
  // `bypassCache: true` keeps the queryCache clean of throwaway searches.
  const slicerSearchSeqRef = useRef({}); // wId → monotonic id, drops out-of-order results
  const handleSlicerSearch = useCallback(async (widgetId, searchTerm) => {
    const w = widgetsRef.current?.[widgetId];
    if (!w || w.type !== 'filter') return;
    const dim = w.dataBinding?.selectedDimensions?.[0];
    if (!dim || !model?.id) return;
    const term = (searchTerm || '').trim();

    const mySeq = (slicerSearchSeqRef.current[widgetId] || 0) + 1;
    slicerSearchSeqRef.current[widgetId] = mySeq;

    // Clear search → drop _searchedValues; FilterWidget falls back to data.values
    if (!term) {
      history.setSilent((prev) => {
        const cur = prev.widgets?.[widgetId];
        if (!cur || !cur.data) return prev;
        // No-op fast path: nothing to clear means no state churn.
        if (cur.data._searchedValues === undefined && cur.data._isSearching === undefined) return prev;
        const nextData = { ...cur.data };
        delete nextData._searchedValues;
        delete nextData._isSearching;
        delete nextData._valuesCut;
        return { ...prev, widgets: { ...prev.widgets, [widgetId]: { ...cur, data: nextData } } };
      });
      return;
    }

    history.setSilent((prev) => {
      const cur = prev.widgets?.[widgetId];
      if (!cur) return prev;
      return { ...prev, widgets: { ...prev.widgets, [widgetId]: { ...cur, data: { ...(cur.data || {}), _isSearching: true } } } };
    });

    try {
      // Live ref, not closure (consistency with refreshSlicer / Save &
      // refresh — the search must reflect the latest committed global
      // filter, see settingsRef).
      const s = settingsRef.current || {};
      const reportExtras = {
        extraDimensions: s.extraDimensions || [],
        extraMeasures: s.extraMeasures || [],
        dimensionOverrides: s.dimensionOverrides || {},
        measureOverrides: s.measureOverrides || {},
      };
      // Include the report-level global filters (snowflake joins etc. are
      // resolved by the server's bridge-table BFS). Without these the
      // search would return distinct values that the rest of the report
      // wouldn't actually display.
      const reportLevelFilters = prepareGlobalRulesForWidget(s.reportFilters, widgetId);
      const ownWidgetFilters = Array.isArray(w.dataBinding?.widgetFilters) ? w.dataBinding.widgetFilters : [];
      // Same applied-filter universe as the main slicer list (see
      // refreshSlicer): a searched list must stay constrained by the
      // other active filters (e.g. global client). Drop this slicer's
      // own dim.
      const appliedFilters = { ...(reportFiltersRef.current || {}) };
      delete appliedFilters[dim];
      // Cross-filters flow dimension→fact only — a cross-highlight (a chart
      // click) must never narrow a slicer. Drop the cross-highlighted dim.
      const chS = crossHighlightRef.current;
      if (chS?.dim) delete appliedFilters[chS.dim];
      const res = await api.post(`/models/${model.id}/query`, {
        dimensionNames: [dim],
        measureNames: [],
        limit: SLICER_VALUE_LIMIT,
        filters: appliedFilters,
        widgetFilters: [
          ...reportLevelFilters,
          ...ownWidgetFilters,
          { field: dim, op: 'contains', value: term, isMeasure: false },
        ],
        distinct: true,
        reportId: id,
        bypassCache: true,
        ...reportExtras,
      });
      // Stale-response guard — a slower earlier search must not overwrite a
      // newer one that already landed.
      if (slicerSearchSeqRef.current[widgetId] !== mySeq) return;
      const rows = res.data?.rows || [];
      const keys = rows.length > 0 ? Object.keys(rows[0]) : [];
      const values = keys.length > 0
        ? [...new Set(rows.map((r) => r[keys[0]]).filter((v) => v != null))]
        : [];
      history.setSilent((prev) => {
        const cur = prev.widgets?.[widgetId];
        if (!cur) return prev;
        return { ...prev, widgets: { ...prev.widgets, [widgetId]: { ...cur, data: { ...(cur.data || {}), _searchedValues: values, _isSearching: false } } } };
      });
    } catch {
      if (slicerSearchSeqRef.current[widgetId] !== mySeq) return;
      history.setSilent((prev) => {
        const cur = prev.widgets?.[widgetId];
        if (!cur) return prev;
        return { ...prev, widgets: { ...prev.widgets, [widgetId]: { ...cur, data: { ...(cur.data || {}), _isSearching: false } } } };
      });
    }
    // `settings` read via settingsRef (see refreshSlicer) — not a dep.
  }, [model, id, history]); // eslint-disable-line react-hooks/exhaustive-deps

  // Global Refresh extends to slicers too. Editor's main fetch effect
  // skips `filter` widgets (their distinct values don't change when other
  // slicers' selections change), so on a manual Refresh we have to fire a
  // dedicated /query per slicer to pull a fresh list. `bypassCache: true`
  // forces a hit to the source DB — that's the whole point of "Refresh".
  const refreshSlicer = useCallback(async (widgetId) => {
    const w = widgetsRef.current?.[widgetId];
    if (!w || w.type !== 'filter') return;
    const dim = w.dataBinding?.selectedDimensions?.[0];
    if (!dim || !model?.id) return;
    // Stamp the current cache-rebuild timestamp on the widget data
    // BEFORE the async fetch fires. If the editor re-runs its main
    // fetch effect (model load, settings reorder, …) while THIS
    // refreshSlicer is still in flight, the slicer-cascade check
    // would otherwise see the stale `_fetchedCacheBuiltAt` and
    // re-fire — flooding the source DB with duplicate distinct
    // queries. Stamping eagerly is safe: the catch branch below
    // doesn't touch data, so a failed fetch keeps the stamp; the
    // user can manual-refresh.
    const cbAtFetchStart = reportRef.current?.cache_built_at || null;
    const seq = (slicerSeqRef.current[widgetId] || 0) + 1;
    slicerSeqRef.current[widgetId] = seq;
    history.setSilent((prev) => {
      const cur = prev.widgets?.[widgetId];
      if (!cur) return prev;
      return {
        ...prev,
        widgets: {
          ...prev.widgets,
          [widgetId]: {
            ...cur,
            _loading: true,
            data: { ...(cur.data || {}), _fetchedCacheBuiltAt: cbAtFetchStart, _valuesCut: false },
          },
        },
      };
    });
    try {
      // Read from the live ref, NOT the closure — see settingsRef. The
      // "Save & refresh" path invokes this synchronously right after
      // setSettings, before any re-render, so the closure's `settings`
      // would still be the pre-commit global filter.
      const s = settingsRef.current || {};
      const reportExtras = {
        extraDimensions: s.extraDimensions || [],
        extraMeasures: s.extraMeasures || [],
        dimensionOverrides: s.dimensionOverrides || {},
        measureOverrides: s.measureOverrides || {},
      };
      // Apply the report-level global filters so the slicer's distinct
      // values reflect the same filter universe as the rest of the report
      // (bridge tables are resolved server-side by the BFS in models.js).
      const reportLevelFilters = prepareGlobalRulesForWidget(s.reportFilters, widgetId);
      const ownWidgetFilters = Array.isArray(w.dataBinding?.widgetFilters) ? w.dataBinding.widgetFilters : [];
      // The slicer's value list MUST reflect the same applied selections
      // as the rest of the report: a global/other-slicer filter on a
      // related dim (e.g. client) must narrow this slicer (e.g.
      // destinataire) — the server bridges related dims through the fact.
      // Regular widgets do this via the `filters` map; slicers used to
      // send `{}`, so they never narrowed. Drop THIS slicer's own dim so
      // it still shows its full universe for that dim, constrained only
      // by the OTHER active filters.
      const appliedFilters = { ...(reportFiltersRef.current || {}) };
      delete appliedFilters[dim];
      // Cross-filters flow dimension→fact only — a cross-highlight (a chart
      // click) must never narrow a slicer, or it shrinks to the clicked value
      // and its own click feeds back (a loop). Drop the cross-highlighted dim.
      const ch = crossHighlightRef.current;
      if (ch?.dim) delete appliedFilters[ch.dim];
      // No bypassCache here: the server's slicer-distinct fast path
      // tries the rollup first (matches the freshly-rebuilt state)
      // and on MISS falls to LIVE while bypassing queryCache —
      // routes/models.js sets req._slicerDistinctBypassQueryCache
      // when distinct=true + 1 dim + 0 measures. Faster than the
      // previous always-live behaviour wherever a rollup carries the
      // slicer's dim in its grain.
      const res = await api.post(`/models/${model.id}/query`, {
        dimensionNames: [dim],
        measureNames: [],
        limit: SLICER_VALUE_LIMIT,
        filters: appliedFilters,
        widgetFilters: [...reportLevelFilters, ...ownWidgetFilters],
        distinct: true,
        reportId: id,
        ...reportExtras,
      });
      // A newer refresh for this slicer started while we were waiting: it owns
      // the widget now, and it also owns the _loading flag.
      if (slicerSeqRef.current[widgetId] !== seq) return;
      const rows = res.data?.rows || [];
      const keys = rows.length > 0 ? Object.keys(rows[0]) : [];
      const values = keys.length > 0
        ? [...new Set(rows.map((r) => r[keys[0]]).filter((v) => v != null))]
        : [];
      const dimDef = (model.dimensions || []).find((x) => x.name === dim);
      history.setSilent((prev) => {
        const cur = prev.widgets?.[widgetId];
        if (!cur) return prev;
        const nextData = { ...(cur.data || {}) };
        nextData.values = values;
        nextData.label = dim;
        nextData._isDate = dimDef?.type === 'date';
        // Stamp the report's current rebuild timestamp so the next
        // Editor open detects whether the cache has been rebuilt since
        // this fetch (workspace-card rebuild → editor reopen scenario).
        // null/undefined when the report has never been rebuilt.
        nextData._fetchedCacheBuiltAt = reportRef.current?.cache_built_at || null;
        // Any stale search state from before the refresh is now wrong —
        // drop it so the slicer falls back to its fresh data.values.
        delete nextData._searchedValues;
        delete nextData._isSearching;
        delete nextData._valuesCut;
        return { ...prev, widgets: { ...prev.widgets, [widgetId]: { ...cur, _loading: false, data: nextData } } };
      });
    } catch {
      if (slicerSeqRef.current[widgetId] !== seq) return;
      history.setSilent((prev) => {
        const cur = prev.widgets?.[widgetId];
        if (!cur) return prev;
        return { ...prev, widgets: { ...prev.widgets, [widgetId]: { ...cur, _loading: false } } };
      });
    }
    // `settings` intentionally NOT a dep — refreshSlicer reads it via
    // settingsRef so the synchronous "Save & refresh" path sees the
    // just-committed global filter (closure would be stale).
  }, [model, id, history]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live mirror of refreshSlicer. `useHistory` returns a fresh object every
  // render, so `refreshSlicer` (which depends on `history`) is a new function
  // every render. The slicer-cascade effect below must NOT depend on that
  // identity — if it did, the effect would re-run on every render, its
  // cleanup would cancel the 350ms debounce, and the sig guard would then
  // return early without rescheduling. Net: changing the global filter would
  // never actually fire refreshSlicer (only the direct handleRefresh path
  // worked). Calling through this ref keeps the latest impl without making
  // it an effect dependency.
  const refreshSlicerRef = useRef(refreshSlicer);
  refreshSlicerRef.current = refreshSlicer;

  // Called by chart widgets when user clicks a data point
  const crossFilterSourceRef = useRef(null);
  const handleCrossFilter = useCallback((sourceWidgetId, dimensionName, value) => {
    const w = widgetsRef.current?.[sourceWidgetId];
    // Route to drill-down if widget is drillable and not yet at leaf level
    if (w && isWidgetDrillable(w) && !isWidgetAtLeaf(w)) {
      handleDrillDown(sourceWidgetId, dimensionName, value);
      return;
    }
    const prev = crossHighlightRef.current;
    const isSame = prev && prev.widgetId === sourceWidgetId && prev.value === value;
    if (isSame) {
      crossFilterSourceRef.current = sourceWidgetId;
      setCrossHighlight(null);
      setReportFilters((p) => {
        const n = { ...p };
        if (slicerSelections[dimensionName]) n[dimensionName] = slicerSelections[dimensionName];
        else delete n[dimensionName];
        return n;
      });
    } else {
      crossFilterSourceRef.current = sourceWidgetId;
      setCrossHighlight({ widgetId: sourceWidgetId, dim: dimensionName, value });
      setReportFilters((p) => {
        const n = { ...p };
        if (prev && prev.dim && prev.dim !== dimensionName) {
          if (slicerSelections[prev.dim]) n[prev.dim] = slicerSelections[prev.dim];
          else delete n[prev.dim];
        }
        n[dimensionName] = [value];
        return n;
      });
    }
  }, [slicerSelections, handleDrillDown, isWidgetDrillable, isWidgetAtLeaf]);
  // When filters change, refetch all widgets
  // Cross-filter refetch with debounce + abort + loading indicator
  const prevFiltersJson = useRef('{}');
  // Tracks ONLY the global-filter-bar rules. The slicer re-narrow pass must
  // fire on a real global-filter change (or explicit refresh) — NOT on every
  // cross-filter / drill-leaf click, which would flood the server with heavy
  // bypassCache `DISTINCT` slicer queries and make drilling feel uncached.
  const prevSettingsFiltersRef = useRef(null);
  // One AbortController per visual with queries in flight (wId → controller).
  const abortControllerRef = useRef(new Map());
  const debounceTimerRef = useRef(null);
  // Per page: { layout, widgets } of the pages not on screen (see switchPage).
  const pagesDataRef = useRef({});
  // A visual's answer arriving after its page left the screen is filed on
  // that page, so coming back shows it instead of querying it again.
  const keepHiddenResult = useCallback((wId, data) => {
    for (const page of Object.values(pagesDataRef.current)) {
      const w = page?.widgets?.[wId];
      if (w) page.widgets = { ...page.widgets, [wId]: { ...w, _loading: false, data } };
    }
  }, []);
  // Set of queryIds currently registered server-side. handleCancelFetch
  // fires a cancel-query call for each so the underlying SQL is aborted
  // (pg_cancel_backend, KILL QUERY, mssql request.cancel, etc.).
  const activeQueryIdsRef = useRef(new Set());
  // Tracks widgets marked _loading by the in-progress fetcher run. Cleared
  // when the fetch settles. If the effect's cleanup cancels the debounce
  // before it fires, we revert these flags so the spinner doesn't stick.
  const pendingLoadingRef = useRef(null);
  const prevRefreshCounter = useRef(0);
  // Tracks whether the *next* refresh-counter bump was caused by an
  // explicit user action (Refresh button) vs an internal trigger like
  // drill-down. Only the former should bypass the cache — drills should
  // still hit the pre-agg cache instead of re-running SQL on every
  // hierarchy change. Set right before the counter bump, consumed by
  // the fetch effect.
  const refreshIsManualRef = useRef(false);

  const [refreshCounter, setRefreshCounter] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  // Last triggered refresh type — drives the in-widget spinner colour so
  // the user sees at a glance whether the load they're watching came from
  // a live-source refetch (violet) or a post-cache-rebuild planner refetch
  // (cyan). Sticky across the fetch cycle because cacheWarming/refreshing
  // can flip off before every widget has finished its query.
  const [refreshKind, setRefreshKind] = useState(null); // 'live' | 'cache' | null
  const handleRefresh = useCallback(() => {
    setRefreshing((r) => r ? r : true);
    setRefreshKind('live');
    refreshIsManualRef.current = true;
    setRefreshCounter((n) => n + 1);
    // Slicers are refreshed by the main fetch effect (it bumps on
    // refreshCounter). We DON'T loop refreshSlicer here anymore: this
    // runs synchronously, and "Save & refresh" calls onChange (setSettings,
    // async) then onRefresh() in the same tick — a synchronous slicer
    // refresh would use the pre-commit global filter. The effect runs
    // post-render with the committed settings, which is correct.
  }, []);

  // ── "Rebuild cache & refresh" (split-button action on the toolbar
  // Refresh control). Unlike the plain Refresh (bypassCache → live source
  // query, skips the rollup planner), this re-materialises the rollup
  // cache via the same endpoint the Dashboard card uses, then triggers a
  // NORMAL refetch (refreshIsManualRef left false ⇒ bypassCache false) so
  // the planner serves the freshly-built rollups — the rollup-hit path
  // short-circuits the RAM queryCache, so there's no stale read even
  // though run-now doesn't flush queryCache. Progress is the same
  // rollup-by-rollup bar as the Dashboard, driven by polling
  // /cache-schedules/warming + a trickle so the bar always moves.
  const [cacheWarming, setCacheWarming] = useState(false);
  const [cacheWarmPct, setCacheWarmPct] = useState(0);
  const cacheWarmProgressRef = useRef({ done: 0, total: 0 });
  const cacheWarmPctRef = useRef(0);
  const cacheWarmCtlRef = useRef({ active: false, cancelled: false, pending: false, timer: null, trickle: null });
  const handleRebuildCache = useCallback(async () => {
    const st = cacheWarmCtlRef.current;
    if (st.active) return;
    st.active = true; st.cancelled = false; st.pending = true;
    cacheWarmProgressRef.current = { done: 0, total: 0 };
    cacheWarmPctRef.current = 0;
    setCacheWarmPct(0);
    setCacheWarming(true);

    const poll = async () => {
      try {
        const res = await api.get('/cache-schedules/warming');
        if (st.cancelled) return;
        const p = res.data?.progress?.[id];
        if (p && typeof p.total === 'number') {
          cacheWarmProgressRef.current = { done: p.done || 0, total: p.total || 0 };
        }
        const serverBuilding = Array.isArray(res.data?.reportIds) && res.data.reportIds.includes(id);
        if ((serverBuilding || st.pending) && !st.cancelled) {
          st.timer = setTimeout(poll, 2000);
        }
      } catch { /* logged out / transient — the awaited POST below still resolves */ }
    };
    poll();

    // Trickle the displayed % toward the next milestone every 450 ms (CSS
    // `width 0.4s` smooths it); snap up the instant a real rollup lands.
    st.trickle = setInterval(() => {
      const { done, total } = cacheWarmProgressRef.current;
      let floor, ceil;
      if (total > 0) {
        floor = Math.min(100, (done / total) * 100);
        ceil = Math.min(100, ((done + 1) / total) * 100);
      } else { floor = 0; ceil = 12; }
      let v = cacheWarmPctRef.current;
      if (v < floor) v = floor;
      const cap = floor + (ceil - floor) * 0.9;
      if (v < cap) v += Math.max(0.5, (cap - v) * 0.12);
      if (v > cap) v = cap;
      if (v > 100) v = 100;
      if (v !== cacheWarmPctRef.current) { cacheWarmPctRef.current = v; setCacheWarmPct(v); }
    }, 450);

    try {
      await api.post(`/cache-schedules/run-now/${id}`);
    } catch (err) {
      console.error('Rebuild cache failed:', err);
      setSaveMsg(err.response?.data?.error || 'Cache rebuild failed');
      setTimeout(() => setSaveMsg(null), 3000);
    } finally {
      st.cancelled = true; st.pending = false; st.active = false;
      if (st.timer) clearTimeout(st.timer);
      if (st.trickle) clearInterval(st.trickle);
      setCacheWarming(false);
      setCacheWarmPct(0);
      cacheWarmPctRef.current = 0;
      // Slicers don't go through the rollup planner — they fire a
      // dedicated `bypassCache:true, distinct:true` /query in
      // refreshSlicer. The main fetch effect below only loops them
      // when `manualRefresh || globalFilterChanged`, neither of which
      // holds here (post-rebuild = normal refetch). Without this
      // explicit loop, a slicer whose global-filter exclusion just
      // changed would stay on its pre-rebuild value list (e.g. a
      // date slicer that was filtered to January by a global filter
      // whose interaction was just disabled would keep showing only
      // January dates even after the cache rebuild).
      const slicers = historyRef.current.state.widgets || {};
      for (const [wId, w] of Object.entries(slicers)) {
        if (w?.type === 'filter' && w.dataBinding?.selectedDimensions?.[0]) {
          refreshSlicerRef.current?.(wId);
        }
      }
      // Normal refetch (NOT a manual/live refresh) → rollup planner serves
      // the just-built rollups for the chart widgets. Tag this refresh as
      // 'cache' so the per-widget spinners colour-code the load.
      setRefreshKind('cache');
      setRefreshCounter((n) => n + 1);
    }
  }, [id]);
  useEffect(() => () => {
    // Editor unmounted mid-rebuild → stop the poll/trickle cleanly.
    const st = cacheWarmCtlRef.current;
    st.cancelled = true; st.active = false; st.pending = false;
    if (st.timer) clearTimeout(st.timer);
    if (st.trickle) clearInterval(st.trickle);
  }, []);

  // Post-import one-shot auto-refresh + auto-save — see
  // hooks/useAutoRefreshOnImport. Called lower down (after handleRefresh /
  // handleSave are defined) rather than here.

  // On mount, check whether the server is already rebuilding this report's
  // cache (user clicked rebuild then F5'd / navigated away and back). If
  // yes, reactivate the loader + the polling+trickle pair so the bar keeps
  // moving instead of disappearing on reload. When the server flips the
  // report out of its building set, teardown + trigger a refetch so the
  // widgets pick up the just-built rollups.
  useEffect(() => {
    if (!id || demo) return;
    let cancelled = false;
    let localTimer = null;

    const startTrickle = () => {
      const st = cacheWarmCtlRef.current;
      if (st.trickle) return;
      st.trickle = setInterval(() => {
        const { done, total } = cacheWarmProgressRef.current;
        let floor, ceil;
        if (total > 0) {
          floor = Math.min(100, (done / total) * 100);
          ceil = Math.min(100, ((done + 1) / total) * 100);
        } else { floor = 0; ceil = 12; }
        let v = cacheWarmPctRef.current;
        if (v < floor) v = floor;
        const cap = floor + (ceil - floor) * 0.9;
        if (v < cap) v += Math.max(0.5, (cap - v) * 0.12);
        if (v > cap) v = cap;
        if (v > 100) v = 100;
        if (v !== cacheWarmPctRef.current) { cacheWarmPctRef.current = v; setCacheWarmPct(v); }
      }, 450);
    };

    const poll = async () => {
      if (cancelled) return;
      try {
        const res = await api.get('/cache-schedules/warming');
        if (cancelled) return;
        const inProgress = Array.isArray(res.data?.reportIds) && res.data.reportIds.includes(id);
        const p = res.data?.progress?.[id];
        if (p && typeof p.total === 'number') {
          cacheWarmProgressRef.current = { done: p.done || 0, total: p.total || 0 };
        }
        const st = cacheWarmCtlRef.current;
        if (inProgress) {
          // First detection (or post-F5) — show loader + start trickle.
          // `st.pending` is the marker that handleRebuildCache is already
          // managing its own lifecycle; defer to that case to avoid
          // racing the teardown.
          if (!st.active && !st.pending) {
            st.active = true; st.cancelled = false;
            cacheWarmPctRef.current = 0;
            setCacheWarmPct(0);
            setCacheWarming(true);
            startTrickle();
          }
          localTimer = setTimeout(poll, 2000);
        } else if (st.active && !st.pending) {
          // We were showing the loader for an in-flight rebuild we did
          // NOT trigger from this tab (no awaited POST) → rebuild just
          // finished server-side. Teardown + refetch so widgets pick up
          // the just-built rollups.
          st.active = false; st.cancelled = true;
          if (st.timer) clearTimeout(st.timer);
          if (st.trickle) { clearInterval(st.trickle); st.trickle = null; }
          setCacheWarming(false);
          setCacheWarmPct(0);
          cacheWarmPctRef.current = 0;
          const slicers = historyRef.current.state.widgets || {};
          for (const [wId, w] of Object.entries(slicers)) {
            if (w?.type === 'filter' && w.dataBinding?.selectedDimensions?.[0]) {
              refreshSlicerRef.current?.(wId);
            }
          }
          setRefreshKind('cache');
          setRefreshCounter((n) => n + 1);
        }
        // else: idle and we weren't showing loader → stop polling.
      } catch { /* logged out / transient — let the next mount or rebuild action try again */ }
    };

    poll();

    return () => {
      cancelled = true;
      if (localTimer) clearTimeout(localTimer);
    };
  }, [id, demo]);

  // NOTE: slicer re-narrowing on global-filter / cross-filter / refresh is
  // now done INSIDE the main fetch effect (search for "Slicers are skipped
  // by the chart fetch below"). That effect is the same proven trigger the
  // charts use and it runs post-render (committed settings). The previous
  // standalone debounced cascade effect was removed: its cleanup cancelled
  // its own setTimeout on any unrelated re-render within the debounce
  // window, so the global filter often never narrowed slicers.

  // Per-widget refresh nonces — bumped by the canvas Refresh button to
  // request a fresh fetch of one specific widget without triggering the
  // global refresh loop.
  const [widgetRefreshNonces, setWidgetRefreshNonces] = useState({});
  const handleRefreshWidget = useCallback((wId) => {
    if (!wId) return;
    // Bump the DataPanel-facing nonce so the panel's auxiliary fetches
    // (column-distinct previews, sqlOnly previews) re-fire too.
    setWidgetRefreshNonces((prev) => ({ ...prev, [wId]: (prev[wId] || 0) + 1 }));
    // Scope the widget-data refetch to this widget only, mark as a manual
    // refresh so the server bypasses the result cache, and bump
    // refreshCounter to wake the fetch effect. Without this the per-widget
    // 🔄 button only refreshed DataPanel previews — the actual chart's
    // queries (incl. the combo line-aux query) wouldn't re-fire.
    widgetRefreshIdRef.current = wId;
    refreshIsManualRef.current = true;
    setRefreshKind('live');
    setRefreshCounter((n) => n + 1);
  }, []);

  // Cancel an in-flight data fetch and clear the loading flags so the user
  // isn't stuck with a permanent spinner on a slow query.
  const handleCancelFetch = useCallback(() => {
    // Server-side: tell each registered query to cancel via the dialect's
    // native mechanism. Snapshot + clear the set first so a slow cancel
    // round-trip doesn't fire twice if the user double-clicks. Best-effort:
    // failures here just mean the SQL keeps running, the UI is freed below.
    const queryIds = Array.from(activeQueryIdsRef.current);
    activeQueryIdsRef.current.clear();
    queryIds.forEach((qid) => {
      api.post('/models/cancel-query', { queryId: qid }).catch(() => {});
    });
    for (const controller of abortControllerRef.current.values()) controller.abort();
    abortControllerRef.current.clear();
    if (debounceTimerRef.current) { clearTimeout(debounceTimerRef.current); debounceTimerRef.current = null; }
    const pending = pendingLoadingRef.current;
    pendingLoadingRef.current = null;
    history.setSilent((prev) => {
      const next = { ...prev, widgets: { ...prev.widgets } };
      // Clear _loading on every widget currently marked, plus any explicitly
      // tracked. A user-initiated cancel isn't a data error — strip any
      // existing _error too so the widget either reverts to its previous
      // data or to an empty state (rather than the misleading "Check the
      // model" overlay).
      for (const wId of Object.keys(next.widgets)) {
        const w = next.widgets[wId];
        if (w?._loading || (pending && pending.includes(wId))) {
          const data = { ...(w.data || {}) };
          delete data._error;
          next.widgets[wId] = { ...w, _loading: false, data };
        }
      }
      return next;
    });
    setRefreshing(false);
  }, [history]);

  useWidgetFetch({
    reportFilters, settings, refreshCounter, model, report, id,
    effectiveModel, setRefreshing, history,
    crossFilterSourceRef, prevRefreshCounter, refreshIsManualRef,
    prevFiltersJson, abortControllerRef, debounceTimerRef, drillingWidgetIdRef,
    interactionToggleTargetRef, widgetRefreshIdRef, prevSettingsFiltersRef,
    refreshSlicerRef, crossHighlightRef, pendingLoadingRef, activeQueryIdsRef,
    bindingsSignature, prevBindingsSignatureRef, prevBindingSignaturesRef,
    onHiddenResult: keepHiddenResult,
  });

  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [reportFilterBarOpen, setReportFilterBarOpen] = useState(false);
  // Live count of visible chips in the filter bar — emitted by ReportFilterBar
  // so the toolbar badge reflects unsaved removals/additions in real time.
  // Falls back to persisted length until the bar has reported once.
  const [liveReportFilterCount, setLiveReportFilterCount] = useState(null);

  // Multi-page support
  const [pages, setPages] = useState([{ id: 'page-1', name: 'Page 1' }]);
  const [currentPageIdx, setCurrentPageIdx] = useState(0);

  // While the pages column animates open/closed, take the canvas out of the flex flow and pin
  // it absolutely at its current position/size. That way the column animation doesn't shift or
  // resize the canvas — neither layout nor paint of the widgets is touched. When the animation
  // ends, the canvas re-enters flex and reflows once to its new size.
  const canvasWrapperRef = useRef(null);
  // Ref attached to the actual report canvas DOM node — used by ExportMenu for PDF/PNG capture.
  const canvasRef = useRef(null);
  const [pinnedRect, setPinnedRect] = useState(null);
  const pinCanvas = useCallback(() => {
    const el = canvasWrapperRef.current;
    if (!el || !el.parentElement) return;
    const r = el.getBoundingClientRect();
    const p = el.parentElement.getBoundingClientRect();
    setPinnedRect({ left: r.left - p.left, top: r.top - p.top, width: r.width, height: r.height });
  }, []);
  const unpinCanvas = useCallback(() => setPinnedRect(null), []);
  const handlePagesNavAnimation = useCallback(() => {
    pinCanvas();
    setTimeout(unpinCanvas, PAGES_COLUMN_TRANSITION_MS);
  }, [pinCanvas, unpinCanvas]);

  // Synced slicers: the page being edited decides the selection of its
  // groups, written into the synced slicers of the other pages so that every
  // page saves the same one (the viewer opens on it). An undo on this page
  // reaches the others at the next page switch.
  const spreadSyncedSlicers = useCallback((curWidgets) => {
    const here = pages[currentPageIdx]?.id;
    const list = pages.map((p) => ({ id: p.id, widgets: p.id === here ? curWidgets : pagesDataRef.current[p.id]?.widgets }));
    const groups = syncGroups(list);
    const shared = sharedSelections(groups, list, here);
    for (const p of list) {
      const data = pagesDataRef.current[p.id];
      if (p.id === here || !data) continue;
      const aligned = alignedWidgets(data.widgets, groups, p.id, shared);
      if (aligned !== data.widgets) pagesDataRef.current[p.id] = { ...data, widgets: aligned };
    }
    return { groups, shared };
  }, [pages, currentPageIdx]);
  const spreadSyncedSlicersRef = useRef(spreadSyncedSlicers);
  spreadSyncedSlicersRef.current = spreadSyncedSlicers;
  // Offered to a slicer to sync with (property panel).
  const otherPages = useMemo(() => pages.filter((_, i) => i !== currentPageIdx), [pages, currentPageIdx]);

  // Switch page: save current, load target.
  //
  // Slicer filters are page-scoped, but `reportFilters` is global state
  // (it's used by every widget's fetch payload). The widgets→reportFilters
  // sync effect later in this file preserves any reportFilters entry whose
  // dim isn't managed by a CURRENT-page slicer — fine for URL / cross-
  // filter sources, but it also preserved page-1 slicer entries when the
  // user navigated to a page-2 that has no slicer on that dim. Net effect:
  // a slicer set on page 1 silently filtered every widget on page 2.
  //
  // Every switch replaces reportFilters + slicerSelections with the TARGET
  // page's own slicer selections (kept on `widget.config`) and drops the
  // cross-highlight — that breaks the leak. Derived here, in the same commit
  // as the widgets, so the fetch pass sees the page under its real filters
  // and only queries what its saved data does not already answer.
  //
  // Slicers synced across pages (utils/syncedSlicers) are the exception: the
  // target's synced fields take the selection of their group, whether or not
  // the target has a slicer of its own on them.
  const switchPage = useCallback((idx) => {
    if (idx === currentPageIdx) return;
    const curPage = pages[currentPageIdx];
    if (curPage) {
      pagesDataRef.current[curPage.id] = { layout: history.state.layout, widgets: history.state.widgets };
    }
    const { groups, shared } = spreadSyncedSlicers(history.state.widgets);
    setCurrentPageIdx(idx);
    setSelectedWidget(null);
    const targetPage = pages[idx];
    const targetData = pagesDataRef.current[targetPage.id] || { layout: [], widgets: {} };
    history.set(targetData);
    const targetFilters = syncedFilters(slicerFilters(targetData.widgets).fromWidgets, groups, targetPage.id, shared);
    setReportFilters(targetFilters);
    setSlicerSelections(targetFilters);
    setCrossHighlight(null);
  }, [currentPageIdx, pages, history, setSelectedWidget, spreadSyncedSlicers]);

  const addPage = useCallback(() => {
    const curPage = pages[currentPageIdx];
    pagesDataRef.current[curPage.id] = { layout: history.state.layout, widgets: history.state.widgets };
    const newId = `page-${Date.now()}`;
    // Generate unique page name
    let num = pages.length + 1;
    while (pages.some((p) => p.name.toLowerCase() === `page ${num}`)) num++;
    const newPages = [...pages, { id: newId, name: `Page ${num}` }];
    setPages(newPages);
    pagesDataRef.current[newId] = { layout: [], widgets: {} };
    setCurrentPageIdx(newPages.length - 1);
    setSelectedWidget(null);
    history.set({ layout: [], widgets: {} });
  }, [pages, currentPageIdx, history, setSelectedWidget]);

  const deletePage = useCallback((idx) => {
    if (pages.length <= 1) return;
    const pageId = pages[idx].id;
    delete pagesDataRef.current[pageId];
    const newPages = pages.filter((_, i) => i !== idx);
    setPages(newPages);
    const newIdx = idx >= newPages.length ? newPages.length - 1 : idx;
    setCurrentPageIdx(newIdx);
    setSelectedWidget(null);
    const targetData = pagesDataRef.current[newPages[newIdx].id] || { layout: [], widgets: {} };
    history.set(targetData);
  }, [pages, history, setSelectedWidget]);

  const copyPage = useCallback((idx) => {
    const curPage = pages[currentPageIdx];
    pagesDataRef.current[curPage.id] = { layout: history.state.layout, widgets: history.state.widgets };
    const srcPage = pages[idx];
    const srcData = pagesDataRef.current[srcPage.id] || { layout: [], widgets: {} };
    const newId = `page-${Date.now()}`;
    // Generate unique copy name
    let copyName = `${srcPage.name} (copy)`;
    let n = 2;
    while (pages.some((p) => p.name.toLowerCase() === copyName.toLowerCase())) {
      copyName = `${srcPage.name} (copy ${n++})`;
    }
    // Deep copy layout and widgets
    const copiedLayout = JSON.parse(JSON.stringify(srcData.layout));
    const copiedWidgets = JSON.parse(JSON.stringify(srcData.widgets));
    const newPages = [...pages, { id: newId, name: copyName }];
    pagesDataRef.current[newId] = { layout: copiedLayout, widgets: copiedWidgets };
    setPages(newPages);
    setCurrentPageIdx(newPages.length - 1);
    setSelectedWidget(null);
    history.set({ layout: copiedLayout, widgets: copiedWidgets });
  }, [pages, currentPageIdx, history, setSelectedWidget]);

  const renamePage = useCallback((idx, newName) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    // Check for duplicate name
    const isDuplicate = pages.some((p, i) => i !== idx && p.name.toLowerCase() === trimmed.toLowerCase());
    if (isDuplicate) {
      toast(`A page named "${trimmed}" already exists.`);
      return;
    }
    setPages((prev) => prev.map((p, i) => i === idx ? { ...p, name: trimmed } : p));
  }, [pages]);

  const setLayout = useCallback((updater) => {
    history.set((prev) => ({
      ...prev,
      layout: typeof updater === 'function' ? updater(prev.layout) : updater,
    }));
  }, [history]);

  // Transient layout updates — the per-tick positions of a drag/resize in
  // progress. Not recorded: the gesture's END commits once through
  // setLayout, so one gesture = one undo step instead of one per pixel.
  const setLayoutLive = useCallback((updater) => {
    history.setSilent((prev) => ({
      ...prev,
      layout: typeof updater === 'function' ? updater(prev.layout) : updater,
    }));
  }, [history]);

  const setWidgets = useCallback((updater) => {
    history.set((prev) => ({
      ...prev,
      widgets: typeof updater === 'function' ? updater(prev.widgets) : updater,
    }));
  }, [history]);

  // Batch update layout + widgets together (single undo step)
  const setLayoutAndWidgets = useCallback((layoutUpdater, widgetsUpdater) => {
    history.set((prev) => ({
      layout: typeof layoutUpdater === 'function' ? layoutUpdater(prev.layout) : layoutUpdater,
      widgets: typeof widgetsUpdater === 'function' ? widgetsUpdater(prev.widgets) : widgetsUpdater,
    }));
  }, [history]);

  // ── AI assistant ────────────────────────────────────────────────────
  // Off unless an admin configured a provider; the button only shows then.
  const [aiStatus, setAiStatus] = useState({ enabled: false, dataSharing: 'schema', reason: 'off', personal: null });
  // The assistant is there for this user: ready, or waiting for the provider
  // they may bring themselves when the instance has none. Not when it is off
  // for the instance, nor when an admin took it away from this account.
  const aiAvailable = aiStatus.enabled || aiStatus.reason === 'setup';
  const [aiOpen, setAiOpen] = useState(false);
  const [dataCollapsed, setDataCollapsed] = useState(false);
  const refreshAiStatus = useCallback(() => (
    api.get('/ai/status').then((res) => setAiStatus(res.data)).catch(() => { /* assistant stays hidden */ })
  ), []);
  useEffect(() => { if (!demo) refreshAiStatus(); }, [refreshAiStatus, demo]);

  // The assistant takes the Data panel's place: three columns beside the
  // canvas leave too little of it. Opening folds Data, closing brings it back;
  // in between the author may reopen Data by hand, and it stays.
  const setAssistantOpen = useCallback((open) => {
    pinCanvas();
    setAiOpen(open);
    // On a phone the panels are tabs of one sheet: nothing to make room for.
    setDataCollapsed(open && !compact);
    setTimeout(unpinCanvas, DOCK_SLIDE_MS + 30);
  }, [pinCanvas, unpinCanvas, compact]);

  // The tour, on a wide screen. Not when the editor opens with the assistant
  // already asked (`?assistant=`): the user is in the middle of something.
  // "Show me around" replays it.
  const [arrivedWithAssistant] = useState(() => new URLSearchParams(window.location.search).has('assistant'));
  const tour = useFirstVisitTour('editor', user?.id, !loading && !compact && !arrivedWithAssistant);

  // "Suggest" on a visual just made from a field: the assistant is asked
  // which visual fits its fields.
  const [aiAsk, setAiAsk] = useState(null);
  const fieldLabel = useCallback((name) => {
    const f = [...(effectiveModel?.dimensions || []), ...(effectiveModel?.measures || [])].find((x) => x.name === name);
    return f?.label || name;
  }, [effectiveModel]);

  // Created from the empty Reports stage with a description (`?assistant=1`):
  // the assistant opens on the report once it is loaded, with that request.
  const [searchParams, setSearchParams] = useSearchParams();
  const [assistantRequest, setAssistantRequest] = useState('');
  useEffect(() => {
    if (loading || searchParams.get('assistant') !== '1') return;
    // Read once: a second run (StrictMode) finds nothing and must not clear it.
    const request = takeHandOver('report', id);
    if (request) setAssistantRequest(request);
    setAssistantOpen(true);
    if (compact) { setSheetOpen(true); setSheetTab('ai'); }
    const rest = new URLSearchParams(searchParams);
    rest.delete('assistant');
    setSearchParams(rest, { replace: true });
  }, [loading, searchParams, setSearchParams, id, setAssistantOpen, compact]);

  // Read at send time through a ref: the panel must describe the page as it
  // is now, without re-rendering on every drag tick.
  const pageStateRef = useRef(null);
  pageStateRef.current = {
    layout, widgets, settings, themes: availableThemes, palette: CHART_COLORS,
    pageWidth: settings.pageWidth || 1140, pageHeight: settings.pageHeight || 800,
    // The look of the other pages: a style request is about the whole report.
    otherPages: pages.filter((_, i) => i !== currentPageIdx).map((p) => ({ id: p.id, name: p.name, ...(pagesDataRef.current[p.id] || { layout: [], widgets: {} }) })),
  };
  const getAiPageContext = useCallback(() => buildPageContext(pageStateRef.current), []);

  // One undo step for the whole proposal, whatever it holds. Returns what the
  // card shows once applied, or null when nothing was.
  const [visualsNonce, setVisualsNonce] = useState(0);
  const handleApplyAiProposal = useCallback(async (proposal) => {
    if (proposal.kind === 'customVisual') {
      // Two steps, in this order: the code joins the workspace library (the
      // server checks again that this user may add code to it), then a widget
      // pointing at it lands on the page.
      const wsId = report?.workspace_id;
      let visual;
      try {
        const res = await api.post(`/workspaces/${wsId}/visuals/generated`, { manifest: proposal.manifest, visualJs: proposal.visualJs });
        visual = res.data.visual;
      } catch (err) {
        toast(err.response?.data?.error || 'Could not add the visual to the library');
        return null;
      }
      setVisualsNonce((n) => n + 1);
      const result = applyVisualProposal(proposal, visual, wsId, { ...pageStateRef.current, effectiveModel, widgetTypes: WIDGET_TYPES });
      if (result.error) {
        toast(result.error);
        return { note: 'Added to the library, but not to the page.' };
      }
      setLayoutAndWidgets(result.layout, result.widgets);
      return { note: 'Added to the workspace library and to the page — Ctrl+Z takes it off the page.' };
    }
    if (proposal.kind === 'design') {
      const before = pageStateRef.current.settings;
      const here = pages[currentPageIdx]?.id;
      const mine = (proposal.ops || []).filter((op) => !op.pageId || op.pageId === here);
      const theirs = (proposal.ops || []).filter((op) => op.pageId && op.pageId !== here);
      const result = applyDesignProposal({ ...proposal, ops: mine }, pageStateRef.current);
      // The other pages are not on the canvas: their data changes in place,
      // outside the undo stack, and the next save carries it.
      let elsewhere = 0;
      for (const p of pages) {
        const ops = theirs.filter((op) => op.pageId === p.id);
        if (!ops.length) continue;
        const data = pagesDataRef.current[p.id] || { layout: [], widgets: {} };
        const r = applyDesignProposal({ ...proposal, ops }, { ...pageStateRef.current, layout: data.layout, widgets: data.widgets });
        if (r.applied) { pagesDataRef.current[p.id] = { layout: r.layout, widgets: r.widgets }; elsewhere += r.applied; }
      }
      if (!result.applied && !elsewhere) {
        toast('None of these changes fits the report any more');
        return null;
      }
      if (result.applied) {
        setLayoutAndWidgets(result.layout, result.widgets);
        if (result.settings) setSettings(result.settings);
      }
      const skipped = result.skipped ? ` (${result.skipped} no longer applicable)` : '';
      const onOthers = elsewhere ? ` ${elsewhere} change${elsewhere > 1 ? 's' : ''} landed on other pages, outside Ctrl+Z.` : '';
      return {
        note: `Applied${skipped} — Ctrl+Z undoes layout and style.${onOthers}`,
        // Report settings are not in the undo stack: the card keeps the way back.
        revertSettings: result.settings
          ? () => setSettings((s) => ({ ...s, theme: before.theme, backgroundColor: before.backgroundColor }))
          : null,
        // Named after what changed: "Revert theme" on a card that only
        // touched the page background sends the author looking for a theme.
        revertWhat: [
          result.settings?.theme !== before.theme && 'theme',
          result.settings?.backgroundColor !== before.backgroundColor && 'page background',
        ].filter(Boolean).join(' and '),
      };
    }
    // Measures the card defines (a ratio, a variance… the assistant makes
    // them here, as in the studio): on the model when this user may write it,
    // as it is saved now, so every report on it has them; else on this
    // report. Kept even if the visuals are undone, like the studio's.
    const defined = Array.isArray(proposal.measures)
      ? proposal.measures
        .filter((m) => m.redefines || !(effectiveModel?.measures || []).some((x) => x.name === m.name))
        .map((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== 'redefines')))
      : [];
    // Dimensions the card defines (groups, bands): the same, on the model or
    // this report — there the server compiles them again from their `closed`
    // arguments, for every reader.
    const canWrite = model?.access === 'edit' || model?.access === 'manage';
    const dims = Array.isArray(proposal.dimensions)
      ? proposal.dimensions.filter((d) => !(effectiveModel?.dimensions || []).some((x) => x.name === d.name))
      : [];
    if (defined.length || dims.length) {
      const replaced = (list, by) => (list || []).filter((m) => !by.some((x) => x.name === m.name));
      try {
        if (canWrite) {
          const saved = (await api.get(`/models/${model.id}`)).data.model;
          await api.put(`/models/${model.id}`, {
            ...(defined.length ? { measures: [...replaced(saved.measures, defined), ...defined] } : {}),
            ...(dims.length ? { dimensions: [...replaced(saved.dimensions, dims), ...dims] } : {}),
          });
          const after = (await api.get(`/models/${model.id}`)).data.model;
          setModel(after);
        } else {
          setSettings((s) => ({
            ...s,
            ...(defined.length ? { extraMeasures: [...replaced(s?.extraMeasures, defined), ...defined] } : {}),
            ...(dims.length ? { extraDimensions: [...replaced(s?.extraDimensions, dims), ...dims] } : {}),
          }));
        }
      } catch (err) {
        toast(err.response?.data?.error || 'Could not save the fields this card defines');
        return null;
      }
    }
    const savedWhat = [
      defined.length && `${defined.length} measure${defined.length > 1 ? 's' : ''}`,
      dims.length && `${dims.length} dimension${dims.length > 1 ? 's' : ''}`,
    ].filter(Boolean).join(' and ');
    // A measure or a dimension asked for itself: the card only saves it.
    // Widgets cards only: a reportChanges card carries pages, never widgets.
    if (proposal.kind === 'widgets' && !(proposal.widgets || []).length) {
      if (!savedWhat) return { note: 'Already in the model: nothing to add' };
      return { note: `${savedWhat} saved on ${canWrite ? 'the model' : 'this report'} — in the Data panel` };
    }
    const withDefined = defined.length || dims.length
      ? {
        ...effectiveModel,
        measures: [...(effectiveModel?.measures || []).filter((m) => !defined.some((x) => x.name === m.name)), ...defined],
        dimensions: [...(effectiveModel?.dimensions || []).filter((d) => !dims.some((x) => x.name === d.name)), ...dims],
      }
      : effectiveModel;
    if (proposal.kind === 'reportChanges') {
      // A visual changed in place (a table turned into a pivot table), others
      // removed or moved, pages added: the page shown changes in the undo
      // stack, the other pages in place, as a design card does.
      const here = pages[currentPageIdx]?.id;
      const st = pageStateRef.current;
      const list = pages.map((p) => (p.id === here
        ? { ...p, layout: st.layout, widgets: st.widgets }
        : { ...p, ...(pagesDataRef.current[p.id] || { layout: [], widgets: {} }) }));
      const result = applyReportChanges(proposal, { pages: list, currentIdx: currentPageIdx, pageWidth: st.pageWidth, pageHeight: st.pageHeight, effectiveModel: withDefined, widgetTypes: WIDGET_TYPES, title: title || '' });
      if (result.error) { toast(result.error); return null; }
      // A new name for the report, as the studio applies it: saved with Save.
      const renamed = typeof proposal.title === 'string' && proposal.title.trim() && proposal.title.trim() !== title ? proposal.title.trim() : null;
      if (!result.applied && !savedWhat && !renamed) { toast('None of these changes fits the report any more'); return null; }
      const kept = new Set(result.pages.map((p) => p.id));
      for (const id of Object.keys(pagesDataRef.current)) if (!kept.has(id)) delete pagesDataRef.current[id];
      for (const p of result.pages) if (p.id !== here) pagesDataRef.current[p.id] = { layout: p.layout || [], widgets: p.widgets || {} };
      setPages(result.pages.map(({ layout: _l, widgets: _w, ...meta }) => meta));
      const stay = result.pages.findIndex((p) => p.id === here);
      if (stay >= 0) {
        if (stay !== currentPageIdx) setCurrentPageIdx(stay);
        setLayoutAndWidgets(result.pages[stay].layout || [], result.pages[stay].widgets || {});
      } else {
        // The page shown was removed: the one that took its place opens.
        const idx = Math.min(currentPageIdx, result.pages.length - 1);
        setCurrentPageIdx(idx);
        history.set({ layout: result.pages[idx].layout || [], widgets: result.pages[idx].widgets || {} });
      }
      if (proposal.measureOverrides && Object.keys(proposal.measureOverrides).length) setSettings((s) => withMeasureFormats(s, proposal));
      if (renamed) setTitle(renamed);
      const skipped = result.skipped ? ` (${result.skipped} no longer applicable)` : '';
      return { note: `Applied${skipped}${renamed ? `, report renamed "${renamed}"` : ''} — Ctrl+Z undoes the changes to this page${result.pages.length > 1 ? ', other pages change in place' : ''}. Save keeps them.` };
    }
    const result = applyWidgetsProposal(proposal, { ...pageStateRef.current, effectiveModel: withDefined, widgetTypes: WIDGET_TYPES });
    if (result.error) {
      toast(result.error);
      return null;
    }
    // Left unselected on purpose: selecting it opens the configuration panel
    // over a conversation the author is still in the middle of. They pick the
    // visual up when they want to work on it.
    setLayoutAndWidgets(result.layout, result.widgets);
    // Formats for the measures the model leaves bare, under the report's own.
    if (proposal.measureOverrides && Object.keys(proposal.measureOverrides).length) setSettings((s) => withMeasureFormats(s, proposal));
    return { note: savedWhat ? `Added to the page; ${savedWhat} saved on ${canWrite ? 'the model' : 'this report'} — Ctrl+Z takes the visuals off, the saved fields stay` : 'Added to the page — Ctrl+Z to undo' };
  }, [effectiveModel, model, setLayoutAndWidgets, report?.workspace_id, title, pages, currentPageIdx, history]);

  // ── Frame-merge of adjacent visuals ─────────────────────────────────
  // Membership lives on each member's config.mergeGroup; the separator
  // flag on config.mergeSeparator (kept in sync across the group). Pairs
  // are merged one at a time (a group grows by chaining); the rendering,
  // solid-block drag AND all UI affordances (merge magnet, broken-magnet
  // unmerge, separator toggle) live on the canvas in ReportCanvas — no
  // panel UI needed.
  const handleMergeWith = useCallback((targetId) => {
    if (!selectedWidget || !targetId || targetId === selectedWidget) return;
    setLayoutAndWidgets(
      // Snap the target flush against the selected widget so there is NO
      // gap left between their frames (a small leftover gap is what made
      // the merged pair look like two separate cards). The selected one
      // stays put; only the target moves, on the touching axis only
      // (perpendicular position kept → partial overlap still allowed).
      (prevLayout) => {
        const s = prevLayout.find((l) => l.i === selectedWidget);
        const t = prevLayout.find((l) => l.i === targetId);
        if (!s || !t) return prevLayout;
        const sr = rectOf(s);
        const tr = rectOf(t);
        const vOverlap = Math.min(sr.y + sr.h, tr.y + tr.h) - Math.max(sr.y, tr.y);
        const hOverlap = Math.min(sr.x + sr.w, tr.x + tr.w) - Math.max(sr.x, tr.x);
        let nx = t.x, ny = t.y;
        if (vOverlap >= hOverlap) {
          // Side by side → close the horizontal gap.
          const tCx = tr.x + tr.w / 2;
          const sCx = sr.x + sr.w / 2;
          nx = tCx >= sCx ? sr.x + sr.w : sr.x - tr.w;
        } else {
          // Stacked → close the vertical gap.
          const tCy = tr.y + tr.h / 2;
          const sCy = sr.y + sr.h / 2;
          ny = tCy >= sCy ? sr.y + sr.h : sr.y - tr.h;
        }
        return prevLayout.map((l) => l.i === targetId
          ? { ...l, x: Math.max(0, nx), y: Math.max(0, ny) } : l);
      },
      (prevWidgets) => {
        const sel = prevWidgets[selectedWidget];
        const tgt = prevWidgets[targetId];
        if (!sel || !tgt) return prevWidgets;
        const selGid = sel.config?.mergeGroup || null;
        const tgtGid = tgt.config?.mergeGroup || null;
        const gid = selGid || tgtGid || newMergeGroupId();
        // One block means one container look. The side that already is a group
        // sets it — dropping a third visual onto a pair must not repaint the
        // pair in the newcomer's colours — and containerSource arbitrates when
        // both sides are groups.
        const srcId = containerSource(prevWidgets, selectedWidget, targetId, selectedWidget);
        const container = pickContainer(prevWidgets[srcId]?.config);
        const sepSource = prevWidgets[srcId];
        const sep = !!sepSource?.config?.mergeSeparator;
        const next = { ...prevWidgets };
        // Rehome any pre-existing group(s) of the two sides into `gid` so
        // chaining keeps a single coherent group.
        for (const [wid, w] of Object.entries(prevWidgets)) {
          const wg = w?.config?.mergeGroup;
          const isSide = wid === selectedWidget || wid === targetId;
          if (isSide || (wg && (wg === selGid || wg === tgtGid))) {
            const config = { ...(w.config || {}) };
            for (const k of CONTAINER_KEYS) delete config[k];
            next[wid] = { ...w, config: { ...config, ...container, mergeGroup: gid, mergeSeparator: sep } };
          }
        }
        return next;
      },
    );
  }, [selectedWidget, setLayoutAndWidgets]);

  const handleUnmergeSelected = useCallback(() => {
    if (!selectedWidget) return;
    setWidgets((prev) => {
      const sel = prev[selectedWidget];
      const gid = sel?.config?.mergeGroup;
      if (!gid) return prev;
      const next = { ...prev };
      // Drop the selected widget from the group.
      const { mergeGroup, mergeSeparator, mergeSeparatorColor, ...restCfg } = sel.config || {};
      next[selectedWidget] = { ...sel, config: restCfg };
      // If only one member is left, clear it too (a lone member is not a
      // merge — keeps the data clean).
      const remaining = Object.entries(next).filter(([, w]) => w?.config?.mergeGroup === gid);
      if (remaining.length === 1) {
        const [wid, w] = remaining[0];
        const { mergeGroup: _g, mergeSeparator: _s, mergeSeparatorColor: _sc, ...rc } = w.config || {};
        next[wid] = { ...w, config: rc };
      }
      return next;
    });
  }, [selectedWidget, setWidgets]);

  const handleToggleMergeSeparator = useCallback(() => {
    if (!selectedWidget) return;
    setWidgets((prev) => {
      const sel = prev[selectedWidget];
      const gid = sel?.config?.mergeGroup;
      if (!gid) return prev;
      const nextVal = !sel.config?.mergeSeparator;
      const next = { ...prev };
      for (const [wid, w] of Object.entries(prev)) {
        if (w?.config?.mergeGroup === gid) {
          next[wid] = { ...w, config: { ...(w.config || {}), mergeSeparator: nextVal } };
        }
      }
      return next;
    });
  }, [selectedWidget, setWidgets]);

  useEffect(() => {
    const load = async () => {
      try {
        const res = await api.get(`/reports/${id}`);
        const r = res.data.report;
        draft.markLoaded(r);
        setReport(r);
        setTitle(r.title);
        setSettings(r.settings || {});
        // Anchor the slicer-cascade baseline to the LOADED global filter
        // immediately. Without this the baseline is seeded lazily inside
        // the fetch effect, so the load-time `settings.reportFilters`
        // transition ({} → saved) is misread as a user global-filter
        // change and the slicer needlessly refetches on every editor open
        // (notably after a warm, when saved widget data is judged stale). Now:
        // slicer refreshes ⟺ a real
        // post-load global-filter change OR an explicit/manual refresh.
        prevSettingsFiltersRef.current = JSON.stringify(
          Array.isArray(r.settings?.reportFilters) ? r.settings.reportFilters : []
        );
        // Auto-reveal the filter bar on load if the report already has rules,
        // so users don't lose sight of active filters. After this initial sync
        // the bar is fully user-controlled (toolbar toggle / × dismiss).
        if (Array.isArray(r.settings?.reportFilters) && r.settings.reportFilters.length > 0) {
          setReportFilterBarOpen(true);
        }

        // Load pages (backward compat: if no pages, create one from layout/widgets)
        const reportPages = r.pages || r.settings?.pages;
        let firstPageWidgets = {};
        if (reportPages && reportPages.length > 0) {
          setPages(reportPages.map((p) => ({ id: p.id, name: p.name })));
          reportPages.forEach((p) => {
            pagesDataRef.current[p.id] = { layout: p.layout || [], widgets: p.widgets || {} };
          });
          firstPageWidgets = reportPages[0].widgets || {};
          history.set({ layout: reportPages[0].layout || [], widgets: firstPageWidgets });
        } else {
          const defaultPage = { id: 'page-1', name: 'Page 1' };
          setPages([defaultPage]);
          pagesDataRef.current[defaultPage.id] = { layout: r.layout || [], widgets: r.widgets || {} };
          firstPageWidgets = r.widgets || {};
          history.set({ layout: r.layout || [], widgets: firstPageWidgets });
        }
        setCurrentPageIdx(0);
        // The page's slicer filters land with its widgets, so the first fetch
        // pass compares every saved snapshot against its real key: a visual
        // saved under these filters and this cache build stays as it is, a
        // stale one (cache rebuilt since, filter changed) is queried now
        // rather than on the first page switch.
        const loadedPages = reportPages && reportPages.length > 0 ? reportPages : [{ id: 'page-1', widgets: firstPageWidgets }];
        const syncGroupsLoaded = syncGroups(loadedPages);
        const firstFilters = syncedFilters(slicerFilters(firstPageWidgets).fromWidgets, syncGroupsLoaded, loadedPages[0].id,
          sharedSelections(syncGroupsLoaded, loadedPages, loadedPages[0].id));
        setSlicerSelections(firstFilters);
        setReportFilters(firstFilters);

        if (r.model_id) {
          const modelRes = await api.get(`/models/${r.model_id}`);
          setModel(modelRes.data.model);
        }
        // After initial load, the state matches what's on the server — snapshot it
        savedSnapshotRef.current = buildSnapshot(
          r.title,
          r.settings || {},
          reportPages && reportPages.length > 0
            ? reportPages.map((p) => ({ id: p.id, name: p.name, layout: p.layout || [], widgets: p.widgets || {} }))
            : [{ id: 'page-1', name: 'Page 1', layout: r.layout || [], widgets: r.widgets || {} }],
        );
      } catch {
        if (!demo) navigate('/');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [id, navigate]); // eslint-disable-line react-hooks/exhaustive-deps

  // `forceNew` always adds, even with a widget selected: an import lands on
  // the canvas as its own visual rather than replacing whatever was selected.
  const handleAddWidget = useCallback((type, subType, extraConfig, customSize, forceNew = false) => {
    const widgetId = uuidv4();
    const defaultSize = customSize || WIDGET_TYPES[type]?.defaultSize || { w: 24, h: 16 };

    // If a widget is selected and not adding a shape/object, transform it
    if (selectedWidget && widgets[selectedWidget] && type !== 'shape' && !forceNew) {
      const existing = widgets[selectedWidget];
      const convertedData = convertData(existing.data, existing.type, type);

      // Shared zones survive the switch (fields AND their order); the
      // type-specific splits (combo bar/line, scatter roles) are projected
      // by transformBinding, which also keeps dormant zone keys for round
      // trips — the query payload only reads what the new type consumes.
      const newBinding = transformBinding(existing.type, type, existing.dataBinding);

      // Strip the cache marker so the data panel re-fetches with the new
      // widget type's expected shape instead of reusing the converted (best
      // effort) blob.
      const { _fetchedBinding, ...convertedDataNoCache } = convertedData || {};
      setWidgets((prev) => ({
        ...prev,
        [selectedWidget]: {
          ...existing,
          type,
          data: convertedDataNoCache,
          dataBinding: newBinding,
          config: {
            ...existing.config,
            subType: subType || undefined,
            // A choice already made on the legend survives the switch; only a
            // widget that never had one gets the chart default.
            ...(LEGEND_CHART_TYPES.has(type) && existing.config?.showLegend == null ? { showLegend: true } : {}),
            // What identifies the new type (a custom visual's id, bundle and
            // manifest) must survive the switch too, or the widget has a
            // type and nothing to render.
            ...extraConfig,
          },
        },
      }));
      return;
    }

    const pw = settings.pageWidth || 1140;
    const ph = settings.pageHeight || 800;
    const ww = defaultSize.w > 100 ? defaultSize.w : defaultSize.w * 20;
    const wh = defaultSize.h > 100 ? defaultSize.h : defaultSize.h * 20;

    setLayoutAndWidgets(
      (prevLayout) => [
        ...prevLayout,
        {
          i: widgetId,
          ...findFreeSlot(
            prevLayout,
            Math.max(0, Math.round((pw - ww) / 2)),
            Math.max(0, Math.round((ph - wh) / 2)),
            ww, wh, pw, ph
          ),
          w: ww,
          h: wh,
          z: topZ(prevLayout),
        },
      ],
      (prevWidgets) => ({
        ...prevWidgets,
        [widgetId]: {
          type,
          data: {},
          config: {
            ...(subType ? { subType } : {}),
            // Filter widgets: no border by default, tighter padding
            ...(type === 'filter' ? { borderEnabled: false } : {}),
            ...(LEGEND_CHART_TYPES.has(type) ? { showLegend: true } : {}),
            ...extraConfig,
          },
        },
      })
    );

    setSelectedWidget(widgetId);
  }, [selectedWidget, widgets, setWidgets, setLayoutAndWidgets]);

  // A field dropped on an empty spot of the page: the visual it makes, right
  // there (utils/fieldVisuals), selected — and marked fresh, so its "Show as"
  // bar offers the other shapes until something else is selected.
  const [freshWidget, setFreshWidget] = useState(null);
  const handleCreateFromField = useCallback(({ fieldName, fieldType, x, y, w, h }) => {
    const plan = visualForField({ fieldName, fieldType });
    if (!plan) return;
    const widgetId = uuidv4();
    setLayoutAndWidgets(
      (prevLayout) => [...prevLayout, { i: widgetId, x, y, w, h, z: topZ(prevLayout) }],
      (prevWidgets) => ({ ...prevWidgets, [widgetId]: { type: plan.type, data: {}, config: {}, dataBinding: plan.binding } }),
    );
    setSelectedWidget(widgetId);
    setFreshWidget(widgetId);
  }, [setLayoutAndWidgets]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (freshWidget && selectedWidget !== freshWidget) setFreshWidget(null);
  }, [selectedWidget, freshWidget]);

  const handleUpdateWidget = useCallback((widgetId, updatedWidget) => {
    setWidgets((prev) => {
      const next = { ...prev, [widgetId]: updatedWidget };
      // Restyling one half of a merged block would split it back into two
      // cards, so the container half of the edit follows the whole group.
      const gid = updatedWidget?.config?.mergeGroup;
      if (!gid) return next;
      return applyContainerToGroup(next, gid, pickContainer(updatedWidget.config));
    });
  }, [setWidgets]);

  // Silent version — for fetch-related updates (loading/data) that should NOT pollute undo history
  const handleUpdateWidgetSilent = useCallback((widgetId, updatedWidget) => {
    history.setSilent((prev) => ({
      ...prev,
      widgets: { ...prev.widgets, [widgetId]: updatedWidget },
    }));
  }, [history]);
  // Granular loading-flag setter — used by DataPanel to clear `_loading`
  // on a widget whose fetch got aborted mid-flight (the user clicked
  // another widget before the fetch returned). Without this the spinner
  // stays stuck on the original widget.
  const handleSetWidgetLoading = useCallback((widgetId, isLoading) => {
    history.setSilent((prev) => {
      const w = prev.widgets?.[widgetId];
      if (!w) return prev;
      if (!!w._loading === !!isLoading) return prev;
      return { ...prev, widgets: { ...prev.widgets, [widgetId]: { ...w, _loading: !!isLoading } } };
    });
  }, [history]);

  const handleBringToFront = useCallback((widgetId) => {
    setLayout((prev) => {
      const maxZ = Math.max(...prev.map((item) => item.z || 1));
      return prev.map((item) => item.i === widgetId ? { ...item, z: maxZ + 1 } : item);
    });
  }, [setLayout]);

  const handleSendToBack = useCallback((widgetId) => {
    setLayout((prev) => {
      const minZ = Math.min(...prev.map((item) => item.z || 1));
      return prev.map((item) => item.i === widgetId ? { ...item, z: Math.max(1, minZ - 1) } : item);
    });
  }, [setLayout]);

  const handleBringForward = useCallback((widgetId) => {
    setLayout((prev) => {
      const currentZ = prev.find((item) => item.i === widgetId)?.z || 1;
      return prev.map((item) => item.i === widgetId ? { ...item, z: currentZ + 1 } : item);
    });
  }, [setLayout]);

  const handleSendBackward = useCallback((widgetId) => {
    setLayout((prev) => {
      const currentZ = prev.find((item) => item.i === widgetId)?.z || 1;
      return prev.map((item) => item.i === widgetId ? { ...item, z: Math.max(1, currentZ - 1) } : item);
    });
  }, [setLayout]);

  const handleDeleteWidget = useCallback((widgetId) => {
    const prevCH = crossHighlightRef.current;
    const wasCrossFilterSource = prevCH && prevCH.widgetId === widgetId;

    setLayoutAndWidgets(
      (prevLayout) => prevLayout.filter((item) => item.i !== widgetId),
      (prevWidgets) => {
        const next = { ...prevWidgets };
        delete next[widgetId];
        return next;
      }
    );
    setSelectedWidget(null);

    // Clear cross-highlight if deleting the source widget — slicer state auto-resyncs via useEffect(widgets)
    if (wasCrossFilterSource) setCrossHighlight(null);
  }, [setLayoutAndWidgets]);

  // Keyboard shortcuts (Delete / undo-redo / copy-paste). Declared here rather
  // than up top so handleDeleteWidget is already defined (avoids a TDZ on the
  // hook argument); it's a window listener, so its effect order is irrelevant.
  useKeyboardShortcuts({
    selectedWidget, setSelectedWidget, handleDeleteWidget, history,
    widgets, layout, setLayoutAndWidgets,
    setLayout, setLayoutLive, settings, setSettings,
    model: effectiveModel, reportId: id, pageId: pages[currentPageIdx]?.id,
  });

  const handleLoadMore = useCallback(async (widgetId) => {
    const widget = widgets[widgetId];
    if (!widget || widget.type !== 'table' || !model) return;
    if (widget.data?._loadingMore || widget.data?._hasMore === false) return;

    const binding = widget.dataBinding || {};
    const dims = binding.selectedDimensions || [];
    const meass = binding.selectedMeasures || [];
    if (dims.length === 0 && meass.length === 0) return;

    const currentRows = widget.data?.rows || [];
    const dataLimit = widget.config?.dataLimit || 1000;

    // Apply the same filter stack as the main fetcher so paginated rows match
    // the user's filter selection. Without this, scrolling appends unfiltered
    // data to a filtered table.
    const baseFilters = { ...(reportFilters || {}) };
    const targetFilters = filterForTarget(widgetId, baseFilters, widgets, crossHighlightRef.current);
    const reportLevelFilters = prepareGlobalRulesForWidget(settings?.reportFilters, widgetId);
    const widgetOwnFilters = Array.isArray(binding.widgetFilters) ? binding.widgetFilters : [];
    const combinedWidgetFilters = [...reportLevelFilters, ...widgetOwnFilters];

    // Mark as loading (silent — not undoable)
    history.setSilent((prev) => ({
      ...prev,
      widgets: { ...prev.widgets, [widgetId]: { ...prev.widgets[widgetId], data: { ...prev.widgets[widgetId].data, _loadingMore: true } } },
    }));

    try {
      const res = await api.post(`/models/${model.id}/query`, {
        dimensionNames: dims,
        measureNames: meass,
        limit: dataLimit,
        offset: currentRows.length,
        filters: targetFilters,
        widgetFilters: sanitizeWidgetFilters(combinedWidgetFilters),
        // Pass the report's extras so the load-more SQL matches the initial
        // query exactly (extras affect dim resolution + SELECT shape).
        extraDimensions: settings?.extraDimensions || [],
        extraMeasures: settings?.extraMeasures || [],
        dimensionOverrides: settings?.dimensionOverrides || {},
        measureOverrides: settings?.measureOverrides || {},
      });

      const newRows = res.data.rows;
      const hasMore = newRows.length >= dataLimit;

      history.setSilent((prev) => {
        const w = prev.widgets[widgetId];
        if (!w) return prev;
        const existingRows = w.data?.rows || [];
        const columns = w.data?.columns || (newRows.length > 0 ? Object.keys(newRows[0]) : []);
        const appendedRows = newRows.map((r) => Object.values(r).map((v) => v != null ? String(v) : ''));

        return {
          ...prev,
          widgets: {
            ...prev.widgets,
            [widgetId]: {
              ...w,
              data: {
                columns,
                rows: [...existingRows, ...appendedRows],
                _loadingMore: false,
                _hasMore: hasMore,
              },
            },
          },
        };
      });
    } catch (err) {
      console.error('Load more failed:', err);
      history.setSilent((prev) => ({
        ...prev,
        widgets: { ...prev.widgets, [widgetId]: { ...prev.widgets[widgetId], data: { ...prev.widgets[widgetId].data, _loadingMore: false } } },
      }));
    }
  }, [widgets, model, history, reportFilters, settings?.reportFilters]);

  const reloadModel = useCallback(async () => {
    if (!report?.model_id) return;
    try {
      const res = await api.get(`/models/${report.model_id}`);
      setModel(res.data.model);

      // Invalidate cache on all widgets so they refetch with updated measures
      setWidgets((prev) => {
        const next = {};
        for (const [id, w] of Object.entries(prev)) {
          if (w.data?._fetchedBinding) {
            next[id] = { ...w, data: { ...w.data, _fetchedBinding: null } };
          } else {
            next[id] = w;
          }
        }
        return next;
      });
    } catch (err) {
      console.error('Failed to reload model:', err);
    }
  }, [report?.model_id, setWidgets]);

  // The model is also saved from elsewhere — the model editor in another tab
  // (where the assistant's model cards send the author), the AI studio, Let's
  // Talk's glossary. The server-side assistant reads the saved model on every
  // turn, so without this the report's assistant proposed fields this page did
  // not know yet and applying its card failed ("Not in this report's model").
  // Back on the page, the saved model is read again; the report reloads it
  // only when its fields changed.
  const modelForSyncRef = useRef(null);
  modelForSyncRef.current = model;
  useEffect(() => {
    if (!report?.model_id) return undefined;
    const fieldsOf = (m) => JSON.stringify([m?.dimensions, m?.measures, m?.joins, m?.selected_tables]);
    let busy = false;
    const check = async () => {
      if (busy || document.visibilityState !== 'visible' || !modelForSyncRef.current) return;
      busy = true;
      try {
        const saved = (await api.get(`/models/${report.model_id}`)).data.model;
        if (fieldsOf(saved) !== fieldsOf(modelForSyncRef.current)) await reloadModel();
      } catch { /* unreadable now: the copy in hand stays */ } finally { busy = false; }
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [report?.model_id, reloadModel]);

  const [saveMsg, setSaveMsg] = useState(null);
  // Persistence + unsaved-changes protection — see hooks/useSaveAndDirtyTracking.
  // saveMsg stays here (the cache-rebuild path also writes it); the hook takes
  // setSaveMsg + the page/layout/snapshot state it reads.
  const {
    saving, handleSave, isReportDirty, navBlocker, savingFromBlocker,
    confirmSaveAndLeave, confirmDiscardAndLeave, cancelLeave,
  } = useSaveAndDirtyTracking({
    id, pages, currentPageIdx, pagesDataRef, layout, widgets, title, settings,
    savedSnapshotRef, setSaveMsg, setTitle, onSaved: draft.markSaved, guard: !demo,
  });

  useAutoRefreshOnImport({ id, model, history, refreshing, handleRefresh, handleSave });

  if (loading) {
    return <div style={_hs0}>Loading report...</div>;
  }

  return (
    <div style={_hs1}>
      <Toolbar
        workspaceId={demo ? null : report?.workspace_id}
        reportTitle={title}
        onTitleChange={setTitle}
        onAddWidget={handleAddWidget}
        editInteractions={editInteractions}
        onToggleEditInteractions={() => setEditInteractions((v) => !v)}
        canEditInteractions={!!selectedWidget}
        onSave={handleSave}
        saving={saving}
        onUndo={history.undo}
        onRedo={history.redo}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        onOpenSettings={() => setShowSettings(true)}
        // On a wide screen the assistant is the bar docked on the right edge,
        // as on the journey; a phone keeps the toolbar button (no room for it).
        aiEnabled={compact && aiAvailable && !!report?.model_id}
        aiOpen={aiOpen}
        onToggleAi={() => setAssistantOpen(!aiOpen)}
        onShowTour={compact || demo ? undefined : tour.start}
        visualsNonce={visualsNonce}
        selectedVisual={selectedWidget && widgets[selectedWidget] ? {
          type: widgets[selectedWidget].type,
          subType: widgets[selectedWidget].config?.subType,
          shape: widgets[selectedWidget].config?.shape,
        } : null}
        onOpenReportFilters={() => setReportFilterBarOpen((v) => !v)}
        reportFilterCount={liveReportFilterCount != null
          ? liveReportFilterCount
          : (Array.isArray(settings?.reportFilters) ? settings.reportFilters.length : 0)}
        reportFilterBarVisible={reportFilterBarOpen}
        reportId={id}
        onRefresh={handleRefresh}
        refreshing={refreshing}
        onRebuildCache={demo ? undefined : handleRebuildCache}
        cacheWarming={cacheWarming}
        cacheWarmPct={cacheWarmPct}
        exportMenu={(() => {
          // Build a report-shaped object pulling the multi-page snapshot — JSON export
          // needs every page, not just the one currently visible. Layout/widgets at the
          // top level mirror the current page (for filename + Excel current-sheet export).
          const curPage = pages[currentPageIdx];
          const pagesData = { ...pagesDataRef.current };
          if (curPage) pagesData[curPage.id] = { layout, widgets };
          const fullPages = pages.map((p) => ({
            id: p.id, name: p.name,
            layout: pagesData[p.id]?.layout || [],
            widgets: pagesData[p.id]?.widgets || {},
          }));
          return (
            <ExportMenu
              report={{
                title,
                model_id: model?.id || null,
                model_name: model?.name || null,
                layout,
                widgets,
                settings,
                pages: fullPages,
              }}
              widgets={widgets}
              canvasRef={canvasRef}
              onBeforeCapture={() => setSelectedWidget(null)}
              pages={pages}
              currentPageIdx={currentPageIdx}
              onSwitchPage={switchPage}
              variant="toolbar"
              allowRawExport
            />
          );
        })()}
        isReportDirty={isReportDirty}
      />
      <ReportFilterBar
        model={model}
        rules={settings?.reportFilters || []}
        onChange={(next) => {
          // Update the ref SYNCHRONOUSLY before setSettings: ReportFilterBar's
          // "Save & refresh" calls this then onRefresh() in the same tick,
          // and refreshSlicer (via handleRefresh) reads settingsRef — so it
          // must already hold the committed rules, not wait for the re-render.
          const ns = { ...settingsRef.current, reportFilters: next };
          settingsRef.current = ns;
          setSettings(ns);
        }}
        onRefresh={handleRefresh}
        visible={reportFilterBarOpen}
        onVisibilityChange={setReportFilterBarOpen}
        onVisibleCountChange={setLiveReportFilterCount}
        activeInteractionsRuleIdx={interactionsRuleIdx}
        onEditRuleInteractions={(idx) => {
          // Toggle off when re-clicked, else enter edit interactions mode with
          // this rule as the source (deselects the widget so the badge shows
          // on every visual).
          if (idx == null) {
            setInteractionsRuleIdx(null);
            setEditInteractions(false);
            return;
          }
          setSelectedWidget(null);
          setInteractionsRuleIdx(idx);
          setEditInteractions(true);
        }}
      />
      <div style={_hs2}>
        {/* Canvas + pages column live inside the report theme wrapper, so the column inherits the report's theme variables. */}
        <div
          data-theme={settings?.theme?.key || 'light'}
          style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', position: 'relative', overflow: 'hidden', ...(settings?.theme?.vars || getThemeVars('light')) }}
        >
          <PagesColumn
            editMode
            pages={pages}
            currentPageIdx={currentPageIdx}
            onSwitch={switchPage}
            onAdd={addPage}
            onRename={renamePage}
            onCopy={copyPage}
            onDelete={deletePage}
            config={settings.pageNav}
            onConfigChange={(next) => setSettings({ ...settings, pageNav: next })}
            onAnimationStart={handlePagesNavAnimation}
          />
          <div
            ref={canvasWrapperRef}
            data-tour="canvas"
            style={pinnedRect
              ? {
                  // Take the canvas out of flex flow during the column animation so it neither
                  // moves nor resizes. Snaps back into flex layout when the animation ends.
                  position: 'absolute',
                  left: pinnedRect.left,
                  top: pinnedRect.top,
                  width: pinnedRect.width,
                  height: pinnedRect.height,
                  display: 'flex',
                  contain: 'layout paint style',
                }
              : {
                  flex: 1, minWidth: 0, minHeight: 0,
                  display: 'flex',
                  contain: 'layout paint style',
                }}
          >
            <ReportCanvas
              layout={layout}
              widgets={widgets}
              selectedWidget={selectedWidget}
              onLayoutChange={setLayout}
              onLayoutChangeLive={setLayoutLive}
              onSelectWidget={setSelectedWidget}
              onCreateFromField={handleCreateFromField}
              showAs={freshWidget && widgets[freshWidget] ? {
                widgetId: freshWidget,
                choices: showAsChoices({ widget: widgets[freshWidget], model: effectiveModel }),
                current: widgets[freshWidget].type,
                // With the visual selected, adding a type turns it into that type, fields kept.
                onPick: (type) => handleAddWidget(type),
                onSuggest: aiAvailable && report?.model_id ? () => {
                  const b = widgets[freshWidget].dataBinding || {};
                  const names = [...(b.selectedDimensions || []), ...(b.selectedMeasures || [])].map(fieldLabel);
                  setAssistantOpen(true);
                  setAiAsk({ text: `Which visual best shows ${names.join(' and ')}? Propose it.`, at: Date.now() });
                } : undefined,
              } : null}
              settings={settings}
              onLoadMore={handleLoadMore}
              onWidgetUpdate={handleUpdateWidget}
              model={model}
              reportFilters={slicerSelections}
              onSlicerFilter={handleSlicerFilter}
              onCrossFilter={handleCrossFilter}
              onSlicerSearch={handleSlicerSearch}
              onDrillUp={handleDrillUp}
              onDrillReset={handleDrillReset}
              crossHighlight={crossHighlight}
              reportRef={canvasRef}
              editInteractions={editInteractions}
              interactionsRule={interactionsRuleIdx != null
                ? settings?.reportFilters?.[interactionsRuleIdx] || null
                : null}
              onToggleCrossFilter={handleToggleCrossFilter}
              onCancelFetch={handleCancelFetch}
              onRefreshWidget={handleRefreshWidget}
              refreshKind={refreshKind}
              onMergeWith={handleMergeWith}
              onUnmerge={handleUnmergeSelected}
              onToggleSeparator={handleToggleMergeSeparator}
              onBringToFront={handleBringToFront}
              onSendToBack={handleSendToBack}
              onBringForward={handleBringForward}
              onSendBackward={handleSendBackward}
            />
          </div>
        </div>

        {/* Folded away, the sheet left no way back: it only rose when the
            selection changed, so the visual still selected could not bring it
            up again. This pill does, and with nothing selected it opens on the
            fields. Not on a tap on the visual: that same select also ends a
            move, and the sheet would pop up over every visual put down. */}
        {compact && !sheetOpen && (
          <button
            type="button"
            data-sheet-reopen=""
            onClick={() => { if (!selectedWidget) setSheetTab('data'); setSheetOpen(true); }}
            style={sheetReopenBtn}
          >
            <TbChevronUp size={16} /> {selectedWidget ? 'Edit visual' : 'Fields'}
          </button>
        )}
        {/* Side by side on a desktop (`display: contents` keeps the row exactly
            as it was); a dismissable sheet over the canvas on a phone. */}
        <div data-editor-sheet={compact ? '' : undefined} style={compact ? panelSheetStyle(sheetOpen) : panelsPassthroughStyle}>
          {compact && (
            <div style={sheetHandleStyle}>
              {/* One panel at a time, each with the whole sheet. Side by side
                  they were 210 + 220 on a 390px screen. */}
              <div style={sheetTabsStyle}>
                <button onClick={() => setSheetTab('settings')} style={sheetTabBtn(sheetTab === 'settings')}
                  aria-current={sheetTab === 'settings' ? 'true' : undefined}>Settings</button>
                <button onClick={() => setSheetTab('data')} style={sheetTabBtn(sheetTab === 'data')}
                  aria-current={sheetTab === 'data' ? 'true' : undefined}>Data</button>
                {aiAvailable && (
                  <button onClick={() => setSheetTab('ai')} style={sheetTabBtn(sheetTab === 'ai')}
                    aria-current={sheetTab === 'ai' ? 'true' : undefined}>Assistant</button>
                )}
              </div>
              <button onClick={() => setSheetOpen(false)} style={sheetCloseBtn} aria-label="Close settings">
                <TbChevronDown size={18} />
              </button>
            </div>
          )}
        {/* Hidden, not unmounted: a panel that remounts loses its open
            sections, its search and its scroll every time you switch tab. */}
        <div style={compact ? sheetPaneStyle(sheetTab === 'settings') : panelsPassthroughStyle}>
        <WidgetConfigPanel
          widgetId={selectedWidget}
          widget={selectedWidget ? widgets[selectedWidget] : null}
          onUpdate={handleUpdateWidget}
          onDelete={handleDeleteWidget}
          model={effectiveModel}
          onRefreshWidget={handleRefreshWidget}
          onResizeStart={pinCanvas}
          onResizeEnd={unpinCanvas}
          otherPages={otherPages}
        />
        </div>
        <div style={compact ? sheetPaneStyle(sheetTab === 'data') : panelsPassthroughStyle}>
        <DataModelPanel
          widgetId={selectedWidget}
          widget={selectedWidget ? widgets[selectedWidget] : null}
          onUpdate={handleUpdateWidget}
          onUpdateSilent={handleUpdateWidgetSilent}
          onSetWidgetLoading={handleSetWidgetLoading}
          model={effectiveModel}
          onModelUpdate={reloadModel}
          settings={settings}
          onSettingsChange={setSettings}
          reportFilters={(() => {
            // Cross-highlight source: skip the highlight for itself (so a
            // chart filtering on click doesn't filter its own underlying
            // data). All other widgets honour the per-source exclusions
            // (`crossFilterExclusions`) — that's how a target with
            // interaction = None ignores the cross-filter even when the
            // user manually refreshes it.
            if (!selectedWidget) return reportFilters;
            const baseFilters = crossHighlight?.widgetId === selectedWidget
              ? slicerSelections
              : reportFilters;
            return filterForTarget(selectedWidget, baseFilters, widgets, crossHighlight);
          })()}
          refreshNonce={selectedWidget ? (widgetRefreshNonces[selectedWidget] || 0) : 0}
          reportId={id}
          cacheBuiltAt={report?.cache_built_at}
          onResizeStart={pinCanvas}
          onResizeEnd={unpinCanvas}
          collapsed={dataCollapsed}
          onCollapsedChange={setDataCollapsed}
        />
        </div>
        {/* Desktop: a column opened from the bar docked on the right edge. Phone:
            a third sheet tab, kept mounted like its neighbours so the
            conversation survives a switch. */}
        {aiAvailable && !!report?.model_id && (
          <div style={compact ? sheetPaneStyle(sheetTab === 'ai') : panelsPassthroughStyle}>
          <AiPanel
            reportId={id}
            model={effectiveModel}
            widgets={widgets}
            settings={settings}
            status={aiStatus}
            onStatusChange={refreshAiStatus}
            getPageContext={getAiPageContext}
            onApplyProposal={handleApplyAiProposal}
            onModelChanged={reloadModel}
            open={aiOpen}
            onOpen={() => setAssistantOpen(true)}
            onClose={() => setAssistantOpen(false)}
            initialRequest={assistantRequest}
            ask={aiAsk}
            onResizeStart={pinCanvas}
            onResizeEnd={unpinCanvas}
          />
          </div>
        )}
        </div>
      </div>

      {tour.open && <Tour steps={EDITOR_TOUR} onClose={tour.close} />}
      {showSettings && (
        <SettingsPanel
          settings={settings}
          onSettingsChange={setSettings}
          onClose={() => setShowSettings(false)}
        />
      )}
      {saveMsg && (
        <div style={{
          position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
          padding: '8px 20px', borderRadius: 8, fontSize: 13, fontWeight: 600, zIndex: 9999,
          maxWidth: 440, textAlign: 'center', lineHeight: 1.4,
          backgroundColor: saveMsg === 'Saved' ? 'var(--state-success)' : 'var(--state-danger)', color: '#fff',
          boxShadow: '0 4px 12px rgba(0,0,0,0.15)', animation: 'fadeIn 0.2s',
        }}>{saveMsg === 'Saved' ? '✓ Report saved' : `✗ ${saveMsg}`}</div>
      )}
      {navBlocker.state === 'blocked' && (
        <div
          style={_hs3}
          onClick={cancelLeave}
        >
          <div
            style={_hs4}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={_hs5}>
              Unsaved changes
            </h3>
            <p style={_hs6}>
              You have unsaved changes on this report. Do you want to save them before leaving?
            </p>
            <div style={_hs7}>
              <button
                className="btn-hover"
                onClick={cancelLeave}
                disabled={savingFromBlocker}
                style={_hs8}
              >Cancel</button>
              <button
                className="btn-hover"
                onClick={confirmDiscardAndLeave}
                disabled={savingFromBlocker}
                style={_hs9}
              >Leave without saving</button>
              <button
                className="btn-hover btn-hover-primary"
                onClick={confirmSaveAndLeave}
                disabled={savingFromBlocker}
                style={_hs10}
              >{savingFromBlocker ? 'Saving…' : 'Save and leave'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

