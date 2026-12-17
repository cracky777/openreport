import { useEffect, useRef, useState } from 'react';
import { TbHistory, TbTrash, TbPlus } from 'react-icons/tb';

// The history of an assistant's conversations, from its header: the earlier
// ones to open again, each to delete. Only the user's own: the server answers
// for no one else (server utils/ai/conversations.js).

function when(at) {
  const d = new Date(String(at || '').replace(' ', 'T') + (String(at).endsWith('Z') ? '' : 'Z'));
  if (Number.isNaN(d.getTime())) return '';
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days < 1) return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/**
 * @param {object} history   useConversationHistory
 * @param {object} btnStyle  the header's icon button style, for the same look
 * @param {number} size      the icon size of the header
 */
export default function ConversationHistory({ history, btnStyle, size = 16 }) {
  const [open, setOpen] = useState(false);
  // Where the menu stands on screen. Hung under the button inside the panel,
  // a narrow assistant panel (the report editor's) cut its left half off: it
  // is placed in the window instead, kept inside it.
  const [place, setPlace] = useState(null);
  const boxRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  if (!history?.enabled) return null;

  const toggle = () => {
    if (!open) {
      history.refresh();
      const r = boxRef.current?.getBoundingClientRect();
      if (r) {
        const width = Math.min(MENU_WIDTH, window.innerWidth - 2 * MARGIN);
        const left = Math.max(MARGIN, Math.min(r.right - width, window.innerWidth - width - MARGIN));
        setPlace({ top: r.bottom + 6, left, width });
      }
    }
    setOpen((v) => !v);
  };
  return (
    <span ref={boxRef} style={{ position: 'relative', display: 'inline-flex' }}>
      <button type="button" style={btnStyle} onClick={toggle} title="Conversation history" aria-label="Conversation history" aria-expanded={open}>
        <TbHistory size={size} />
      </button>
      {open && (
        <div role="menu" style={place ? { ...menuStyle, ...fixedAt(place) } : menuStyle}>
          <div style={headStyle}>
            <span>Your conversations</span>
            <button type="button" style={newBtn} onClick={() => { history.startNew(); setOpen(false); }}><TbPlus size={13} /> New</button>
          </div>
          <div style={listStyle}>
            {history.list.length === 0 && <div style={emptyStyle}>No earlier conversation yet.</div>}
            {history.list.map((c) => {
              const current = c.id === history.currentId;
              return (
                <div key={c.id} style={rowStyle(current)} className="btn-hover">
                  <button type="button" role="menuitem" style={rowBtn} onClick={() => { history.open(c.id); setOpen(false); }}
                    title={c.title || 'Untitled conversation'}>
                    <span style={titleStyle}>{c.title || 'Untitled conversation'}</span>
                    <span style={metaStyle}>{current ? 'Open now · ' : ''}{when(c.updatedAt)} · {c.messageCount} message{c.messageCount > 1 ? 's' : ''}</span>
                  </button>
                  <button type="button" style={delBtn} onClick={() => history.remove(c.id)} title="Delete this conversation" aria-label="Delete this conversation">
                    <TbTrash size={14} />
                  </button>
                </div>
              );
            })}
          </div>
          <div style={footStyle}>
            Only you can see them{history.keptDays ? ` · kept ${history.keptDays} days` : ''}. Every assistant can look back through them for you.
          </div>
        </div>
      )}
    </span>
  );
}

const MENU_WIDTH = 320;
const MARGIN = 8;
const fixedAt = ({ top, left, width }) => ({ position: 'fixed', top, left, right: 'auto', width, maxWidth: 'none' });
const menuStyle = {
  position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 400, width: MENU_WIDTH, maxWidth: '80vw',
  display: 'flex', flexDirection: 'column', borderRadius: 12, border: '1px solid var(--border-default)',
  background: 'var(--bg-panel)', boxShadow: 'var(--shadow-lg)', overflow: 'hidden', textAlign: 'left',
};
const headStyle = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px',
  fontSize: 12.5, fontWeight: 700, color: 'var(--text-primary)', borderBottom: '1px solid var(--border-subtle)',
};
const newBtn = {
  display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 8px', fontSize: 12, borderRadius: 6, cursor: 'pointer',
  border: '1px solid var(--border-default)', background: 'transparent', color: 'var(--text-secondary)',
};
const listStyle = { maxHeight: 340, overflowY: 'auto', padding: 4 };
const emptyStyle = { padding: '14px 10px', fontSize: 12.5, color: 'var(--text-muted)' };
const rowStyle = (current) => ({
  display: 'flex', alignItems: 'center', gap: 4, borderRadius: 8,
  background: current ? 'var(--accent-primary-soft)' : 'transparent',
});
const rowBtn = {
  flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, padding: '7px 8px',
  border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left',
};
const titleStyle = { fontSize: 13, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
const metaStyle = { fontSize: 11.5, color: 'var(--text-muted)' };
const delBtn = {
  display: 'inline-flex', padding: 6, marginRight: 2, borderRadius: 6, cursor: 'pointer',
  border: 'none', background: 'transparent', color: 'var(--text-muted)', flexShrink: 0,
};
const footStyle = { padding: '8px 12px', fontSize: 11.5, lineHeight: 1.4, color: 'var(--text-muted)', borderTop: '1px solid var(--border-subtle)' };
