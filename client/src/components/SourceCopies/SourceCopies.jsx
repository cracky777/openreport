import { useCallback, useEffect, useState } from 'react';
import { TbDatabaseExport, TbRefresh, TbAlertTriangle } from 'react-icons/tb';
import api from '../../utils/api';
import { toast } from '../Toast/toast';
import { copySummary, REFRESH_LABELS } from '../../utils/sourceCopies';

const box = {
  padding: '10px 12px', marginBottom: 12, borderRadius: 6, fontSize: 13,
  background: 'var(--bg-subtle)', border: '1px solid var(--border-default)',
};
const head = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 };
const title = { fontWeight: 600, color: 'var(--text-primary)', display: 'inline-flex', alignItems: 'center', gap: 6 };
const intro = { color: 'var(--text-muted)', margin: '0 0 8px', lineHeight: 1.45 };
const row = { display: 'flex', alignItems: 'baseline', gap: 8, padding: '3px 0', color: 'var(--text-primary)' };
const muted = { color: 'var(--text-muted)' };
const warn = { color: 'var(--state-warning, #b45309)', display: 'inline-flex', alignItems: 'center', gap: 4 };
const danger = { color: 'var(--state-danger)' };
const select = {
  fontSize: 13, padding: '2px 6px', borderRadius: 6,
  border: '1px solid var(--border-default)', background: 'var(--bg-input)', color: 'var(--text-primary)',
};
const refreshBtn = {
  marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4,
  color: 'var(--accent-primary)', background: 'var(--accent-primary-soft)', border: '1px solid var(--accent-primary-border)',
  cursor: 'pointer', fontSize: 13, fontWeight: 600, padding: '3px 10px', borderRadius: 6,
};

// The copies a model combining sources reads its databases through: when each
// was made, how many rows, what was cut, and how often they are made again.
// Nothing shows for a model that copies nothing (no database among several
// sources). `reloadKey` changes when the sources or tables change.
export default function SourceCopies({ modelId, reloadKey }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.get(`/models/${modelId}/copies`)
    .then((res) => setState(res.data))
    .catch(() => setState(null)), [modelId]);
  useEffect(() => { load(); }, [load, reloadKey]);
  // A copy being made shows its outcome without a reload.
  const building = state?.sources.some((s) => s.status === 'building');
  useEffect(() => {
    if (!building) return undefined;
    const t = setTimeout(load, 3000);
    return () => clearTimeout(t);
  }, [building, state, load]);

  if (!state || !state.sources.length) return null;

  const refreshNow = async () => {
    setBusy(true);
    try {
      const res = await api.post(`/models/${modelId}/copies/refresh`);
      setState(res.data);
      toast('Copies refreshed', 'success');
    } catch (err) {
      if (err.response?.data?.sources) setState(err.response.data);
      toast(err.response?.data?.error || 'The copies could not be refreshed');
    } finally {
      setBusy(false);
    }
  };
  const setRefresh = async (refresh) => {
    try {
      const res = await api.put(`/models/${modelId}/copies`, { refresh });
      setState(res.data);
    } catch (err) {
      toast(err.response?.data?.error || 'Could not change how often the copies are made');
    }
  };

  return (
    <div style={box} aria-label="Copies of databases">
      <div style={head}>
        <span style={title}><TbDatabaseExport size={15} /> Copies of databases</span>
        <label style={muted}>
          Refresh{' '}
          <select value={state.refresh} onChange={(e) => setRefresh(e.target.value)} style={select} aria-label="How often the copies are made">
            {state.choices.map((c) => <option key={c} value={c}>{REFRESH_LABELS[c] || c}</option>)}
          </select>
        </label>
        <button className="btn-hover" onClick={refreshNow} disabled={busy} style={{ ...refreshBtn, opacity: busy ? 0.6 : 1 }}>
          <TbRefresh size={14} /> {busy ? 'Refreshing…' : 'Refresh now'}
        </button>
      </div>
      <p style={intro}>
        This model combines several sources, so it reads each database through a copy of the tables it uses.
        Visuals show the data as of the last copy.
      </p>
      {state.sources.map((s) => {
        const sum = copySummary(s);
        return (
          <div key={s.datasourceId}>
            <div style={row}>
              <strong>{s.name}</strong>
              <span style={sum.tone === 'error' ? danger : muted}>{sum.text}</span>
            </div>
            {s.truncated.length > 0 && (
              <div style={warn}>
                <TbAlertTriangle size={13} />
                Cut at the row limit: {s.truncated.join(', ')}. Filter or aggregate these tables in the database to bring them in whole.
              </div>
            )}
            {s.error && <div style={danger}>{s.error}</div>}
          </div>
        );
      })}
    </div>
  );
}
