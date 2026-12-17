import { useState, useRef, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { WIDGET_TYPES, BAR_SUB_TYPES, LINE_SUB_TYPES, COMBO_SUB_TYPES, TABLE_SUB_TYPES, GAUGE_SUB_TYPES, OBJECT_SUB_TYPES } from '../Widgets';

// Widget types whose flyout just adds the base type with the chosen sub-type.
const SUB_TYPE_MENUS = { bar: BAR_SUB_TYPES, line: LINE_SUB_TYPES, combo: COMBO_SUB_TYPES, gauge: GAUGE_SUB_TYPES };
import { TbEye, TbHelp, TbArrowLeft, TbSettings, TbShape, TbRefresh, TbArrowBackUp, TbArrowForwardUp, TbPuzzle, TbUpload, TbDownload, TbHandClick, TbFilter, TbToggleLeft, TbToggleRightFilled, TbPlus, TbX, TbDotsVertical } from 'react-icons/tb';
import RobotHead from '../RobotHead';
import { useIsCompact } from '../../hooks/useMediaQuery';
import { ICON_SIZE } from '../actionIcons';
import ConfirmDeleteButton from '../ConfirmDeleteButton/ConfirmDeleteButton';
import { useCustomVisuals } from '../../hooks/useCustomVisuals';
import { useDemo } from '../../utils/demo';
import { toast } from '../Toast/toast';

const _hs0 = {
      position: 'absolute', top: 'calc(100% + 6px)', left: '50%',
      transform: 'translateX(-50%)', zIndex: 60,
      pointerEvents: 'none',
      background: 'var(--text-primary)', color: 'var(--bg-panel)', fontSize: 11,
      padding: '4px 8px', borderRadius: 4, whiteSpace: 'nowrap',
      animation: 'tooltipIn 120ms ease-out',
      boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
    };
const _hs1 = {
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '10px 20px',
        flexWrap: 'wrap',
        backgroundColor: 'var(--bg-panel)',
        borderBottom: '1px solid var(--border-default)',
        flexShrink: 0,
      };
const _hs2 = { position: 'relative' };
const _hs3 = { position: 'relative' };
const _hs4 = { width: 1, height: 20, background: 'var(--border-default)' };
const _hs5 = { position: 'relative' };
// Around the title: room the title leaves once it is whole (grow almost nil).
const _hs6 = { flex: '0.001 1 0', minWidth: 0 };
// The title gives way first so the toolbar stays on one row (asked by
// Jonathan: Save went to a second row); a title too long for its room ends in
// "…", whole on hover and while it is edited.
const _hs7 = {
          fontSize: 14, fontWeight: 600, border: '1px solid transparent', outline: 'none',
          background: 'transparent', color: 'var(--text-primary)', flex: '1 1 0', minWidth: 60, maxWidth: 320,
          textOverflow: 'ellipsis', whiteSpace: 'nowrap', overflow: 'hidden',
          padding: '4px 8px', borderRadius: 6, textAlign: 'center',
          transition: 'background 0.12s, border-color 0.12s',
        };
// Shares the first row with the back and undo groups instead of claiming one.
const _hs7Compact = { ..._hs7, flex: 1, minWidth: 0, maxWidth: 'none', textAlign: 'left' };
const _hs8 = { flex: '0.001 1 0', minWidth: 0 };
const _hs9 = {
        display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 2,
        // Rows of the palette need a little air once they stack.
        rowGap: 4,
        padding: '3px 6px', background: 'var(--bg-subtle)',
        border: '1px solid var(--border-default)', borderRadius: 10,
      };
const _hs10 = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 2 };
const hiddenStyle = { display: 'none' };
const paletteToggleStyle = (open) => ({
  display: 'inline-flex', alignItems: 'center', gap: 6,
  height: 38, width: 38, justifyContent: 'center', borderRadius: 10, cursor: 'pointer',
  fontSize: 13, fontWeight: 600,
  background: open ? 'var(--accent-primary-soft)' : 'var(--bg-subtle)',
  border: '1px solid ' + (open ? 'var(--accent-primary-border)' : 'var(--border-default)'),
  color: open ? 'var(--accent-primary-text)' : 'var(--text-secondary)',
});
const _hs11 = { width: 1, height: 22, background: 'var(--border-default)', margin: '0 4px' };
const _hs12 = { position: 'relative' };
const _hs13 = { fontSize: 7, color: 'var(--text-disabled)', marginLeft: 2 };
const _hs14 = {
                        position: 'absolute', top: -2, right: -2,
                        minWidth: 14, height: 14, padding: '0 3px',
                        borderRadius: '50%', background: 'var(--accent-primary)', color: '#fff',
                        fontSize: 9, fontWeight: 700,
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        boxSizing: 'border-box',
                      };
const _hs15 = { marginRight: 6, flexShrink: 0 };
const _hs16 = { marginRight: 6, flexShrink: 0 };
const _hs17 = { marginRight: 6, flexShrink: 0 };
const _hs18 = { marginRight: 6, color: 'var(--text-disabled)', flexShrink: 0 };
const _hs19 = {
                            marginLeft: 6, minWidth: 16, height: 16, padding: '0 4px',
                            borderRadius: '50%', background: 'var(--accent-primary)', color: '#fff',
                            fontSize: 9, fontWeight: 700,
                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                            boxSizing: 'border-box',
                          };
const _hs20 = { width: 1, height: 22, background: 'var(--border-default)', margin: '0 4px' };
const _hs21 = { position: 'relative' };
const _hs22 = { fontSize: 7, color: 'var(--text-disabled)', marginLeft: 2 };
const _hs23 = { marginRight: 6, flexShrink: 0 };
const _hs24 = { width: 1, height: 22, background: 'var(--border-default)', margin: '0 4px' };
const _hs25 = { position: 'relative' };
const _hs26 = { fontSize: 7, color: 'var(--text-disabled)', marginLeft: 2 };
const _hs27 = { padding: '12px 14px', fontSize: 11, color: 'var(--state-danger)', background: 'rgba(220,38,38,0.06)' };
const _hs28 = { padding: '12px 14px', fontSize: 12, color: 'var(--text-disabled)', fontStyle: 'italic' };
const _hs29 = { padding: '12px 14px', fontSize: 12, color: 'var(--text-disabled)' };
const _hs30 = { display: 'flex', alignItems: 'center', borderBottom: '1px solid var(--border-default)' };
const _hs31 = { width: 16, height: 16, marginRight: 8, flexShrink: 0, objectFit: 'contain' };
const _hs32 = { marginRight: 8, flexShrink: 0 };
const _hs33 = { flex: 1, minWidth: 0, overflow: 'hidden' };
const _hs34 = { fontWeight: 500, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const _hs35 = { fontSize: 10, color: 'var(--text-disabled)' };
const _hs36 = { background: 'transparent', border: 'none', cursor: 'pointer', padding: '8px 10px', color: 'var(--text-disabled)' };
const _hs37 = { marginRight: 8 };
const _hs38 = { marginRight: 8 };
const _hs39 = { display: 'none' };
const _hs40 = { position: 'relative', display: 'flex', alignItems: 'center' };
const _hs41 = { position: 'relative' };
const _hs42 = { fontSize: 7, color: 'var(--text-disabled)', marginLeft: 2 };
const _hs43 = { marginRight: 6, flexShrink: 0 };
const _hs44 = { marginRight: 6, flexShrink: 0 };
const _hs45 = { position: 'absolute', left: 4, right: 4, bottom: -7, width: 'auto' };
const _hs46 = { width: 1, height: 20, background: 'var(--border-default)' };
const _hs47 = { position: 'relative' };
const _hs48 = { width: 1, height: 20, background: 'var(--border-default)' };
const _hs49 = { position: 'relative' };
const _hs50 = { width: 1, height: 20, background: 'var(--border-default)' };
const _hs51 = { position: 'relative' };
const _hs52 = { position: 'relative' };
const _hs53 = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.35)', zIndex: 1000 };
const _hs54 = {
            position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
            background: 'var(--bg-panel)', borderRadius: 10, padding: 20, minWidth: 380, maxWidth: 440,
            boxShadow: '0 10px 30px rgba(15,23,42,0.25)', zIndex: 1001,
          };
