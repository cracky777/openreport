require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const express = require('express');
const session = require('express-session');
const SqliteStore = require('better-sqlite3-session-store')(session);
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const { passport, requireAuth } = require('./middleware/auth');

const authRoutes = require('./routes/auth');
const reportRoutes = require('./routes/reports');
const datasourceRoutes = require('./routes/datasources');
const modelRoutes = require('./routes/models');
const adminRoutes = require('./routes/admin');
const supportRoutes = require('./routes/support');
const workspaceRoutes = require('./routes/workspaces');
const customVisualRoutes = require('./routes/customVisuals');
const fileUploadRoutes = require('./routes/fileUpload');
const imageUploadRoutes = require('./routes/imageUpload');
const pbitImportRoutes = require('./routes/pbitImport');
const cacheScheduleRoutes = require('./routes/cacheSchedules');
const alertRoutes = require('./routes/alerts');
const bookmarkRoutes = require('./routes/bookmarks');
const rollupRoutes = require('./routes/rollups');
const aiRoutes = require('./routes/ai');
const helpRoutes = require('./routes/help');
const geoRoutes = require('./routes/geo');
const apiTokenRoutes = require('./routes/apiTokens');
const v1Routes = require('./routes/v1');
const internalToken = require('./utils/internalToken');
const cacheScheduler = require('./utils/cacheScheduler');
const alertRunner = require('./utils/alertRunner');

const app = express();
const PORT = process.env.PORT || 3001;

// CORS — in production, CORS_ORIGIN can be a single origin or a comma-separated
// list (e.g. "https://app.openreport.io,https://openreport.io" so the static
// marketing site can POST to /api/billing/waitlist). In dev we accept any
// localhost origin so the static site (served from any port via python -m
// http.server, http-server, etc.) can hit the API while you iterate.
function buildCorsOrigin() {
  // In dev, accept any origin (localhost ports, file:// pages, etc.). The cors
  // package reflects the request's Origin header back so credentials still
  // work. Production stays strict via CORS_ORIGIN.
  if (process.env.NODE_ENV !== 'production') return true;
  const raw = process.env.CORS_ORIGIN;
  // Production with no explicit allow-list → block cross-origin instead of
  // reflecting every origin with credentials (session-theft vector). The
  // bundled client is same-origin, so it's unaffected.
  if (!raw) return false;
  const list = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return list.length > 1 ? list : list[0];
}

// Baseline security headers on every response. Written by hand rather than
// pulling in helmet: this is the whole of what helmet would give us here, and
// the app has no other use for it.
//
// No CSP — the client is a Vite bundle that loads ECharts workers and inlines
// styles, so a policy tight enough to be worth having would need to be built
// against the real bundle and verified in a browser. The per-file policies on
// user-supplied content (uploaded images, custom-visual bundles) are the ones
// that actually matter, and those are set where they are served.
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
// Hosts allowed to frame an /embed page. Embedding is the whole point of that
// route, so SAMEORIGIN would defeat it — but the exemption stays scoped to
// /embed, and an operator can narrow it to named sites.
const EMBED_FRAME_ANCESTORS = process.env.EMBED_FRAME_ANCESTORS || '*';
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.path.startsWith('/embed/')) {
    // frame-ancestors supersedes X-Frame-Options where both are understood;
    // sending only the CSP keeps older browsers from applying SAMEORIGIN and
    // blocking the iframe anyway.
    res.setHeader('Content-Security-Policy', `frame-ancestors ${EMBED_FRAME_ANCESTORS}`);
  } else {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  }
  res.setHeader('Referrer-Policy', 'same-origin');
  // Only meaningful over TLS, and it sticks in the browser for a year — a dev
  // running http://localhost would be unable to undo it.
  if (IS_PRODUCTION) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

app.use(cors({
  origin: buildCorsOrigin(),
  credentials: true,
}));
app.use(express.json({ limit: '10mb' }));
// The public demo instance closes everything but the demo report before any
// session or route is reached (utils/demoMode.js); a no-op elsewhere.
require('./utils/demoMode').install(app, require('./db'));
const sessionsDir = path.join(__dirname, 'data');
if (!fs.existsSync(sessionsDir)) fs.mkdirSync(sessionsDir, { recursive: true });
const sessionsDb = new Database(path.join(sessionsDir, 'sessions.db'));
// Share the store's handle so password changes / deletions can evict the
// account's live sessions instead of leaving valid cookies behind.
require('./utils/sessionRegistry').useDatabase(sessionsDb);

const isProduction = process.env.NODE_ENV === 'production';
if (isProduction) app.set('trust proxy', 1);

