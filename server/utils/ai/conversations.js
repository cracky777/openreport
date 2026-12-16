// The assistants' conversations, kept per user on the server: each assistant
// (report editor, AI studio, Let's Talk, model editor, Help) resumes where the
// user left it, "New conversation" files the current one in its history, and
// any assistant may look back through the SAME user's conversations
// (`recall_conversations`). Every read and write here is keyed on the user it
// is given — there is no path from one user to another's conversations, an
// admin's included.
//
// What is kept: the words and the cards (proposals and what the user did with
// them), never the rows an answer read from the cache, nor images — the
// history is not a second copy of the data. Kept `days` days after its last
// message (Admin → AI), 90 by default.

const { v4: uuidv4 } = require('uuid');
const db = require('../../db');
const { getSetting, setSetting } = require('../settingsHelper');

// The assistant a conversation was held with, and what it was about.
const SURFACES = {
  editor: { context: 'report', label: 'Report editor' },
  studio: { context: 'report', label: 'AI studio' },
  talk: { context: 'model', label: "Let's Talk" },
  model: { context: 'model', label: 'Model editor' },
  help: { context: null, label: 'Help' },
};
const PARTS = new Set(['main', 'model']);

const HISTORY_DAYS_DEFAULT = 90;
const HISTORY_DAYS_MIN = 1;
const HISTORY_DAYS_MAX = 3650;
const MAX_MESSAGES = 400;
const MAX_TEXT = 8000;
const MAX_STORED_CHARS = 400_000;
const MAX_LISTED = 100;
const ID = /^[A-Za-z0-9-]{8,64}$/;