const _hs55 = { fontSize: 15, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 };
const _hs56 = { fontSize: 13, color: 'var(--text-secondary)', marginBottom: 16, lineHeight: 1.5 };
const _hs57 = { display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' };
const _hs58 = { padding: '6px 14px', fontSize: 13, background: 'var(--bg-subtle)', border: '1px solid var(--border-default)', borderRadius: 8, color: 'var(--text-secondary)', cursor: 'pointer' };
const _hs59 = { padding: '6px 14px', fontSize: 13, background: 'var(--bg-panel)', border: '1px solid var(--border-default)', borderRadius: 8, color: 'var(--text-secondary)', cursor: 'pointer' };
const _hs60 = {
                  padding: '6px 14px', fontSize: 13, fontWeight: 600,
                  background: 'var(--accent-primary)', border: 'none', borderRadius: 8, color: '#fff', cursor: 'pointer',
                  boxShadow: '0 1px 3px rgba(124,58,237,0.2)',
                };
const _hs61 = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.35)', zIndex: 1000 };
const _hs62 = {
            position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
            background: 'var(--bg-panel)', borderRadius: 10, padding: 20, minWidth: 320, maxWidth: 420,
            boxShadow: '0 10px 30px rgba(15,23,42,0.25)', zIndex: 1001,
          };
