CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT,
  role TEXT NOT NULL DEFAULT 'viewer',
  email_verified INTEGER NOT NULL DEFAULT 0,
  last_verification_sent_at TEXT,
  oidc_iss TEXT,
  oidc_sub TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
-- oidc_iss / oidc_sub: the SSO identity this account is bound to. The pair is
-- the stable link (an IdP may let a subject change its email); once set, a
-- login carrying a different subject for the same email is refused. The unique
-- index is created in db/index.js, AFTER the ALTERs that add these columns to
-- an already-existing users table — declaring it here would run before them and
-- fail every upgrade with "no such column: oidc_iss".
-- role: 'admin' | 'editor' | 'viewer'
-- admin: full access + user management
-- editor: create/edit reports, models, datasources
-- viewer: view reports only

-- "Forgot password" links (utils/passwordReset.js): only the token's SHA-256.
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets (user_id);

CREATE TABLE IF NOT EXISTS datasources (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  db_type TEXT NOT NULL,
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  db_name TEXT NOT NULL,
  db_user TEXT NOT NULL,
  db_password TEXT NOT NULL,
  extra_config TEXT DEFAULT '{}',
  -- Home workspace: rights on the source follow the roles held there.
  workspace_id TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS models (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  datasource_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  selected_tables TEXT NOT NULL DEFAULT '[]',
  table_positions TEXT NOT NULL DEFAULT '{}',
  dimensions TEXT NOT NULL DEFAULT '[]',
  measures TEXT NOT NULL DEFAULT '[]',
  joins TEXT NOT NULL DEFAULT '[]',
  rls TEXT NOT NULL DEFAULT '{}',
  column_types TEXT NOT NULL DEFAULT '{}',
  -- Incremental rollup refresh window in months (NULL/0 = full rebuild)
  incremental_months INTEGER,
  -- Business domains of the model: JSON list of catalogue ids (utils/ai/domains)
  domains TEXT NOT NULL DEFAULT '[]',
  -- Home workspace: editing rights follow the roles held there.
  workspace_id TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (datasource_id) REFERENCES datasources(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  owner_id TEXT NOT NULL,
  is_personal INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);
-- The is_personal index is created in db/index.js AFTER the ALTER TABLE
-- migration, so it can run safely on databases that pre-date the column.

CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer',
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (workspace_id, user_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
-- workspace member role: 'admin' | 'editor' | 'viewer'

-- A file source a model reads beyond its own (models.datasource_id): its
-- tables are named `alias__table` in the model (utils/modelSources.js).
CREATE TABLE IF NOT EXISTS model_datasources (
  model_id TEXT NOT NULL,
  datasource_id TEXT NOT NULL,
  alias TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (model_id, datasource_id),
  UNIQUE (model_id, alias),
  FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE,
  FOREIGN KEY (datasource_id) REFERENCES datasources(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_model_datasources_ds ON model_datasources(datasource_id);

-- A data source shared into a workspace other than its home: its editors see
-- the tables and build models on it, nobody there holds its credentials.
CREATE TABLE IF NOT EXISTS workspace_datasources (
  workspace_id TEXT NOT NULL,
  datasource_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (workspace_id, datasource_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  FOREIGN KEY (datasource_id) REFERENCES datasources(id) ON DELETE CASCADE
);

-- A model shared, read-only, into a workspace other than its home: its
-- editors build reports on it, its members read the data, nobody edits it.
CREATE TABLE IF NOT EXISTS workspace_models (
  workspace_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (workspace_id, model_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE
);

-- Generic key/value store for global app settings (admin-managed in OSS,
-- e.g. query timeout). Values are JSON-encoded so we can store numbers,
-- bools, or structured objects without needing per-key columns.
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT DEFAULT (datetime('now'))
);

-- A retired DuckDB file Windows would not let go of yet: retried until it goes
-- (utils/duckdbFiles.js).
CREATE TABLE IF NOT EXISTS pending_file_deletions (
  path TEXT PRIMARY KEY,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Cron-triggered cache warm passes per report. Each row registers a
-- `node-cron` job at boot (and on create/update via the scheduler's
-- hot-reload). The runner fires the report's queries with bypassCache=1
-- so queryCache + preAggCache get freshly populated. No email path —
-- email schedules live in the cloud edition only.
CREATE TABLE IF NOT EXISTS cache_schedules (
  id              TEXT PRIMARY KEY,
  report_id       TEXT NOT NULL,
  user_id         TEXT NOT NULL,
  cron_expression TEXT NOT NULL,
  timezone        TEXT NOT NULL DEFAULT 'UTC',
  enabled         INTEGER NOT NULL DEFAULT 1,
  last_run_at     TEXT,
  last_run_status TEXT,                    -- 'ok' | 'error'
  last_error      TEXT,
  created_at      TEXT DEFAULT (datetime('now')),
  updated_at      TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_cache_schedules_report ON cache_schedules(report_id);
CREATE INDEX IF NOT EXISTS idx_cache_schedules_enabled ON cache_schedules(enabled);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  workspace_id TEXT,
  model_id TEXT,
  title TEXT NOT NULL DEFAULT 'Untitled Report',
  layout TEXT NOT NULL DEFAULT '[]',
  widgets TEXT NOT NULL DEFAULT '{}',
  settings TEXT NOT NULL DEFAULT '{}',
  is_public INTEGER DEFAULT 0,
  cache_built_at TEXT,
  -- 1 until the first save: listed nowhere (utils/reportDrafts.js).
  draft INTEGER NOT NULL DEFAULT 0,
  owns_model INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- User groups: indirection for RLS rules (`group:<name>` patterns) so access
-- follows membership instead of per-model email lists. Names are referenced
-- by RLS rules, hence unique case-insensitively.
CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS group_members (
  group_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  added_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (group_id, user_id),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members(user_id);

-- Threshold alerts: watch one measure of a model and notify when it
-- crosses a threshold. Evaluated on a cron cadence with the CREATOR's
-- identity (RLS applies as if they ran the query). Notifications fire on
-- STATE TRANSITIONS only (ok→triggered, triggered→ok) — never on every
-- tick — through an optional outbound webhook; every transition is also
-- recorded in alert_events for the in-app history.
CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  name TEXT NOT NULL,
  measure_name TEXT NOT NULL,
  widget_filters TEXT NOT NULL DEFAULT '[]',
  op TEXT NOT NULL,
  threshold REAL NOT NULL,
  cron_expression TEXT NOT NULL,
  timezone TEXT,
  webhook_url TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  notify_on_recover INTEGER NOT NULL DEFAULT 1,
  last_state TEXT,
  last_value REAL,
  last_checked_at TEXT,
  last_triggered_at TEXT,
  last_error TEXT,
  organization_id TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_alerts_model ON alerts(model_id);
CREATE INDEX IF NOT EXISTS idx_alerts_enabled ON alerts(enabled);

CREATE TABLE IF NOT EXISTS alert_events (
  id TEXT PRIMARY KEY,
  alert_id TEXT NOT NULL,
  state TEXT NOT NULL,
  value REAL,
  threshold REAL,
  message TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (alert_id) REFERENCES alerts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_alert_events_alert ON alert_events(alert_id, created_at);

-- Viewer bookmarks: a named capture of one user's current view of a
-- report — active page + slicer/filter selections. Personal by design
-- (each user keeps their own reading angles); applying one never writes
-- anything back to the report.
CREATE TABLE IF NOT EXISTS report_bookmarks (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_report_bookmarks_user ON report_bookmarks(report_id, user_id);

-- Usage & observability events (utils/usage.js): one thin row per report
-- view, per /query call and per rollup build. Pruned after 30 days.
CREATE TABLE IF NOT EXISTS usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  kind TEXT NOT NULL,
  user_id TEXT,
  report_id TEXT,
  model_id TEXT,
  organization_id TEXT,
  duration_ms INTEGER,
  served TEXT,
  rows INTEGER,
  status INTEGER,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_usage_kind_ts ON usage_events(kind, ts);
CREATE INDEX IF NOT EXISTS idx_usage_report ON usage_events(report_id);
CREATE INDEX IF NOT EXISTS idx_usage_model ON usage_events(model_id);

-- What each request to an assistant cost (utils/ai/meter.js): its provider calls
-- added up. Kept 400 days — a month of credits must outlive the next bill.
CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  user_id TEXT,
  organization_id TEXT,
  model_id TEXT,
  report_id TEXT,
  assistant TEXT NOT NULL,
  source TEXT,
  provider TEXT,
  model TEXT,
  calls INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cache_read_tokens INTEGER NOT NULL,
  cache_write_tokens INTEGER NOT NULL,
  images INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL,
  duration_ms INTEGER,
  ok INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_ts ON ai_usage(ts);
CREATE INDEX IF NOT EXISTS idx_ai_usage_org_ts ON ai_usage(organization_id, ts);

-- A report shared, read-only, into a workspace other than its own: the
-- members there open it (and so read its data); editing stays at home.
CREATE TABLE IF NOT EXISTS workspace_reports (
  workspace_id TEXT NOT NULL,
  report_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (workspace_id, report_id),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE
);