db.exec(`CREATE TABLE IF NOT EXISTS ai_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id TEXT,
  surface TEXT NOT NULL,
  context_id TEXT,
  title TEXT NOT NULL DEFAULT '',
  messages TEXT NOT NULL DEFAULT '[]',
  message_count INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_ai_conversations_user ON ai_conversations (user_id, surface, context_id, updated_at DESC)');

function historyDays() {
  const n = Math.round(Number(getSetting('ai_history_days', HISTORY_DAYS_DEFAULT)));
  return Number.isFinite(n) ? Math.min(HISTORY_DAYS_MAX, Math.max(HISTORY_DAYS_MIN, n)) : HISTORY_DAYS_DEFAULT;
}
function setHistoryDays(days) {
  const n = Math.round(Number(days));
  if (!Number.isFinite(n)) return historyDays();
  setSetting('ai_history_days', Math.min(HISTORY_DAYS_MAX, Math.max(HISTORY_DAYS_MIN, n)));
  purgeExpired({ force: true });
  return historyDays();
}

// Run at most once an hour, on the way through: no timer to keep alive.
let lastPurge = 0;
function purgeExpired({ force = false } = {}) {
  if (!force && Date.now() - lastPurge < 3600_000) return 0;
  lastPurge = Date.now();
  return db.prepare("DELETE FROM ai_conversations WHERE updated_at < datetime('now', ?)").run(`-${historyDays()} days`).changes;
}

// Keys that hold data read from a source, or pictures: never stored, at any depth.
const DROPPED = new Set(['reads', 'images', 'rows', 'sampleRows', 'previewRows', 'sample', 'samples', 'data', 'lineage']);
function scrub(value, depth = 0) {
  if (depth > 12) return null;
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) if (!DROPPED.has(k)) out[k] = scrub(v, depth + 1);
    return out;
  }
  return value;
}

/** The messages as kept: role, words, cards and their outcomes; nothing read from the data. */
function cleanMessages(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const m of list.slice(-MAX_MESSAGES)) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const kept = scrub(m);
    kept.text = String(m.text || '').slice(0, MAX_TEXT);
    if (m.part !== undefined && !PARTS.has(m.part)) continue;
    out.push(kept);
  }
  // A conversation past the size kept loses its oldest turns, not its last.
  let json = JSON.stringify(out);
  while (json.length > MAX_STORED_CHARS && out.length > 1) {
    out.shift();
    json = JSON.stringify(out);
  }
  return out;
}

const titleOf = (messages) => {
  const first = messages.find((m) => m.role === 'user' && m.text && !m.review);
  return first ? first.text.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
};

const surfaceOk = (surface) => Object.prototype.hasOwnProperty.call(SURFACES, surface);
const contextOf = (surface, contextId) => (SURFACES[surface].context ? (typeof contextId === 'string' && contextId ? contextId.slice(0, 64) : null) : null);

function row2meta(r) {
  return { id: r.id, surface: r.surface, contextId: r.context_id, title: r.title, messageCount: r.message_count, archived: !!r.archived, createdAt: r.created_at, updatedAt: r.updated_at };
}

/** The user's conversations with one assistant about one thing, newest first (no messages). */
function list(userId, { surface, contextId } = {}) {
  purgeExpired();
  if (!surfaceOk(surface)) return [];
  const ctx = contextOf(surface, contextId);
  return db.prepare(`SELECT id, surface, context_id, title, message_count, archived, created_at, updated_at FROM ai_conversations
    WHERE user_id = ? AND surface = ? AND context_id IS ? AND message_count > 0 ORDER BY updated_at DESC LIMIT ?`)
    .all(userId, surface, ctx, MAX_LISTED).map(row2meta);
}

/** One of the user's conversations, with its messages; null when it is not theirs. */
function get(userId, id) {
  if (!ID.test(String(id || ''))) return null;
  const r = db.prepare('SELECT * FROM ai_conversations WHERE id = ? AND user_id = ?').get(id, userId);
  if (!r) return null;
  let messages = [];
  try { messages = JSON.parse(r.messages); } catch { messages = []; }
  return { ...row2meta(r), messages };
}

/** The conversation open with this assistant about this thing (the latest not filed), or null. */
function current(userId, { surface, contextId } = {}) {
  purgeExpired();
  if (!surfaceOk(surface)) return null;
  const r = db.prepare(`SELECT id FROM ai_conversations WHERE user_id = ? AND surface = ? AND context_id IS ? AND archived = 0
    ORDER BY updated_at DESC LIMIT 1`).get(userId, surface, contextOf(surface, contextId));
  return r ? get(userId, r.id) : null;
}

/**
 * Saves the conversation under its id, for this user only: an id that is
 * another user's is refused (null), never overwritten. Saved, it is the open
 * one for its assistant and subject: the others there are filed in the history.
 */
function save(userId, orgId, { id, surface, contextId, messages }) {
  if (!ID.test(String(id || '')) || !surfaceOk(surface)) return null;
  const kept = cleanMessages(messages);
  if (!kept) return null;
  const ctx = contextOf(surface, contextId);
  const existing = db.prepare('SELECT user_id, surface, context_id FROM ai_conversations WHERE id = ?').get(id);
  if (existing && (existing.user_id !== userId || existing.surface !== surface || existing.context_id !== ctx)) return null;
  db.transaction(() => {
    if (existing) {
      db.prepare("UPDATE ai_conversations SET title = ?, messages = ?, message_count = ?, archived = 0, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ? AND user_id = ?")
        .run(titleOf(kept), JSON.stringify(kept), kept.length, id, userId);
    } else {
      db.prepare("INSERT INTO ai_conversations (id, user_id, organization_id, surface, context_id, title, messages, message_count, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now'))")
        .run(id, userId, orgId || null, surface, ctx, titleOf(kept), JSON.stringify(kept), kept.length);
    }
    db.prepare('UPDATE ai_conversations SET archived = 1 WHERE user_id = ? AND surface = ? AND context_id IS ? AND id != ? AND archived = 0')
      .run(userId, surface, ctx, id);
    // An empty conversation is not history: one left empty is dropped.
    db.prepare('DELETE FROM ai_conversations WHERE user_id = ? AND message_count = 0 AND id != ?').run(userId, id);
  })();
  return get(userId, id);
}

/** Files the conversation in the history ("New conversation"). */
function archive(userId, id) {
  if (!ID.test(String(id || ''))) return false;
  return db.prepare('UPDATE ai_conversations SET archived = 1 WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

function remove(userId, id) {
  if (!ID.test(String(id || ''))) return false;
  return db.prepare('DELETE FROM ai_conversations WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

function removeAll(userId) {
  return db.prepare('DELETE FROM ai_conversations WHERE user_id = ?').run(userId).changes;
}

const MAX_RECALLED = 5;
const MAX_EXCERPTS = 3;
const EXCERPT_CHARS = 500;

/**
 * The user's other conversations that speak of `query`: each with the
 * exchanges that match (the question and the answer, words only). Never
 * another user's; never one about a report or model the user can no longer
 * open (`nameOf(contextType, contextId)` gives its name, or null when they
 * cannot open it); never the conversation asking.
 */
function recall(userId, { query, excludeId = null, nameOf = () => '', surface = null } = {}) {
  purgeExpired();
  const words = String(query || '').toLowerCase().split(/[^\p{L}\p{N}_-]+/u).filter((w) => w.length > 1).slice(0, 8);
  const rows = db.prepare(`SELECT * FROM ai_conversations WHERE user_id = ? AND id IS NOT ? AND message_count > 0
    ${surface && surfaceOk(surface) ? 'AND surface = ?' : ''} ORDER BY updated_at DESC LIMIT 300`)
    .all(...[userId, excludeId, ...(surface && surfaceOk(surface) ? [surface] : [])]);
  const found = [];
  for (const r of rows) {
    const kind = SURFACES[r.surface] && SURFACES[r.surface].context;
    const name = kind && r.context_id ? nameOf(kind, r.context_id) : '';
    if (name === null || name === undefined || name === false) continue;
    let messages = [];
    try { messages = JSON.parse(r.messages); } catch { continue; }
    const hit = (t) => words.length === 0 || words.some((w) => String(t || '').toLowerCase().includes(w));
    const excerpts = [];
    let score = 0;
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (m.role !== 'user' || !hit(m.text) && !hit(messages[i + 1] && messages[i + 1].text)) continue;
      const reply = messages[i + 1] && messages[i + 1].role === 'assistant' ? messages[i + 1].text : '';
      score += words.filter((w) => `${m.text} ${reply}`.toLowerCase().includes(w)).length || 1;
      if (excerpts.length < MAX_EXCERPTS) excerpts.push({ asked: String(m.text).slice(0, EXCERPT_CHARS), answered: String(reply || '').slice(0, EXCERPT_CHARS) });
    }
    if (!excerpts.length && !(words.length && hit(r.title))) continue;
    found.push({ score: score + (hit(r.title) ? 1 : 0), conversation: { assistant: SURFACES[r.surface].label, about: kind ? `${kind} ${JSON.stringify(name || '')}` : null, title: r.title, lastMessageAt: r.updated_at, excerpts } });
  }
  found.sort((a, b) => b.score - a.score);
  return found.slice(0, MAX_RECALLED).map((f) => f.conversation);
}

module.exports = {
  SURFACES, HISTORY_DAYS_DEFAULT, HISTORY_DAYS_MIN, HISTORY_DAYS_MAX,
  historyDays, setHistoryDays, purgeExpired, cleanMessages,
  list, get, current, save, archive, remove, removeAll, recall, newId: uuidv4,
};
