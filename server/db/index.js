const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

// Data directory is overridable (OPENREPORT_DATA_DIR) so tests can point at a
// throwaway temp dir; defaults to the repo's server/data.
const DATA_DIR = process.env.OPENREPORT_DATA_DIR || path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'open-report.db');

// Ensure data directory exists
const dataDir = DATA_DIR;
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new Database(DB_PATH);

// Enable WAL mode for better concurrent access
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Run migrations
const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf-8');
db.exec(schema);

// Run an idempotent migration. `ignoreIfExists` swallows ONLY the
// "duplicate column"/"already exists" errors SQLite returns when the
// migration has already been applied — real failures (permissions
// errors, corrupted metadata, missing parent table, …) propagate and
// crash boot. Bare `catch {}` blocks hid those crashes behind an
// otherwise-healthy startup, with the schema silently incomplete →
// 500s later from code expecting columns that don't exist.
function safeMigrate(sql) {
  try { db.exec(sql); } catch (e) {
    const msg = String(e && e.message || '');
    if (/duplicate column name/i.test(msg)
        || /already exists/i.test(msg)
        || /no such table/i.test(msg) /* upstream ALTER on a table that hasn't been created in OSS — cloud-only schema */) {
      return;
    }
    throw e;
  }
}

// Migrations for existing DBs
safeMigrate("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'viewer'");
safeMigrate("ALTER TABLE reports ADD COLUMN workspace_id TEXT");
// Per-report data-source mode toggle (managed from the workspace card by
// ws/org admins). 0 = serve from the rollup cache when available (fast,
// default); 1 = bypass the cache, query the source DB live on every
// widget. The Viewer reads this and sets `bypassCache` on every /query.
safeMigrate("ALTER TABLE reports ADD COLUMN live_mode INTEGER NOT NULL DEFAULT 0");
// ISO timestamp set on every successful rollup-cache rebuild
// (cacheSchedules run-now). The Editor folds it into its bindingKey
// so a saved widget's `_fetchedBinding` invalidates the next time the
// report opens after a rebuild — otherwise the saved data + cached
// binding silently reuses pre-rebuild content (the "rebuild ignored"
// bug when triggered from the workspace card). NULL = never rebuilt
// since the column was added.
safeMigrate("ALTER TABLE reports ADD COLUMN cache_built_at TEXT");
// 1 until the report's first save: a report created and never saved is listed
// nowhere, and deleted when its editor is left (utils/reportDrafts.js).
safeMigrate("ALTER TABLE reports ADD COLUMN draft INTEGER NOT NULL DEFAULT 0");
// 1 on a draft whose model was made for it (files dropped in Chat mode): the
// model goes with the draft, or it stays behind as an orphan.
safeMigrate("ALTER TABLE reports ADD COLUMN owns_model INTEGER NOT NULL DEFAULT 0");
safeMigrate("ALTER TABLE datasources ADD COLUMN extra_config TEXT DEFAULT '{}'");
safeMigrate("ALTER TABLE models ADD COLUMN date_column TEXT DEFAULT ''");
safeMigrate("ALTER TABLE models ADD COLUMN rls TEXT NOT NULL DEFAULT '{}'");
// Per-column type overrides — JSON map { "table.column": "date" | "string" | "number" | "boolean" }.
// Lets the user reinterpret a varchar that holds dates as a real date dimension,
// or a numeric ID as a categorical string. Empty / missing keys fall back to the
// native db type returned by information_schema.
safeMigrate("ALTER TABLE models ADD COLUMN column_types TEXT NOT NULL DEFAULT '{}'");
safeMigrate("ALTER TABLE workspaces ADD COLUMN is_personal INTEGER NOT NULL DEFAULT 0");
safeMigrate("CREATE INDEX IF NOT EXISTS idx_workspaces_personal_owner ON workspaces (owner_id) WHERE is_personal = 1");
// Email verification (cloud-only enforcement; OSS keeps logging in regardless).
// Existing OSS users default to 0 — but OSS doesn't gate on this, so they're
// unaffected. The cloud edition runs a backfill at boot to mark all
// pre-existing users as verified (they were created before the feature
// shipped — gating them retroactively would lock them out).
safeMigrate("ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0");
safeMigrate("ALTER TABLE users ADD COLUMN last_verification_sent_at TEXT");
// Last login / activity timestamp — updated by the login route. Used by the
// platform supervisor dashboard to surface stale / inactive accounts.
safeMigrate("ALTER TABLE users ADD COLUMN last_seen_at TEXT");

