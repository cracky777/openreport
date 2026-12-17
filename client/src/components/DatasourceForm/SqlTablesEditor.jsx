import { useState } from 'react';
import { TbPlus, TbTrash, TbPlayerPlay, TbTableAlias, TbChevronDown, TbChevronRight } from 'react-icons/tb';
import { nextSqlTableName, sqlTableProblem } from '../../utils/sqlTables';

const section = { marginTop: 4, marginBottom: 16, border: '1px solid var(--border-default)', borderRadius: 8, background: 'var(--bg-panel)' };
const head = {
  display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '10px 12px', border: 'none', background: 'transparent',
  cursor: 'pointer', fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', textAlign: 'left',
};
const count = { marginLeft: 'auto', fontSize: 12, fontWeight: 500, color: 'var(--text-muted)' };
const body = { padding: '0 12px 12px' };
const intro = { fontSize: 13, color: 'var(--text-muted)', margin: '0 0 10px', lineHeight: 1.45 };
const card = { border: '1px solid var(--border-default)', borderRadius: 6, padding: 10, marginBottom: 10, background: 'var(--bg-subtle)' };
const row = { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 };
const nameInput = {
  flex: 1, padding: '6px 8px', fontSize: 13, borderRadius: 6, border: '1px solid var(--border-default)',
  background: 'var(--bg-input)', color: 'var(--text-primary)', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
};
const sqlInput = {
  width: '100%', minHeight: 120, padding: 8, fontSize: 12.5, lineHeight: 1.5, borderRadius: 6, boxSizing: 'border-box', resize: 'vertical',
  border: '1px solid var(--border-default)', background: 'var(--bg-input)', color: 'var(--text-primary)',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', tabSize: 2,
};
const smallBtn = {
  display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', fontSize: 12.5, fontWeight: 600, borderRadius: 6,
  cursor: 'pointer', border: '1px solid var(--border-default)', background: 'var(--bg-panel)', color: 'var(--text-primary)',
};
const accentBtn = { ...smallBtn, color: 'var(--accent-primary)', borderColor: 'var(--accent-primary-border)', background: 'var(--accent-primary-soft)' };
const iconBtn = { ...smallBtn, padding: '4px 6px', color: 'var(--text-muted)' };
const problem = { fontSize: 12, color: 'var(--state-danger)', marginTop: 6 };
const errorBox = { fontSize: 12.5, color: 'var(--state-danger)', background: 'var(--state-danger-soft)', borderRadius: 6, padding: '6px 8px', marginTop: 8, whiteSpace: 'pre-wrap' };
const previewWrap = { marginTop: 8, maxHeight: 220, overflow: 'auto', border: '1px solid var(--border-default)', borderRadius: 6, background: 'var(--bg-panel)' };
const th = { position: 'sticky', top: 0, background: 'var(--bg-subtle)', padding: '4px 8px', fontSize: 12, textAlign: 'left', borderBottom: '1px solid var(--border-default)', whiteSpace: 'nowrap' };
const td = { padding: '3px 8px', fontSize: 12, borderBottom: '1px solid var(--border-subtle, #f1f5f9)', whiteSpace: 'nowrap', maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis' };
const typeTag = { fontWeight: 400, color: 'var(--text-muted)', marginLeft: 4 };

const shown = (v) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

// The SQL tables of a database connection: each a name and a read query, which
// models then pick like any table of the database. `preview(name, sql)`
// resolves to { columns, rows } or rejects with the database's error.
export default function SqlTablesEditor({ tables = [], onChange, preview }) {
  const [open, setOpen] = useState(tables.length > 0);
  const [previews, setPreviews] = useState({});

  const update = (i, patch) => onChange(tables.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const add = () => {
    onChange([...tables, { name: nextSqlTableName(tables), sql: 'SELECT\n  \nFROM ' }]);
    setOpen(true);
  };
  const remove = (i) => {
    onChange(tables.filter((_, j) => j !== i));
    setPreviews({});
  };
  const run = async (i) => {
    const t = tables[i];
    setPreviews((p) => ({ ...p, [i]: { loading: true } }));
    try {
      const res = await preview(t.name, t.sql);
      setPreviews((p) => ({ ...p, [i]: { columns: res.columns, rows: res.rows } }));
    } catch (err) {
      setPreviews((p) => ({ ...p, [i]: { error: err.response?.data?.error || err.message || 'The query failed' } }));
    }
  };

  return (
    <div style={section}>
      <button type="button" style={head} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? <TbChevronDown size={15} /> : <TbChevronRight size={15} />}
        <TbTableAlias size={16} /> SQL tables
        <span style={count}>{tables.length ? `${tables.length} table${tables.length > 1 ? 's' : ''}` : 'optional'}</span>
      </button>
      {open && (
        <div style={body}>
          <p style={intro}>
            Write a query and it becomes a table of this connection, which data models pick like the others.
            It is read live, as a view would be: each visual sends it to the database. Read queries only (SELECT or WITH), one per table, on this connection's own data: another project, dataset or database gets its own connection.
          </p>
          {tables.map((t, i) => {
            const issue = sqlTableProblem(t, tables);
            const p = previews[i];
            return (
              <div key={i} style={card}>
                <div style={row}>
                  <input
                    aria-label="SQL table name" value={t.name} style={nameInput} placeholder="table_name"
                    onChange={(e) => update(i, { name: e.target.value })}
                  />
                  <button type="button" className="btn-hover" style={accentBtn} onClick={() => run(i)} disabled={!!issue || p?.loading}>
                    <TbPlayerPlay size={13} /> {p?.loading ? 'Running…' : 'Preview'}
                  </button>
                  <button type="button" className="btn-hover" style={iconBtn} onClick={() => remove(i)} title={`Remove ${t.name || 'this SQL table'}`} aria-label={`Remove ${t.name || 'this SQL table'}`}>
                    <TbTrash size={14} />
                  </button>
                </div>
                <textarea
                  aria-label={`SQL of ${t.name || 'the table'}`} value={t.sql} style={sqlInput} spellCheck={false}
                  onChange={(e) => update(i, { sql: e.target.value })}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !issue) { e.preventDefault(); run(i); }
                  }}
                />
                {issue && <div style={problem}>{issue}</div>}
                {p?.error && <div role="alert" style={errorBox}>{p.error}</div>}
                {p?.rows && (
                  p.rows.length ? (
                    <div style={previewWrap}>
                      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                        <thead>
                          <tr>{p.columns.map((c) => <th key={c.column_name} style={th}>{c.column_name}<span style={typeTag}>{c.data_type}</span></th>)}</tr>
                        </thead>
                        <tbody>
                          {p.rows.map((r, k) => (
                            <tr key={k}>{p.columns.map((c) => <td key={c.column_name} style={td} title={shown(r[c.column_name])}>{shown(r[c.column_name])}</td>)}</tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : <div style={errorBox}>The query returns no row: a model could not read its columns.</div>
                )}
              </div>
            );
          })}
          <button type="button" className="btn-hover" style={smallBtn} onClick={add}><TbPlus size={13} /> Add a SQL table</button>
        </div>
      )}
    </div>
  );
}