// SESSION_SECRET hardening. Two things signed with this:
//   - express-session cookies (the user's auth state).
//   - internalToken.js JWTs (used by the rollup builder for loopback
//     /query calls that bypass passport via the x-or-internal-token
//     header).
// The default fallback string is published in the OSS source; an
// attacker who knows the codebase can forge cookies / JWTs on any
// install that boots without the env var set. Refuse to start in
// production rather than silently weaken auth. Dev installs keep
// the convenient default so first-time contributors can `npm run
// dev` without configuring anything.
const DEFAULT_SESSION_SECRET = 'dev-secret-change-me';
// Every secret published in the OSS source / sample configs — treat all as unset.
const WEAK_SESSION_SECRETS = new Set([
  DEFAULT_SESSION_SECRET,              // index.js dev fallback
  'change-this-to-a-random-secret',   // docker-compose.yml default
  'change-me-to-a-random-string',     // .env.example
]);
if (isProduction) {
  const secret = process.env.SESSION_SECRET || '';
  if (!secret || WEAK_SESSION_SECRETS.has(secret) || secret.length < 16) {
    console.error('[startup] FATAL: SESSION_SECRET must be a strong, non-default value (>= 16 chars) in production. Refusing to start — cookies + internal JWTs would be forgeable by anyone with the source.');
    process.exit(1);
  }
}

app.use(session({
  store: new SqliteStore({ client: sessionsDb, expired: { clear: true, intervalMs: 900000 } }),
  secret: process.env.SESSION_SECRET || DEFAULT_SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    // 'auto' = Secure flag set only when req.secure is true. Combined with
    // `trust proxy 1` it respects X-Forwarded-Proto from a TLS-terminating
    // reverse proxy, so the same image works behind nginx/Caddy AND on
    // direct http://localhost without requiring NODE_ENV=development.
    secure: 'auto',
    httpOnly: true,
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    sameSite: isProduction ? 'strict' : 'lax',
  },
}));
app.use(passport.initialize());
app.use(passport.session());

// In-process internal-token middleware. When a localhost caller (the
// cacheScheduler tick, mostly) presents a valid `x-or-internal-token`
// header AND the request isn't already authenticated via passport, we
// promote it to the token's user. No-op for browser traffic.
app.use(internalToken.middleware);

// Cloud edition extension point — loaded BEFORE OSS routes so the cloud module
// can mount tenant-scoped shadows for /api/workspaces, /api/reports, etc. that
// take precedence (Express picks the first matching handler). In OSS mode this
// is a no-op and the OSS routes below run as today.
if (process.env.OPENREPORT_CLOUD === '1') {
  try {
    require('./cloud').register(app);
  } catch (err) {
    console.error('[cloud] Failed to load cloud module:', err.message);
    process.exit(1);
  }
}

// Personal-workspace bootstrap. Backfill once at boot (idempotent), and have
// every newly-registered user get a Personal workspace via the post-register
// hook. Without this, custom visuals — which require a workspace_id — would
// not be available outside of shared workspaces.
//
// Skipped in cloud mode: the cloud edition runs its own per-(user, org)
// backfill in cloud.register() and its own post-register hook. Running the
// OSS variant on top would create orphan workspaces with organization_id=NULL
// for every user (invisible to cloud routes, but noisy in the DB).
if (process.env.OPENREPORT_CLOUD !== '1') {
  const authHooks = require('./hooks/auth');
  const { ensurePersonalWorkspace, backfillPersonalWorkspaces } = require('./utils/personalWorkspace');
  backfillPersonalWorkspaces();
  authHooks.registerPostRegister(({ user }) => {
    ensurePersonalWorkspace(user.id);
  });
}