// SSO identity binding: the (issuer, subject) pair this account belongs to.
// Matching on the IdP's email alone let anyone who could set that claim take
// over an existing local account, so the subject is what we match on once a
// link exists.
safeMigrate("ALTER TABLE users ADD COLUMN oidc_iss TEXT");
safeMigrate("ALTER TABLE users ADD COLUMN oidc_sub TEXT");
safeMigrate("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_oidc ON users(oidc_iss, oidc_sub) WHERE oidc_sub IS NOT NULL");
// The AI assistant, per user (utils/ai/access.js). `ai_denied`: an admin took
// the assistant away from this account, whatever key it would bring. `ai_config`:
// the user's OWN provider, for when the instance has none — JSON, its API key
// encrypted like a datasource password. On the row, so both go with the account.
safeMigrate("ALTER TABLE users ADD COLUMN ai_denied INTEGER NOT NULL DEFAULT 0");
safeMigrate("ALTER TABLE users ADD COLUMN ai_config TEXT");
// Build or Chat: the face of the app this account opens on (routes/auth.js, /me/ui-mode).
safeMigrate("ALTER TABLE users ADD COLUMN ui_mode TEXT");
// The colors of Let's Talk this account chose (utils/ai/talkTheme.js); NULL = Open Report's.
safeMigrate("ALTER TABLE users ADD COLUMN talk_theme TEXT");
// 👍 / 👎 on the assistant's answers (utils/ai/feedback.js). The question and the
// shape of the proposal only — never the answer's text, which can quote data.
db.exec(`CREATE TABLE IF NOT EXISTS ai_feedback (
  id TEXT PRIMARY KEY,
  answer_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id TEXT,
  model_id TEXT,
  surface TEXT NOT NULL DEFAULT 'ask',
  rating INTEGER NOT NULL,
  question TEXT NOT NULL DEFAULT '',
  visuals TEXT NOT NULL DEFAULT '[]',
  provider_model TEXT,
  provider_source TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, answer_id)
)`);
// Incremental rollup refresh window, in months. NULL/0 = full rebuild
// (historical behaviour). >0 and the model has a date_column → each rebuild
// re-queries the source only for the last N months and carries the older
// partition rows over from the previous generation file.
safeMigrate("ALTER TABLE models ADD COLUMN incremental_months INTEGER");
// The business domains of a model (utils/ai/domains): JSON list of catalogue
// ids. The fields' own roles, synonyms and descriptions sit on the
// dimensions / measures JSON (utils/glossary.js).
safeMigrate("ALTER TABLE models ADD COLUMN domains TEXT NOT NULL DEFAULT '[]'");
// Home workspace of sources and models (utils/workspaceAccess.js). Rows
// without one are rehomed into their owner's personal workspace at boot
// (personalWorkspace.backfillPersonalWorkspaces) or lazily on first read.
safeMigrate("ALTER TABLE datasources ADD COLUMN workspace_id TEXT");
safeMigrate("ALTER TABLE models ADD COLUMN workspace_id TEXT");
safeMigrate("CREATE INDEX IF NOT EXISTS idx_datasources_workspace ON datasources(workspace_id)");
safeMigrate("CREATE INDEX IF NOT EXISTS idx_models_workspace ON models(workspace_id)");
safeMigrate(`CREATE TABLE IF NOT EXISTS workspace_datasources (
  workspace_id TEXT NOT NULL,
  datasource_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (workspace_id, datasource_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  FOREIGN KEY (datasource_id) REFERENCES datasources(id) ON DELETE CASCADE
)`);
safeMigrate(`CREATE TABLE IF NOT EXISTS model_datasources (
  model_id TEXT NOT NULL,
  datasource_id TEXT NOT NULL,
  alias TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (model_id, datasource_id),
  UNIQUE (model_id, alias),
  FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE,
  FOREIGN KEY (datasource_id) REFERENCES datasources(id) ON DELETE CASCADE
)`);
safeMigrate('CREATE INDEX IF NOT EXISTS idx_model_datasources_ds ON model_datasources(datasource_id)');
// A model combining sources reads a database through a copy of the tables it
// uses, kept in a DuckDB file of its own (utils/sourceCopies.js).
safeMigrate(`CREATE TABLE IF NOT EXISTS model_source_copies (
  model_id TEXT NOT NULL,
  datasource_id TEXT NOT NULL,
  file TEXT,
  tables TEXT NOT NULL DEFAULT '[]',
  row_counts TEXT NOT NULL DEFAULT '{}',
  truncated TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT,
  built_at TEXT,
  PRIMARY KEY (model_id, datasource_id),
  FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE,
  FOREIGN KEY (datasource_id) REFERENCES datasources(id) ON DELETE CASCADE
)`);
// Tables of a database connection written as a read query (utils/sqlTables.js).
safeMigrate("ALTER TABLE datasources ADD COLUMN sql_tables TEXT NOT NULL DEFAULT '[]'");
// How often those copies are made again: manual, hourly, daily or weekly.
safeMigrate("ALTER TABLE models ADD COLUMN copy_refresh TEXT NOT NULL DEFAULT 'daily'");
// A retired DuckDB file Windows would not let go of yet (utils/duckdbFiles.js).
safeMigrate(`CREATE TABLE IF NOT EXISTS pending_file_deletions (
  path TEXT PRIMARY KEY,
  created_at TEXT DEFAULT (datetime('now'))
)`);
safeMigrate(`CREATE TABLE IF NOT EXISTS workspace_reports (
  workspace_id TEXT NOT NULL,
  report_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (workspace_id, report_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE
)`);
safeMigrate(`CREATE TABLE IF NOT EXISTS workspace_models (
  workspace_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (workspace_id, model_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE
)`);

