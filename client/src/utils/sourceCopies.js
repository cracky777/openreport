// Words for the copies a model combining sources reads its databases through
// (components/SourceCopies). Kept apart so they can be tested without a DOM.

export const REFRESH_LABELS = {
  manual: 'Manually',
  hourly: 'Every hour',
  daily: 'Every day',
  weekly: 'Every week',
};

const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

// "3 minutes ago", "2 hours ago", "on 12/03/2026" — how old a copy is.
export function ago(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${plural(Math.round(s / 60), 'minute')} ago`;
  if (s < 86400) return `${plural(Math.round(s / 3600), 'hour')} ago`;
  if (s < 7 * 86400) return `${plural(Math.round(s / 86400), 'day')} ago`;
  return `on ${new Date(t).toLocaleDateString()}`;
}

// One line on a source's copy: { text, tone: 'ok' | 'pending' | 'error' }.
export function copySummary(source, now = Date.now()) {
  const tables = plural(source.tables, 'table');
  if (source.status === 'building') return { text: `copying ${tables}…`, tone: 'pending' };
  if (!source.builtAt) {
    return source.status === 'failed'
      ? { text: 'the copy failed', tone: 'error' }
      : { text: `${tables} to copy — made when the model is saved or first queried`, tone: 'pending' };
  }
  const made = `${plural(source.rows, 'row')} from ${tables}, copied ${ago(source.builtAt, now)}`;
  return source.status === 'failed'
    ? { text: `${made} — the last refresh failed`, tone: 'error' }
    : { text: made, tone: 'ok' };
}