// Routes — only reached for paths the cloud module didn't shadow
app.use('/api/auth', authRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/datasources', datasourceRoutes);
app.use('/api/models', modelRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/cache-schedules', cacheScheduleRoutes);
app.use('/api/alerts', alertRoutes);
app.use('/api/reports', bookmarkRoutes);
app.use('/api/rollups', rollupRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/help', helpRoutes);
app.use('/api/geo', geoRoutes);
app.use('/api/api-tokens', apiTokenRoutes);
// Public API. Mounted last among the /api routers because it carries its own
// bearer-token middleware — everything above stays session-only.
app.use('/api/v1', v1Routes);
// Custom visuals share the /api/workspaces prefix — mount BEFORE workspaces so
// /:wsId/visuals/... is matched here instead of falling through to a 404 in the
// workspaces router.
app.use('/api/workspaces', customVisualRoutes);
app.use('/api/workspaces', workspaceRoutes);
app.use('/api/upload', fileUploadRoutes);
app.use('/api/images', imageUploadRoutes);
app.use('/api/import', pbitImportRoutes);
// Our hosted server receives the daily ping of self-hosted instances; no other
// instance mounts the route (utils/telemetry.js says what is sent).
if (process.env.OPENREPORT_TELEMETRY_COLLECTOR === '1') {
  app.use('/api/telemetry', require('./routes/telemetry').createRouter());
}
// Serve uploaded images to the browser. The path on disk maps 1:1 with
// the URL returned by /api/images upload responses (`/uploads/images/…`).
// An uploaded SVG is a script the browser will happily run on our own origin —
// a logo becomes stored XSS. Same headers customVisuals.js puts on the icon it
// serves: never sniff the type, and neutralise the document with `sandbox`
// (no scripts, opaque origin). Deliberately NOT Content-Disposition: attachment
// — these are rendered in <img>, which a download header would break.
app.use('/uploads/images', express.static(path.join(__dirname, 'data', 'uploads', 'images'), {
  maxAge: '7d',
  fallthrough: false,
  setHeaders: (res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  },
}));

// Health check. The version is the one the release sets in package.json, so
// it always says what is running — the Docker image carries the same file.
const { version: APP_VERSION } = require('./package.json');
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', version: APP_VERSION });
});

// Custom visual starter template — packaged on the fly from examples/custom-visual-template/
// so the contract documentation always tracks the running server version.
app.get('/api/custom-visual-template.zip', requireAuth, (req, res) => {
  try {
    const AdmZip = require('adm-zip');
    const dir = path.join(__dirname, '..', 'examples', 'custom-visual-template');
    if (!fs.existsSync(dir)) return res.status(404).json({ error: 'Template not found on server' });
    const zip = new AdmZip();
    for (const name of ['manifest.json', 'visual.js', 'icon.svg', 'README.md']) {
      const p = path.join(dir, name);
      if (fs.existsSync(p)) zip.addLocalFile(p);
    }
    res.type('application/zip')
       .setHeader('Content-Disposition', 'attachment; filename="custom-visual-template.zip"')
       .send(zip.toBuffer());
  } catch (err) {
    console.error('[custom-visual-template]', err);
    res.status(500).json({ error: 'Failed to build template' });
  }
});

// An unmatched /api/* used to fall into the SPA fallback, which answered
// nothing at all: the connection stayed open until the proxy timed it out, and
// enough of them exhaust the socket pool. Answer before the fallback, and
// unconditionally — a typo'd endpoint has to 404 whether or not a client build
// is present.
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Serve React frontend in production
const clientDistPath = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
  app.get('*', (req, res) => {
    res.sendFile(path.join(clientDistPath, 'index.html'));
  });
}

// Last in the chain, so anything a route hands to next(err) — including a
// rejected async handler — leaves with a status instead of hanging. The client
// reads JSON everywhere; Express's own handler would answer HTML.
// eslint-disable-next-line no-unused-vars -- Express identifies an error handler by its arity
app.use((err, req, res, next) => {
  console.error('[unhandled]', req.method, req.originalUrl, err);
  if (res.headersSent) return;
  // The message is whatever threw — a driver error carries hostnames, DSNs and
  // SQL fragments, and this handler answers unauthenticated callers too. Keep
  // the detail in the log; hand the client something it can quote in a ticket.
  if (IS_PRODUCTION) {
    return res.status(500).json({ error: 'Internal error', ref: `${Date.now().toString(36)}` });
  }
  return res.status(500).json({ error: err && err.message ? err.message : 'Internal error' });
});

// Global safety nets — prevent the server from crashing on async DB errors (e.g. ECONNRESET on a pool socket)
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});

// Graceful shutdown — release DuckDB file locks so the next restart can reopen them
const { closeAllDuckDB } = require('./utils/dbConnector');
const shutdown = async (signal) => {
  console.log(`\n[shutdown] received ${signal}, closing DuckDB instances...`);
  await closeAllDuckDB((msg) => console.log(`  ${msg}`));
  process.exit(0);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Open Report running on http://0.0.0.0:${PORT}`);
  // Files retired while Windows still held them: nothing is open yet.
  try { require('./utils/duckdbFiles').retryPending(); }
  catch (err) { console.warn('[duckdbFiles] retry failed:', err.message); }
  // Hot-load every enabled cache_warm schedule into node-cron now that
  // the HTTP server is up — the warmer fires queries against this same
  // server, so a tick before listen would deadlock on the first call.
  try { cacheScheduler.bootRegisterAll(); }
  catch (err) { console.warn('[cacheScheduler] boot failed:', err.message); }
  try { alertRunner.bootRegisterAll(); }
  catch (err) { console.warn('[alertRunner] boot failed:', err.message); }
  // Copies of databases read by models combining sources, made again on time.
  try { require('./utils/copyScheduler').start(); }
  catch (err) { console.warn('[copyScheduler] boot failed:', err.message); }
  require('./utils/telemetry').start();
});
