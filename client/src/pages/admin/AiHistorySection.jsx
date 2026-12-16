import { useEffect, useState } from 'react';
import { TbHistory } from 'react-icons/tb';
import api from '../../utils/api';
import { toast } from '../../components/Toast/toast';

// How long the assistants keep each user's conversations after their last
// message (server utils/ai/conversations.js). The admin sets the duration and
// reads nothing: each user's conversations are theirs alone.
export default function AiHistorySection() {
  const [days, setDays] = useState('');
  const [saved, setSaved] = useState(null);
  const [bounds, setBounds] = useState({ min: 1, max: 3650 });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get('/admin/settings/ai-history')
      .then(({ data }) => { setDays(String(data.days)); setSaved(data.days); setBounds({ min: data.min, max: data.max }); })
      .catch(() => { /* not an admin of the instance: the section stays empty */ });
  }, []);

  const save = async () => {
    setBusy(true);
    try {
      const { data } = await api.put('/admin/settings/ai-history', { days: Number(days) });
      setDays(String(data.days));
      setSaved(data.days);
      toast(`Conversations are kept ${data.days} days`, 'success');
    } catch (err) {
      toast(err.response?.data?.error || 'The setting could not be saved');
    } finally {
      setBusy(false);
    }
  };

  if (saved === null) return null;
  return (
    <section style={card}>
      <div style={cardTitle}><TbHistory size={16} /> Conversation history</div>
      <p style={text}>
        Each user finds their conversations with the assistants again, and every assistant can look back through that user's own conversations — never another user's, an admin's included. Only words and cards are kept, never the rows read from the data.
      </p>
      <label style={row}>
        Keep each conversation
        <input type="number" min={bounds.min} max={bounds.max} value={days} onChange={(e) => setDays(e.target.value)} style={input} aria-label="Days kept" />
        days after its last message
        <button type="button" className="btn-hover btn-hover-primary" style={{ ...btn, opacity: busy || String(saved) === days || !days ? 0.5 : 1 }} onClick={save} disabled={busy || String(saved) === days || !days}>Save</button>
      </label>
    </section>
  );
}

const card = { backgroundColor: 'var(--bg-panel)', padding: 20, borderRadius: 8, border: '1px solid var(--border-default)', marginBottom: 20 };
const cardTitle = { fontSize: 14, fontWeight: 600, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 };
const text = { margin: '0 0 12px', fontSize: 13, lineHeight: 1.5, color: 'var(--text-secondary)', maxWidth: 720 };
const row = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 13, color: 'var(--text-primary)' };
const input = { width: 80, padding: '6px 8px', fontSize: 13, borderRadius: 6, border: '1px solid var(--border-default)', background: 'var(--bg-input)', color: 'var(--text-primary)' };
const btn = { padding: '6px 14px', fontSize: 13, borderRadius: 6, border: 'none', background: 'var(--accent-primary)', color: '#fff', cursor: 'pointer', marginLeft: 4 };
