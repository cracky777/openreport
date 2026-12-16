/**
 * AI assistant HTTP endpoints.
 *
 *   GET    /api/ai/status                    does THIS user have the assistant, on whose provider, and what may it read
 *   PUT    /api/ai/personal                  the user's own provider, when the instance has none
 *   POST   /api/ai/personal/test             try it
 *   DELETE /api/ai/personal                  forget it
 *   POST   /api/ai/reports/:reportId/chat    one assistant turn for a report
 *   POST   /api/ai/help/chat                 how to use OpenReport, from the user guide only
 *
 * Permission model: whoever may EDIT the report may talk to its assistant —
 * its answers are proposals to change that report. The assistant reads data
 * through /query with `cacheOnly`, as the requesting user (see
 * utils/ai/cachedQuery.js), so it can never see more than they can.
 */

const { cleanPageNav } = require('../utils/ai/pageNav');
const { FONT_FAMILIES } = require('../utils/ai/fonts');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { requireAuth } = require('../middleware/auth');
const db = require('../db');
const cloudHooks = require('../cloudHooks');
const { parseModel } = require('../db/modelRow');
const { canEditReport, canReadModel, canBuildOnModel, canWriteModel, canAccessReport } = require('./reports');
const conversations = require('../utils/ai/conversations');
const { canManageVisuals, canSeeVisuals } = require('./customVisuals');
const { libraryOf } = require('../utils/ai/visualLibrary');
const aiAccess = require('../utils/ai/access');
const baseMaps = require('../utils/geo/baseMaps');
const aiProviders = require('../utils/ai/providers');
const meter = require('../utils/ai/meter');
const aiTools = require('../utils/ai/tools');
const { buildEffectiveModel } = require('../utils/ai/effectiveModel');
const { runChat } = require('../utils/ai/agent');
const { pickDesignConfig } = require('../utils/ai/validateProposal');
const { withFloors } = require('../utils/ai/arrangeLayout');
const { talkColorsOf } = require('../utils/ai/talkTheme');
const { sharesCachedData } = require('../utils/settingsHelper');
const { colorWidgets } = require('../utils/ai/dress');
const aiFeedback = require('../utils/ai/feedback');
const { cleanDraft, runModelChat } = require('../utils/ai/modelAssistant');
const { runHelpChat } = require('../utils/ai/helpAssistant');
const { runJoinDetection } = require('../utils/ai/joinAssistant');
const { connectionForModel, isFileSource, describeSource, linkedSourcesOf, querySourceOf, columnsOf } = require('../utils/modelSources');
const { outputsOf } = require('../utils/fileShape');
const wsAccess = require('../utils/workspaceAccess');

const router = express.Router();

const MAX_MESSAGES = 20;
// Room for the cache reads a turn replays (useAiChat.toWire).
const MAX_MESSAGE_CHARS = 8000;
const MAX_CONTEXT_WIDGETS = 60;
const MAX_CONTEXT_BYTES = 200 * 1024;
const SLUG = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;

// Every turn is paid for at the provider. Keyed per user: a shared office IP
// must not pool everyone into one bucket.
// Conversations per user and minute. Configurable: an end-to-end run holds
// more conversations in a minute than anyone types.
const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: Number(process.env.AI_CHAT_RATE_LIMIT) || 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.id,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Rate limit exceeded. Try again shortly.' },
});

// Who gets the assistant and on whose provider is decided in one place
// (utils/ai/access.js), with the same rules everywhere; the cloud build only
// says where they are read — the organization, not the instance.
function resolveAccess(req) {
  const scope = typeof cloudHooks.resolveAiScope === 'function' ? cloudHooks.resolveAiScope(req) : undefined;
  return aiAccess.resolveForUser(req.user, scope);
}

// Bringing one's own provider is for whoever is left without one: not when the
// assistant is off for the instance, not for a denied account, and pointless
// when the instance already provides it.
function mayBringOwn(access) {
  return access.reason === 'setup' || access.source === 'personal';
}

function safeJSON(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback; // malformed row — behave as if the field were empty
  }
}