// Embed tokens issued for a report. The token itself stays self-contained
// (signed, stateless); this table exists so one can be listed and revoked
// before it expires — a bearer string handed to a third party otherwise stays
// valid whatever happens to the relationship.
db.exec(`CREATE TABLE IF NOT EXISTS embed_tokens (
  jti TEXT PRIMARY KEY,
  report_id TEXT NOT NULL,
  created_by TEXT,
  label TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  expires_at TEXT,
  revoked_at TEXT,
  FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_embed_tokens_report ON embed_tokens (report_id, created_at DESC)');

// API tokens for machine callers (an ETL job triggering a refresh, mostly).
// Only ever accepted on /api/v1 — see utils/apiToken.js for why the middleware
// is mounted there and nowhere else.
//
// token_hash is a plain SHA-256, not bcrypt: the token is 256 bits of CSPRNG
// output, so there is no low-entropy secret to slow an attacker down, and the
// hash is recomputed on every single API call. Storing the digest still means
// a dump of this table hands over nothing usable.
db.exec(`CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_hint TEXT NOT NULL,           -- last 4 chars, so a user can tell two tokens apart
  scopes TEXT NOT NULL,               -- comma-separated subset of read,refresh
  created_at TEXT DEFAULT (datetime('now')),
  last_used_at TEXT,
  expires_at TEXT,
  revoked_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens (user_id, created_at DESC)');

// Report version history — snapshots taken on every meaningful save so an
// admin can roll back. Capped at 20 versions per report (FIFO pruning in
// the route handler that takes the snapshot).
db.exec(`CREATE TABLE IF NOT EXISTS report_versions (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL,
  saved_by TEXT,
  title TEXT NOT NULL,
  layout TEXT NOT NULL,
  widgets TEXT NOT NULL,
  settings TEXT NOT NULL,
  model_id TEXT,
  saved_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE
)`);
db.exec("CREATE INDEX IF NOT EXISTS idx_report_versions_report ON report_versions (report_id, saved_at DESC)");

// Custom visuals — workspace-scoped plugin registry. Uploaded as .zip by ws_admin,
// rendered in a sandboxed iframe at runtime.
db.exec(`CREATE TABLE IF NOT EXISTS custom_visuals (
  workspace_id TEXT NOT NULL,
  visual_id TEXT NOT NULL,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  manifest TEXT NOT NULL,
  bundle TEXT NOT NULL,
  icon BLOB,
  icon_mime TEXT,
  uploaded_by TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (workspace_id, visual_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE CASCADE
)`);
// Where the code came from: 'upload' (a .zip an admin chose) or 'ai' (written by
// the assistant). The client runs 'ai' visuals with the network shut. Kept on
// the row, next to the code it describes — a widget config travels with a
// report export and could be edited to claim otherwise.
safeMigrate("ALTER TABLE custom_visuals ADD COLUMN origin TEXT NOT NULL DEFAULT 'upload'");

// User groups — indirection for RLS rules (`group:<name>` patterns) so access
// follows membership instead of per-model email lists: onboarding/offboarding
// touches one membership row, never every model's rules. Managed by the global
// admin; names are unique case-insensitively (rules reference them by name).
db.exec(`CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at TEXT DEFAULT (datetime('now'))
)`);
db.exec(`CREATE TABLE IF NOT EXISTS group_members (
  group_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  added_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (group_id, user_id),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members (user_id)');

// Rollup cache manifest — registry of pre-aggregated tables materialised per
// (model, grain, baked-global-filter). Replaces the GROUPING SETS warmer.
// Physical tables live in either an embedded DuckDB (default) or the model's
// source DB (opt-in via `datasources.rollup_storage`). organization_id is
// always null in OSS; cloud uses it for tenant isolation on shared DBs.
//
// `base_filters` = normalized JSON of the report's global-filter-bar rules
// baked into this rollup at build time (the slice the rollup represents).
// `base_filter_hash` participates in the uniqueness + physical table name so
// two widgets at the same grain but different global-filter selections /
// exclusion sets get distinct rollups.
//
// Migration: the (model, grain) → (model, grain, base_filter) key change can't
// be ALTERed onto SQLite's auto-unique-index, so an old-schema table (created
// before base_filter_hash existed) is dropped and recreated. Rollups are a
// rebuildable cache — no data loss of record. Orphaned physical DuckDB tables
// are harmless (disk only) and get overwritten on the next build.
// `fact_table` scopes a rollup to ONE fact table of a constellation
// model — a rollup aggregates a single fact (joining facts together
// fans out cartesian). It participates in the uniqueness + physical
// table name so different facts at the same grain/filter get distinct
// rollups; the runtime planner FULL OUTER JOINs the per-fact rollups
// on the conformed grain dims.
{
  const rollupCols = db.prepare("PRAGMA table_info(rollups)").all();
  const hasFactTable = rollupCols.some((c) => c.name === 'fact_table');
  if (rollupCols.length > 0 && !hasFactTable) {
    db.exec('DROP TABLE rollups');
  }
}
db.exec(`CREATE TABLE IF NOT EXISTS rollups (
  id               TEXT PRIMARY KEY,
  model_id         TEXT NOT NULL,
  organization_id  TEXT,
  storage_mode     TEXT NOT NULL,
  grain_hash       TEXT NOT NULL,
  grain_dims       TEXT NOT NULL,
  measures         TEXT NOT NULL,
  base_filters     TEXT NOT NULL DEFAULT '[]',
  base_filter_hash TEXT NOT NULL DEFAULT '0',
  fact_table       TEXT NOT NULL DEFAULT '',
  table_name       TEXT NOT NULL,
  built_at         TEXT,
  row_count        INTEGER,
  bytes            INTEGER,
  partition_parts  TEXT,
  partition_from   TEXT,
  UNIQUE(model_id, grain_hash, base_filter_hash, fact_table, organization_id),
  FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE
)`);
// Rollup partition metadata (incremental builds only): the synthetic
// `_incr.*` date-part dims appended to the PHYSICAL grain, and the cutoff
// the last refresh re-queried from. NULL on full builds. ALTERs sit AFTER
// the CREATE so an existing table gains them (a fresh one has them already).
safeMigrate("ALTER TABLE rollups ADD COLUMN partition_parts TEXT");
safeMigrate("ALTER TABLE rollups ADD COLUMN partition_from TEXT");
db.exec("CREATE INDEX IF NOT EXISTS idx_rollups_model ON rollups (model_id)");
db.exec("CREATE INDEX IF NOT EXISTS idx_rollups_org ON rollups (organization_id) WHERE organization_id IS NOT NULL");

// Per-datasource rollup storage choice. 'duckdb' (default) writes rollup tables
// to an embedded DuckDB file owned by the app — no DDL against the user's DB.
// 'source' opts into materialising rollup tables INSIDE the source DB itself
// (Looker PDT pattern), which requires the configured user to hold write
// privileges on that database.
safeMigrate("ALTER TABLE datasources ADD COLUMN rollup_storage TEXT NOT NULL DEFAULT 'duckdb'");

// Encrypt datasource credentials at rest (idempotent). Requires DATASOURCE_ENC_KEY
// once any datasource carries a secret; migrates plaintext rows in place.
require('../utils/secretCrypto').migrateDatasourceSecrets(db);

// Fields documented before glossary dates existed (2026-10-27): dated by their
// model's last change, so a catalog syncing both ways does not take them for
// never documented and overwrite them. Idempotent — a dated field is left alone.
{
  const iso = (t) => (t ? `${String(t).replace(' ', 'T')}${/Z|[+-]\d\d:?\d\d$/.test(String(t)) ? '' : 'Z'}` : new Date().toISOString());
  const date = (fields, at) => {
    let n = 0;
    const out = (Array.isArray(fields) ? fields : []).map((f) => {
      if (!f || f.glossaryUpdatedAt || !(f.description || (Array.isArray(f.synonyms) && f.synonyms.length))) return f;
      n += 1;
      return { ...f, glossaryUpdatedAt: at };
    });
    return { out, n };
  };
  const rows = db.prepare("SELECT id, dimensions, measures, updated_at FROM models WHERE dimensions LIKE '%\"description\"%' OR dimensions LIKE '%\"synonyms\"%' OR measures LIKE '%\"description\"%' OR measures LIKE '%\"synonyms\"%'").all();
  const write = db.prepare('UPDATE models SET dimensions = ?, measures = ? WHERE id = ?');
  for (const r of rows) {
    try {
      const at = iso(r.updated_at);
      const d = date(JSON.parse(r.dimensions || '[]'), at);
      const m = date(JSON.parse(r.measures || '[]'), at);
      if (d.n || m.n) write.run(JSON.stringify(d.out), JSON.stringify(m.out), r.id);
    } catch { /* a malformed row: left for parseModel's fallbacks */ }
  }
}

// Promote first user to admin if no admin exists.
//
// SELF-HOSTED ONLY. In a multi-tenant deployment `admin` is the PLATFORM
// operator, not a customer: the cloud edition holds every registrant at
// 'editor' and grants 'admin' solely to rows in cloud_platform_admins. This
// block runs at module load — before cloud.register() — so with no platform
// admin on record it would silently hand the oldest CUSTOMER a role that
// reaches /api/admin (every tenant's emails, password resets on any account,
// the free-SQL bypass in /query), and nothing ever demotes them again.
if (process.env.OPENREPORT_CLOUD !== '1') {
  const adminCount = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get();
  if (adminCount.c === 0) {
    const firstUser = db.prepare("SELECT id FROM users ORDER BY created_at ASC LIMIT 1").get();
    if (firstUser) db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(firstUser.id);
  }
}

module.exports = db;
