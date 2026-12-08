# Architecture

A map for someone about to change something. It answers two questions: how a
chart on a screen becomes SQL against your database, and which file to open for
which kind of change.

Read this before the code. The interesting parts of Open Report are not in any
single file — they are in the path a query takes through six of them.

Related documents: [API.md](API.md) (the HTTP contract),
[docs/AUTHORIZATION.md](docs/AUTHORIZATION.md) (who can do what, and where it is
checked), [ROLLUP-CACHE.md](ROLLUP-CACHE.md) (the pre-aggregation cache, source
of truth for that subsystem), [e2e/README.md](e2e/README.md) (what each browser
test guards).

## The three objects, and why the order matters

Everything rests on three things, each built on the one before:

1. **A datasource** is a connection: credentials for a database (PostgreSQL,
   Redshift, MySQL, SQL Server, Oracle, BigQuery, Snowflake, Databricks,
   ClickHouse, DuckDB), or a set of imported files (CSV, Excel, accounting
   ledgers) stored as a DuckDB file. Nothing more.
2. **A model** is the semantic layer over one or more datasources: which tables,
   how they join, which columns are *dimensions* (things you group by) and which
   are *measures* (things you aggregate), plus row-level security rules, column
   type overrides and a business glossary. This is where meaning lives. A
   measure defined once is correct in every report that uses it.
3. **A report** is a layout: pages of widgets, each widget bound to some
   dimensions and measures *of one model*, with its own filters and formatting.

A report never talks to a database. It talks to its model, and the model knows
how to build SQL. That indirection is the whole design, and most bugs that look
like report bugs are model-compilation bugs.

## Three separate stores

| Store | Where | What |
|---|---|---|
| **Metadata** | SQLite, `server/data/open-report.db` (WAL) | Users, sessions, workspaces, datasources, models, reports and their versions, custom visuals, schedules, settings. Models and reports are JSON columns. |
| **Cache and files** | DuckDB, under `server/data/` | Rollup tables (pre-aggregations) and imported files, one DuckDB file per import. |
| **Your data** | Your databases | Queried live. Open Report copies nothing out of them except the rollups you ask for. |

Datasource credentials are encrypted at rest with AES-256-GCM
(`DATASOURCE_ENC_KEY`, `utils/secretCrypto.js`) and decrypted only to open a
connection.

The schema is `server/db/schema.sql`. There is no migration tool: idempotent
`ALTER` statements in `server/db/index.js` (`safeMigrate()`) run at start-up.
`server/db/modelRow.js` holds `parseModel()`, which inflates a row into the
object the compiler expects.

## The path of a query

This is the sequence worth knowing by heart.

```
widget on the canvas
  │  the client turns its binding into a payload: dimensionNames, measureNames,
  │  filters, widgetFilters, limit…            client/src/utils/widgetQueryPayload.js
  ▼
POST /api/models/:id/query                     server/routes/models.js
  │  canAccessModel / canAccessReport — the only gate before SQL. A model you
  │  cannot read answers 404, not 403.
  │  parseModel() → the semantic layer
  │  each measure is decomposed: is it a plain aggregate, an expression over
  │  other measures, a ratio, a distinct count?     server/utils/measureType/
  │  the SQL is assembled piece by piece:            server/utils/sqlBuilder/
  │     joinGraph / fromClause  — which tables, joined how
  │     measureAgg / measureSelect — the SELECT list
  │     filterClause / overrideSubquery — WHERE, and filters that must not apply
  │     orderLimit — ORDER BY, LIMIT, Top N
  │     multiFact — several fact tables in one visual (see below)
  │  dialect differences (quoting, date parts, casts)  server/utils/sqlDialect.js
  │  row-level security is applied LAST, and cannot be opted out of  utils/rls.js
  ▼
rollupPlanner                                  server/utils/rollupPlanner.js
  │  can this query be answered from a pre-aggregated rollup instead of the
  │  live database? if yes, it is rewritten against the rollup.
  ▼
queryCache                                     server/utils/queryCache.js
  │  keyed on the datasource(s), the SQL and the RLS context — so a cache entry
  │  can never be served to a user whose RLS differs. `bypassCache` skips it.
  ▼
dbConnector                                    server/utils/dbConnector.js
  │  executes against the external database, a rollup DuckDB file, or an
  │  imported file opened read-only
  ▼
rows → the widget renders                      client/src/components/Widgets/
                                               client/src/utils/widgetDataBuilder.js
```

If a report shows wrong numbers, walk that path downwards. The fastest first
step is almost always to read the generated SQL: select the widget and click the
code icon ("View the SQL query").

The `/query` handler is one long closure today. The steps above are its natural
seams, and the way it should be split.

### Measures that are not a plain aggregate