function cleanMessages(raw) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_MESSAGES) return null;
  const out = [];
  for (const m of raw) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.text !== 'string') return null;
    if (m.text.length > MAX_MESSAGE_CHARS) return null;
    // An assistant turn can have been a card and no words. Providers refuse an
    // assistant message with neither content nor tool call, and dropping it
    // would leave two user turns in a row, which some refuse as well.
    const text = m.role === 'assistant' && !m.text.trim() ? '(A proposal was shown to the user.)' : m.text;
    out.push({ role: m.role, text });
  }
  return out[out.length - 1].role === 'user' ? out : null;
}

// Two captures of the page at most (before and after a change), JPEG or PNG,
// base64, 1.5 MB each: anything else is a bad request, never silently dropped.
// The page before and after, and every page in small when the change reached several.
const MAX_IMAGES = 3;
const MAX_IMAGE_CHARS = 2 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png']);
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
function cleanImages(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_IMAGES) return null;
  const out = [];
  for (const img of raw) {
    if (!img || !IMAGE_TYPES.has(img.mediaType) || typeof img.data !== 'string') return null;
    if (!img.data.length || img.data.length > MAX_IMAGE_CHARS || !BASE64.test(img.data)) return null;
    out.push({ mediaType: img.mediaType, data: img.data });
  }
  return out;
}

// Images the user added to the conversation (uploaded by the browser on the
// image route): the names the assistant may place, each with the URL the
// upload gave. Anything else — a name without our upload path — is dropped.
const MAX_ASSETS = 20;
const ASSET_URL = /^\/uploads\/images\/[A-Za-z0-9._-]+$/;
function cleanAssets(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const a of raw.slice(0, MAX_ASSETS)) {
    if (!a || typeof a.name !== 'string' || typeof a.url !== 'string' || !ASSET_URL.test(a.url)) continue;
    const name = a.name.trim().slice(0, 80);
    // Its colors, read by the browser (utils/imageColors.js): #rrggbb only.
    const colors = Array.isArray(a.colors) ? a.colors.filter((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)).slice(0, 3) : [];
    if (name && !out.some((x) => x.name === name)) out.push({ name, url: a.url, ...(colors.length ? { colors } : {}) });
  }
  return out;
}

// The editor's UNSAVED page, so the assistant sees what the author sees. Each
// widget is re-projected onto the keys the prompt needs: `data` (fetched rows)
// must not ride along, whatever the client sent.
const SHAPE = {
  slicerStyle: ['list', 'dropdown', 'buttons', 'range', 'dateRange', 'dateBetween', 'dateRelative', 'dateCalendar'],
  orientation: ['vertical', 'horizontal'],
  dateLayout: ['vertical', 'horizontal'],
  // A line drawn as an area is a large fill, and is colored as one.
  subType: ['grouped', 'stacked', 'stacked100', 'line', 'area', 'stackedArea', 'stackedArea100', 'stackedCombo', 'clusteredCombo'],
};

function pickShape(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, allowed] of Object.entries(SHAPE)) if (allowed.includes(raw[key])) out[key] = raw[key];
  return out;
}

const MAX_OTHER_PAGES = 20;
// The report's other pages, like the page shown, layout included: a visual
// added to one is set into it (reportChanges), and a design card restyles,
// sizes and places their widgets (validateDesignProposal).
function cleanOtherPages(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_OTHER_PAGES)
    .map((p) => ({
      id: String((p && p.id) || ''),
      name: String((p && p.name) || '').slice(0, 80),
      widgets: cleanWidgets(Array.isArray(p && p.widgets) ? p.widgets.slice(0, MAX_CONTEXT_WIDGETS) : []),
    }))
    .filter((p) => p.id);
}

