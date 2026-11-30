// What the assistants cost, measured without waiting for users: typical
// conversations played against the REAL provider, on a throwaway copy of the
// local data, each request counted by utils/ai/meter.js.
//
//   cd server && node scripts/aiBench.js [--runs 1] [--model claude-sonnet-5-5] [--email you@…]
//
// The copy: the app database (sqlite backup), the files the sources read, the
// rollups. A server is started on it (port 3399, the .env of server/ for the
// keys that decrypt the provider), the user's password is reset IN THE COPY
// only, and the user's own AI provider answers (`--model` overrides its model
// in the copy: price what the cloud would run). Scenarios run one after the
// other — the Claude subscription runs one binary at a time anyway. Prints
// the cost per scenario and per request; the copy is left in the scratch
// directory named at the end, to read again with aiUsageStats.js.
//
// Uses the Marché Plus demo model (prospect-model-retail) and, for the model
// assistant, the first model on imported files with several tables.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const RUNS = Math.max(1, Number(arg('runs', 1)));
const MODEL = arg('model', 'claude-sonnet-5-5');
const PORT = 3399;
const BASE = `http://127.0.0.1:${PORT}/api`;
const SRC = path.join(__dirname, '..', 'data');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'openreport-aibench-'));
const PASSWORD = 'bench-only-password';
const RETAIL = 'prospect-model-retail';
const SCREENSHOT = path.join(__dirname, '..', '..', 'docs', 'screenshots', 'viewer-dark.png');

// ── The copy ────────────────────────────────────────────────────────────────
async function copyData() {
  await new Database(path.join(SRC, 'open-report.db'), { readonly: true }).backup(path.join(DIR, 'open-report.db'));
  for (const sub of ['duckdb', 'uploads', 'geo']) {
    if (fs.existsSync(path.join(SRC, sub))) fs.cpSync(path.join(SRC, sub), path.join(DIR, sub), { recursive: true });
  }
  for (const f of fs.readdirSync(SRC)) if (/^rollups.*\.duckdb$/.test(f)) fs.copyFileSync(path.join(SRC, f), path.join(DIR, f));
  const db = new Database(path.join(DIR, 'open-report.db'));
  // A file source names its DuckDB file by absolute path, and the server only
  // opens files under ITS data directory: the copy's sources point at the copy.
  const src = path.resolve(SRC).toLowerCase();
  for (const ds of db.prepare("SELECT id, db_name FROM datasources WHERE db_type = 'duckdb' AND db_name IS NOT NULL").all()) {
    if (path.resolve(ds.db_name).toLowerCase().startsWith(src + path.sep)) {
      db.prepare('UPDATE datasources SET db_name = ? WHERE id = ?').run(path.join(DIR, path.relative(SRC, path.resolve(ds.db_name))), ds.id);
    }
  }
  const user = arg('email')
    ? db.prepare('SELECT id, email, ai_config FROM users WHERE email = ?').get(arg('email'))
    : db.prepare('SELECT id, email, ai_config FROM users WHERE ai_config IS NOT NULL ORDER BY role = \'admin\' DESC LIMIT 1').get();
  if (!user) throw new Error('No user with a personal AI provider in the local data (or --email unknown)');
  const config = JSON.parse(user.ai_config);
  db.prepare('UPDATE users SET password_hash = ?, ai_config = ? WHERE id = ?')
    .run(bcrypt.hashSync(PASSWORD, 4), JSON.stringify({ ...config, model: MODEL }), user.id);
  const fileModel = db.prepare(`SELECT m.id, m.name FROM models m JOIN datasources d ON d.id = m.datasource_id
    WHERE d.db_type = 'duckdb' AND m.id NOT LIKE 'prospect-%' AND json_array_length(m.selected_tables) >= 3 AND m.user_id = ?
    ORDER BY m.updated_at DESC LIMIT 1`).get(user.id);
  db.close();
  return { email: user.email, provider: config.provider, fileModel };
}