Most of the engine's subtlety lives in measures that cannot be a simple
`SUM(x)` in the SELECT list. Each has its own file in `utils/sqlBuilder/`, and
each is excluded from the rollup cache because a pre-aggregation cannot answer
it correctly.

| Kind | File | What it does |
|---|---|---|
| Filtered measure on a grouped dimension | `windowMeasure.js` | `AGG(AGG(CASE…)) OVER (PARTITION BY …)`: the filter replaces the grouping instead of intersecting it (Power BI's `CALCULATE`). Also running totals. |
| Shifted in time | `periodShift.js` | The same measure a year (or *n* periods) earlier. The WHERE takes the union of both periods and each measure gets its own period rule. |
| Value at the last date | `lastValue.js` | Stocks, balances and headcounts, which must not be summed across days. |
| Measure of a dimension table | `dimMeasure.js` | A target or a threshold stored once per item. It is read on the distinct rows the facts reach, instead of being multiplied by every fact row. |
| Several fact tables | `multiFact.js` | Actual vs budget, for example: one aggregated subquery per fact, joined on the shared grain (drill-across), so neither fact inflates the other. |

`tests/sqlSnapshotJoins.test.js` and one test file per kind lock the generated
SQL, and several check figures against a real DuckDB. Read them before changing
any of these.

## Imported files

A file import never writes into a file the server is reading. Each import runs
in a child process (`utils/fileImport.js`, `utils/fileImportWorker.js`), writes a
**new** DuckDB file, copies over the tables kept from the previous version, and
the datasource then switches to it. The server opens these files **read-only**,
with `enable_external_access=false`, so no query can read another file on the
server. One reason is Windows, where the driver does not release a file it wrote.
The other is that a read-only file can be opened by several instances at once.

A model can link several file datasources (`utils/modelSources.js`). Their
tables are then named `alias__table`, and the queries go through an in-memory
DuckDB that attaches each file read-only.

`utils/fileShape.js` reshapes an imported table with a closed recipe (unpivot,
rename, cast, derived dimension tables, a calendar…), compiled to quoted SQL. The
raw import is kept in a `raw` schema, and the recipe is replayed on every refresh.

`utils/accounting/` recognises general ledgers: French FEC, SAF-T, DATEV, SIE,
XAF, JPK, and generic CSV or Excel ledgers. It imports them into one `entries`
table classified by each country's chart of accounts, and offers a ready-made
finance model and report (`fecPack.js`).

## Where things live

### Server (`server/`) — Node, CommonJS, Express 4

| Path | What it is |
|---|---|
| `routes/models.js` | The compiler and the `/query` handler. The heart of the project, and the largest file in it. |
| `utils/sqlBuilder/` | SQL assembled in pieces: joins, the select list, filters, ordering, casts, and the special measure kinds above. |
| `utils/measureType/` | Decomposing a measure into something executable — the part that makes ratios and distinct counts work, in the live path and in the rollups. |
| `utils/sqlDialect.js` | Everything the dialects disagree about. |
| `utils/rls.js` | Row-level security. A regression here leaks one customer's rows to another. |
| `utils/workspaceAccess.js` | Who may see, edit or manage a datasource, model or report, per workspace. The single source of truth for rights. |
| `utils/rollup*.js` | The pre-aggregation cache: builder, planner, DuckDB storage. Spec in `ROLLUP-CACHE.md`. |
| `utils/dbConnector.js` | The drivers, the pooling around them, and the read-only DuckDB handling. |
| `utils/fileImport*.js`, `utils/fileShape.js`, `utils/accounting/` | File imports, reshaping, and accounting ledgers. |
| `utils/ai/` | The AI assistant (see below). |
| `utils/pbit/` | Power BI `.pbit` import: reads the model and the layout and produces a plan, which the client applies. |
| `utils/metadata/`, `routes/v1.js` | The token-authenticated public API, including the metadata endpoints used by catalogue tools. |
| `routes/` | One router per resource. `API.md` maps prefixes to files. |
| `middleware/auth.js` | Passport and `requireAuth`. Sign-in routes, OIDC included, are in `routes/auth.js`. |
| `db/` | SQLite schema, idempotent migrations, `parseModel()`. |
| `cloud/` | Extension point for the hosted edition. A no-op stub in this repository. |

### Client (`client/`) — React 19, Vite, plain JSX

| Path | What it is |
|---|---|
| `pages/Dashboard.jsx` | The home screen: workspaces, reports, models, datasources. |
| `pages/Editor.jsx` | The report editor: state, save, undo/redo, the fetch orchestration. |
| `pages/Viewer.jsx` | Reading a report, filters, pages. Also embedded in the AI studio. |
| `pages/ModelEditor.jsx` | The model editor (tables, joins, dimensions and measures, glossary). |
| `pages/AiStudio.jsx` | The chat-driven way to build a report: the assistant on the left, the live report on the right, every change applied to a working copy until you save. |
| `components/Canvas/` | The canvas and each positioned widget. Drag, resize, merge, z-order. |
| `components/PropertyPanel/` | Everything configurable about a widget: field wells, filters, formatting. |
| `components/DataPanel/` | The field list, and its own fetch for the selected widget. |
| `components/Widgets/` | One component per visual type, plus the shared chart helpers. |
| `components/AiPanel/`, `components/Talk/` | The assistant's conversation and the cards it proposes. |
| `hooks/useWidgetFetch.js` | The editor's fetch loop: what refetches, when, and what must not. |
| `utils/` | Pure functions, and the place to add logic you want tested. |

State is hooks and contexts. There is no Redux, and no TypeScript anywhere.

## Subsystems worth understanding before you touch them

### Row-level security and rights

**Row-level security** (`utils/rls.js`) is applied at the end of compilation, to
every query, and there is no path that skips it. It is also the boundary between
tenants. If you are changing how SQL is assembled, the question to ask is not
"does this work" but "can this be made to return a row the user should not see".

**Rights** are per workspace. A datasource or a model lives in one workspace and
can be shared to others. Viewers read reports, editors build, and workspace
admins manage sources, credentials, sharing and RLS. A global admin manages
everything but reads data only where they hold a role. Every decision goes
through `utils/workspaceAccess.js`. See
[docs/AUTHORIZATION.md](docs/AUTHORIZATION.md).

### The rollup cache

`ROLLUP-CACHE.md` is the source of truth, and is expected to stay aligned with
the code. The cache pre-aggregates a model into DuckDB files so that common
queries do not hit the live database.

```mermaid
flowchart LR
  subgraph Build["Build (scheduled or manual)"]
    direction TB
    CR["cacheScheduler or Refresh"] --> PB["rollupBuilder lists the grains"]
    PB --> DEC["measureType decomposes measures<br/>additive / AVG / ratio / COUNT DISTINCT"]
    DEC --> LB["loopback /query with the internal token<br/>(the same compiler as live queries)"]
    LB --> WR["writes rollups_*.duckdb<br/>and switches the manifest"]
  end
  subgraph Serve["Serve (per query)"]
    direction TB
    PL["rollupPlanner"] --> CH{"grain covered?"}
    CH -->|yes| RC["recompose measures<br/>from additive parts"]
    CH -->|"no / not decomposable"| LV["live database"]
  end
  WR -. feeds .-> PL
```

The builder calls `/query` on itself rather than duplicating the compiler, so the
cache and the live path cannot drift apart. The planner decides per query whether
a rollup can answer. Getting that decision wrong does not produce an error — it
produces wrong numbers, silently. That is why the planner is deliberately
conservative and sends anything unusual to the live path.

### Authentication and the internal token

Users sign in with a session (passport-local or OIDC, sessions in SQLite). The
server also calls itself: the rollup builder, the AI assistant and the metadata
API call `/query` in loopback with a JWT signed by `INTERNAL_TOKEN_SECRET`
(`utils/internalToken.js`), accepted from loopback only. The token unlocks flags
a browser must never set, so whatever goes into such a call is a whitelist built
by the server, never a spread of outside input.

### The AI assistant

`routes/ai.js` and `utils/ai/`. It is optional. An admin chooses a provider
(OpenAI-compatible, Anthropic, or a personal Claude subscription) in
`utils/ai/providers/`, and who may use it is decided in `utils/ai/access.js`.

There are several conversations. The **report** chat runs in the editor and the
studio. **Let's Talk** answers ad hoc questions on a model. The **model**
assistant proposes joins, roles and file reshaping. The **help** assistant only
reads the user guide. They share one turn loop (`providers/index.js` `runTurn`)
and one set of tools (`tools.js`, `agent.js`).

Three invariants hold everywhere, and each is locked by tests:

1. **It reads data only through `/query` with `cacheOnly`.** The rollup answers,
   or the read comes back empty. It never falls back to the live database
   (`tests/queryCacheOnly.test.js`). The one exception is an admin-chosen sharing
   level, `schema+results`, which gives Let's Talk a live, row-capped read as the
   user, with the user's rights and RLS.
2. **The body it sends to `/query` is a whitelist** (`cachedQuery.buildBody`).
   Field names from the model are only ever looked up (`Set.has`) in the
   effective model, never interpolated.
3. **It has no write tool.** It proposes cards (visuals, design changes, model
   changes, actions). The browser applies them through the ordinary routes, with
   the user's rights, and only when the user clicks.

What reaches the provider is built in `prompt.js` and
`effectiveModel.toPromptSchema`: field names, labels and the glossary, never SQL
expressions, table names or RLS. Cached rows are sent only if the admin's
`dataSharing` setting allows it. Every proposal is checked by `validateProposal.js`,
dressed by `dress.js` (formats and look copied from neighbouring visuals) and
placed by `arrangeLayout.js` before the user sees it. The assistant never reads
the user's words with keyword lists. It declares how it read the request, and the
server holds the proposal to that reading, which keeps it language-neutral.

**Generated visuals** (custom JavaScript visuals the assistant writes) are
reserved to workspace admins, marked `origin='ai'`, and run under a no-network
CSP (`client/src/utils/customVisualSandbox.js`). `visualLint.js` is not a
security boundary.

## Fetching, on the client

Two things fetch widget data, and confusing them causes real bugs:

- `hooks/useWidgetFetch.js` — the editor's loop. It watches every widget's
  binding signature and refetches the ones that actually changed.
- `components/DataPanel` — its own effect, for the **selected** widget.

A slicer is deliberately skipped by the loop: its values are a `DISTINCT` on one
column, not the aggregate the loop knows how to ask for, so it is refreshed
through its own path.

A report's widgets live in `settings.pages[n].widgets`. The `reports.widgets`
column is a legacy copy, and the Viewer does not read it.

## Tests

```bash
cd server && npm test        # Jest — ~150 suites: routes, authorization, RLS, SQL snapshots, AI
cd client && npm test        # Vitest — the pure utilities
cd client && npm run lint    # ESLint
cd server && npm run lint    # ESLint (an unused import fails CI)
npm run test:e2e             # Playwright, from the repository root
```

The end-to-end suite exists for behaviour no unit test can see: a fetch that must
survive a component unmounting, a drag that must land in the right well, a
separator that must be painted at the right layer. The AI specs run against a
scripted provider, so they need no API key. Several specs were written by
reintroducing the bug to check that the test actually fails — if you add one, do
that too. A test that passes either way is worse than no test, because it will
be believed.

`npm run test:e2e` builds the client first. Running `npx playwright test`
directly serves whatever was built last, which is an excellent way to prove that
a broken change works.

## Large files

Some files carry more than they should. A pull request that moves a coherent
piece out of one of them — *without changing behaviour*, and ideally behind
existing tests — is welcome. Write the tests first if there are none: splitting
untested code is how regressions happen.

| File | Lines |
|---|---|
| `server/routes/models.js` | ~2840 |
| `client/src/pages/Editor.jsx` | ~2340 |
| `client/src/pages/Dashboard.jsx` | ~1890 |
| `client/src/components/DataPanel/DataPanel.jsx` | ~1780 |
| `server/utils/rollupBuilder.js` | ~1380 |
| `server/utils/ai/validateProposal.js` | ~1350 |
| `client/src/pages/ModelEditor.jsx` | ~1200 |

## Conventions

- JavaScript only. Server is CommonJS, client is ESM. Functional components.
- Both packages are linted, and the CI fails on a lint error. Run them before pushing.
- Comments explain **why**, not what. No banners, no `[INFO]` logging, no "Step
  N" narration.
- `catch { /* the reason */ }` — never an uncommented empty catch.
- Delete dead code rather than commenting it out; the history keeps it.
- User-facing strings are in English. The interface has no translations.
- User-facing errors go through the shared toast (`components/Toast`), never
  `alert()`.
- Loads are idempotent: `ON CONFLICT`, or delete before insert.
- Commit messages and documentation are in English, following
  [Conventional Commits](https://www.conventionalcommits.org/):
  `fix(viewer): keep the page when a filter changes`.

## Security-sensitive surfaces

Read these carefully before changing them, and say in your pull request that you
did. [CODEOWNERS](.github/CODEOWNERS) lists the paths.

- **SQL assembly** (`routes/models.js`, `utils/sqlBuilder/`, `sqlDialect.js`).
  Every identifier and value coming from a model or a payload must pass through
  `quoteIdent` / `quoteLiteral`, or be coerced to a number. No raw interpolation,
  ever.
- **Access control** — `utils/rls.js`, `utils/workspaceAccess.js`, and the
  `canAccessReport` / `canAccessModel` checks.
- **Served DuckDB files** — read-only, external access off (`dbConnector.js`).
- **The internal token** — never forward outside input into a loopback call.
- **The AI assistant** — the three invariants above.
- **Outbound requests** — datasource hosts, AI providers and the OpenMetadata
  client go through `utils/ssrfGuard.js`.
- **Secrets** — `SESSION_SECRET`, `INTERNAL_TOKEN_SECRET`, `DATASOURCE_ENC_KEY`
  must never fall back to a default. See [SECURITY.md](SECURITY.md).
