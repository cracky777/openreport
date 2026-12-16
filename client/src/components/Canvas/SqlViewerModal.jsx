import { useState } from 'react';
import { TbCopy, TbX } from 'react-icons/tb';

// The SQL a visual runs, in a modal with a Copy button: the editor's widgets
// (Canvas/WidgetItem) and Let's Talk's visuals (Talk/ExportableVisual).
// `sql` null while it is being fetched.

const _hs17 = {
      position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', zIndex: 9999,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    };

const _hs18 = {
        background: 'var(--bg-panel)', border: '1px solid var(--border-default)', borderRadius: 10,
        width: 'min(720px, 92vw)', maxHeight: '80vh', display: 'flex', flexDirection: 'column',
        boxShadow: '0 12px 40px rgba(0,0,0,0.25)',
      };

const _hs19 = {
          padding: '12px 14px', borderBottom: '1px solid var(--border-default)',
          display: 'flex', alignItems: 'center', gap: 10,
        };

const _hs20 = { fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' };

const _hs21 = { flex: 1 };

const _hs22 = {
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: 26, height: 26, padding: 0, borderRadius: 6,
            background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-disabled)',
          };

const _hs23 = {
          margin: 0, padding: 14, overflow: 'auto', flex: 1,
          fontSize: 12, lineHeight: 1.5,
          fontFamily: "'JetBrains Mono', 'Fira Code', Consolas, monospace",
          color: 'var(--text-primary)', background: 'var(--bg-subtle)',
          whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        };

export default function SqlViewerModal({ sql, onClose }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(sql || '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard blocked — silently ignore */ }
  };
  return (
    <div onClick={onClose} style={_hs17}>
      <div onClick={(e) => e.stopPropagation()} style={_hs18}>
        <div style={_hs19}>
          <span style={_hs20}>SQL query</span>
          <span style={_hs21} />
          <button onClick={handleCopy} style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '5px 10px', fontSize: 12, fontWeight: 500,
            background: copied ? 'var(--state-success-soft)' : 'var(--bg-subtle)',
            color: copied ? 'var(--state-success)' : 'var(--text-secondary)',
            border: '1px solid var(--border-default)', borderRadius: 6, cursor: 'pointer',
          }}>
            <TbCopy size={13} />
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button onClick={onClose} style={_hs22}>
            <TbX size={14} />
          </button>
        </div>
        <pre style={_hs23}>
          {sql === null ? 'Loading…' : (sql || '(no SQL captured for this widget)')}
        </pre>
      </div>
    </div>
  );
}