const _hs63 = { fontSize: 15, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 16 };
const _hs64 = { display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' };
const _hs65 = { padding: '6px 14px', fontSize: 13, background: 'var(--bg-subtle)', border: '1px solid var(--border-default)', borderRadius: 8, color: 'var(--text-secondary)', cursor: 'pointer' };
const _hs66 = {
                  padding: '6px 14px', fontSize: 13, fontWeight: 600,
                  background: 'var(--accent-primary)', border: 'none', borderRadius: 8, color: '#fff', cursor: 'pointer',
                  boxShadow: '0 1px 3px rgba(124,58,237,0.2)',
                };

// Ordered groups for the widget toolbar
const WIDGET_GROUPS = [
  { name: 'charts', types: ['bar', 'line', 'combo', 'pie', 'treemap', 'waterfall', 'scatter', 'heatmap', 'map'] },
  { name: 'data', types: ['table', 'scorecard', 'gauge'] },
  { name: 'interactive', types: ['filter'] },
];

// Custom tooltip: shows 400ms after hover, below the anchor.
function WidgetTooltip({ text, show }) {
  if (!show) return null;
  return (
    <div style={_hs0}>{text}</div>
  );
}

// A menu entry that is what the selected visual is: marked like its button.
const currentItem = (on) => (on ? { background: 'var(--accent-primary-soft)', fontWeight: 600 } : null);

// The palette button a visual was made from, as Power BI shows it: selecting a
// visual lights its button up (and its variant in the button's menu).
// Objects (text, image, shapes) share one button, custom visuals another.
const OBJECT_TYPES = new Set(['text', 'image', 'shape']);
function paletteKeyOf(visual) {
  if (!visual) return null;
  if (visual.type === 'pivotTable') return 'table';
  if (OBJECT_TYPES.has(visual.type)) return 'objects';
  if (visual.type === 'customVisual') return 'customVisuals';
  return visual.type;
}

export default function Toolbar({ reportTitle, onTitleChange, onAddWidget, onSave, saving, onUndo, onRedo, canUndo, canRedo, onOpenSettings, reportId, onRefresh, refreshing, onRebuildCache, cacheWarming = false, cacheWarmPct = 0, isReportDirty, exportMenu, workspaceId, editInteractions, onToggleEditInteractions, canEditInteractions, onOpenReportFilters, reportFilterCount = 0, reportFilterBarVisible = false, aiEnabled = false, aiOpen = false, onToggleAi, visualsNonce = 0, onShowTour, selectedVisual }) {
  const navigate = useNavigate();
  const demo = useDemo();
  // Opened from the studio, Back returns to it, the report and its conversation there.
  const backTo = useLocation().state?.back;
  // Wrapped, this toolbar was taking 233px of an 844px screen — more than a
  // quarter of the phone, most of it the widget palette you need once per
  // widget. Compact folds the palette away and drops the spacer that was
  // pushing the title onto a row of its own.
  const compact = useIsCompact();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // On a phone the open palette takes a third of what the canvas has left:
  // once a visual is placed it folds away, the new visual and its settings
  // being what the user wants to see next.
  const addWidget = (...args) => {
    onAddWidget(...args);
    if (compact) setPaletteOpen(false);
  };
  const [openMenu, setOpenMenu] = useState(null); // 'bar' | 'line' | 'refresh' | null
  const currentKey = paletteKeyOf(selectedVisual);
  const isCurrentObject = (st) => currentKey === 'objects' && st.type === selectedVisual.type
    && (st.type !== 'shape' || st.config.shape === (selectedVisual.shape || 'square'));
  const [hoverKey, setHoverKey] = useState(null);
  const hoverTimerRef = useRef(null);
  const [previewPrompt, setPreviewPrompt] = useState(false);
  const [rebuildPrompt, setRebuildPrompt] = useState(false);
  const fileInputRef = useRef(null);
  const customVisualsApi = useCustomVisuals(workspaceId);
  // The library can grow from outside this toolbar: the assistant adds the
  // visuals it writes. The editor bumps the nonce; the list follows.
  const refreshVisuals = customVisualsApi.refresh;
  // The visuals OpenReport ships, offered to an admin below the library
  // once the flyout opens; one already installed is not offered again.
  const [builtins, setBuiltins] = useState([]);
  useEffect(() => {
    if (openMenu !== 'customVisuals' || !customVisualsApi.canManage) return;
    let cancelled = false;
    fetch('/api/workspaces/builtin-visuals', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : { visuals: [] }))
      .then((j) => { if (!cancelled) setBuiltins(j.visuals || []); })
      .catch(() => { /* no catalogue: nothing to offer */ });
    return () => { cancelled = true; };
  }, [openMenu, customVisualsApi.canManage]);
  const installBuiltin = async (id) => {
    if (!workspaceId) return;
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/visuals/builtin/${id}`, { method: 'POST', credentials: 'include' });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `Install failed (${res.status})`);
      }
      const j = await res.json();
      toast(`Installed ${j.visual.name} v${j.visual.version}`, 'success');
      customVisualsApi.refresh();
      handleAddCustomVisual({ ...j.visual, bundleUrl: `/api/workspaces/${workspaceId}/visuals/${j.visual.id}/bundle.js` }, true);
    } catch (err) {
      toast(String(err.message || err));
    }
  };
  useEffect(() => {
    if (visualsNonce) refreshVisuals();
  }, [visualsNonce, refreshVisuals]);

  const openPreview = () => {
    window.open(`/view/${reportId}`, '_blank');
  };
  const handlePreviewClick = () => {
    if (isReportDirty?.()) setPreviewPrompt(true);
    else openPreview();
  };

  const handleAddWithSubType = (type, subType) => {
    addWidget(type, subType);
    setOpenMenu(null);
  };

  const handleAddCustomVisual = (visual, forceNew = false) => {
    addWidget('customVisual', null, {
      visualId: visual.id,
      visualName: visual.name,
      bundleUrl: visual.bundleUrl,
      manifest: visual.manifest,
    }, undefined, forceNew);
    setOpenMenu(null);
  };

  // Outcome goes through the app toast, not the flyout: the flyout closes as
  // soon as the pointer leaves it (the OS file picker moves it), so a message
  // rendered inside would never be seen. The installed visual goes straight
  // onto the canvas, as its own widget, so the import has a visible result.
  const handleUploadVisual = async (file) => {
    if (!file || !workspaceId) return;
    const fd = new FormData();
    fd.append('package', file);
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/visuals`, {
        method: 'POST', credentials: 'include', body: fd,
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `Upload failed (${res.status})`);
      }
      const j = await res.json();
      toast(`Installed ${j.visual.name} v${j.visual.version}`, 'success');
      customVisualsApi.refresh();
      handleAddCustomVisual({
        ...j.visual,
        bundleUrl: `/api/workspaces/${workspaceId}/visuals/${j.visual.id}/bundle.js`,
      }, true);
    } catch (err) {
      toast(String(err.message || err));
    }
  };

  const handleDeleteVisual = async (visualId) => {
    if (!workspaceId) return;
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/visuals/${visualId}`, {
        method: 'DELETE', credentials: 'include',
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `Delete failed (${res.status})`);
      }
      customVisualsApi.refresh();
    } catch (err) {
      toast(String(err.message || err));
    }
  };

  const scheduleHover = (key) => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => setHoverKey(key), 400);
  };
  const clearHover = () => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    setHoverKey(null);
  };
  useEffect(() => () => { if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current); }, []);

  // Build a flat list of widget buttons grouped, with group metadata preserved
  const groupedWidgets = WIDGET_GROUPS.map((g) => ({
    name: g.name,
    items: g.types
      .map((t) => WIDGET_TYPES[t] ? [t, WIDGET_TYPES[t]] : null)
      .filter(Boolean)
      .filter(([, meta]) => !meta.hidden),
  })).filter((g) => g.items.length > 0);

  const palette = (
      <div style={compact && !paletteOpen ? hiddenStyle : _hs9} data-tour="palette">
        {groupedWidgets.map((group, gi) => (
          <div key={group.name} style={_hs10}>
            {gi > 0 && <div style={_hs11} />}
            {group.items.map(([type, { label, icon: Icon, hasSubTypes }]) => {
              const iconColor = type === 'filter' ? 'var(--accent-cyan)' : 'var(--accent-primary)';
              const current = currentKey === type;
              // The variant the selected visual is, so its menu entry is marked too
              // (a widget with no sub-type is drawn as the first, the widget's default).
              const currentVariant = current ? (selectedVisual.subType || SUB_TYPE_MENUS[type]?.[0].value || selectedVisual.type) : null;
              return (
                <div key={type} style={_hs12}
                  onMouseEnter={() => { if (hasSubTypes) setOpenMenu(type); }}
                  onMouseLeave={() => { if (hasSubTypes) setOpenMenu(null); }}
                >
                  <button
                    aria-label={`Add ${label}`}
                    aria-pressed={current}
                    onClick={() => { if (!hasSubTypes) addWidget(type); }}
                    style={widgetBtnStyle(openMenu === type, iconColor, current)}
                    onMouseEnter={(e) => {
                      scheduleHover(type);
                      if (openMenu !== type && !current) {
                        e.currentTarget.style.background = 'var(--bg-panel)';
                        e.currentTarget.style.boxShadow = 'var(--shadow-md)';
                        e.currentTarget.style.transform = 'translateY(-1px)';
                      }
                    }}
                    onMouseLeave={(e) => {
                      clearHover();
                      if (openMenu !== type && !current) {
                        e.currentTarget.style.background = 'transparent';
                        e.currentTarget.style.boxShadow = 'none';
                        e.currentTarget.style.transform = 'translateY(0)';
                      }
                    }}
                  >
                    <Icon size={18} color={iconColor} />
                    {hasSubTypes && <span style={_hs13}>▼</span>}
                    {type === 'filter' && reportFilterCount > 0 && (
                      <span style={_hs14}>{reportFilterCount}</span>
                    )}
                  </button>
                  <WidgetTooltip text={`Add ${label}`} show={hoverKey === type} />

                  {/* Sub-type dropdowns */}
                  {openMenu === type && SUB_TYPE_MENUS[type] && (
                    <div style={dropdownStyle}><div style={dropdownInner}>
                      {SUB_TYPE_MENUS[type].map((st) => {
                        const StIcon = st.icon;
                        return (
                          <button key={st.value} onClick={() => handleAddWithSubType(type, st.value)}
                            style={{ ...dropdownItem, ...currentItem(currentVariant === st.value) }}
                            onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'}
                            onMouseLeave={(e) => { e.currentTarget.style.background = currentVariant === st.value ? 'var(--accent-primary-soft)' : 'var(--bg-panel)'; }}>
                            <StIcon size={14} color={iconColor} style={_hs15} />{st.label}
                          </button>
                        );
                      })}
                    </div></div>
                  )}
                  {openMenu === type && type === 'table' && (
                    <div style={dropdownStyle}><div style={dropdownInner}>
                      {TABLE_SUB_TYPES.map((st) => {
                        const StIcon = st.icon;
                        return (
                          <button key={st.value} onClick={() => { addWidget(st.value); setOpenMenu(null); }}
                            style={{ ...dropdownItem, ...currentItem(currentVariant === st.value) }}
                            onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'}
                            onMouseLeave={(e) => { e.currentTarget.style.background = currentVariant === st.value ? 'var(--accent-primary-soft)' : 'var(--bg-panel)'; }}>
                            <StIcon size={14} color={iconColor} style={_hs16} />{st.label}
                          </button>
                        );
                      })}
                    </div></div>
                  )}
                  {openMenu === type && type === 'filter' && (
                    <div style={dropdownStyle}><div style={dropdownInner}>
                      <button onClick={() => { addWidget('filter'); setOpenMenu(null); }} style={{ ...dropdownItem, ...currentItem(current) }}
                        onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'}
                        onMouseLeave={(e) => { e.currentTarget.style.background = current ? 'var(--accent-primary-soft)' : 'var(--bg-panel)'; }}>
                        <TbFilter size={14} color={iconColor} style={_hs17} />Visual Filter
                      </button>
                      <button onClick={() => { onOpenReportFilters?.(); setOpenMenu(null); }} style={dropdownItem}
                        onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'}
                        onMouseLeave={(e) => e.currentTarget.style.background = 'var(--bg-panel)'}>
                        {reportFilterBarVisible
                          ? <TbToggleRightFilled size={16} style={{ marginRight: 6, color: iconColor, flexShrink: 0 }} />
                          : <TbToggleLeft size={16} style={_hs18} />}
                        <span>Global filter</span>
                        {reportFilterCount > 0 && (
                          <span style={_hs19}>
                            {reportFilterCount}
                          </span>
                        )}
                      </button>
                    </div></div>
                  )}
                </div>
              );
            })}
          </div>
        ))}

        {/* Objects group */}
        <div style={_hs20} />
        <div style={_hs21}
          onMouseEnter={() => setOpenMenu('objects')}
          onMouseLeave={() => setOpenMenu(null)}
        >
          <button
            aria-label="Shapes"
            title="Shapes"
            aria-pressed={currentKey === 'objects'}
            style={widgetBtnStyle(openMenu === 'objects', currentKey === 'objects' ? 'var(--accent-primary)' : 'var(--text-muted)', currentKey === 'objects')}
            onMouseEnter={(e) => {
              scheduleHover('objects');
              if (openMenu !== 'objects' && currentKey !== 'objects') {
                e.currentTarget.style.background = 'var(--bg-panel)';
                e.currentTarget.style.boxShadow = 'var(--shadow-md)';
                e.currentTarget.style.transform = 'translateY(-1px)';
              }
            }}
            onMouseLeave={(e) => {
              clearHover();
              if (openMenu !== 'objects' && currentKey !== 'objects') {
                e.currentTarget.style.background = 'transparent';
                e.currentTarget.style.boxShadow = 'none';
                e.currentTarget.style.transform = 'translateY(0)';
              }
            }}
          >
            <TbShape size={18} color="var(--text-muted)" />
            <span style={_hs22}>▼</span>
          </button>
          <WidgetTooltip text="Add object" show={hoverKey === 'objects'} />
          {openMenu === 'objects' && (
            <div style={dropdownStyle}><div style={dropdownInner}>
              {OBJECT_SUB_TYPES.map((st) => {
                const StIcon = st.icon;
                return (
                  <button key={st.value} onClick={() => { addWidget(st.type, null, st.config, st.size); setOpenMenu(null); }}
                    style={{ ...dropdownItem, ...currentItem(isCurrentObject(st)) }}
                    onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'}
                    onMouseLeave={(e) => { e.currentTarget.style.background = isCurrentObject(st) ? 'var(--accent-primary-soft)' : 'var(--bg-panel)'; }}>
                    <StIcon size={14} color="var(--text-muted)" style={_hs23} />{st.label}
                  </button>
                );
              })}
            </div></div>
          )}
        </div>

        {/* Custom visuals — workspace-uploaded plugins. Hidden when no workspace. */}
        {workspaceId && (
          <>
            <div style={_hs24} />
            <div style={_hs25}
              onMouseEnter={() => setOpenMenu('customVisuals')}
              onMouseLeave={() => setOpenMenu(null)}
            >
              <button
            aria-label="Custom visuals"
            title="Custom visuals"
                aria-pressed={currentKey === 'customVisuals'}
                style={widgetBtnStyle(openMenu === 'customVisuals', 'var(--accent-primary)', currentKey === 'customVisuals')}
                onMouseEnter={(e) => {
                  scheduleHover('customVisuals');
                  if (openMenu !== 'customVisuals' && currentKey !== 'customVisuals') {
                    e.currentTarget.style.background = 'var(--bg-panel)';
                    e.currentTarget.style.boxShadow = 'var(--shadow-md)';
                    e.currentTarget.style.transform = 'translateY(-1px)';
                  }
                }}
                onMouseLeave={(e) => {
                  clearHover();
                  if (openMenu !== 'customVisuals' && currentKey !== 'customVisuals') {
                    e.currentTarget.style.background = 'transparent';
                    e.currentTarget.style.boxShadow = 'none';
                    e.currentTarget.style.transform = 'translateY(0)';
                  }
                }}
              >
                <TbPuzzle size={18} color="var(--accent-primary)" />
                <span style={_hs26}>▼</span>
              </button>
              <WidgetTooltip text="Custom visuals" show={hoverKey === 'customVisuals'} />
              {openMenu === 'customVisuals' && (
                <div style={{ ...dropdownStyle, minWidth: 240 }}>
                  <div style={dropdownInner}>
                    {customVisualsApi.error && !customVisualsApi.loading && (
                      <div style={_hs27}>
                        {customVisualsApi.error}
                      </div>
                    )}
                    {customVisualsApi.visuals.length === 0 && !customVisualsApi.loading && !customVisualsApi.error && (
                      <div style={_hs28}>
                        No custom visual installed
                      </div>
                    )}
                    {customVisualsApi.loading && (
                      <div style={_hs29}>Loading...</div>
                    )}
                    {customVisualsApi.visuals.map((v) => (
                      <div key={v.id} style={_hs30}>
                        <button onClick={() => handleAddCustomVisual(v)} style={{ ...dropdownItem, flex: 1, display: 'flex', alignItems: 'center', borderBottom: 'none' }}
                          onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'}
                          onMouseLeave={(e) => e.currentTarget.style.background = 'var(--bg-panel)'}>
                          {v.iconUrl
                            ? <img src={v.iconUrl} alt="" style={_hs31} />
                            : <TbPuzzle size={14} color="var(--accent-primary)" style={_hs32} />}
                          <div style={_hs33}>
                            <div style={_hs34}>{v.name}</div>
                            <div style={_hs35}>v{v.version}</div>
                          </div>
                        </button>
                        {/* Borderless: a bordered box would outweigh everything
                            else in this flyout row. The behaviour and the glyph
                            are the shared ones, only the chrome is lighter. */}
                        {customVisualsApi.canManage && (
                          <ConfirmDeleteButton
                            variant="icon"
                            size={ICON_SIZE.modal}
                            label="Delete custom visual"
                            style={_hs36}
                            onConfirm={() => handleDeleteVisual(v.id)}
                          />
                        )}
                      </div>
                    ))}
                    {customVisualsApi.canManage && builtins.filter((b) => !customVisualsApi.visuals.some((v) => v.id === b.id)).map((b) => (
                      <button key={'builtin-' + b.id} onClick={() => installBuiltin(b.id)} title={b.description || `Install ${b.name} from the visuals OpenReport ships`}
                        style={{ ...dropdownItem, display: 'flex', alignItems: 'center' }}
                        onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'}
                        onMouseLeave={(e) => e.currentTarget.style.background = 'var(--bg-panel)'}>
                        <TbPlus size={14} color="var(--accent-primary)" style={_hs37} />
                        <div style={_hs33}>
                          <div style={_hs34}>{b.name}</div>
                          <div style={_hs35}>built-in · install</div>
                        </div>
                      </button>
                    ))}
                    {customVisualsApi.canManage && (
                      <>
                        <button
                          onClick={() => fileInputRef.current?.click()}
                          style={{ ...dropdownItem, display: 'flex', alignItems: 'center', color: 'var(--accent-primary)', fontWeight: 500 }}
                          onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'}
                          onMouseLeave={(e) => e.currentTarget.style.background = 'var(--bg-panel)'}>
                          <TbUpload size={14} style={_hs37} />
                          Upload custom visual (.zip)
                        </button>
                        <a
                          href="/api/custom-visual-template.zip"
                          download="custom-visual-template.zip"
                          style={{ ...dropdownItem, display: 'flex', alignItems: 'center', color: 'var(--text-secondary)', textDecoration: 'none' }}
                          onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'}
                          onMouseLeave={(e) => e.currentTarget.style.background = 'var(--bg-panel)'}>
                          <TbDownload size={14} style={_hs38} />
                          Download starter template
                        </a>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
            {/* Outside the flyout on purpose: the flyout unmounts when the
                pointer leaves it, which the OS file picker causes, and a
                change event on an unmounted input never reaches React. */}
            {customVisualsApi.canManage && (
              <input
                ref={fileInputRef}
                type="file"
                accept=".zip"
                style={_hs39}
                onChange={(e) => { handleUploadVisual(e.target.files?.[0]); e.target.value = ''; }}
              />
            )}
          </>
        )}
      </div>
  );
  const prompts = (
    <>
      {/* Unsaved-changes prompt before previewing */}
      {previewPrompt && (
        <>
          <div onClick={() => setPreviewPrompt(false)}
            style={_hs53} />
          <div style={_hs54}>
            <div style={_hs55}>
              You have unsaved changes
            </div>
            <div style={_hs56}>
              The preview opens in a new tab and shows the last saved version of your report. Would you like to save before previewing?
            </div>
            <div style={_hs57}>
              <button
                onClick={() => setPreviewPrompt(false)}
                style={_hs58}
              >
                Cancel
              </button>
              <button
                onClick={() => { setPreviewPrompt(false); openPreview(); }}
                style={_hs59}
              >
                Preview without saving
              </button>
              <button
                onClick={async () => {
                  setPreviewPrompt(false);
                  await onSave?.();
                  openPreview();
                }}
                style={_hs60}
              >
                Save and preview
              </button>
            </div>
          </div>
        </>
      )}

      {/* Unsaved-changes prompt before rebuilding the cache. The rebuild
          reads the widget list from the saved DB state to enumerate grains
          — unsaved widgets would be invisible to the plan and their later
          queries would silently miss the rollup planner. */}
      {rebuildPrompt && (
        <>
          <div onClick={() => setRebuildPrompt(false)}
            style={_hs61} />
          <div style={_hs62}>
            <div style={_hs63}>
              You have unsaved changes
            </div>
            <div style={_hs64}>
              <button
                onClick={() => setRebuildPrompt(false)}
                style={_hs65}
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  setRebuildPrompt(false);
                  await onSave?.();
                  onRebuildCache?.();
                }}
                style={_hs66}
              >
                Save and rebuild
              </button>
            </div>
          </div>
        </>
      )}
    </>
  );

  const goBack = () => navigate(typeof backTo === 'string' && backTo.startsWith('/studio/') ? backTo : '/');
  const closeMore = () => setMoreOpen(false);

  // On a phone, one bar: what is used at every step stays in it (back, undo,
  // redo, add a visual, the assistant, preview, Save) and the rest goes in a
  // ⋯ menu — rename, refresh, interactions, settings, export. Two rows of
  // icons took a sixth of the screen above a canvas that is small already.
  if (compact) {
    return (
      <div style={compactBarStyle}>
        <div style={compactRowStyle}>
          {!demo && (
            <button aria-label="Back" title="Back" onClick={goBack} style={compactIconBtn(true)}>
              <TbArrowLeft size={20} />
            </button>
          )}
          <button aria-label="Undo" title="Undo" onClick={onUndo} disabled={!canUndo} style={compactIconBtn(canUndo)}>
            <TbArrowBackUp size={20} />
          </button>
          <button aria-label="Redo" title="Redo" onClick={onRedo} disabled={!canRedo} style={compactIconBtn(canRedo)}>
            <TbArrowForwardUp size={20} />
          </button>
          <button
            onClick={() => setPaletteOpen((v) => !v)}
            style={paletteToggleStyle(paletteOpen)}
            aria-expanded={paletteOpen}
            title={paletteOpen ? 'Hide the widget palette' : 'Add a widget'}
            aria-label={paletteOpen ? 'Hide the widget palette' : 'Add a widget'}
          >
            {paletteOpen ? <TbX size={18} /> : <TbPlus size={18} />}
          </button>
          {aiEnabled && (
            <button aria-label="AI assistant" data-tour="ai" aria-pressed={aiOpen} onClick={onToggleAi}
              style={{ ...compactIconBtn(true), ...(aiOpen ? { background: 'var(--accent-primary-soft)', boxShadow: 'inset 0 0 0 1px var(--accent-primary)' } : null) }}>
              <RobotHead size={22} />
            </button>
          )}
          {!demo && (
            <button aria-label="Preview" title="Preview" onClick={handlePreviewClick} style={{ ...compactIconBtn(true), background: 'var(--accent-cyan-soft)', color: 'var(--accent-cyan)' }}>
              <TbEye size={20} />
            </button>
          )}
          {!demo && (
            <button data-tour="save" onClick={onSave} disabled={saving} style={{ ...saveBtnStyle(saving), height: 38, padding: '0 14px' }}>
              <span>{saving ? 'Saving…' : 'Save'}</span>
            </button>
          )}
          <div style={_hs2}>
            <button aria-label="More actions" title="More actions" aria-haspopup="menu" data-more-open={moreOpen ? '' : undefined}
              onClick={() => setMoreOpen((v) => !v)} style={{ ...compactIconBtn(true), ...(moreOpen ? { background: 'var(--accent-primary-soft)' } : null) }}>
              <TbDotsVertical size={20} />
            </button>
            {moreOpen && (
              <>
                <div onClick={closeMore} style={moreBackdrop} />
                <div role="menu" style={moreMenuStyle}>
                  <label style={moreTitleLabel}>
                    Report title
                    <input type="text" value={reportTitle} onChange={(e) => onTitleChange(e.target.value)} placeholder="Report title" style={moreTitleInput} />
                  </label>
                  {onRefresh && (
                    <button role="menuitem" style={moreItem} disabled={refreshing || cacheWarming}
                      onClick={() => { closeMore(); onRefresh(); }}>
                      <TbRefresh size={18} /> {refreshing ? 'Refreshing…' : 'Refresh data'}
                    </button>
                  )}
                  {onRefresh && onRebuildCache && (
                    <button role="menuitem" style={moreItem} disabled={refreshing || cacheWarming}
                      onClick={() => { closeMore(); if (isReportDirty?.()) setRebuildPrompt(true); else onRebuildCache(); }}>
                      <TbRefresh size={18} /> Rebuild the cache
                    </button>
                  )}
                  {onToggleEditInteractions && (
                    <button role="menuitem" style={moreItem} disabled={!canEditInteractions && !editInteractions}
                      onClick={() => { closeMore(); onToggleEditInteractions(); }}>
                      <TbHandClick size={18} /> {editInteractions ? 'Exit edit interactions' : 'Edit interactions'}
                    </button>
                  )}
                  {!demo && (
                    <button role="menuitem" style={moreItem} onClick={() => { closeMore(); onOpenSettings(); }}>
                      <TbSettings size={18} /> Report settings
                    </button>
                  )}
                  {exportMenu && (
                    <div style={moreExportRow}>
                      <span>Export</span>
                      {exportMenu}
                    </div>
                  )}
                  {demo && <div style={moreNote}>Demo · nothing is saved</div>}
                </div>
              </>
            )}
          </div>
        </div>
        {cacheWarming && (
          <div className="rollup-progress determinate" role="progressbar"
            aria-valuenow={Math.round(cacheWarmPct)} aria-valuemin={0} aria-valuemax={100} aria-label="Rebuilding cache"
            style={{ height: 3 }}>
            <span style={{ width: `${Math.max(0, Math.min(100, cacheWarmPct))}%` }} />
          </div>
        )}
        {paletteOpen && palette}
        {prompts}
      </div>
    );
  }

  return (
    <div
      style={_hs1}
    >
      {!demo && <div style={utilityGroupStyle}>
        <div style={_hs2}
          onMouseEnter={() => scheduleHover('back')}
          onMouseLeave={clearHover}>
          <button
            aria-label="Back"
            title="Back"
            onClick={() => navigate(typeof backTo === 'string' && backTo.startsWith('/studio/') ? backTo : '/')}
            aria-label="Back"
            style={utilityIconBtn}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = 'var(--bg-panel)';
              e.currentTarget.style.boxShadow = 'var(--shadow-md)';
              e.currentTarget.style.transform = 'translateY(-1px)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent';
              e.currentTarget.style.boxShadow = 'none';
              e.currentTarget.style.transform = 'translateY(0)';
            }}
          >
            <TbArrowLeft size={18} color="var(--text-secondary)" />
          </button>
          <WidgetTooltip text="Back" show={hoverKey === 'back'} />
        </div>
      </div>}

      {/* Undo / Redo pill group */}
      <div style={utilityGroupStyle}>
        <div style={_hs3}
          onMouseEnter={() => scheduleHover('undo')}
          onMouseLeave={clearHover}>
          <button            aria-label="Undo"
            title="Undo"
 onClick={onUndo} disabled={!canUndo}
            style={{ ...utilityIconBtn, opacity: canUndo ? 1 : 0.35, cursor: canUndo ? 'pointer' : 'not-allowed' }}
            onMouseEnter={(e) => { if (canUndo) { e.currentTarget.style.background = 'var(--bg-panel)'; e.currentTarget.style.boxShadow = 'var(--shadow-md)'; e.currentTarget.style.transform = 'translateY(-1px)'; } }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.boxShadow = 'none'; e.currentTarget.style.transform = 'translateY(0)'; }}
          >
            <TbArrowBackUp size={18} color="var(--text-secondary)" />
          </button>
          <WidgetTooltip text="Undo (Ctrl+Z)" show={hoverKey === 'undo'} />
        </div>
        <div style={_hs4} />
        <div style={_hs5}
          onMouseEnter={() => scheduleHover('redo')}
          onMouseLeave={clearHover}>
          <button            aria-label="Redo"
            title="Redo"
 onClick={onRedo} disabled={!canRedo}
            style={{ ...utilityIconBtn, opacity: canRedo ? 1 : 0.35, cursor: canRedo ? 'pointer' : 'not-allowed' }}
            onMouseEnter={(e) => { if (canRedo) { e.currentTarget.style.background = 'var(--bg-panel)'; e.currentTarget.style.boxShadow = 'var(--shadow-md)'; e.currentTarget.style.transform = 'translateY(-1px)'; } }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.boxShadow = 'none'; e.currentTarget.style.transform = 'translateY(0)'; }}
          >
            <TbArrowForwardUp size={18} color="var(--text-secondary)" />
          </button>
          <WidgetTooltip text="Redo (Ctrl+Y)" show={hoverKey === 'redo'} />
        </div>
      </div>

      {!compact && <div style={_hs6} />}

      <input
        type="text"
        value={reportTitle}
        onChange={(e) => onTitleChange(e.target.value)}
        style={compact ? _hs7Compact : _hs7}
        title={reportTitle}
        onFocus={(e) => { e.currentTarget.style.background = 'var(--bg-subtle)'; e.currentTarget.style.borderColor = 'var(--border-default)'; }}
        onBlur={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.borderColor = 'transparent'; }}
        placeholder="Report title"
      />

      {!compact && <div style={_hs8} />}

      {compact && (
        <button
          onClick={() => setPaletteOpen((v) => !v)}
          style={paletteToggleStyle(paletteOpen)}
          aria-expanded={paletteOpen}
          title={paletteOpen ? 'Hide the widget palette' : 'Add a widget'}
        >
          {paletteOpen ? <TbX size={16} /> : <TbPlus size={16} />}
        </button>
      )}
      {palette}

      {/* Utility icons pill group: Refresh + Settings */}
      <div style={utilityGroupStyle}>
        {onRefresh && (
          <>
            <div style={_hs40}
              onMouseEnter={() => { if (onRebuildCache && !refreshing && !cacheWarming) setOpenMenu('refresh'); }}
              onMouseLeave={() => { if (openMenu === 'refresh') setOpenMenu(null); }}
            >
              <div style={_hs41}
                onMouseEnter={() => { if (!onRebuildCache) scheduleHover('refresh'); }}
                onMouseLeave={clearHover}>
                <button
            aria-label="Refresh data"
            title="Refresh data"
                  onClick={() => { if (!onRebuildCache && !refreshing && !cacheWarming) onRefresh(); }}
                  disabled={refreshing || cacheWarming}
                  style={{ ...utilityIconBtn, opacity: (refreshing || cacheWarming) ? 0.5 : 1, cursor: (refreshing || cacheWarming) ? 'not-allowed' : 'pointer' }}
                  onMouseEnter={(e) => { if (!refreshing && !cacheWarming) { e.currentTarget.style.background = 'var(--bg-panel)'; e.currentTarget.style.boxShadow = 'var(--shadow-md)'; e.currentTarget.style.transform = 'translateY(-1px)'; } }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.boxShadow = 'none'; e.currentTarget.style.transform = 'translateY(0)'; }}
                >
                  <TbRefresh size={18} color="var(--text-secondary)" style={{ animation: (refreshing || cacheWarming) ? 'spin 0.8s linear infinite' : undefined }} />
                  {onRebuildCache && <span style={_hs42}>▼</span>}
                </button>
                {!onRebuildCache && <WidgetTooltip text="Refresh all widgets (live query)" show={hoverKey === 'refresh' && !refreshing && !cacheWarming} />}
              </div>
              {/* Hover flyout (mirrors the widget sub-type menus): two
                  refresh modes, same icon. "Live query" = bypass cache,
                  query the source; "Cache" = rebuild rollups then refetch
                  from them (progress bar below while it warms). */}
              {onRebuildCache && openMenu === 'refresh' && !refreshing && !cacheWarming && (
                <div style={dropdownStyle}><div style={dropdownInner}>
                  <button style={{ ...dropdownItem, display: 'flex', alignItems: 'center' }}
                    onClick={() => { setOpenMenu(null); onRefresh(); }}
                    onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'var(--bg-panel)'}>
                    <TbRefresh size={14} color="var(--text-secondary)" style={_hs43} />Live query
                  </button>
                  <button style={{ ...dropdownItem, display: 'flex', alignItems: 'center' }}
                    onClick={() => {
                      setOpenMenu(null);
                      // The server-side rebuild reads the report's widget
                      // list from the DB to enumerate which grains to bake.
                      // If the user just added a widget (new grain) but
                      // hasn't saved yet, the rebuild misses that grain —
                      // queries against it then fall through the planner
                      // and look broken. Force a save first when dirty.
                      if (isReportDirty?.()) setRebuildPrompt(true);
                      else onRebuildCache();
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-hover)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'var(--bg-panel)'}>
                    <TbRefresh size={14} color="var(--text-secondary)" style={_hs44} />Cache
                  </button>
                </div></div>
              )}
              {cacheWarming && (
                <div className="rollup-progress determinate"
                  role="progressbar"
                  aria-valuenow={Math.round(cacheWarmPct)} aria-valuemin={0} aria-valuemax={100}
                  aria-label="Rebuilding cache"
                  style={_hs45}>
                  <span style={{ width: `${Math.max(0, Math.min(100, cacheWarmPct))}%` }} />
                </div>
              )}
            </div>
            <div style={_hs46} />
          </>
        )}
        {onToggleEditInteractions && (
          <>
            <div style={_hs47}
              onMouseEnter={() => scheduleHover('editInteractions')}
              onMouseLeave={clearHover}>
              <button
            aria-label="Edit interactions"
            title="Edit interactions"
                onClick={onToggleEditInteractions}
                disabled={!canEditInteractions && !editInteractions}
                style={{
                  ...utilityIconBtn,
                  background: editInteractions ? 'var(--accent-primary-soft)' : 'transparent',
                  boxShadow: editInteractions ? `inset 0 0 0 1px var(--accent-primary)` : undefined,
                  opacity: (!canEditInteractions && !editInteractions) ? 0.4 : 1,
                  cursor: (!canEditInteractions && !editInteractions) ? 'not-allowed' : 'pointer',
                }}
                onMouseEnter={(e) => { if (canEditInteractions || editInteractions) { e.currentTarget.style.background = editInteractions ? 'var(--accent-primary-soft)' : 'var(--bg-panel)'; e.currentTarget.style.boxShadow = editInteractions ? `inset 0 0 0 1px var(--accent-primary)` : 'var(--shadow-md)'; e.currentTarget.style.transform = 'translateY(-1px)'; } }}
                onMouseLeave={(e) => { e.currentTarget.style.background = editInteractions ? 'var(--accent-primary-soft)' : 'transparent'; e.currentTarget.style.boxShadow = editInteractions ? `inset 0 0 0 1px var(--accent-primary)` : 'none'; e.currentTarget.style.transform = 'translateY(0)'; }}
              >
                <TbHandClick size={18} color={editInteractions ? 'var(--accent-primary)' : 'var(--text-secondary)'} />
              </button>
              <WidgetTooltip
                text={canEditInteractions || editInteractions
                  ? (editInteractions ? 'Exit Edit interactions' : 'Edit interactions (which widgets a click filters)')
                  : 'Select a widget first to edit interactions'}
                show={hoverKey === 'editInteractions'} />
            </div>
            <div style={_hs48} />
          </>
        )}
        {aiEnabled && (
          <div style={_hs49}
            onMouseEnter={() => scheduleHover('ai')}
            onMouseLeave={clearHover}>
            <button
              aria-label="AI assistant"
              data-tour="ai"
              aria-pressed={aiOpen}
              onClick={onToggleAi}
              style={{
                ...utilityIconBtn,
                background: aiOpen ? 'var(--accent-primary-soft)' : 'transparent',
                boxShadow: aiOpen ? 'inset 0 0 0 1px var(--accent-primary)' : undefined,
              }}
            >
              <RobotHead size={20} />
            </button>
            <WidgetTooltip text={aiOpen ? 'Close the assistant' : 'AI assistant'} show={hoverKey === 'ai'} />
          </div>
        )}
        {!demo && <div style={_hs49}
          onMouseEnter={() => scheduleHover('settings')}
          onMouseLeave={clearHover}>
          <button
            aria-label="Report settings"
            title="Report settings"
            onClick={onOpenSettings}
            style={utilityIconBtn}
            onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg-panel)'; e.currentTarget.style.boxShadow = 'var(--shadow-md)'; e.currentTarget.style.transform = 'translateY(-1px)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.boxShadow = 'none'; e.currentTarget.style.transform = 'translateY(0)'; }}
          >
            <TbSettings size={18} color="var(--text-secondary)" />
          </button>
          <WidgetTooltip text="Report settings" show={hoverKey === 'settings'} />
        </div>}
        {onShowTour && (
          <div style={_hs49}
            onMouseEnter={() => scheduleHover('tour')}
            onMouseLeave={clearHover}>
            <button aria-label="Show me around" onClick={onShowTour} style={utilityIconBtn}>
              <TbHelp size={18} color="var(--text-secondary)" />
            </button>
            <WidgetTooltip text="Show me around" show={hoverKey === 'tour'} />
          </div>
        )}
        {exportMenu && (
          <>
            <div style={_hs50} />
            <div style={_hs51}
              onMouseEnter={() => scheduleHover('export')}
              onMouseLeave={clearHover}>
              {exportMenu}
              <WidgetTooltip text="Export report" show={hoverKey === 'export'} />
            </div>
          </>
        )}
      </div>

      {demo && (
        <a href="https://openreport.io" style={demoBadgeStyle} title="This demo keeps your changes in the browser only">
          Demo · nothing is saved
        </a>
      )}
      {/* Preview — icon only with tooltip, sits next to Save */}
      {!demo && <div style={_hs52}
        onMouseEnter={() => scheduleHover('preview')}
        onMouseLeave={clearHover}>
        <button
            aria-label="Preview"
            title="Preview"
          onClick={handlePreviewClick}
          style={previewBtnStyle}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = 'var(--accent-cyan-border)';
            e.currentTarget.style.borderColor = 'var(--accent-cyan)';
            e.currentTarget.style.transform = 'translateY(-1px)';
            e.currentTarget.style.boxShadow = 'var(--shadow-md)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'var(--accent-cyan-soft)';
            e.currentTarget.style.borderColor = 'transparent';
            e.currentTarget.style.transform = 'translateY(0)';
            e.currentTarget.style.boxShadow = 'none';
          }}
        >
          <TbEye size={18} />
        </button>
        <WidgetTooltip text="Preview report" show={hoverKey === 'preview'} />
      </div>}

      {!demo && <button
        data-tour="save"
        onClick={onSave}
        disabled={saving}
        style={saveBtnStyle(saving)}
        onMouseEnter={(e) => {
          if (!saving) {
            e.currentTarget.style.background = 'var(--accent-primary-hover)';
            e.currentTarget.style.transform = 'translateY(-1px)';
            e.currentTarget.style.boxShadow = '0 4px 12px rgba(124,58,237,0.3)';
          }
        }}
        onMouseLeave={(e) => {
          if (!saving) {
            e.currentTarget.style.background = 'var(--accent-primary)';
            e.currentTarget.style.transform = 'translateY(0)';
            e.currentTarget.style.boxShadow = '0 1px 3px rgba(124,58,237,0.2)';
          }
        }}
      >
        <span>{saving ? 'Saving...' : 'Save'}</span>
      </button>}

      {prompts}
    </div>
  );
}

const compactBarStyle = {
  display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 10px',
  backgroundColor: 'var(--bg-panel)', borderBottom: '1px solid var(--border-default)', flexShrink: 0,
};
const compactRowStyle = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 };
const compactIconBtn = (enabled) => ({
  width: 38, height: 38, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  border: 'none', borderRadius: 10, background: 'var(--bg-subtle)', color: 'var(--text-secondary)',
  opacity: enabled ? 1 : 0.35, cursor: enabled ? 'pointer' : 'not-allowed',
});
const moreBackdrop = { position: 'fixed', inset: 0, zIndex: 199 };
const moreMenuStyle = {
  position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 200, width: 250,
  display: 'flex', flexDirection: 'column', padding: 6,
  background: 'var(--bg-panel)', border: '1px solid var(--border-default)', borderRadius: 10,
  boxShadow: '0 8px 24px rgba(0,0,0,0.16)',
};
const moreItem = {
  display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, padding: '0 10px',
  border: 'none', borderRadius: 8, background: 'transparent', cursor: 'pointer',
  fontSize: 14, color: 'var(--text-primary)', textAlign: 'left',
};
const moreTitleLabel = { display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 10px 10px', fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', borderBottom: '1px solid var(--border-subtle)', marginBottom: 4 };
const moreTitleInput = { padding: '8px 10px', border: '1px solid var(--border-default)', borderRadius: 8, outline: 'none', color: 'var(--text-primary)', background: 'var(--bg-panel)', fontWeight: 600 };
const moreExportRow = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, padding: '0 10px', fontSize: 14, color: 'var(--text-primary)' };
const moreNote = { padding: '8px 10px', fontSize: 12, color: 'var(--accent-primary)', fontWeight: 600 };
const demoBadgeStyle = {
  padding: '7px 14px', fontSize: 13, fontWeight: 600, borderRadius: 8, whiteSpace: 'nowrap',
  background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)',
  border: '1px solid var(--accent-primary)', textDecoration: 'none',
};

const utilityGroupStyle = {
  display: 'flex', alignItems: 'center', gap: 2,
  padding: '3px 6px', background: 'var(--bg-subtle)',
  border: '1px solid var(--border-default)', borderRadius: 10,
};

const utilityIconBtn = {
  padding: '6px 8px', border: 'none',
  borderRadius: 6, background: 'transparent',
  cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
  transition: 'background 0.15s, box-shadow 0.15s, transform 0.15s',
  lineHeight: 1,
};

function saveBtnStyle(saving) {
  return {
    padding: '7px 18px', fontSize: 13, fontWeight: 600, border: 'none',
    borderRadius: 8, background: 'var(--accent-primary)', color: '#fff',
    cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.7 : 1,
    display: 'inline-flex', alignItems: 'center', gap: 6,
    boxShadow: '0 1px 3px rgba(124,58,237,0.2)',
    transition: 'background 0.15s, transform 0.15s, box-shadow 0.15s',
  };
}

const dropdownStyle = {
  position: 'absolute', top: '100%', left: 0, paddingTop: 4, zIndex: 50, minWidth: 180,
};
const dropdownInner = {
  backgroundColor: 'var(--bg-panel)', border: '1px solid var(--border-default)', borderRadius: 6,
  boxShadow: '0 4px 12px rgba(0,0,0,0.1)', overflow: 'hidden',
};

const dropdownItem = {
  display: 'block', width: '100%', padding: '8px 14px', fontSize: 13,
  border: 'none', background: 'var(--bg-panel)', cursor: 'pointer', textAlign: 'left',
  color: 'var(--text-secondary)',
};

// Pill-style button inside the grouped widget toolbar — larger icon, subtle hover elevation
// `current`: the selected visual is of this type — tinted and ringed, so it
// reads apart from a button whose menu is merely open.
function widgetBtnStyle(active, iconColor, current = false) {
  return {
    padding: '6px 10px', border: 'none',
    borderRadius: 8, background: current ? 'var(--accent-primary-soft)' : (active ? 'var(--bg-panel)' : 'transparent'),
    cursor: 'pointer', display: 'flex', alignItems: 'center',
    transition: 'background 0.15s, box-shadow 0.15s, transform 0.15s',
    boxShadow: current ? `inset 0 0 0 1.5px ${iconColor}` : (active ? `var(--shadow-md), inset 0 0 0 1px ${iconColor}40` : 'none'),
  };
}

const previewBtnStyle = {
  padding: '7px 9px', border: '1px solid transparent',
  borderRadius: 8, background: 'var(--accent-cyan-soft)',
  cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  color: 'var(--accent-cyan)', lineHeight: 1,
  transition: 'background 0.15s, border-color 0.15s, transform 0.15s, box-shadow 0.15s',
};

