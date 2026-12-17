import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import ReportCanvas from '../components/Canvas/ReportCanvas';
import api, { setEmbedToken } from '../utils/api';
import { prepareGlobalRulesForWidget } from '../utils/reportFilterRules';
import { parseFiltersFromUrl, syncFiltersToUrl, parsePrintFiltersFromUrl } from '../utils/urlFilters';
import { buildWidgetQueryPayload } from '../utils/widgetQueryPayload';
import { buildWidgetData, errorData } from '../utils/widgetDataBuilder';
import { TbMaximize, TbMinimize, TbPencil, TbRefresh } from 'react-icons/tb';
import { useTheme } from '../hooks/useTheme';
import PagesColumn from '../components/PagesColumn/PagesColumn';
import PagesTabs from '../components/PagesColumn/PagesTabs';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { STACK_BREAKPOINT } from '../utils/stackedLayout';
import ExportMenu from '../components/ExportMenu/ExportMenu';
import BookmarkMenu from '../components/BookmarkMenu/BookmarkMenu';
import { queriesData, restorable } from '../utils/pageState';
import { syncGroups, sharedSelections, withSelection, withPageSelections, syncedFilters } from '../utils/syncedSlicers';
import { SLICER_VALUE_LIMIT } from '../utils/slicerLimit';

const NO_SELECTIONS = {};

const _hs0 = { padding: 60, textAlign: 'center', color: 'var(--state-danger)' };
const _hs1 = { padding: 40, color: 'var(--text-disabled)' };
const _hs2 = {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '4px 10px', backgroundColor: 'var(--bg-panel)', borderBottom: '1px solid var(--border-default)',
        flexShrink: 0,
      };
const _hs3 = { height: 22 };
const _hs4 = { fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)' };
const _hs5 = { display: 'flex', alignItems: 'center', gap: 4 };

const DRILLABLE_TYPES = ['bar', 'line', 'combo', 'pie', 'treemap', 'waterfall'];

// Embed mode (/embed/:id?token=…): the signed token authenticates every API
// call in place of a session cookie — third-party iframes don't get cookies.
// Stashed at module scope BEFORE the load effect fires so the very first
// report fetch already carries the header.
const IS_EMBED = typeof window !== 'undefined' && window.location.pathname.startsWith('/embed/');
if (IS_EMBED) {
  setEmbedToken(new URLSearchParams(window.location.search).get('token'));
}

/**
 * The report as its readers see it. Also the right half of the AI studio
 * (pages/AiStudio.jsx), which embeds it: `reportId` then names the report,
 * `embedded` drops the toolbar, `workingCopy` is the studio's working copy of
 * the report (shown instead of what the server holds: saved or not),
 * `version` reloads the report after the assistant changed it (the page
 * shown stays), `onPageChange` tells the studio which page the assistant
 * is talking about, `showPage` turns to a page the studio names.
 */
