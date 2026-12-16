// The user guide (server/utils/ai/help.md) arranged for a reader: its
// sections grouped into chapters, a search that says where it matched, and
// the inline marks a reader is helped by (a shortcut as keys, "see <topic>"
// as a link). The guide itself stays one flat list: it is also what every
// assistant answers from.

export const CHAPTERS = [
  { id: 'start', title: 'Getting started', blurb: 'How the app is laid out, who can do what, and where to find things.', topics: ['journey', 'roles', 'workspaces', 'account'] },
  { id: 'data', title: 'Bring your data in', blurb: 'Connect a database, import a file or another tool’s report.', topics: ['datasources', 'file-upload', 'accounting', 'import'] },
  { id: 'models', title: 'Data models', blurb: 'Tables, joins, the fields people report on, and who sees which rows.', topics: ['models', 'fields', 'rls', 'rollup-cache'] },
  { id: 'reports', title: 'Build a report', blurb: 'Visuals, filters, pages and the look of a report.', topics: ['reports', 'editor', 'visuals', 'property-panel', 'sorting-topn', 'filters', 'interactions', 'pages', 'report-settings', 'saving', 'custom-visuals'] },
  { id: 'share', title: 'Read and share', blurb: 'Open a report, export it, share it with a link or on a website.', topics: ['viewer', 'export', 'sharing'] },
  { id: 'automate', title: 'Automate', blurb: 'Refresh on a schedule, get alerted, script with the API.', topics: ['schedules', 'alerts', 'api-tokens'] },
  { id: 'admin', title: 'Administration', blurb: 'Users, settings and the instance as a whole.', topics: ['admin'] },
  { id: 'ai', title: 'The AI assistant', blurb: 'Optional: ask instead of clicking. Everything above works without it.', topics: ['ai-access', 'ai-editor', 'ask', 'ai-history', 'chat-mode'], ai: true },
];

/**
 * Sections → chapters, in the chapters' order; a section no chapter names
 * (a newer guide) lands in "More topics" rather than disappearing.
 * @param {{id,title,body}[]} sections
 * @param {{ ai?: boolean }} opts ai: false leaves the AI chapter out
 */
export function guideChapters(sections, { ai = true } = {}) {
  const byId = new Map((sections || []).map((s) => [s.id, s]));
  const placed = new Set();
  const chapters = [];
  for (const c of CHAPTERS) {
    if (c.ai && !ai) { c.topics.forEach((t) => placed.add(t)); continue; }
    const list = c.topics.filter((t) => byId.has(t)).map((t) => { placed.add(t); return byId.get(t); });
    if (list.length) chapters.push({ ...c, sections: list });
  }
  const rest = (sections || []).filter((s) => !placed.has(s.id));
  if (rest.length) chapters.push({ id: 'more', title: 'More topics', blurb: '', sections: rest });
  return chapters;
}

/** The sections in reading order, each with its chapter. */
export function readingOrder(chapters) {
  return chapters.flatMap((c) => c.sections.map((s) => ({ ...s, chapter: c })));
}

// The guide's marks, removed for a plain-text snippet.
const plain = (text) => String(text || '').replace(/\*\*|`/g, '').replace(/^\s*(?:-|\d+\.)\s+/gm, '');

/**
 * Sections matching every word of the query (title or body, any case), the
 * title matches first, each with a snippet around the first word found.
 * @returns {{ section, chapter, snippet: string }[]}
 */
export function searchGuide(ordered, query, { around = 70 } = {}) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits = [];
  for (const s of ordered) {
    const title = s.title.toLowerCase();
    const body = plain(s.body).replace(/\s+/g, ' ');
    const lower = body.toLowerCase();
    if (!words.every((w) => title.includes(w) || lower.includes(w))) continue;
    const at = words.map((w) => lower.indexOf(w)).filter((i) => i >= 0).sort((a, b) => a - b)[0];
    let snippet = '';
    if (at !== undefined) {
      const from = Math.max(0, at - around);
      const to = Math.min(body.length, at + around * 2);
      snippet = `${from > 0 ? '…' : ''}${body.slice(from, to).trim()}${to < body.length ? '…' : ''}`;
    } else {
      snippet = body.slice(0, around * 3) + (body.length > around * 3 ? '…' : '');
    }
    hits.push({ section: s, chapter: s.chapter, snippet, inTitle: words.some((w) => title.includes(w)) });
  }
  return hits.sort((a, b) => Number(b.inTitle) - Number(a.inTitle)).map(({ inTitle, ...h }) => h);
}

/** Splits text around the query's words, for highlighting: [{ text, hit }]. */
export function markWords(text, query) {
  const words = String(query || '').split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return [{ text, hit: false }];
  const re = new RegExp(`(${words.join('|')})`, 'gi');
  // split keeps the matches at the odd places
  return String(text).split(re).map((p, i) => ({ text: p, hit: i % 2 === 1 })).filter((p) => p.text !== '');
}

// Inline marks of a guide line, in reading order:
// **bold**, `code`, a shortcut (Ctrl+Z, Alt+←), "see <topic>" naming a section.
const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\b(?:Ctrl|Alt|Shift|Cmd)\+(?:[A-Z0-9]\b|[←→↑↓]|Enter|Esc)|\bsee [a-z][a-z0-9-]+)/g;

/**
 * A guide line → [{ kind: 'text'|'bold'|'code'|'keys'|'link', text, keys?, id? }].
 * "see x" is a link only when x is a known topic.
 */
export function guideInline(text, topics = new Set()) {
  const out = [];
  for (const p of String(text || '').split(INLINE)) {
    if (!p) continue;
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) out.push({ kind: 'bold', text: p.slice(2, -2) });
    else if (p.startsWith('`') && p.endsWith('`') && p.length > 2) out.push({ kind: 'code', text: p.slice(1, -1) });
    else if (/^(?:Ctrl|Alt|Shift|Cmd)\+/.test(p)) out.push({ kind: 'keys', text: p, keys: p.split('+') });
    else if (p.startsWith('see ') && topics.has(p.slice(4))) out.push({ kind: 'text', text: 'see ' }, { kind: 'link', text: p.slice(4), id: p.slice(4) });
    else out.push({ kind: 'text', text: p });
  }
  return out;
}

// "Who: admins and editors. Where: user menu → Alerts" — the facts a reader
// looks for first, set apart from the steps.
const META = /^(Who|Where)(?: [^:]{0,20})?:\s/;
export const isMetaLine = (text) => META.test(String(text || ''));

/**
 * A bullet's short lead ("Report filters (apply to every visual): …" stays
 * as is; "Text: Shapes → Text…" → lead "Text") for a bolder start.
 * @returns {{ lead: string|null, rest: string }}
 */
export function bulletLead(text) {
  const s = String(text || '');
  const m = /^([^:*`]{2,32}):\s+(.*)$/s.exec(s);
  if (!m || /[.!?]/.test(m[1])) return { lead: null, rest: s };
  return { lead: m[1], rest: m[2] };
}