function cleanPageContext(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const list = Array.isArray(src.widgets) ? src.widgets : [];
  if (list.length > MAX_CONTEXT_WIDGETS) return null;
  const widgets = cleanWidgets(list);
  const size = (v, fallback) => (Number.isFinite(Number(v)) && Number(v) >= 200 ? Math.round(Number(v)) : fallback);
  const slugs = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string' && SLUG.test(s)).slice(0, 30) : []);
  const ctx = {
    pageWidth: size(src.pageWidth, 1140),
    pageHeight: size(src.pageHeight, 800),
    themes: slugs(src.themes),
    theme: slugs([src.theme])[0] || null,
    pageBackground: HEX.test(src.pageBackground) ? src.pageBackground : null,
    pageImage: src.pageImage === true,
    palette: Array.isArray(src.palette) ? src.palette.filter((c) => HEX.test(c)).slice(0, 20) : [],
    widgets,
    otherPages: cleanOtherPages(src.otherPages),
    // The page shown, for a change of the report that names its pages (the studio).
    pageId: typeof src.pageId === 'string' ? src.pageId.slice(0, 80) : null,
    pageName: String(src.pageName || '').slice(0, 80),
    // The report's page menu: its look and its icons (utils/ai/pageNav.js).
    pageNav: cleanPageNav(src.pageNav, (v) => (v === null ? null : FONT_FAMILIES.has(v) ? v : undefined)),
  };
  if (Buffer.byteLength(JSON.stringify(ctx)) <= MAX_CONTEXT_BYTES) return ctx;
  // Too much with the other pages: the page shown alone, as before them.
  ctx.otherPages = [];
  return Buffer.byteLength(JSON.stringify(ctx)) > MAX_CONTEXT_BYTES ? null : ctx;
}

function cleanWidgets(list) {
  return list.map((w) => ({
    id: String((w && w.id) || ''),
    type: String((w && w.type) || ''),
    title: String((w && w.title) || '').slice(0, 200),
    dataBinding: (w && w.dataBinding && typeof w.dataBinding === 'object') ? w.dataBinding : {},
    layout: (w && w.layout && typeof w.layout === 'object') ? w.layout : null,
    // The look, through the same whitelist a design proposal is held to: a
    // config also carries image data and visual bundles.
    config: pickDesignConfig(w && w.config),
    // What decides how much room the widget needs, not how it looks: read to
    // size it, never settable by a proposal.
    shape: pickShape(w && w.shape),
    merged: !!(w && w.merged),
    // A filter's pages synced with it (ids of the report's pages): the
    // assistant keeps, changes or asks about them (utils/ai/filterSync.js).
    ...(w && w.type === 'filter' && Array.isArray(w.syncPages) ? { syncPages: w.syncPages.filter((id) => typeof id === 'string').slice(0, MAX_OTHER_PAGES + 1).map((id) => id.slice(0, 80)) } : {}),
  }));
}

router.get('/status', requireAuth, (req, res) => {
  const access = resolveAccess(req);
  res.json({
    enabled: !!access.config,
    dataSharing: access.config ? access.config.dataSharing : 'schema',
    source: access.source,
    // 'setup': no provider yet, and this user may bring their own.
    reason: access.reason,
    personal: mayBringOwn(access) ? aiAccess.publicPersonal(req.user.id) : null,
  });
});

