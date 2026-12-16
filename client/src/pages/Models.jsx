import { useState, useMemo, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../utils/api';
import { toast } from '../components/Toast/toast';
import { TbRefresh, TbLoader2, TbClock, TbDownload, TbArrowsRightLeft, TbShare, TbDotsVertical } from 'react-icons/tb';
import { EditIcon, ICON_SIZE } from '../components/actionIcons';
import { cardActionBtn } from '../components/dashboardModalStyles';
import IncrementalRefreshDialog from '../components/IncrementalRefreshDialog/IncrementalRefreshDialog';
import { PrimaryButton, SecondaryButton, ImportButton, RefreshButton } from '../components/PageHeader/PageHeader';
import Modal from '../components/Modal/Modal';
import { useGraph } from '../hooks/graphContext';
import { useJourneyFocus, isDimmed, dimProps, DIMMED_CARD } from '../hooks/useJourneyFocus';
import FilterCrumb from '../components/AppShell/FilterCrumb';
import JoinAdd from '../components/AppShell/JoinAdd';
import SourceIcon from '../components/AppShell/SourceIcon';
import ConfirmDeleteButton from '../components/ConfirmDeleteButton/ConfirmDeleteButton';
import { MoveToWorkspaceModal, ShareWithWorkspacesModal } from '../components/WorkspaceTargets/WorkspaceTargets';
import { canBuildWithRole, buildableSources } from '../utils/workspaceScope';
import FileImportDialog from '../components/FileImportDialog/FileImportDialog';
import { sourceFiles, FILE_IMPORT_ACCEPT } from '../utils/sourceFiles';
import { DB_TYPE_LABELS } from '../utils/dbTypeLabels';

// Fills the stage slot AppShell gives it; the shell owns the viewport height.
const _hs0 = { flex: 1, overflow: 'auto', backgroundColor: 'var(--bg-app)' };
// Action bar sitting at the top of the panel — the stage switcher in the shell
// already says where we are, so this row carries actions only.
// Three columns: the action sits in the middle one, on the axis of the cards,
// and stays put whether or not the crumb is showing. See Datasources.
const _hs1 = {
  display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)',
  alignItems: 'center', gap: 8, marginBottom: 20,
};
const crumbSlot = { justifySelf: 'start' };
const _hs2 = { padding: '32px 24px' };
const _hs3 = { fontSize: 16, fontWeight: 600, marginBottom: 16 };
const _hs4 = { marginBottom: 12 };
const _hs5 = { marginBottom: 12 };
const _hs6 = { fontSize: 12, color: 'var(--state-danger)', marginTop: 4 };
const alsoBox = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 12 };
const alsoLabel = { color: 'var(--text-muted)' };
const alsoChip = {
  display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 12,
  background: 'var(--bg-subtle)', border: '1px solid var(--border-default)', color: 'var(--text-primary)',
};
const alsoRemove = { border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--text-muted)', padding: 0, lineHeight: 1 };
const alsoSelect = {
  fontSize: 12, padding: '2px 6px', borderRadius: 6, maxWidth: 200,
  border: '1px solid var(--border-default)', background: 'var(--bg-input)', color: 'var(--text-primary)',
};
const _hs7 = { color: 'var(--accent-primary)', background: 'transparent', border: '1px solid transparent', cursor: 'pointer', fontSize: 12, padding: '2px 6px', borderRadius: 4 };
const _hs8 = { marginBottom: 16 };
const _hs9 = { display: 'flex', gap: 8, justifyContent: 'flex-end' };
const _hs10 = { color: 'var(--text-disabled)', textAlign: 'center', marginTop: 60 };
const _hs11 = { textAlign: 'center', marginTop: 80 };
const _hs12 = { fontSize: 16, color: 'var(--text-muted)', marginBottom: 4 };
const _hs13 = { fontSize: 13, color: 'var(--text-disabled)', marginBottom: 16 };
const _hs14 = { display: 'flex', flexDirection: 'column', gap: 8 };
const _hs15 = { cursor: 'pointer', flex: '1 1 180px', minWidth: 0 };
const _hs16 = { fontWeight: 600, color: 'var(--text-primary)', fontSize: 15 };
const _hs17 = { fontSize: 13, color: 'var(--text-muted)', marginTop: 2 };
const _hs18 = { fontSize: 12, color: 'var(--text-disabled)', marginTop: 2 };
const _hs19 = { display: 'flex', alignItems: 'center', gap: 8 };