// ── The server and a session ────────────────────────────────────────────────
function startServer() {
  const child = spawn(process.execPath, ['index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, OPENREPORT_DATA_DIR: DIR, PORT: String(PORT), AI_CHAT_RATE_LIMIT: '1000', OPENREPORT_TELEMETRY: '0', NODE_ENV: 'development' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = fs.createWriteStream(path.join(DIR, 'server.log'));
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  return child;
}

let cookie = '';
async function call(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${json.error || ''}`);
  return json;
}

async function waitForServer() {
  for (let i = 0; i < 120; i++) {
    try { await fetch(`${BASE}/auth/me`); return; } catch { await new Promise((r) => setTimeout(r, 500)); /* not up yet */ }
  }
  throw new Error(`The bench server did not start (see ${path.join(DIR, 'server.log')})`);
}

// ── What the browser sends ──────────────────────────────────────────────────
const pageContextOf = (settings, shown = 0) => {
  const page = settings.pages[shown];
  const describe = (p) => (p.layout || []).filter((it) => (p.widgets || {})[it.i]).map((it) => {
    const w = p.widgets[it.i];
    return { id: it.i, type: w.type, title: (w.config && w.config.title) || '', dataBinding: w.dataBinding || {}, layout: { x: it.x, y: it.y, w: it.w, h: it.h }, config: w.config || {} };
  });
  return {
    pageWidth: settings.pageWidth || 1140,
    pageHeight: settings.pageHeight || 800,
    pageId: page.id,
    pageName: page.name || '',
    theme: (settings.theme && settings.theme.key) || null,
    widgets: describe(page),
    otherPages: settings.pages.filter((_, i) => i !== shown).map((p) => ({ id: p.id, name: p.name || '', widgets: describe(p) })),
  };
};
const screenshot = () => ({ mediaType: 'image/png', data: fs.readFileSync(SCREENSHOT).toString('base64') });

// One conversation: each question sent with the words of the turns before it,
// as useAiChat does (a card leaves a placeholder line).
async function converse(url, questions, extra) {
  const messages = [];
  for (const q of questions) {
    messages.push({ role: 'user', text: q });
    const out = await call('POST', url, { messages, ...(typeof extra === 'function' ? extra() : extra) });
    messages.push({ role: 'assistant', text: String(out.reply || out.text || '').slice(0, 7900) });
  }
}

const SCENARIOS = [
  {
    name: 'talk',
    about: "Let's Talk — 6 questions d'un directeur de magasin",
    run: () => converse(`/ai/models/${RETAIL}/chat`, [
      'Quel est le chiffre d\'affaires total de 2025 ?',
      'Quels sont les 5 magasins qui vendent le plus ?',
      'Et comment évolue le CA mois par mois, comparé à l\'an dernier ?',
      'Quel rayon a la meilleure marge ?',
      'Est-ce qu\'on atteint nos objectifs de CA ? Par magasin.',
      'Quel est le panier moyen par magasin ?',
    ], { talk: true, theme: 'light' }),
  },
  {
    name: 'studio-report',
    about: 'Studio — un rapport complet demandé, puis la relecture du designer (captures)',
    run: async (ctx) => {
      const { report } = await call('POST', '/reports', { title: 'Bench', modelId: RETAIL, workspaceId: ctx.workspaceId });
      const url = `/ai/reports/${report.id}/chat`;
      const empty = { pageContext: { pageWidth: 1140, pageHeight: 800, widgets: [], pageId: 'p', pageName: 'Page 1' }, studio: true };
      const messages = [{ role: 'user', text: 'Construis-moi un rapport complet sur les ventes de mes magasins.' }];
      const built = await call('POST', url, { messages, ...empty, intent: 'report' });
      messages.push({ role: 'assistant', text: String(built.reply || '').slice(0, 7900) });
      // The page as built: the demo report's first page stands in for it.
      messages.push({ role: 'user', text: 'Review' });
      await call('POST', url, { messages, pageContext: pageContextOf(ctx.retail), studio: true, review: true, reviewOf: 'report', reviewSheet: true, images: [screenshot(), screenshot(), screenshot()] });
    },
  },
  {
    name: 'studio-edit',
    about: 'Studio — 5 retouches sur un rapport de 5 pages, dont une relecture',
    run: async (ctx) => {
      const url = `/ai/reports/${ctx.retailReportId}/chat`;
      const body = { pageContext: pageContextOf(ctx.retail), studio: true };
      await converse(url, [
        'Ajoute un graphique du CA par rayon sur cette page.',
        'Mets un filtre par magasin en haut à droite.',
        'Passe tout le rapport dans des couleurs plus sobres, bleu marine.',
        'Ajoute une mesure : écart entre le CA et l\'objectif, en %.',
      ], body);
      await call('POST', url, { messages: [{ role: 'user', text: 'Review' }], ...body, review: true, images: [screenshot(), screenshot()] });
    },
  },
  {
    name: 'model',
    about: 'Assistant du modèle — joindre les tables et marquer les champs',
    run: async (ctx) => {
      if (!ctx.fileModel) return 'skipped: no model on imported files';
      const id = ctx.fileModel.id;
      const { model } = await call('GET', `/models/${id}`);
      const all = ((await call('GET', `/models/${id}/tables`)).tables || []).map((t) => t.name);
      const tables = {};
      for (const t of model.selected_tables || []) {
        tables[t] = ((await call('GET', `/models/${id}/tables/${encodeURIComponent(t)}/columns`)).columns || []).map((c) => ({ column: c.column_name, type: String(c.data_type || '') }));
      }
      const draft = {
        tables,
        available: all.filter((t) => !tables[t]),
        joins: model.joins || [],
        dimensions: (model.dimensions || []).filter((d) => d.table && d.column).map((d) => ({ table: d.table, column: d.column, role: d.role })),
        measures: (model.measures || []).filter((m) => m.table && m.column).map((m) => ({ table: m.table, column: m.column, aggregation: m.aggregation, role: m.role })),
        domains: model.domains || [],
      };
      await converse(`/ai/models/${id}/model-chat`, [
        'Relie les tables entre elles et indique-moi les tables de faits et de dimensions.',
        'Ajoute le mois et l\'année sur la date des ventes.',
      ], { draft, shapes: true, report: true });
      return null;
    },
  },
  {
    name: 'help',
    about: 'Aide — 3 questions « comment faire »',
    run: () => converse('/ai/help/chat', [
      'Comment je partage un rapport avec un collègue ?',
      'Comment programmer l\'envoi d\'un rapport par mail ?',
      'Comment je mets en place une sécurité par ligne ?',
    ], {}),
  },
];

// ── The run ─────────────────────────────────────────────────────────────────
(async () => {
  const setup = await copyData();
  console.log(`Copy: ${DIR}\nUser: ${setup.email} · provider ${setup.provider} · model ${MODEL}${setup.fileModel ? ` · model assistant on « ${setup.fileModel.name} »` : ''}`);
  const server = startServer();
  const windows = [];
  try {
    await waitForServer();
    await call('POST', '/auth/login', { email: setup.email, password: PASSWORD });
    const { report: retailReport } = await call('GET', '/reports/prospect-retail');
    const settings = typeof retailReport.settings === 'string' ? JSON.parse(retailReport.settings) : retailReport.settings;
    const ctx = { retail: settings, retailReportId: retailReport.id, workspaceId: retailReport.workspace_id, fileModel: setup.fileModel };
    for (let r = 1; r <= RUNS; r++) {
      for (const s of SCENARIOS) {
        const from = new Date().toISOString();
        process.stdout.write(`run ${r} · ${s.name} … `);
        let note = null;
        try { note = await s.run(ctx); } catch (err) { note = `failed: ${err.message}`; }
        windows.push({ name: s.name, from, to: new Date().toISOString() });
        console.log(note || 'ok');
      }
    }
  } finally {
    server.kill();
  }

  const db = new Database(path.join(DIR, 'open-report.db'), { readonly: true });
  const usd = (n) => (n == null ? '   -   ' : `$${n.toFixed(3)}`);
  console.log(`\n${'scenario'.padEnd(14)} ${'req'.padStart(4)} ${'calls'.padStart(6)} ${'in+cache'.padStart(9)} ${'out'.padStart(7)}  cost/scenario  cost/request`);
  for (const s of SCENARIOS) {
    const rows = windows.filter((w) => w.name === s.name)
      .flatMap((w) => db.prepare('SELECT * FROM ai_usage WHERE ts >= ? AND ts <= ?').all(w.from, w.to));
    if (!rows.length) { console.log(`${s.name.padEnd(14)} no request counted`); continue; }
    const sum = (k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
    const priced = rows.filter((r) => r.cost_usd != null);
    const cost = priced.length ? priced.reduce((a, r) => a + r.cost_usd, 0) : null;
    console.log(`${s.name.padEnd(14)} ${String(rows.length / RUNS).padStart(4)} ${String(sum('calls') / RUNS).padStart(6)} ${String(Math.round((sum('input_tokens') + sum('cache_read_tokens') + sum('cache_write_tokens')) / RUNS)).padStart(9)} ${String(Math.round(sum('output_tokens') / RUNS)).padStart(7)}  ${usd(cost == null ? null : cost / RUNS).padStart(13)}  ${usd(cost == null ? null : cost / priced.length).padStart(12)}`);
  }
  // A read that failed makes a turn cheaper than it is: say so rather than print a low figure as true.
  const errors = fs.readFileSync(path.join(DIR, 'server.log'), 'utf8').split('\n').filter((l) => /error|failed/i.test(l));
  if (errors.length) console.log(`\n⚠ ${errors.length} error lines in ${path.join(DIR, 'server.log')} — first: ${errors[0].slice(0, 160)}`);
  console.log(`\nPer request, all assistants: node scripts/aiUsageStats.js (with OPENREPORT_DATA_DIR=${DIR})`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