// The key goes in and never comes back out, exactly as for the instance's.
router.put('/personal', requireAuth, (req, res) => {
  if (!mayBringOwn(resolveAccess(req))) return res.status(403).json({ error: 'A personal AI provider is not available for this account' });
  try {
    res.json({ personal: aiAccess.setPersonal(req.user.id, req.body) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/personal', requireAuth, (req, res) => {
  aiAccess.clearPersonal(req.user.id);
  res.json({ ok: true });
});

// Tries the SAVED personal provider, tool calling included: a model that
// answers but cannot call a tool could never propose anything.
router.post('/personal/test', requireAuth, chatLimiter, async (req, res) => {
  const access = resolveAccess(req);
  if (access.source !== 'personal') return res.json({ ok: false, toolCalling: false, error: 'Save your provider first' });
  try {
    let pinged = false;
    await aiProviders.runTurn({
      config: access.config,
      system: 'This is a connectivity check. Call the `ping` tool with ok=true.',
      messages: [{ role: 'user', text: 'ping' }],
      tools: [aiTools.PING],
      maxSteps: 1,
      execute: (call) => { pinged = pinged || call.name === 'ping'; return { result: { ok: true }, end: true }; },
    }, { chat: aiProviders.chat });
    res.json({ ok: true, toolCalling: pinged });
  } catch (err) {
    const known = err instanceof aiProviders.AiProviderError;
    if (!known) console.error('[ai personal test]', err);
    res.json({ ok: false, toolCalling: false, error: known ? err.message : 'The test failed' });
  }
});

// The search through the caller's own earlier conversations, for the
// assistant answering them (recall_conversations): bound to req.user, never
// to an id the request names; the conversation asking is left out, and so is
// one about a report or model the caller can no longer open.
function recallFor(req) {
  const asking = typeof req.body?.conversationId === 'string' ? req.body.conversationId : null;
  const nameOf = (kind, id) => {
    if (kind === 'report') {
      const r = db.prepare('SELECT * FROM reports WHERE id = ?').get(id);
      return r && canAccessReport(r, req.user, req) ? r.title || '' : null;
    }
    const m = db.prepare('SELECT * FROM models WHERE id = ?').get(id);
    return m && canReadModel(m, req.user, req) ? m.name || '' : null;
  };
  return (query) => conversations.recall(req.user.id, { query, excludeId: asking, nameOf });
}

function refuseWithoutConfig(res, reason) {
  const why = { denied: 'The AI assistant is not available for this account', setup: 'Set up your AI provider first' }[reason] || 'The AI assistant is not enabled';
  return res.status(reason === 'denied' ? 403 : 409).json({ error: why });
}

// `run` is started here, under the meter: every provider call it makes is
// counted on one ai_usage row (assistant = which conversation asked).
function answer(req, res, { assistant, modelId = null, reportId = null, images = 0 }, run) {
  const { config, source } = resolveAccess(req);
  // The cloud's plan credits (cloudHooks.aiAllowance): checked before anything is spent.
  const refused = typeof cloudHooks.aiAllowance === 'function' ? cloudHooks.aiAllowance(req, { source, assistant }) : null;
  if (refused) return res.status(402).json({ error: refused });
  const ctx = { assistant, config, source, userId: req.user.id, organizationId: req.organizationId || null, modelId, reportId, images };
  return meter.measure(ctx, run).then((result) => res.json(result)).catch((err) => {
    if (err instanceof aiProviders.AiProviderError) return res.status(502).json({ error: err.message });
    console.error('[ai chat]', err);
    return res.status(500).json({ error: 'The assistant failed to answer' });
  });
}

router.post('/reports/:reportId/chat', requireAuth, chatLimiter, async (req, res) => {
  const row = db.prepare('SELECT * FROM reports WHERE id = ?').get(req.params.reportId);
  if (!row) return res.status(404).json({ error: 'Report not found' });
  if (!canEditReport(row, req.user, req)) return res.status(403).json({ error: 'Forbidden' });

  // The schema of this model is about to be shown to a third party: the
  // caller must be allowed to read it themselves first.
  const modelRow = row.model_id ? db.prepare('SELECT * FROM models WHERE id = ?').get(row.model_id) : null;
  if (!modelRow || !canReadModel(modelRow, req.user, req)) {
    return res.status(409).json({ error: 'This report has no data model the assistant can use' });
  }

  const { config, reason, openMetadata } = resolveAccess(req);
  if (!config) return refuseWithoutConfig(res, reason);

  const messages = cleanMessages(req.body && req.body.messages);
  if (!messages) return res.status(400).json({ error: 'Invalid conversation' });
  const pageContext = cleanPageContext(req.body && req.body.pageContext);
  if (!pageContext) return res.status(400).json({ error: 'The page is too large for the assistant' });
  // The studio's review of an applied change: the page before and after, as
  // images, for this turn only (the browser masks the values when the
  // instance shares no data). Never replayed: the conversation keeps words.
  const images = req.body.studio === true ? cleanImages(req.body.images) : [];
  if (images === null) return res.status(400).json({ error: 'Invalid images' });
  if (images.length) messages[messages.length - 1] = { ...messages[messages.length - 1], images };

  const report = { id: row.id, title: row.title, model_id: row.model_id, settings: safeJSON(row.settings, {}) };
  const effective = buildEffectiveModel(parseModel(modelRow), report.settings);

  // 'report': a whole report asked for, the heaviest request (pages composed at once).
  const assistant = images.length && req.body.review === true ? 'review'
    : req.body.studio === true && req.body.intent === 'report' ? 'report'
      : req.body.studio === true ? 'studio' : 'editor';
  return answer(req, res, { assistant, modelId: modelRow.id, reportId: row.id, images: images.length }, () => runChat({
    config,
    user: req.user,
    orgId: req.organizationId || null,
    report,
    effective,
    messages,
    pageContext: withFloors(pageContext, effective),
    mode: 'report',
    // The AI studio talks about a whole report: it may be handed pages too;
    // "Build the full report" pressed there admits nothing else.
    allowReport: req.body.studio === true,
    requireReport: req.body.studio === true && req.body.intent === 'report',
    // `reviewOf: 'report'`: the first page of a whole report the studio just created.
    review: images.length > 0 && req.body.review === true ? (req.body.reviewOf === 'report' ? 'report' : true) : false,
    // The last image is every page of the report in small (AiStudio withSheet).
    sheet: req.body.review === true && req.body.reviewSheet === true && images.length >= 2,
    assets: cleanAssets(req.body.assets),
    // Custom visuals live in a workspace library, and only its admins may
    // add code to it — so only they are offered a visual to add.
    canWriteVisuals: canManageVisuals(row.workspace_id, req),
    // Only decides whether a card to the model assistant is offered: the
    // model editor checks it again, as does saving the model.
    canEditModel: canWriteModel(modelRow, req.user, req),
    ...sourceOf(modelRow),
    library: libraryOf(row.workspace_id),
    openMetadata,
  }, { recall: recallFor(req) }));
});

// Only a model built on an imported file can take another file (models.js
// refuses to mix a database and a file): decides whether that card is offered,
// and otherwise what the assistant names when it says why not.
function sourceOf(modelRow) {
  const ds = db.prepare('SELECT db_type, db_name, extra_config FROM datasources WHERE id = ?').get(modelRow.datasource_id);
  return { fileModel: isFileSource(ds), sourceLabel: describeSource(ds) };
}

// The recipes of an imported source's files (utils/fileShape.js), by the
// fact table each one writes.
function recipesOf(sourceId) {
  const ds = db.prepare('SELECT extra_config FROM datasources WHERE id = ?').get(sourceId);
  const files = (safeJSON(ds && ds.extra_config, {}) || {}).files;
  return (Array.isArray(files) ? files : []).map((f) => f && f.shape).filter((s) => s && s.output && s.table);
}

// The landing-page assistant: a conversation about a MODEL, with no report
// and no page. Open to whoever may build a report on that model — not to
// whoever can read it: in OSS, seeing one shared report makes its model
// readable, and that must not open the whole schema to questions.
router.post('/models/:modelId/chat', requireAuth, chatLimiter, async (req, res) => {
  const modelRow = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.modelId);
  if (!modelRow) return res.status(404).json({ error: 'Model not found' });
  if (!canBuildOnModel(modelRow, req.user, req)) return res.status(403).json({ error: 'Forbidden' });

  const { config, reason, openMetadata } = resolveAccess(req);
  if (!config) return refuseWithoutConfig(res, reason);

  const messages = cleanMessages(req.body && req.body.messages);
  if (!messages) return res.status(400).json({ error: 'Invalid conversation' });

  // The workspace the answer is meant for: its library is offered, and its
  // admins may have a new visual written. Only a member names one.
  const wsId = typeof req.body.workspaceId === 'string' && req.body.workspaceId ? req.body.workspaceId : null;
  if (wsId && !canSeeVisuals(wsId, req)) return res.status(403).json({ error: 'Not a member of this workspace' });

  // `id: null` is what keeps a reportId out of the cache read (cachedQuery).
  const scope = { id: null, title: null, model_id: modelRow.id, settings: {} };
  return answer(req, res, { assistant: req.body.intent === 'report' ? 'report' : req.body.talk === true ? 'talk' : 'ask', modelId: modelRow.id }, () => runChat({
    config,
    user: req.user,
    orgId: req.organizationId || null,
    report: scope,
    effective: buildEffectiveModel(parseModel(modelRow), {}),
    messages,
    // The app's theme the user reads on: Open Report's colors (or their own) are computed for it.
    pageContext: cleanPageContext({ theme: req.body.theme === 'dark' ? 'dark' : 'light' }),
    mode: 'ask',
    // Let's Talk: the same conversation, answered in words first (prompt TALK_RULES).
    talk: req.body.talk === true,
    colors: talkColorsOf(req.user.talk_theme),
    requireReport: req.body.intent === 'report',
    canWriteVisuals: canManageVisuals(wsId, req),
    canEditModel: canWriteModel(modelRow, req.user, req),
    ...sourceOf(modelRow),
    library: libraryOf(wsId),
    openMetadata,
  }, { recall: recallFor(req) }));
});

// The answers of Let's Talk drawn again in the user's colors, after they
// changed their theme or the app went dark / light. Colors only — no AI, no
// data: the widgets the browser holds, recolored by the rule they were made with.
const MAX_RECOLORED = 60;
router.post('/models/:modelId/talk-colors', requireAuth, (req, res) => {
  const modelRow = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.modelId);
  if (!modelRow) return res.status(404).json({ error: 'Model not found' });
  if (!canBuildOnModel(modelRow, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  const sent = Array.isArray(req.body && req.body.widgets) ? req.body.widgets : null;
  if (!sent || sent.length > MAX_RECOLORED) return res.status(400).json({ error: 'widgets: a list of at most ' + MAX_RECOLORED });
  const widgets = sent.map((w) => ({
    type: typeof (w && w.type) === 'string' ? w.type : '',
    config: w && w.config && typeof w.config === 'object' && !Array.isArray(w.config) ? { ...w.config } : {},
    dataBinding: w && w.dataBinding && typeof w.dataBinding === 'object' ? w.dataBinding : {},
  }));
  const theme = req.body.theme === 'dark' ? 'dark' : 'light';
  const colors = talkColorsOf(req.user.talk_theme);
  const effective = buildEffectiveModel(parseModel(modelRow), {});
  colorWidgets(widgets, { theme, effective, ...colors, recolor: true });
  res.json({ configs: widgets.map((w) => w.config), colors: { ...colors, theme } });
});

// The model editor's assistant. Changing a model is its owner's (or an admin's)
// business: the same rule as saving it. What it is shown is the editor's
// unsaved draft — table and column names, joins, flags; never rows.
router.post('/models/:modelId/model-chat', requireAuth, chatLimiter, async (req, res) => {
  const modelRow = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.modelId);
  if (!modelRow) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(modelRow, req.user, req)) return res.status(403).json({ error: 'Forbidden' });

  const { config, reason, openMetadata } = resolveAccess(req);
  if (!config) return refuseWithoutConfig(res, reason);

  const messages = cleanMessages(req.body && req.body.messages);
  if (!messages) return res.status(400).json({ error: 'Invalid conversation' });
  const draft = cleanDraft(req.body && req.body.draft);
  if (!draft) return res.status(400).json({ error: 'Pick the tables of the model first' });

  // The columns of a table it may add, read like the editor reads them: the
  // same route rights, in the source the table comes from.
  const datasource = querySourceOf(modelRow);
  let conn = null;
  const getColumns = datasource ? (table) => columnsOf(modelRow, table) : null;
  // The tables of imported files, as the model names them: what the
  // assistant may propose to reshape — when the caller can apply such a card
  // (`shapes: true`, the studio's Model tab). Their first rows are readable
  // where the instance shares data values with the provider, by whoever may
  // read the model's data.
  let fileTables = {};
  let getSample = null;
  if (req.body.shapes === true && datasource && isFileSource(datasource)) {
    try {
      conn = conn || connectionForModel(modelRow, datasource);
      const linked = linkedSourcesOf(modelRow.id);
      // A table a recipe wrote: the fact may be reshaped again — from the file
      // as imported, so its recipe travels with it; the dimensions and the
      // calendar it made are not tables of the file.
      const recipes = {};
      const derived = new Set();
      for (const [prefix, sourceId] of [['', datasource.id], ...linked.map((l) => [`${l.alias}__`, l.datasource_id])]) {
        for (const shape of recipesOf(sourceId)) {
          recipes[prefix + shape.output] = shape;
          outputsOf(shape).slice(1).forEach((t) => derived.add(prefix + t));
        }
      }
      for (const name of await conn.getTables()) {
        if (derived.has(name)) continue;
        const link = linked.find((l) => name.startsWith(`${l.alias}__`));
        const entry = link ? { sourceId: link.datasource_id, table: name.slice(link.alias.length + 2) } : { sourceId: datasource.id, table: name };
        fileTables[name] = recipes[name] ? { ...entry, table: recipes[name].table, shape: recipes[name] } : entry;
      }
    } catch { fileTables = {}; /* the file unreadable: no reshaping offered this turn */ }
    if (sharesCachedData(config.dataSharing) && wsAccess.canAccessModelData(modelRow, wsAccess.actorOf(req))) {
      getSample = (table, n) => conn.query(`SELECT * FROM "${String(table).replace(/"/g, '""')}" LIMIT ${Math.min(20, Math.max(1, Number(n) || 20))}`);
    }
  }
  // `report: true`: a report sits beside the model (the studio's Model tab), so
  // what belongs to a report is handed to its assistant instead of the editor.
  const saved = parseModel(modelRow);
  const catalogScope = openMetadata ? { om: openMetadata, modelId: modelRow.id, fields: [...(saved.dimensions || []), ...(saved.measures || [])] } : null;
  return answer(req, res, { assistant: 'model', modelId: modelRow.id }, () => runModelChat({ config, modelName: modelRow.name, draft, messages, getColumns, fileTables, getSample, report: req.body.report === true, catalogScope, role: req.user.role }, { recall: recallFor(req) }));
});

// "Detect with AI" in the model editor: the joins of the editor's unsaved
// draft, as the assistant reads them from table and column names and types —
// never rows. Same bar as the model assistant: whoever may change the model.
// Every join it gives goes through the rules of the name detection.
const isName = (v) => typeof v === 'string' && v.length > 0 && v.length <= 256;
router.post('/models/:modelId/joins', requireAuth, chatLimiter, async (req, res) => {
  const modelRow = db.prepare('SELECT * FROM models WHERE id = ?').get(req.params.modelId);
  if (!modelRow) return res.status(404).json({ error: 'Model not found' });
  if (!canWriteModel(modelRow, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  const { config, reason } = resolveAccess(req);
  if (!config) return refuseWithoutConfig(res, reason);

  const { tables, columns = {}, joins = [], roles = {} } = req.body || {};
  const valid = Array.isArray(tables) && tables.length >= 2 && tables.length <= 100 && tables.every(isName)
    && columns && typeof columns === 'object'
    && Object.values(columns).every((cs) => Array.isArray(cs) && cs.length <= 500 && cs.every((c) => c && isName(c.name) && (c.type == null || (typeof c.type === 'string' && c.type.length <= 64))))
    && Array.isArray(joins) && joins.length <= 200 && joins.every((j) => j && ['from_table', 'from_column', 'to_table', 'to_column'].every((k) => isName(j[k])))
    && roles && typeof roles === 'object' && Object.values(roles).every((r) => r === null || r === 'fact' || r === 'dimension');
  if (!valid) return res.status(400).json({ error: 'Pick at least two tables; tables, columns, joins and roles are required in the model\'s shape' });
  const draft = {
    tables,
    columns: Object.fromEntries(tables.map((t) => [t, (columns[t] || []).map((c) => ({ name: c.name, type: c.type || null }))])),
    joins: joins.map((j) => ({ from_table: j.from_table, from_column: j.from_column, to_table: j.to_table, to_column: j.to_column, cardinality: j.cardinality })),
    roles: Object.fromEntries(Object.entries(roles).filter(([t, r]) => r && tables.includes(t))),
  };
  return answer(req, res, { assistant: 'joins', modelId: modelRow.id }, () => runJoinDetection({ config, ...draft }));
});

// Help with the tool itself, for anyone who has the assistant — a viewer, or a
// newcomer with no model yet. Nothing is read but the user guide: no model, no
// data, no card, so there is nothing to scope.
router.post('/help/chat', requireAuth, chatLimiter, async (req, res) => {
  const { config, reason } = resolveAccess(req);
  if (!config) return refuseWithoutConfig(res, reason);

  const messages = cleanMessages(req.body && req.body.messages);
  if (!messages) return res.status(400).json({ error: 'Invalid conversation' });

  return answer(req, res, { assistant: 'help' }, () => runHelpChat({ config, role: req.user.role, messages }, { recall: recallFor(req) }));
});

// 👍 / 👎 on an answer. Same gate as the conversation it rates: the model named
// here is one the caller could have asked about.
// The assistant's add_map card, validated by the user: the subdivisions of a
// country become a base map of the instance (utils/geo/baseMaps.js). Anyone the
// assistant answers may add one — it holds shapes and names, no data.
router.post('/maps', requireAuth, chatLimiter, async (req, res) => {
  if (!resolveAccess(req).config) return res.status(403).json({ error: 'The assistant is not available for this account' });
  try {
    res.json({ map: await baseMaps.installBaseMap(req.body && req.body.country) });
  } catch (err) {
    res.status(err.status || 502).json({ error: err.status ? err.message : 'The map could not be downloaded. Try again later.' });
  }
});

router.post('/feedback', requireAuth, (req, res) => {
  const modelRow = db.prepare('SELECT * FROM models WHERE id = ?').get(String((req.body && req.body.modelId) || ''));
  if (!modelRow) return res.status(404).json({ error: 'Model not found' });
  if (!canBuildOnModel(modelRow, req.user, req)) return res.status(403).json({ error: 'Forbidden' });
  const access = resolveAccess(req);
  if (!access.config) return refuseWithoutConfig(res, access.reason);

  const out = aiFeedback.record({
    user: req.user,
    orgId: req.organizationId || null,
    modelId: modelRow.id,
    effective: buildEffectiveModel(parseModel(modelRow), {}),
    access,
    body: req.body,
  });
  if (out.error) return res.status(400).json({ error: out.error });
  res.json({ ok: true });
});

// ─── The caller's conversations with the assistants ───
// Each one is the caller's alone: every query below is keyed on req.user.id,
// and an id that belongs to someone else answers 404, as one that does not exist.
const surfaceParams = (src) => ({ surface: String(src.surface || ''), contextId: typeof src.contextId === 'string' ? src.contextId : null });

router.get('/conversations', requireAuth, (req, res) => {
  const scope = surfaceParams(req.query);
  if (!conversations.SURFACES[scope.surface]) return res.status(400).json({ error: 'Unknown assistant' });
  res.json({ conversations: conversations.list(req.user.id, scope), current: conversations.current(req.user.id, scope), keptDays: conversations.historyDays() });
});

router.get('/conversations/:id', requireAuth, (req, res) => {
  const found = conversations.get(req.user.id, req.params.id);
  if (!found) return res.status(404).json({ error: 'Conversation not found' });
  res.json(found);
});

router.put('/conversations/:id', requireAuth, (req, res) => {
  const scope = surfaceParams(req.body || {});
  if (!conversations.SURFACES[scope.surface]) return res.status(400).json({ error: 'Unknown assistant' });
  const saved = conversations.save(req.user.id, req.organizationId || null, { id: req.params.id, ...scope, messages: req.body.messages });
  if (!saved) return res.status(404).json({ error: 'Conversation not found' });
  res.json({ id: saved.id, title: saved.title, updatedAt: saved.updatedAt });
});

router.post('/conversations/:id/archive', requireAuth, (req, res) => {
  res.json({ ok: conversations.archive(req.user.id, req.params.id) });
});

router.delete('/conversations/:id', requireAuth, (req, res) => {
  if (!conversations.remove(req.user.id, req.params.id)) return res.status(404).json({ error: 'Conversation not found' });
  res.json({ ok: true });
});

router.delete('/conversations', requireAuth, (req, res) => {
  res.json({ removed: conversations.removeAll(req.user.id) });
});

module.exports = router;