export default function Models() {
  const navigate = useNavigate();
  // Rows come from the shell-level graph so this column is already populated
  // when the carousel slides it in.
  const {
    setModels, datasources, reportsByModelAll, loading, refresh,
    orderedModels: graphOrderedModels,
    currentWsKey, currentWsRole, workspaces, otherWorkspaces, personalWorkspace,
    scopedDatasources,
  } = useGraph();
  // A model is created on a source that lives in the open workspace or is
  // shared into it.
  const sourcesHere = useMemo(() => buildableSources(scopedDatasources, currentWsKey), [scopedDatasources, currentWsKey]);
  // Creating a model here takes an admin or editor of the open workspace; what
  // each card allows comes from the server (`access`: manage / edit / build).
  const canBuildHere = canBuildWithRole(currentWsRole);
  const wsOptions = useMemo(() => [
    ...(personalWorkspace ? [{ id: personalWorkspace.id, name: 'My Reports', role: 'admin' }] : []),
    ...workspaces.map((w) => ({ id: w.id, name: w.name, role: w.member_role })),
    ...otherWorkspaces.map((w) => ({ id: w.id, name: w.name, role: 'admin' })),
  ], [personalWorkspace, workspaces, otherWorkspaces]);
  const [moving, setMoving] = useState(null);
  const [sharing, setSharing] = useState(null);
  // The card's secondary actions sit behind "⋮", as on the report cards; the
  // id of the card whose menu is open, closed on an outside click or Escape.
  const [cardMenu, setCardMenu] = useState(null);
  const cardMenuRef = useRef(null);
  useEffect(() => {
    if (!cardMenu) return undefined;
    const onDown = (e) => { if (cardMenuRef.current && !cardMenuRef.current.contains(e.target)) setCardMenu(null); };
    const onEsc = (e) => { if (e.key === 'Escape') setCardMenu(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onEsc);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onEsc); };
  }, [cardMenu]);
  const moveModel = async (workspaceId) => {
    try {
      await api.put(`/models/${moving.id}/workspace`, { workspaceId });
      setMoving(null);
      refresh();
    } catch (err) {
      toast(err.response?.data?.error || 'Move failed');
    }
  };
  const shareModel = async (workspaceIds) => {
    try {
      await api.put(`/models/${sharing.id}/shares`, { workspaceIds });
      setSharing(null);
      refresh();
    } catch (err) {
      toast(err.response?.data?.error || 'Sharing failed');
    }
  };
  // The branch the journey is focused on, resolved once for all three stages.
  const focus = useJourneyFocus();

  // Order comes from the graph — models sit in their source's block, which is
  // what keeps the joins from crossing.
  const orderedModels = graphOrderedModels;
  // Which sources are uploaded files, so a model can say what it actually sits
  // on rather than making the user walk back a column to find out.
  // `extra_config` comes off the row as JSON text.
  // Le moteur derrière chaque source, pour que la pastille du glyphe descende
  // jusqu'aux modèles — c'est la promesse que porte SourceIcon : la même marque
  // sur la source et sur tout ce qui en dérive.
  const dbTypeByDatasource = useMemo(() => {
    const map = new Map();
    for (const ds of datasources) map.set(ds.id, ds.db_type);
    return map;
  }, [datasources]);
  const fileDatasourceIds = useMemo(() => {
    const ids = new Set();
    for (const ds of datasources) {
      let extra = ds.extra_config;
      if (typeof extra === 'string') {
        try { extra = JSON.parse(extra); } catch { extra = null; /* malformed row — read it as a connection */ }
      }
      if (extra?.sourceFile) ids.add(ds.id);
    }
    return ids;
  }, [datasources]);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: '', datasourceId: '', description: '' });
  // Cache actions moved here from the report cards: the rollup cache is
  // MODEL-scoped (one shared table set for every report on the model), so
  // refreshing it and tuning its incremental window belong to the model.
  const [refreshingIds, setRefreshingIds] = useState(() => new Set());
  const [incrModelId, setIncrModelId] = useState(null);

  // Creating from a focused column pre-picks the datasource we are standing in:
  // arriving through its join and then re-choosing it by hand is busywork.
  const openForm = () => {
    if (focus.stage === 'sources') setForm((f) => ({ ...f, datasourceId: focus.id }));
    setShowForm(true);
  };

  // The "+" on a source card lands here with that source already chosen. This
  // watches the parameters instead of firing on mount, because the stage never
  // unmounts — all three ride the same ribbon — so arriving from Sources is a
  // parameter change and nothing more. Stripping them afterwards keeps a
  // refresh from re-opening the dialog.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('newModel') !== '1') return;
    setForm((f) => ({ ...f, datasourceId: searchParams.get('datasourceId') || '' }));
    setShowForm(true);
    const rest = new URLSearchParams(searchParams);
    rest.delete('newModel');
    rest.delete('datasourceId');
    setSearchParams(rest, { replace: true });
  }, [searchParams, setSearchParams]);

  // A model can read other sources too — imported files and databases, picked
  // here or imported on the spot — and joins tables across them. A database
  // among several sources is read through a copy of the tables the model uses.
  const addFileRef = useRef(null);
  const [filesToAdd, setFilesToAdd] = useState(null);
  const [alsoIds, setAlsoIds] = useState([]);
  const isFile = (ds) => sourceFiles(ds).length > 0;
  const chosenSource = sourcesHere.find((d) => d.id === form.datasourceId);
  const combines = !!chosenSource;
  const also = alsoIds.filter((dsId) => dsId !== form.datasourceId);
  const alsoOffered = sourcesHere.filter((d) => d.id !== form.datasourceId && !also.includes(d.id));
  const nameOf = (dsId) => datasources.find((d) => d.id === dsId)?.name || 'Imported file';
  const handleFileImported = (data) => {
    setFilesToAdd(null);
    // Every file imported joins the sources of the model being created.
    const added = (data.imported || [data]).map((d) => d.datasource.id);
    setAlsoIds((ids) => [...ids, ...added.filter((dsId) => !ids.includes(dsId))]);
    refresh();
  };

  const handleCreate = async () => {
    if (!form.name || !form.datasourceId) return;
    let modelId;
    try {
      const res = await api.post('/models', currentWsKey ? { ...form, workspaceId: currentWsKey } : form);
      modelId = res.data.model.id;
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to create model');
      return;
    }
    // The model exists: a source that cannot be linked is said, and the rest go on.
    for (const datasourceId of combines ? also : []) {
      try {
        await api.post(`/models/${modelId}/datasources`, { datasourceId });
      } catch (err) {
        toast(err.response?.data?.error || `Could not add ${nameOf(datasourceId)} to the model`);
      }
    }
    setAlsoIds([]);
    navigate(`/models/${modelId}`);
  };

  const refreshModelCache = async (m) => {
    if (refreshingIds.has(m.id)) return;
    setRefreshingIds((p) => new Set(p).add(m.id));
    try {
      const res = await api.post(`/rollups/run-now/${m.id}`);
      const { built = 0, errors = [] } = res.data || {};
      if (errors.length) toast(`Cache refresh finished with errors: ${String(errors[0]).slice(0, 140)}`);
      else if (built > 0) toast(`Cache refreshed — ${built} rollup${built === 1 ? '' : 's'} built`, 'success');
      else toast('Nothing to build — add widgets to a report on this model first');
    } catch (err) {
      toast(err.response?.data?.error || 'Cache refresh failed');
    } finally {
      setRefreshingIds((p) => { const n = new Set(p); n.delete(m.id); return n; });
    }
  };

  // Models-as-code: download the semantic layer as YAML / recreate a model
  // from one. The file references the datasource by NAME; when that name
  // doesn't resolve here, the server answers `needsDatasource` and a small
  // picker completes the import.
  const importInputRef = useRef(null);
  const [pendingImport, setPendingImport] = useState(null); // { yaml, fileName }
  const [importDsId, setImportDsId] = useState('');

  const postImport = async (yamlText, datasourceId) => {
    try {
      const res = await api.post('/models/import', { yaml: yamlText, ...(datasourceId ? { datasourceId } : {}), ...(currentWsKey ? { workspaceId: currentWsKey } : {}) });
      setPendingImport(null);
      setImportDsId('');
      toast(`Model "${res.data.model.name}" imported`, 'success');
      refresh();
      navigate(`/models/${res.data.model.id}`);
    } catch (err) {
      const data = err.response?.data || {};
      if (data.needsDatasource) {
        toast(data.error);
        setPendingImport((prev) => prev || { yaml: yamlText });
      } else {
        toast(data.error || 'Import failed');
      }
    }
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    if (importInputRef.current) importInputRef.current.value = ''; // allow re-picking
    if (!file) return;
    const text = await file.text();
    setPendingImport({ yaml: text });
    await postImport(text);
  };

  const exportModel = async (m) => {
    try {
      const res = await api.get(`/models/${m.id}/export`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${String(m.name || 'model').replace(/[^\w.-]+/g, '_')}.model.yaml`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast('Export failed'); // blob error bodies carry no useful message
    }
  };

  const handleDelete = async (id) => {
    try {
      await api.delete(`/models/${id}`);
      setModels((prev) => prev.filter((m) => m.id !== id));
    } catch (err) {
      toast(err.response?.data?.error || 'Delete failed');
    }
  };

  return (
    <div style={_hs0}>
      <main style={_hs2}>
        <div style={_hs1}>
          <div style={crumbSlot}>
            {focus.active && (
              <FilterCrumb
                label={focus.label}
                onClear={focus.clear}
                options={focus.options}
                onPick={focus.pick}
              />
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {canBuildHere && (
              <>
                <ImportButton onClick={() => importInputRef.current?.click()} title="Import a model from a .model.yaml file">
                  Import model
                </ImportButton>
                <PrimaryButton onClick={openForm}>+ New Model</PrimaryButton>
              </>
            )}
            <RefreshButton onClick={refresh} />
          </div>
          <input
            ref={importInputRef} type="file" accept=".yaml,.yml" style={{ display: 'none' }}
            onChange={handleImportFile}
          />
        </div>
        {pendingImport && (
          <Modal onClose={() => { setPendingImport(null); setImportDsId(''); }} width={440}>
            <h2 style={_hs3}>Pick a datasource</h2>
            <div style={_hs13}>
              The document&apos;s datasource is not available here — choose the one this
              model should read from.
            </div>
            <select value={importDsId} onChange={(e) => setImportDsId(e.target.value)} style={{ ...inputStyle, marginBottom: 14 }}>
              <option value="">— choose —</option>
              {sourcesHere.map((ds) => (
                <option key={ds.id} value={ds.id}>{ds.name}</option>
              ))}
            </select>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn-hover" style={secondaryBtn} onClick={() => { setPendingImport(null); setImportDsId(''); }}>Cancel</button>
              <button
                className="btn-hover btn-hover-primary" style={primaryBtn}
                disabled={!importDsId}
                onClick={() => postImport(pendingImport.yaml, importDsId)}
              >
                Import
              </button>
            </div>
          </Modal>
        )}
        {filesToAdd && (
          <FileImportDialog
            files={filesToAdd} mode="create" workspaceId={currentWsKey} offerCombine={false}
            onDone={handleFileImported} onFailed={refresh} onCancel={() => setFilesToAdd(null)}
          />
        )}
        {showForm && (
          <Modal onClose={() => setShowForm(false)} width={520}>
            <h2 style={_hs3}>New Data Model</h2>
            <div style={_hs4}>
              <label style={labelStyle}>Name</label>
              <input
                style={inputStyle}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Sales Analysis"
              />
            </div>
            <div style={_hs5}>
              <label style={labelStyle}>Data Source</label>
              <select
                style={inputStyle}
                value={form.datasourceId}
                onChange={(e) => setForm({ ...form, datasourceId: e.target.value })}
              >
                <option value="">Select a data source...</option>
                {sourcesHere.map((ds) => (
                  <option key={ds.id} value={ds.id}>{ds.name} ({ds.db_type})</option>
                ))}
              </select>
              {combines && (
                <div style={alsoBox}>
                  <span style={alsoLabel}>Also use:</span>
                  {also.map((dsId) => (
                    <span key={dsId} style={alsoChip}>
                      {nameOf(dsId)}
                      <button onClick={() => setAlsoIds((ids) => ids.filter((x) => x !== dsId))} style={alsoRemove}
                        title={`Do not use ${nameOf(dsId)}`} aria-label={`Do not use ${nameOf(dsId)}`}>×</button>
                    </span>
                  ))}
                  {alsoOffered.length > 0 && (
                    <select aria-label="Also use a data source" value="" style={alsoSelect}
                      onChange={(e) => { const v = e.target.value; if (v) setAlsoIds((ids) => [...ids, v]); }}>
                      <option value="">Add a data source…</option>
                      {alsoOffered.map((d) => <option key={d.id} value={d.id}>{`${d.name} (${isFile(d) ? 'file' : DB_TYPE_LABELS[d.db_type] || d.db_type})`}</option>)}
                    </select>
                  )}
                  <button className="btn-hover btn-hover-accent" onClick={() => addFileRef.current?.click()} style={_hs7}>
                    + Import a file
                  </button>
                </div>
              )}
              <input
                ref={addFileRef} type="file" multiple accept={FILE_IMPORT_ACCEPT} style={{ display: 'none' }}
                onChange={(e) => { const picked = Array.from(e.target.files || []); setFilesToAdd(picked.length ? picked : null); e.target.value = ''; }}
              />
              {sourcesHere.length === 0 && (
                <p style={_hs6}>
                  No data sources configured.{' '}
                  <button className="btn-hover btn-hover-accent" onClick={() => navigate('/datasources')} style={_hs7}>
                    Add one first
                  </button>
                </p>
              )}
            </div>
            <div style={_hs8}>
              <label style={labelStyle}>Description (optional)</label>
              <input
                style={inputStyle}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="What does this model represent?"
              />
            </div>
            <div style={_hs9}>
              <button className="btn-hover" onClick={() => setShowForm(false)} style={secondaryBtn}>Cancel</button>
              <button className="btn-hover btn-hover-primary" onClick={handleCreate} style={primaryBtn}>Create & Configure</button>
            </div>
          </Modal>
        )}

        {loading ? (
          <div style={_hs10}>Loading...</div>
        ) : orderedModels.length === 0 && !showForm ? (
          <div style={_hs11}>
            <p style={_hs12}>No data models yet</p>
            <p style={_hs13}>
              Models define which tables, dimensions, and measures are available in your reports.
            </p>
            {canBuildHere && <button className="btn-hover btn-hover-primary" onClick={openForm} style={primaryBtn}>Create your first model</button>}
          </div>
        ) : (
          <div style={_hs14}>
            {orderedModels.map((m) => {
              // Guard on the unscoped count: the server refuses while any report uses it.
              const reportCount = reportsByModelAll.get(m.id) || 0;
              const dimmed = isDimmed(focus.modelIds, m.id);
              return (
              <div key={m.id} style={joinRowStyle}>
              <div
                className="journey-card"
                data-join-anchor={`models:${m.id}`}
                data-join-parent={m.datasource_id ? `sources:${m.datasource_id}` : undefined}
                data-join-parent-name={m.datasource_name || undefined}
                data-join-also={m.linked_datasource_ids?.length ? m.linked_datasource_ids.map((id) => `sources:${id}`).join(' ') : undefined}
                {...dimProps(dimmed)}
                style={{ ...(cardMenu === m.id ? cardStyleMenuOpen : cardStyle), ...(dimmed ? DIMMED_CARD : null) }}
              >
                <SourceIcon file={fileDatasourceIds.has(m.datasource_id)} dbType={dbTypeByDatasource.get(m.datasource_id)} />
                <div onClick={() => navigate(`/models/${m.id}`)} style={_hs15}>
                  <div style={_hs16}>{m.name}</div>
                  {/* Pas de nom de source ici : le trait du parcours le relie
                      déjà à sa carte dans la colonne de gauche, et la pastille
                      du glyphe en dit le moteur. L'écrire une troisième fois ne
                      répondait à aucune question. */}
                  <div style={_hs17}>
                    Updated {new Date(m.updated_at).toLocaleDateString()}
                  </div>
                  {m.description && <div style={_hs18}>{m.description}</div>}
                  {m.access === 'build' && <div style={sharedBadge} title="Shared into this workspace by its own: build reports on it, edit it there">shared</div>}
                </div>
                {/* Same icon-button language as the report cards, so the two
                    columns read as one system: edit / refresh / incremental /
                    delete, all compact icons with tooltips. What shows follows
                    `access`: an editor edits and exports, a manager also drives
                    the cache, moves, shares and deletes, a shared model offers
                    nothing here. */}
                <div style={_hs19}>
                  {(m.access === 'manage' || m.access === 'edit') && (
                    <button
                      onClick={() => navigate(`/models/${m.id}`)}
                      title="Edit model"
                      {...cardActionBtn()}
                    >
                      <EditIcon size={ICON_SIZE.card} />
                    </button>
                  )}
                  {m.access === 'manage' && (
                    <button
                      onClick={() => refreshModelCache(m)}
                      disabled={refreshingIds.has(m.id)}
                      title={refreshingIds.has(m.id) ? 'Refreshing cache…' : 'Refresh the cache — rebuilds the rollups shared by every report on this model'}
                      {...cardActionBtn(refreshingIds.has(m.id) ? 'accent' : 'muted')}
                    >
                      {refreshingIds.has(m.id) ? <TbLoader2 size={16} className="spin" /> : <TbRefresh size={16} />}
                    </button>
                  )}
                  {/* Everything else behind "⋮", as on the report cards. What
                      it lists follows `access`: an editor exports, a manager
                      also tunes the cache, shares and moves. */}
                  {(m.access === 'manage' || m.access === 'edit') && (
                    <div style={cardMenuWrap} ref={cardMenu === m.id ? cardMenuRef : null}>
                      <button
                        onClick={(e) => { e.stopPropagation(); setCardMenu(cardMenu === m.id ? null : m.id); }}
                        title="More actions"
                        {...cardActionBtn(cardMenu === m.id ? 'accent' : 'muted')}
                      >
                        <TbDotsVertical size={16} />
                      </button>
                      {cardMenu === m.id && (
                        <div style={cardMenuPanel} role="menu">
                          {m.access === 'manage' && (
                            <button style={cardMenuItem} role="menuitem"
                              onClick={() => { setCardMenu(null); setIncrModelId(m.id); }}
                              onMouseEnter={hoverOn} onMouseLeave={hoverOff}>
                              <TbClock size={14} /> Incremental cache refresh
                            </button>
                          )}
                          <button style={cardMenuItem} role="menuitem"
                            onClick={() => { setCardMenu(null); exportModel(m); }}
                            onMouseEnter={hoverOn} onMouseLeave={hoverOff}>
                            <TbDownload size={14} /> Export data model
                          </button>
                          {m.access === 'manage' && (
                            <>
                              <button style={cardMenuItem} role="menuitem"
                                onClick={() => { setCardMenu(null); setSharing(m); }}
                                onMouseEnter={hoverOn} onMouseLeave={hoverOff}>
                                <TbShare size={14} /> Share
                              </button>
                              <button style={cardMenuItem} role="menuitem"
                                onClick={() => { setCardMenu(null); setMoving(m); }}
                                onMouseEnter={hoverOn} onMouseLeave={hoverOff}>
                                <TbArrowsRightLeft size={14} /> Move to workspace
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {m.access === 'manage' && (
                    <ConfirmDeleteButton
                      variant="icon"
                      label="Delete model"
                      onConfirm={() => handleDelete(m.id)}
                      blockedReason={reportCount ? `Used by ${reportCount} report${reportCount > 1 ? 's' : ''} — delete those first` : null}
                    />
                  )}
                </div>
                {/* Same parameters the model editor already sends when it
                    bounces back into the new-report wizard. No focus: creating
                    is not following — only a click on a name filters. */}
                {canBuildHere && (
                  <JoinAdd
                    title={`Add a report on ${m.name}`}
                    onClick={() => navigate(`/?newReport=1&modelId=${m.id}`)}
                  />
                )}
              </div>
              </div>
              );
            })}
          </div>
        )}
      {incrModelId && (
        <IncrementalRefreshDialog modelId={incrModelId} onClose={() => setIncrModelId(null)} />
      )}
      {moving && (
        <MoveToWorkspaceModal
          title={`Move "${moving.name}"`}
          currentId={moving.workspace_id}
          options={wsOptions.filter((o) => o.role === 'admin' || o.role === 'editor')}
          onSubmit={moveModel}
          onClose={() => setMoving(null)}
        />
      )}
      {sharing && (
        <ShareWithWorkspacesModal
          title={`Share "${sharing.name}" with…`}
          options={wsOptions.filter((o) => o.id !== sharing.workspace_id)}
          initial={sharing.shared_in || []}
          onSubmit={shareModel}
          onClose={() => setSharing(null)}
        />
      )}
      </main>
    </div>
  );
}

const primaryBtn = {
  padding: '8px 16px', fontSize: 14, fontWeight: 600, border: 'none',
  borderRadius: 6, background: 'var(--accent-primary)', color: '#fff', cursor: 'pointer',
};
const secondaryBtn = {
  padding: '8px 16px', fontSize: 14, background: 'var(--bg-panel)', color: 'var(--text-secondary)',
  border: '1px solid var(--border-default)', borderRadius: 6, cursor: 'pointer',
};
const inputStyle = {
  width: '100%', padding: '8px 10px', border: '1px solid var(--border-default)',
  borderRadius: 6, fontSize: 14, outline: 'none', boxSizing: 'border-box',
};
const labelStyle = { display: 'block', fontSize: 13, color: 'var(--text-secondary)', marginBottom: 4, fontWeight: 500 };
// A row is just a centred card; JoinLayer draws the relations over the space
// either side of it.
const joinRowStyle = { display: 'flex', justifyContent: 'center' };
// Outside the active workspace: dimmed, never hidden — see Datasources.
const cardMenuWrap = { position: 'relative' };
const cardMenuPanel = {
  position: 'absolute', top: 'calc(100% + 4px)', right: 0, zIndex: 20,
  minWidth: 220, padding: 4,
  background: 'var(--bg-panel)', border: '1px solid var(--border-default)',
  borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
  display: 'flex', flexDirection: 'column',
};
const cardMenuItem = {
  display: 'flex', alignItems: 'center', gap: 8,
  padding: '8px 12px', fontSize: 13,
  background: 'transparent', border: 'none', borderRadius: 4,
  color: 'var(--text-secondary)', cursor: 'pointer', textAlign: 'left',
  whiteSpace: 'nowrap', transition: 'background 0.12s',
};
const hoverOn = (e) => { e.currentTarget.style.background = 'var(--bg-hover)'; };
const hoverOff = (e) => { e.currentTarget.style.background = 'transparent'; };
const sharedBadge = { display: 'inline-block', marginTop: 4, fontSize: 11, color: 'var(--text-muted)', border: '1px solid var(--border-default)', borderRadius: 4, padding: '1px 6px' };
const cardStyle = { width: '100%', maxWidth: 760, flexShrink: 0, flexWrap: 'wrap', rowGap: 10,
  backgroundColor: 'var(--bg-panel)', padding: '16px 20px', borderRadius: 8,
  border: '1px solid var(--border-default)', display: 'flex', alignItems: 'center', gap: 12,
};
const cardStyleMenuOpen = { ...cardStyle, position: 'relative', zIndex: 10 };