export default function Viewer({ reportId = null, embedded = false, version = 0, onPageChange, workingCopy = null, pageRef = null, navRef = null, onLayoutEdit = null, showPage = null } = {}) {
  const { id: routeId } = useParams();
  const id = reportId || routeId;
  // Read when `version` says so, not on every render of the studio.
  const copyRef = useRef(workingCopy);
  copyRef.current = workingCopy;
  const { getThemeVars } = useTheme();
  const [report, setReport] = useState(null);
  // Small screens: the canvas stacks its widgets (ReportCanvas decides from
  // its own width) and the page navigation moves from a side column to a
  // row of tabs above the report — a 150px column would eat half a phone.
  const narrowViewport = useMediaQuery(`(max-width: ${STACK_BREAKPOINT}px)`);
  const [model, setModel] = useState(null);
  const [error, setError] = useState(null);
  const [widgets, setWidgets] = useState({});
  const widgetsRef = useRef({});
  widgetsRef.current = widgets;
  const [reportFilters, setReportFilters] = useState({});
  // Mirror ref — consumed by pageSwitchHandler so the saved page-state
  // snapshot reflects the latest reportFilters after async page transitions.
  const reportFiltersRef = useRef({});
  reportFiltersRef.current = reportFilters;
  // Effective model = model + report-scoped extras/overrides (Editor
  // parity — see Editor.jsx effectiveModel). The Viewer used the RAW
  // model to resolve response columns, so any widget bound to a
  // report-scoped `_calc.*`/`_filt.*` measure or an overridden label
  // couldn't be mapped → empty visual (while the Editor, which merges
  // these, rendered fine). Every response-column / label lookup in the
  // data-build effect now consults this instead of `model`.
  const effectiveModel = useMemo(() => {
    if (!model) return { dimensions: [], measures: [], dateColumn: null };
    const s = report?.settings || {};
    const overD = s.dimensionOverrides || {};
    const overM = s.measureOverrides || {};
    const rawDims = Array.isArray(model.dimensions) ? model.dimensions : [];
    const rawMeas = Array.isArray(model.measures) ? model.measures : [];
    const baseDims = rawDims.map((d) => {
      const ov = overD[d.name];
      return ov ? { ...d, ...ov, _source: 'model' } : { ...d, _source: 'model' };
    });
    const extraDims = (s.extraDimensions || []).map((d) => ({ ...d, _source: 'report' }));
    const baseMeas = rawMeas.map((m) => {
      const ov = overM[m.name];
      return ov ? { ...m, ...ov, _source: 'model' } : { ...m, _source: 'model' };
    });
    const extraMeas = (s.extraMeasures || []).map((m) => ({ ...m, _source: 'report' }));
    return {
      ...model,
      dimensions: [...baseDims, ...extraDims],
      measures: [...baseMeas, ...extraMeas],
      // Null is the editor's "removed", not an absence.
      dateColumn: s.dateColumn !== undefined ? s.dateColumn : model.dateColumn,
    };
  }, [model, report?.settings]);
  const urlFiltersAppliedRef = useRef(false);
  // Once the model is loaded, apply URL filters:
  //   - `?f_<col>=…`  → merged into `report.settings.reportFilters`. URL
  //     rules win over saved rules for the same field, so a shared link
  //     reproduces the exact filtered view; non-`in` rules from settings
  //     (between, comparisons, etc.) and rules on other fields stay.
  //   - `pf=…`        → merged into the local slicer-shaped `reportFilters`.
  //     This is the cloud scheduler's per-recipient personalisation hook,
  //     applied as if the recipient had clicked those slicer values.
  useEffect(() => {
    if (!model || urlFiltersAppliedRef.current) return;
    urlFiltersAppliedRef.current = true;
    const fromUrl = parseFiltersFromUrl(window.location.search, model);
    if (Array.isArray(fromUrl) && fromUrl.length > 0) {
      setReport((prev) => {
        if (!prev) return prev;
        const existing = Array.isArray(prev?.settings?.reportFilters) ? prev.settings.reportFilters : [];
        const urlFields = new Set(fromUrl.map((r) => r.field));
        const merged = [...existing.filter((r) => !urlFields.has(r.field)), ...fromUrl];
        return { ...prev, settings: { ...(prev.settings || {}), reportFilters: merged } };
      });
    }
    const fromPrint = parsePrintFiltersFromUrl(window.location.search, model);
    if (fromPrint && Object.keys(fromPrint).length > 0) {
      setReportFilters((prev) => ({ ...prev, ...fromPrint }));
    }
  }, [model]);
  // Keep `?f_<col>=…` in sync with the report-level rules so the URL
  // matches the active filter set even after the user navigates pages.
  // Slicer-driven `reportFilters` are NOT mirrored — only Settings panel
  // rules are.
  useEffect(() => {
    syncFiltersToUrl(report?.settings?.reportFilters, model);
  }, [report?.settings?.reportFilters, model]);
  // Tracks only slicer-driven selections (not cross-filters) — drives FilterWidget visual state
  const [slicerSelections, setSlicerSelections] = useState({});
  const [refreshCounter, setRefreshCounter] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [crossHighlight, setCrossHighlight] = useState(null);
  // Newest fetch wins, per widget. Clicking two filters in a row leaves both
  // rounds in flight, and the slower one used to land last — the widget then
  // showed the numbers of a filter the user had already left.
  const fetchSeqRef = useRef({});
  const crossHighlightRef = useRef(null);
  crossHighlightRef.current = crossHighlight;
  const crossFilterSourceRef = useRef(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const canvasRef = useRef(null);
  // The page node, for whoever embeds the viewer and captures the page (the
  // studio's review of an applied change reads it after each render).
  useEffect(() => { if (pageRef) pageRef.current = canvasRef.current; });
  // The page menu, for the studio's review to see it beside the page.
  const navWrapRef = useRef(null);
  useEffect(() => { if (navRef) navRef.current = navWrapRef.current; });
  const [pages, setPages] = useState([]);
  // The studio lets the author move and resize by hand (asked by Jonathan):
  // the canvas edits the layout only — a selection, the two layout callbacks
  // the editor gives it, nothing else of the editor. A gesture ends in the
  // studio's working copy (`onLayoutEdit`); while it lasts, the page follows.
  const [selectedWidget, setSelectedWidget] = useState(null);
  const patchLayout = (updater, commit) => {
    const idx = currentPageIdxRef.current;
    const layout = typeof updater === 'function' ? updater((pages[idx] && pages[idx].layout) || []) : updater;
    setPages((prev) => prev.map((p, i) => (i === idx ? { ...p, layout } : p)));
    if (commit) onLayoutEdit?.(idx, layout);
  };
  const editing = !!onLayoutEdit;
  const [currentPageIdx, setCurrentPageIdx] = useState(0);
  const currentPageIdxRef = useRef(0);
  currentPageIdxRef.current = currentPageIdx;
  useEffect(() => { onPageChange?.(currentPageIdx); }, [currentPageIdx, onPageChange]);
  const pageStateRef = useRef({}); // { [pageIdx]: { widgets, reportFilters, crossHighlight } }
  // Slicers synced across pages (utils/syncedSlicers): which pages share a
  // field's selection, and the selections they share. A ref, not state: it
  // is read when a page is entered, and every change made on the page open
  // already reaches its filters through `handleSlicerFilter`.
  const syncGroupsByPage = useMemo(() => syncGroups(pages), [pages]);
  const syncGroupsRef = useRef(syncGroupsByPage);
  syncGroupsRef.current = syncGroupsByPage;
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const sharedSlicersRef = useRef({});
  // Hoisted page-switch — shared by the navigation rail AND the multi-page
  // PDF export loop. Inline-arrow versions captured the closure at render
  // time, which was fine for the rail (always uses the most recent render)
  // but ExportMenu calls it across an async loop where the closure must
  // see the just-committed widgets/filters; we read those via the refs
  // populated above so each call uses current state.
  const pageSwitchHandler = useCallback((idx) => {
    if (idx === currentPageIdx) return;
    pageStateRef.current[currentPageIdx] = {
      widgets: widgetsRef.current,
      reportFilters: reportFiltersRef.current,
      slicerSelections,
      crossHighlight: crossHighlightRef.current,
    };
    // A page left before its rows came back is fetched again (utils/pageState).
    const kept = pageStateRef.current[idx];
    const saved = kept && restorable(kept.widgets) ? kept : null;
    const pageId = pages[idx]?.id;
    const groups = syncGroupsRef.current;
    const shared = sharedSlicersRef.current;
    setCurrentPageIdx(idx);
    // The page's own selections with its synced fields as the other pages
    // left them. The same object when no synced selection moved meanwhile.
    const ownSelections = saved?.slicerSelections || NO_SELECTIONS;
    const selections = syncedFilters(ownSelections, groups, pageId, shared);
    if (saved && selections === ownSelections) {
      // Revisited page: its state already holds this user's fetched data —
      // restoring it must not trigger a refetch. Only when the filters do
      // change: the same object re-renders nothing, the flag outlived the
      // switch and ate the next page's first fetch (Karim's overview, blank).
      skipNextRefetch.current = saved.reportFilters !== reportFiltersRef.current;
      setWidgets(saved.widgets);
      setReportFilters(saved.reportFilters);
      setSlicerSelections(saved.slicerSelections || {});
      setCrossHighlight(saved.crossHighlight);
    } else if (saved) {
      // Revisited page whose synced selection changed on another page: its
      // rows answer the old one. Shown as it was, then queried again by an
      // explicit request — comparing filters would miss a page that now
      // reads exactly what the page just left read. Its cross-highlight
      // goes, as a page switch in the editor drops it.
      const filters = { ...saved.reportFilters };
      const ch = saved.crossHighlight;
      if (ch?.dim) {
        if (ownSelections[ch.dim]) filters[ch.dim] = ownSelections[ch.dim];
        else delete filters[ch.dim];
      }
      skipNextRefetch.current = false;
      setWidgets(saved.widgets);
      setReportFilters(syncedFilters(filters, groups, pageId, shared));
      setSlicerSelections(selections);
      setCrossHighlight(null);
      setRefreshCounter((n) => n + 1);
    } else {
      // First visit: the persisted page widgets carry no usable data (the
      // server strips it for non-owners; for the owner it's the stale save
      // snapshot, not an RLS-aware fresh query). Force the fetch loop —
      // skipping here left pages 2+ permanently blank for viewers. Its
      // synced fields open on the selection the other pages share.
      setWidgets(pages[idx]?.widgets || {});
      setReportFilters({ ...selections });
      setSlicerSelections({ ...selections });
      setCrossHighlight(null);
      setRefreshCounter((n) => n + 1);
    }
  }, [currentPageIdx, pages, slicerSelections]);

  // The studio turns to the page a card changed, for its review to see it
  // (`showPage` = { idx, at }, once per `at`; a new page once it is drawn).
  const shownRequestRef = useRef(0);
  useEffect(() => {
    if (!showPage || showPage.at === shownRequestRef.current || showPage.idx >= pages.length) return;
    shownRequestRef.current = showPage.at;
    pageSwitchHandler(showPage.idx);
  }, [showPage, pages.length, pageSwitchHandler]);

  // Apply a bookmark: land on its page with its filter selections in one
  // fetch round. A page change deliberately DISCARDS that page's cached
  // revisit state — restoring it would override the bookmark's filters —
  // and forces the fetch loop so widgets load already-filtered.
  const applyBookmark = useCallback((st) => {
    const idx = (Number.isInteger(st.pageIdx) && st.pageIdx >= 0 && st.pageIdx < pages.length)
      ? st.pageIdx : currentPageIdx;
    if (idx !== currentPageIdx) {
      pageStateRef.current[currentPageIdx] = {
        widgets: widgetsRef.current,
        reportFilters: reportFiltersRef.current,
        slicerSelections,
        crossHighlight: crossHighlightRef.current,
      };
      delete pageStateRef.current[idx];
      setCurrentPageIdx(idx);
      setWidgets(pages[idx]?.widgets || {});
    }
    // Its synced fields become those of the pages synced with it, as if the
    // reader had picked them there.
    sharedSlicersRef.current = withPageSelections(sharedSlicersRef.current, syncGroupsRef.current, pages[idx]?.id, st.slicerSelections);
    setReportFilters(st.reportFilters || {});
    setSlicerSelections(st.slicerSelections || {});
    setCrossHighlight(null);
    setRefreshCounter((n) => n + 1);
  }, [currentPageIdx, pages, slicerSelections]);

  // Print mode — used by the server-side scheduler renderer. The URL is
  // /view/:id?print=1&page=<idx>. In this mode we strip the toolbar, the
  // pages column and the canvas padding so Puppeteer produces a 1:1 PDF
  // of the report canvas only. `page` selects which page to land on so
  // the renderer can iterate and produce one PDF per report page.
  const [printMode, printPageIdx] = useMemo(() => {
    if (typeof window === 'undefined') return [false, null];
    const params = new URLSearchParams(window.location.search);
    const isPrint = params.get('print') === '1';
    const pageStr = params.get('page');
    const pageIdx = pageStr != null ? parseInt(pageStr, 10) : null;
    return [isPrint, Number.isFinite(pageIdx) ? pageIdx : null];
  }, []);

  // Load report + model
  useEffect(() => {
    const load = async () => {
      try {
        // ?view=1 counts this open as a read in the usage stats — not for
        // the print renderer, which opens the report to make a PDF of it.
        // The studio's working copy needs no fetch, and counts no read.
        const r = copyRef.current || (await api.get(`/reports/${id}${printMode ? '' : '?view=1'}`)).data.report;
        setReport(r);

        // Load pages
        const reportPages = r.pages || r.settings?.pages;
        let firstPageWidgets = {};
        // A reload after the assistant's change (studio) keeps the page open;
        // the pages' cached state is from before the change and goes.
        const kept = version > 0 && reportPages && currentPageIdxRef.current < reportPages.length ? currentPageIdxRef.current : 0;
        pageStateRef.current = {};
        const startIdx = (printPageIdx != null && reportPages && printPageIdx >= 0 && printPageIdx < reportPages.length)
          ? printPageIdx
          : kept;
        const multiPage = reportPages && reportPages.length > 0;
        const pageList = multiPage ? reportPages : [{ id: 'page-1', name: 'Page 1', layout: r.layout, widgets: r.widgets }];
        const startPage = pageList[multiPage ? startIdx : 0];
        setPages(pageList);
        firstPageWidgets = startPage.widgets || {};
        setWidgets(firstPageWidgets);
        if (multiPage) setCurrentPageIdx(startIdx);

        // Synced slicers share the selection saved on them, the page opened
        // deciding for its own. A reload in the studio keeps what the reader
        // picked since.
        const groups = syncGroups(pageList);
        const seeded = sharedSelections(groups, pageList, startPage.id);
        sharedSlicersRef.current = version > 0 ? { ...seeded, ...sharedSlicersRef.current } : seeded;

        // Restore slicer selections from saved filter widgets' config.selectedValues
        let initialSlicerSel = {};
        for (const w of Object.values(firstPageWidgets)) {
          if (w?.type !== 'filter') continue;
          const dim = w.dataBinding?.selectedDimensions?.[0];
          const vals = w.config?.selectedValues;
          if (dim && Array.isArray(vals) && vals.length > 0) initialSlicerSel[dim] = vals;
        }
        initialSlicerSel = syncedFilters(initialSlicerSel, groups, startPage.id, sharedSlicersRef.current);
        if (Object.keys(initialSlicerSel).length > 0) {
          setSlicerSelections(initialSlicerSel);
          // URL filters take priority over saved slicer selections so a
          // shared filtered link wins over per-widget defaults.
          setReportFilters((prev) => ({ ...initialSlicerSel, ...prev }));
        }

        if (r.model_id) {
          try {
            const modelRes = await api.get(`/models/${r.model_id}`);
            setModel(modelRes.data.model);
          } catch { /* model might not be accessible */ }
        }
        // A reload after a change in the studio: the working copy's widgets
        // carry no rows of their own (a visual just applied is bare), so the
        // page is queried again — with the model as it now stands, read just
        // above, since a file may have joined it since the last round.
        if (version > 0) setRefreshCounter((n) => n + 1);
      } catch (err) {
        setError(err.response?.data?.error || 'Report not found');
      }
    };
    load();
  }, [id, version]);

  // Slicer filter
  // Slicer search — same contract as Editor.handleSlicerSearch. Lets the
  // viewer (read-only) user search beyond the cap-1000 initial fetch.
  // Results land in `data._searchedValues`; bypassCache stays clean.
  const slicerSearchSeqRef = useRef({});
  const handleSlicerSearch = useCallback(async (widgetId, searchTerm) => {
    const w = widgetsRef.current?.[widgetId];
    if (!w || w.type !== 'filter') return;
    const dim = w.dataBinding?.selectedDimensions?.[0];
    if (!dim || !model?.id) return;
    const term = (searchTerm || '').trim();
    const mySeq = (slicerSearchSeqRef.current[widgetId] || 0) + 1;
    slicerSearchSeqRef.current[widgetId] = mySeq;

    if (!term) {
      setWidgets((prev) => {
        const cur = prev[widgetId];
        if (!cur || !cur.data) return prev;
        if (cur.data._searchedValues === undefined && cur.data._isSearching === undefined) return prev;
        const nextData = { ...cur.data };
        delete nextData._searchedValues;
        delete nextData._isSearching;
        return { ...prev, [widgetId]: { ...cur, data: nextData } };
      });
      return;
    }

    setWidgets((prev) => {
      const cur = prev[widgetId];
      if (!cur) return prev;
      return { ...prev, [widgetId]: { ...cur, data: { ...(cur.data || {}), _isSearching: true } } };
    });

    try {
      const reportExtras = {
        extraDimensions: report?.settings?.extraDimensions || [],
        extraMeasures: report?.settings?.extraMeasures || [],
        dimensionOverrides: report?.settings?.dimensionOverrides || {},
        measureOverrides: report?.settings?.measureOverrides || {},
      };
      // The slicer's own rules restrict the values it offers, searched or not.
      const ownWidgetFilters = Array.isArray(w.dataBinding?.widgetFilters) ? w.dataBinding.widgetFilters : [];
      const res = await api.post(`/models/${model.id}/query`, {
        dimensionNames: [dim],
        measureNames: [],
        limit: SLICER_VALUE_LIMIT,
        filters: {},
        widgetFilters: [...ownWidgetFilters, { field: dim, op: 'contains', value: term, isMeasure: false }],
        distinct: true,
        reportId: id,
        bypassCache: true,
        ...reportExtras,
      });
      if (slicerSearchSeqRef.current[widgetId] !== mySeq) return;
      const rows = res.data?.rows || [];
      const keys = rows.length > 0 ? Object.keys(rows[0]) : [];
      const values = keys.length > 0
        ? [...new Set(rows.map((r) => r[keys[0]]).filter((v) => v != null))]
        : [];
      setWidgets((prev) => {
        const cur = prev[widgetId];
        if (!cur) return prev;
        return { ...prev, [widgetId]: { ...cur, data: { ...(cur.data || {}), _searchedValues: values, _isSearching: false } } };
      });
    } catch {
      if (slicerSearchSeqRef.current[widgetId] !== mySeq) return;
      setWidgets((prev) => {
        const cur = prev[widgetId];
        if (!cur) return prev;
        return { ...prev, [widgetId]: { ...cur, data: { ...(cur.data || {}), _isSearching: false } } };
      });
    }
  }, [model, id, report?.settings]);

  const handleSlicerFilter = useCallback((widgetId, dimensionName, selectedValues) => {
    // A synced slicer picks for its whole group: the pages synced with this
    // one read it when they are entered (pageSwitchHandler).
    const pageId = pagesRef.current[currentPageIdxRef.current]?.id;
    sharedSlicersRef.current = withSelection(sharedSlicersRef.current, syncGroupsRef.current, pageId, dimensionName, selectedValues);
    setSlicerSelections((prev) => {
      const next = { ...prev };
      if (!selectedValues || selectedValues.length === 0) {
        delete next[dimensionName];
      } else {
        next[dimensionName] = selectedValues;
      }
      return next;
    });
    setReportFilters((prev) => {
      const next = { ...prev };
      if (!selectedValues || selectedValues.length === 0) {
        const ch = crossHighlightRef.current;
        if (ch && ch.dim === dimensionName) {
          next[dimensionName] = [ch.value];
        } else {
          delete next[dimensionName];
        }
      } else {
        next[dimensionName] = selectedValues;
      }
      return next;
    });
  }, []);

  // Drill-down helpers
  const isWidgetDrillable = useCallback((w) => {
    if (!w || !DRILLABLE_TYPES.includes(w.type)) return false;
    const dims = w.dataBinding?.selectedDimensions || [];
    return dims.length > 1;
  }, []);
  const isWidgetAtLeaf = useCallback((w) => {
    const dims = w?.dataBinding?.selectedDimensions || [];
    const path = Array.isArray(w?.drillPath) ? w.drillPath : [];
    return path.length >= Math.max(0, dims.length - 1);
  }, []);
  // Drill-scoped refetch (mirrors Editor): only the drilling widget refires
  // on intermediate drill steps. Cross-filter at leaf level still updates
  // reportFilters and propagates to other visuals as before.
  const drillingWidgetIdRef = useRef(null);
  const applyDrillMutation = useCallback((widgetId, mutate) => {
    setWidgets((prev) => {
      const w = prev?.[widgetId];
      if (!w) return prev;
      const nextPath = mutate(Array.isArray(w.drillPath) ? w.drillPath : []);
      return { ...prev, [widgetId]: { ...w, drillPath: nextPath, _loading: true } };
    });
    const prevCH = crossHighlightRef.current;
    if (prevCH && prevCH.widgetId === widgetId) {
      setCrossHighlight(null);
      setReportFilters((p) => {
        const n = { ...p };
        if (slicerSelections[prevCH.dim]) n[prevCH.dim] = slicerSelections[prevCH.dim];
        else delete n[prevCH.dim];
        return n;
      });
    }
    drillingWidgetIdRef.current = widgetId;
    setRefreshCounter((n) => n + 1);
  }, [slicerSelections]);
  const handleDrillDown = useCallback((widgetId, dim, value) => {
    applyDrillMutation(widgetId, (cur) => [...cur, { dim, value }]);
  }, [applyDrillMutation]);
  const handleDrillUp = useCallback((widgetId) => {
    applyDrillMutation(widgetId, (cur) => cur.slice(0, -1));
  }, [applyDrillMutation]);
  const handleDrillReset = useCallback((widgetId) => {
    applyDrillMutation(widgetId, () => []);
  }, [applyDrillMutation]);

  // Cross-filter click
  const handleCrossFilter = useCallback((sourceWidgetId, dimensionName, value) => {
    const w = widgetsRef.current?.[sourceWidgetId];
    if (w && isWidgetDrillable(w) && !isWidgetAtLeaf(w)) {
      handleDrillDown(sourceWidgetId, dimensionName, value);
      return;
    }
    const prev = crossHighlightRef.current;
    const isSame = prev && prev.widgetId === sourceWidgetId && prev.value === value;
    if (isSame) {
      // Le widget source garde ses données au clic comme au déclic : le
      // cross-filter ne s'applique jamais à lui-même, donc il n'y a rien à
      // recharger. Le viewer remettait `null` ici, ce qui le faisait refetcher
      // au déclic — c'est ainsi que l'instabilité de l'ordre des lignes est
      // remontée à l'écran alors que l'éditeur, qui l'exclut, n'a jamais rien
      // montré. Même valeur que dans useWidgetFetch (l'éditeur).
      crossFilterSourceRef.current = sourceWidgetId;
      setCrossHighlight(null);
      setReportFilters((p) => {
        const n = { ...p };
        if (slicerSelections[dimensionName]) {
          n[dimensionName] = slicerSelections[dimensionName];
        } else {
          delete n[dimensionName];
        }
        return n;
      });
    } else {
      crossFilterSourceRef.current = sourceWidgetId;
      setCrossHighlight({ widgetId: sourceWidgetId, dim: dimensionName, value });
      setReportFilters((p) => {
        const n = { ...p };
        if (prev && prev.dim && prev.dim !== dimensionName) {
          if (slicerSelections[prev.dim]) {
            n[prev.dim] = slicerSelections[prev.dim];
          } else {
            delete n[prev.dim];
          }
        }
        n[dimensionName] = [value];
        return n;
      });
    }
  }, [slicerSelections, handleDrillDown, isWidgetDrillable, isWidgetAtLeaf]);

  // Refetch when filters change. Also force a refetch the first time the model becomes
  // available so the viewer receives fresh data — saved widget data reflects the owner's
  // view at save time, but RLS rules require us to re-query as the current user.
  const prevFiltersJson = useRef('{}');
  const skipNextRefetch = useRef(false);
  const prevRefreshCounter = useRef(0);
  const modelInitialFetchDoneRef = useRef(false);
  useEffect(() => {
    if (model && !modelInitialFetchDoneRef.current) {
      modelInitialFetchDoneRef.current = true;
      // Clear the saved (owner-snapshot) widget data immediately so the viewer
      // never sees unfiltered rows during the brief moment before the RLS-aware
      // refetch resolves. The widgets will render their loading state instead.
      // Object-only widget types (text / image / shape) never refetch, so
      // marking them loading would strand them on the spinner forever — the
      // fetch loop's `toFetch` filter (below) excludes them, so the
      // _loading=true flag we'd set here is never cleared. Leave them
      // untouched.
      const NON_DATA_TYPES = new Set(['text', 'image', 'shape']);
      setWidgets((prev) => {
        const next = {};
        for (const [wId, w] of Object.entries(prev || {})) {
          if (!w || NON_DATA_TYPES.has(w.type)) {
            next[wId] = w;
          } else {
            next[wId] = { ...w, data: undefined, _loading: true };
          }
        }
        return next;
      });
      setRefreshCounter((n) => n + 1);
    }
  }, [model]);
  useEffect(() => {
    // An explicit request (a page's first visit, a reload) always fetches.
    const refreshRequested = refreshCounter !== prevRefreshCounter.current;
    if (skipNextRefetch.current) {
      skipNextRefetch.current = false;
      if (!refreshRequested) {
        prevFiltersJson.current = JSON.stringify(reportFilters || {});
        return;
      }
    }
    const json = JSON.stringify(reportFilters || {});
    const sourceId = crossFilterSourceRef.current;
    prevRefreshCounter.current = refreshCounter;
    // Skip only if NOTHING changed: filters identical AND no fresh cross-filter click AND no refresh request
    if (json === prevFiltersJson.current && sourceId === null && !refreshRequested) return;
    prevFiltersJson.current = json;
    if (!model) { setRefreshing(false); return; }

    crossFilterSourceRef.current = null;
    // Drill scope: an intermediate drill click only refetches its widget;
    // siblings stay on their previous data. (Cross-filter at leaf is handled
    // separately via reportFilters.)
    const drillingId = drillingWidgetIdRef.current;
    drillingWidgetIdRef.current = null;

    // Use current page widgets — prefer the live `widgets` state (contains fresh drill mutations)
    const currentWidgets = widgets && Object.keys(widgets).length > 0 ? widgets : (pages[currentPageIdx]?.widgets || {});

    // Collect widgets to fetch, then mark them all as loading in one batch.
    // Filter widgets are now included so their distinct value list is also RLS-filtered
    // (previously they reused the owner's saved values, which leaked unauthorized rows).
    const toFetch = Object.entries(currentWidgets).filter(([wId, w]) => {
      if (!w) return false;
      if (drillingId && wId !== drillingId) return false;
      if (!refreshRequested && wId === sourceId) return false;
      return queriesData(w);
    });
    if (toFetch.length > 0) {
      setWidgets((prev) => {
        const next = { ...prev };
        toFetch.forEach(([wId]) => { if (next[wId]) next[wId] = { ...next[wId], _loading: true }; });
        return next;
      });
    }

    toFetch.forEach(([wId, w]) => {
      // Build the query bodies + per-widget metadata. Viewer differs from
      // Editor in a few places (bypassCache driven by report.live_mode
      // instead of a manual-refresh flag; filter widgets fetch a distinct
      // list rather than being excluded upstream; no queryId/abort plumbing
      // because Viewer has no Cancel control); these are passed as options.
      const { meta, bodies } = buildWidgetQueryPayload(w, wId, {
        effectiveModel,
        reportFilters,
        currentWidgets,
        crossHighlight: crossHighlightRef.current,
        reportId: id,
        reportLevelFilters: prepareGlobalRulesForWidget(report?.settings?.reportFilters, wId),
        reportExtras: {
          extraDimensions: report?.settings?.extraDimensions || [],
          extraMeasures: report?.settings?.extraMeasures || [],
          dimensionOverrides: report?.settings?.dimensionOverrides || {},
          measureOverrides: report?.settings?.measureOverrides || {},
        },
        bypassCache: !!(report?.live_mode),
        filterWidgetMode: 'distinct',
        dedupMeasures: false,
      });

      const seq = (fetchSeqRef.current[wId] || 0) + 1;
      fetchSeqRef.current[wId] = seq;
      const mainPromise = bodies.main
        ? api.post(`/models/${model.id}/query`, bodies.main)
        : Promise.resolve({ data: { rows: [] } });
      const colorPromise = bodies.color
        ? api.post(`/models/${model.id}/query`, bodies.color).catch(() => null)
        : Promise.resolve(null);
      const totalPromise = bodies.total
        ? api.post(`/models/${model.id}/query`, bodies.total).catch(() => null)
        : Promise.resolve(null);
      const n1Promise = bodies.n1
        ? api.post(`/models/${model.id}/query`, bodies.n1).catch(() => null)
        : Promise.resolve(null);
      const comboLinePromise = bodies.comboLine
        ? api.post(`/models/${model.id}/query`, bodies.comboLine).catch(() => null)
        : Promise.resolve(null);
      const periodPromise = bodies.period
        ? Promise.all(bodies.period.map((b) => api.post(`/models/${model.id}/query`, b).catch(() => null)))
        : Promise.resolve(null);

      Promise.all([mainPromise, colorPromise, totalPromise, n1Promise, comboLinePromise, periodPromise]).then(([res, colorRes, totalRes, n1Res, comboLineRes, periodRes]) => {
        if (fetchSeqRef.current[wId] !== seq) return; // a newer round owns this widget
        const rows = res.data?.rows;
        // Per the bug investigation, the Viewer keeps `[...dims]` for the
        // row dim list so a dim pinned to both row + column zones still
        // appears in `_rowDims` (the alternative drops the dim from the
        // rows axis, which the user reported as broken UX). Editor uses
        // `true`; if the divergence proves problematic it'll be unified
        // alongside the next phase of the data-builder extraction.
        const data = buildWidgetData({
          widget: w, rows, meta, effectiveModel,
          colorRes, totalRes, n1Res, comboLineRes, periodRes,
          totalComponents: res.data?.totalComponents || null,
          pivotFilterRowDims: false,
        });
        setWidgets((prev) => ({ ...prev, [wId]: { ...prev[wId], _loading: false, data } }));
      }).catch((err) => {
        if (fetchSeqRef.current[wId] !== seq) return;
        setWidgets((prev) => ({ ...prev, [wId]: { ...prev[wId], _loading: false, data: errorData(prev[wId], err) } }));
      });
    });
  }, [reportFilters, refreshCounter, report?.live_mode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Print mode — fire one explicit refresh ~1s after the report loads, on top
  // of the initial automatic fetch. The server-side renderer's networkidle0
  // covers both rounds, so the captured PDF reflects truly fresh data even
  // when there's a cache layer (Cube.js, model-level pre-aggregations) that
  // could have served stale results to the initial mount.
  useEffect(() => {
    if (!printMode || !report) return;
    const t = setTimeout(() => setRefreshCounter((n) => n + 1), 1000);
    return () => clearTimeout(t);
  }, [printMode, report?.id]);

  // Reset refreshing after re-render (simple approach — fetch is async, but UI feedback is fine)
  useEffect(() => {
    if (refreshing) {
      const t = setTimeout(() => setRefreshing(false), 800);
      return () => clearTimeout(t);
    }
  }, [refreshing, refreshCounter]);

  const handleRefresh = useCallback(() => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshCounter((n) => n + 1);
  }, [refreshing]);

  // A finger needs more than the 26px the desktop toolbar gives its icons.
  const toolBtn = narrowViewport ? { ...toolBtnSmall, minWidth: 36, minHeight: 36, justifyContent: 'center' } : toolBtnSmall;
  const canFullscreen = typeof document !== 'undefined' && !!document.fullscreenEnabled && !!document.documentElement.requestFullscreen;

  // Fullscreen toggle
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen();
      setIsFullscreen(true);
    } else {
      document.exitFullscreen();
      setIsFullscreen(false);
    }
  };

  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);


  if (error) {
    return <div style={_hs0}>{error}</div>;
  }
  if (!report) {
    return <div style={_hs1}>Loading...</div>;
  }
  const stackMode = narrowViewport && !printMode && (report.settings?.smallScreens || 'stack') === 'stack';

  const navPosition = report?.settings?.pageNav?.position || 'left';
  return (
    <div style={{
      // Print mode strips the surrounding viewport so Puppeteer's
      // page.pdf captures the canvas only. Otherwise: standard fullscreen.
      height: printMode ? 'auto' : 'var(--app-h)',
      display: 'flex',
      flexDirection: 'column',
      backgroundColor: printMode ? 'transparent' : 'var(--bg-app)',
    }}>
      {/* Viewer toolbar — compact. Hidden in embed mode: the hosting page
          brings its own chrome, and refresh/export/fullscreen are viewer
          tools, not embed audience tools. */}
      {!IS_EMBED && !embedded && (
      <header className="no-print" style={_hs2}>
        <img src="/favicon.png" alt="Open Report" style={_hs3} />
        <span style={_hs4}>{report.title}</span>
        <div style={_hs5}>
          <button onClick={handleRefresh} disabled={refreshing} style={{ ...toolBtn, opacity: refreshing ? 0.5 : 1, cursor: refreshing ? 'not-allowed' : 'pointer' }} title="Refresh all widgets">
            <TbRefresh size={14} style={{ animation: refreshing ? 'spin 0.8s linear infinite' : undefined }} />
          </button>
          <BookmarkMenu
            reportId={report?.id}
            getState={() => ({
              pageIdx: currentPageIdx,
              reportFilters: reportFiltersRef.current,
              slicerSelections,
            })}
            onApply={applyBookmark}
            buttonStyle={toolBtn}
          />
          <ExportMenu
            report={report}
            widgets={widgets}
            canvasRef={canvasRef}
            pages={pages}
            currentPageIdx={currentPageIdx}
            onSwitchPage={pageSwitchHandler}
            buttonStyle={toolBtn}
          />
          {/* iPhone Safari has no fullscreen for a page: the button threw there. */}
          {canFullscreen && (
          <button onClick={toggleFullscreen} style={toolBtn} title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}>
            {isFullscreen ? <TbMinimize size={14} /> : <TbMaximize size={14} />}
          </button>
          )}
          {report.can_edit && (
            <Link to={`/edit/${report.id}`} style={toolBtn} title="Edit this report" aria-label="Edit this report">
              <TbPencil size={14} />
            </Link>
          )}
        </div>
      </header>
      )}

      {/* Report area — canvas + pages column live inside the report theme wrapper so the column inherits the report's theme. */}
      <div
        data-theme={report?.settings?.theme?.key || 'light'}
        style={{
          display: 'flex', flex: 1, minHeight: 0,
          // The page menu where the report puts it: a bar on top (and always on
          // a small screen), else a column on the left or the right.
          flexDirection: stackMode || navPosition === 'top' ? 'column' : navPosition === 'right' ? 'row-reverse' : 'row',
          ...(report?.settings?.theme?.vars || getThemeVars('light')),
        }}
      >
        {(pages.length > 1 || report?.settings?.pageNav?.title || report?.settings?.pageNav?.logo) && (
          // A bar stretches across, a column down: the wrapper lays its menu out the same way.
          <div ref={navWrapRef} style={{ display: 'flex', flexDirection: stackMode || navPosition === 'top' ? 'column' : 'row', flexShrink: 0 }}>
          {stackMode || navPosition === 'top' ? (
            <PagesTabs
              pages={pages}
              currentPageIdx={currentPageIdx}
              onSwitch={pageSwitchHandler}
              config={report?.settings?.pageNav}
            />
          ) : (
            <PagesColumn
              editMode={false}
              pages={pages}
              currentPageIdx={currentPageIdx}
              onSwitch={pageSwitchHandler}
              config={report?.settings?.pageNav}
            />
          )}
          </div>
        )}
        <ReportCanvas
          layout={pages[currentPageIdx]?.layout || report.layout}
          widgets={widgets}
          readOnly={!editing}
          selectedWidget={editing ? selectedWidget : undefined}
          onSelectWidget={editing ? setSelectedWidget : undefined}
          onLayoutChange={editing ? (updater) => patchLayout(updater, true) : undefined}
          onLayoutChangeLive={editing ? (updater) => patchLayout(updater, false) : undefined}
          settings={report.settings}
          reportFilters={slicerSelections}
          onSlicerFilter={handleSlicerFilter}
          onSlicerSearch={handleSlicerSearch}
          onCrossFilter={handleCrossFilter}
          onDrillUp={handleDrillUp}
          onDrillReset={handleDrillReset}
          crossHighlight={crossHighlight}
          reportRef={canvasRef}
          printMode={printMode}
        />
      </div>

      {/* Print styles — also kicks in for the server-side renderer because
          Puppeteer's page.pdf() simulates print media by default. */}
      <style>{`
        @media print {
          .no-print { display: none !important; }
          html, body, #root { margin: 0 !important; padding: 0 !important; background: transparent !important; }
        }
      `}</style>
    </div>
  );
}

const toolBtnSmall = {
  padding: '4px 6px', border: '1px solid var(--border-default)', borderRadius: 4,
  background: 'var(--bg-panel)', cursor: 'pointer', display: 'flex', alignItems: 'center',
  color: 'var(--text-muted)', fontSize: 12,
};

