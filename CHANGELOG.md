# Changelog

All notable changes to OpenReport are listed here. Versions follow
[Semantic Versioning](https://semver.org/); each one is a git tag and a
`ghcr.io/cracky777/openreport` image.

## 0.8.5 — 2026-12-18

- **Each table of a model shows where it comes from.** With several sources
  in one model, each table carries its connector's logo (a file's for an
  imported file): on the top-left corner of its card in the schema, and
  before each table and source in the Tables step.
- **The data model's buttons look like the rest of the app.** Detect
  relationships, Arrange tables, Import a file and + Dimension / + Measure
  are tinted as the main page's Import; Add a source, Next and Add are
  filled as + New Report.

## 0.8.4 — 2026-12-18

- **Connectors, checked against real databases.** PostgreSQL, MySQL, MariaDB,
  SQL Server, ClickHouse and Oracle were run end to end, over names with
  capitals, spaces, quotes and accents:
  - **No SSL.** A PostgreSQL or MySQL server without TLS (a local one,
    MariaDB as installed) refused every connection. The SSL field has an
    "Unencrypted connection" box; encrypted and verified stays the default.
  - **Oracle.** A table named in lower or mixed case showed no columns, and
    writes were rolled back without a word.
  - **Editing a connection keeps its settings.** The Snowflake account and
    warehouse, the Databricks HTTP path, the Oracle connect string, the SQL
    Server instance and ClickHouse's TLS were erased by any edit.
- **Snowflake and Databricks say why they cannot connect.** An account or
  host that never answered kept the test spinning for minutes; it now gives
  up after 30s with what to check. An unknown Snowflake account says so, and
  a pasted URL is reduced to the account or hostname.

## 0.8.3 — 2026-12-18

- **MySQL 8 models open their schema.** MySQL 8 names its column metadata in
  capitals, so the Schema tab received columns without a name and the page
  crashed. Column names are read whatever their case.

## 0.8.2 — 2026-12-18

- **On a phone.** The whole app now works on a phone:
  - **Models.** You can build a model with your fingers: move tables, pan with
    one finger, zoom with two, and drag one column dot onto another to join
    them. The Tables step scrolls as one page with Next kept at the bottom,
    and the Dimensions & measures tables show as cards.
  - **Report editor.** The editor has a single toolbar: back, undo, redo, add
    a visual, the assistant, preview and Save. Rename, refresh, interactions,
    settings and export are in a ⋯ menu. Picking a visual closes the palette.
  - **AI studio.** The assistant and the report sit in two tabs, and
    applying a card shows the report.
  - **Let's Talk.** Let's Talk keeps a single bar, and Help is in the
    account menu.
  - **Importing files.** Start from the beginning opens a file picker.
  - **Fit to the screen.** Pages fit the visible height of the screen, and
    typing in a field no longer zooms the page on iOS. Buttons are larger to
    tap, and the users table in Admin shows as cards.
  - **Home screen.** The app can be added to the home screen.
- **Charts show every category label when they fit.** A chart first drawn
  narrow used to keep skipping labels even once it was wider.
- **Detect relationships also joins columns of the same name**, after the
  keys, even when the name does not read as a key (store, region). Guards
  keep wrong joins out: no figure, label, status, flag or time name; no
  decimal, date or boolean column; no name repeated in every table; never
  pointing at a table holding figures. A pair with no clear side is listed
  as skipped. The AI button is now named Detect relationships with AI.
- **Add a source.** On the Schema & Joins step, the Add a file menu also
  lists the workspace's database connections when the model can combine
  them; picking one links it and opens the Tables step.
- **Arrange tables** lays out an expanded card at its real height, so cards
  no longer overlap.
- **Expression editor on BigQuery** (also MySQL, Databricks, ClickHouse):
  fields are inserted in backticks, the engine's own quotes. Expressions
  written with double quotes keep working.
- **A blank custom visual says why**: no rows, or rows its code drew nothing
  from.
- **The conversation history menu** shows whole in the report editor's
  narrow assistant panel.

## 0.8.1 — 2026-12-17

- **The report assistant groups and bands values.** It can define a dimension
  that puts values into named groups (countries into zones) or cuts a measure
  into bands, next to the measures it already defined; asked for a measure
  alone, it defines it without adding a page.
- **What the assistant defines on a report is shown to all its readers**,
  including people who may build on the model but not edit it: the server
  compiles those fields again from their arguments instead of trusting saved
  SQL. Its card previews the visual with the fields it defines.
- **SQL tables stay within their connection.** A SQL table reads only the
  connection's own data: the BigQuery dataset, or the database for the other
  connectors. A query reading another project, dataset or database is refused
  and the table it names is shown. When a model picks its tables, SQL tables
  carry a SQL badge.
- **Model editor.** Unticking a table also removes its joins, its fields and
  its row-level security. Detect relationships no longer proposes a join
  between a number column and a text column. Hovering a join shows what it
  links, and a dashed join says why.
- **Multi-source models on BigQuery.** A table with `NUMERIC` or `BIGNUMERIC`
  columns made the copy fail, and with it every visual of the model; such
  values are now copied as numbers.
- **Fixes.** Report-change cards apply again, and rename the report when they
  say so. The add-a-file card is offered on models that read a database. A
  model you may only read is offered with "Open the model".

## 0.8.0 — 2026-12-16

- **One model on several sources.** A data model can combine a database with
  files or other databases. Each extra source is copied on a schedule (manual,
  hourly, daily or weekly; up to `OPENREPORT_COPY_MAX_ROWS` rows a table,
  1,000,000 by default) and joined to the rest; the model editor shows each
  copy, its age and a Refresh button.
- **SQL tables on a connection.** A connection's form has a SQL tables
  section: write a read query, preview its rows, and it is listed with the
  database's tables, run live in every query. Only `SELECT` / `WITH` queries
  are accepted; anything that writes, locks or changes the session is
  refused. For a real guarantee, connect with a read-only database account.
- **Joins found by the AI.** Next to Detect relationships, Test with AI asks
  the configured AI provider for the model's joins and the role of each table
  (shown only when AI is set up). Detect relationships also matches keys
  named with code, number or reference markers, with or without an
  underscore (`CLIENT_NO`, `NUMCLI`, `CustomerId`…).
- **The SQL behind a Let's Talk chart**, with the same button as on a report's
  visuals.
- **Each user's conversations are kept**, and every assistant can look back
  through them; the Help assistant answers from inside every assistant.
- **The report editor's assistant** changes a visual in place, defines the
  measures it needs and follows the same rules as the studio.
- **Drag the background** of Data Sources, Data Models and Reports to scroll,
  or sideways to move to the next stage.
- **The report's data model is a card** at the top of the Data panel, with an
  Edit the model button.
- Slicers load up to 1,000,000 values, and a date slicer filters on the days
  picked.
- Fixes: a model saved elsewhere is read again instead of being overwritten;
  expression fields are quoted in each engine's own quotes; the expression
  Test button works on model fields; a connection that cannot be saved or
  tested says why.

## 0.7.1 — 2026-12-16

- **The assistant waits as long as a query may run.** Its wait on the AI
  provider was fixed at one minute, whatever the query timeout set in Admin;
  it now follows that timeout plus 30 seconds (one minute at least, three for
  the Claude subscription).
- **Security alerts and new versions by email**, if the admin asks: a box on
  the first account's form and a line in Admin › Settings. The address is sent
  once, never with the daily telemetry ping, and can be withdrawn there.
- The cost of each request to the assistant is recorded (kept 400 days), with
  `scripts/aiUsageStats.js` to read it.
- The repository is open to external contributors (CLA, `CONTRIBUTING.md`,
  expanded `ARCHITECTURE.md`).

## 0.7.0 — 2026-11-25

- **Forgot password.** A "Forgot password?" link on the sign-in page mails a
  one-time link (valid one hour) when the instance has SMTP and `PUBLIC_URL`
  set (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` — see
  `.env.example`); without them it tells users to ask their administrator.
  The email is matched whatever its case at sign-in.
- **Build or Chat on first arrival.** A new account picks how it wants to work:
  build reports by hand, or talk to its data. The assistant gets its own icon,
  and the Build stages and Chat cards new drawings.
- **Let's Talk answers in parts.** Long answers are split into paragraphs, each
  chart under the one it illustrates, each with its own "Add to report".
- **Public semantic query API.** `POST /api/v1/models/:id/query` (token scope
  `query`) returns measures by dimensions, asked by their names, with the same
  compiler, row-level security and caches as a report visual (see `API.md`).
- **Where a figure comes from.** With OpenMetadata connected, the assistant
  draws the path of a field under its answer, each table in its
  bronze / silver / gold layer.
- **Maps.** A country added on demand also gets its towns, drawn as bubbles.
- **Pages the assistant composes have no empty band** under their visuals:
  charts and tables grow to fill the page.
- The designer can put an image added to the conversation behind every page.
- **Anonymous telemetry**, once a day: a random instance id, the version,
  Docker or source, the database types used and whether AI is on — nothing
  else. It shows when a new version is out (Admin › Settings). Turn it off
  there or with `OPENREPORT_TELEMETRY=0`.
- Fixes: the Claude subscription provider no longer stops with "failed to
  launch" after Windows empties its temp folder; Anthropic calls use prompt
  caching; imported files on Windows are found whatever the case of their path.

## 0.6.0 — 2026-11-03

- **Let's Talk.** Ask your data anything, in any language, without building a
  report: the answer comes in words with the key figures in bold, and a chart
  under them when it says more. Add any answer to a report (the page makes room
  for it), or turn the conversation into a whole report. Export a chart as PNG,
  CSV or Excel, see it as a table, ask for a measure the model lacks (a ratio, a
  year-on-year change), and teach the assistant what your fields mean: it
  remembers for everyone.
- **Chat mode and the AI studio.** Describe the report you want, drop your files
  or pick a data model, and the assistant builds it page by page next to you:
  visuals, measures, the data model itself (joins, fields, a file reshaped into
  facts and dimensions), and the look. Every change is a card you apply, with
  undo and redo; nothing is saved until you press Save. You can still move and
  resize the visuals by hand. Build and Chat sit side by side.
- **A designer in the assistant.** It designs the whole report (fonts, colors,
  frames, page menu, logo colors, highlights) in one of several styles, then
  looks at a screenshot of its own work and corrects what it would not sign.
- **Business-aware.** Models declare their business domains (finance, sales,
  logistics, retail, health… 22 of them) and a glossary on their fields; asked
  for "a dashboard", the assistant asks what it is for, then builds the pages of
  that objective.
- **Maps on demand.** A world map, French regions, départements and towns ship
  with Open Report; asked for the states or provinces of another country, the
  assistant offers to create that map (from Natural Earth) and draws it.
- **Accounting books.** A French FEC, a SAF-T (Norway, Portugal, Romania,
  Luxembourg, Denmark, Austria), DATEV, SIE, XAF, JPK or a CSV/Excel ledger
  becomes one entries table and a ready-made Finance package (income statement,
  waterfall, balances); several fiscal years merge, and accounts can be mapped
  by hand.
- **Files.** Several files at once, joined by their column names; a file added
  to an existing model from the conversation.
- **Visuals.** Waterfall, map, heatmap; donut, rose and funnel; previous year on
  line, bar and combo charts; conditional formatting per bar, cell or visual;
  bar labels placed where they fit; slicers synced across pages; copy and paste a
  visual between reports.
- **Measures.** Several fact tables in one visual (actual vs budget), last value
  of a period (stocks, balances), values per period, days between two dates,
  quantity × price row by row.
- **Data catalogs.** A metadata API describes models, measures (with their
  compiled SQL) and reports for OpenMetadata, and can write the glossary back;
  the assistant can read OpenMetadata to tell where a figure comes from.
- **Your own Claude subscription** (Pro or Max) as a personal AI provider.
- Maps, gauges and heatmaps follow a dark report's theme.

## 0.5.0 — 2026-10-04

- **The assistant as a way in.** On the Data Sources / Data Models / Reports
  screens the Assistant answers any question about the app from the built-in
  guide, and hands over buttons for what it explains (connect a database,
  import a file, build a model, create a report). The guide is also a page of
  its own, `/help`, readable without AI.
- **Guided tours.** A first visit to the home screen, the report editor and the
  model editor shows a tour in bubbles, one per stage or step; it comes back on
  each visit until "Don't show this tutorial again" is ticked, and Show me
  around plays it again.
- **Start from a file.** "File" is the first connector of a new data source,
  and a file dropped anywhere on the empty Reports stage is imported.
- **The assistant docked on the right everywhere**, report and model editors
  included; the Data panel, the assistant and the visual's configuration panel
  slide open and closed.
- **Drop a field on the page to make a visual there**: a measure becomes a
  scorecard, a dimension a table, and "Show as" offers the other shapes (or
  asks the assistant). A dimension dropped on a scorecard turns it into a chart.
- **The selected visual lights up its button** in the editor's palette, and its
  variant in that button's menu, as in Power BI.
- A viewer with no report gets an explicit message instead of empty stages.
- Signing in as another account in the same tab no longer keeps the previous
  account's workspace.
- The AI could not be turned off in Admin while no provider was set
  ("Base URL must be valid").

## 0.4.0 — 2026-09-30

- **A data model can read several imported files.** Each imported file is a
  data source of its own; a model built on one can link others (Import a file
  or Add a data source, in the model editor's Tables step) and join their
  tables. A file used by several models is refreshed once. Imports run in a
  separate process and the server opens imported files read-only.
- **Relationship detection.** Tables added to a model arrive joined by the
  foreign keys the database declares, and Detect relationships also joins them
  by key column names (customer_id, id_customer, FK_customer…), from fact to
  dimension tables, without loops. A join between columns of incompatible types
  is flagged.
- **Model editor: search a table's fields.** The magnifier at the left of a
  table's FACT / DIM bar opens a search; D all / M all flag every match as a
  dimension or a measure at once.
- **AI assistant: take part of a proposal.** Each line of a card (a visual, a
  design change, a join, a column…) can be unticked; only the ticked ones are
  applied, and the assistant is told what was kept.
- **Title color** for every visual (Frame › Title color), which the Design
  assistant can now set too.
- **Journey overview**: the three stages side by side with their links;
  following a link highlights the branch instead of filtering the columns.
- A new report is a draft until its first save: leaving the editor without
  saving leaves no empty report behind, and a report created from the model
  editor lands in the open workspace.
- Reports shared into a workspace can be edited there by its editors and
  admins (deleting stays with the report's own workspace).
- The report editor's canvas works with a finger on phones and tablets.
- Lists reload when coming back from an editor.
- **Deleting an imported data source deletes its file.** The source's DuckDB
  file used to stay on disk after the source was deleted, and so did the
  previous version of a re-imported file when it could not be removed at once:
  the data of deleted sources remained on the server. A file the system still
  holds (Windows) is retried at the next start.

  **Upgrading.** Files already left behind are not removed automatically. List
  them, then delete them, with:

  ```
  docker compose exec openreport node server/scripts/cleanupOrphanDuckDB.js
  docker compose exec openreport node server/scripts/cleanupOrphanDuckDB.js --delete
  ```

  (`node scripts/cleanupOrphanDuckDB.js` from `server/` outside Docker.) Only
  files no source points at are touched, and none modified in the last hour.

## 0.3.0 — 2026-09-27

- **Rights on data sources and data models, by workspace.** Each source and
  each model now lives in one workspace and can be shared into others: a
  shared source lets that workspace's editors build models on it, a shared
  model lets them build reports on it. Sharing a model never shares its
  source. Viewers read reports and their data; editors see the workspace's
  sources and models, create models and build reports; workspace admins hold
  credentials, delete, move, share, set RLS and drive the cache. A new
  workspace starts empty, and My Reports shows only your personal workspace.
  A report can be shared read-only with other workspaces (Share report), as
  long as its model is available there.

  **Upgrading.** On first start, every existing source and model moves to its
  creator's personal workspace, and each model is shared into the team
  workspaces whose reports already use it, so every report keeps working.
  Sources are not shared: share one explicitly for another team to build new
  models on it. The instance admin still manages everything, but no longer
  reads data (queries, source preview, RLS bypass) in a workspace where they
  hold no role.
- Admin › Resources lists every source, model and report of the instance, with
  its creator, workspace and shares, and deletes them in dependency order.
- Import a Power BI template (.pbit) as a data model plus a report, from the
  single Import menu (Open Report or Power BI).
- Filtered measures follow Power BI's CALCULATE semantics: a measure's filter
  on a dimension the visual groups by replaces that grouping instead of
  intersecting it. New
  period-shifted measures (same period last year and similar), set from the
  Period column of the model editor.
- Any column can be used as a measure, with count distinct; dropping a field
  on the filter bar adds a filter.
- Text visuals can print measures where the text says `#tag`.
- Charts: adjustable grid, axis lines and X-label angle; scorecards pick the
  base of their % change; tables align headers and cells vertically; a shape
  can shrink to a point; a new visual lands on top.
- Report cards: Export report (the same `.openreport.json` as the editor's
  export). Each workspace in the picker has its own settings gear. Alerts and
  Admin moved to the user menu.
- Fixes: BigQuery aliases, an expression only joins the tables it names, a
  dimension and a measure with the same label are refused instead of merged,
  switching pages no longer reloads visuals already loaded.

## 0.2.0 — 2026-09-22

- One `docker-compose.yml` instead of two. By default it runs the published
  image as a single container on port 3001; `COMPOSE_PROFILES=https` in `.env`
  adds nginx and a Let's Encrypt certificate for a public host.
  `docker-compose.simple.yml` is gone.

  **Upgrading.** From the single-container file: nothing to do, the data stays
  in the same `openreport-data` volume — replace the file, then
  `docker compose up -d --remove-orphans`. From the full-stack file (nginx +
  certbot), the data was in the `app-data` volume: stop the stack, copy it
  once into the new volume, then start again with the https profile:

  ```bash
  docker compose down
  docker volume create <project>_openreport-data
  docker run --rm -v <project>_app-data:/from -v <project>_openreport-data:/to alpine cp -a /from/. /to/
  ```

  (`<project>` is the directory name, as shown by `docker volume ls`.)
- AI assistant in the report editor (Admin › AI: it turns on as soon as a
  provider is configured, and an admin can switch it off). Plug in
  Anthropic or any OpenAI-compatible server (OpenAI, Mistral, Ollama, LM Studio…).
  Ask a business question, get proposed visuals built on the report's fields;
  nothing changes until you add them, and adding is a single undo step. The
  assistant reads a report's **cached** data only — never the live source — and
  only if an admin allows data to be shared at all (schema only by default).
- The assistant also works on the design of a page: it proposes positions,
  sizes, colors, labels and the report theme with the business question first.
  Layout and style apply as one undo step; a theme change comes with its own
  Revert, since report settings are outside the undo history.
- When no built-in visual fits, the assistant can write a new custom visual.
  Workspace admins preview it, read its code and add it to the workspace
  library; AI-written visuals run sandboxed with no network access.
- **Assistant**: a panel on the right of Reports / Data Models / Data
  Sources, opened and closed from a bar docked on the right edge, resizable. Pick a model,
  ask a question, and the chart, its table and a one-line reason arrive in the
  panel — follow-ups and "build me a dashboard" included. **Add to report** puts the result in an existing report or a new
  one without opening the editor. Same AI provider and the same rule as in the
  editor: the assistant reads cached data only. 👍/👎 on answers, summarised for
  admins under Admin › AI.
- Moving between Reports, Data Models and Data Sources slides the stages as
  before; arriving on one of them from another page no longer plays the slide.
- The Explore page is removed: asking the assistant replaces it.
- An assistant in the data-model editor: ask it to join the tables, flag the
  columns as dimensions or measures, add measures, mark fact and dimension
  tables, or arrange the diagram; review the proposal, apply it, save the model.
- Asked to change the data model, the report and Ask assistants hand over an
  Open model assistant card (to the model's owner or an admin), which opens the
  model editor with the request ready to send.
- The assistant answers questions about how to use OpenReport ("how do I
  schedule a report?"), from a user guide shipped with the app, and offers to do
  it: asked to schedule a report, it shows a card that creates the schedule once
  confirmed.
- The assistant works in any language: it no longer looks for French or English
  words in the request. It writes down how it read the request (what to break
  down by, the top or bottom N, what a restyle may change) and its proposal is
  held to that reading.
- The assistant remembers what it read from the cache for the rest of the
  conversation.
- The assistant shapes the data of what it proposes, like the panel does:
  top / bottom N ("top 5 regions" is five bars, sorted), filters of the visual
  ("in 2023", "for France", "above one million") and rolling periods ("this
  year"). The N is the one you wrote, whatever the model copies.
- The assistant uses the custom visuals installed in the workspace like
  built-in types, and in Ask too a workspace admin can have a new kind of visual
  written — on request, or when nothing else draws what was asked. It joins the
  workspace library when it is added to a report.
- `POST /api/reports/:id/widgets` adds visuals to a saved report: validated and
  placed by the server, other pages and settings untouched, a version kept.
- Custom visuals always receive `data.rows` and `data.fields`, even before the
  first fetch — a visual reading `rows.length` no longer fails on a new widget.
- `/api/models/:id/query` accepts `cacheOnly`: answer from the rollup cache or
  return a miss, without ever connecting to the datasource.

## 0.1.0 — 2026-09-13

First tagged release.

- Report editor: drag-and-drop canvas, snap-to-grid, undo/redo, multiple pages,
  per-report themes, cross-filtering and cross-highlighting.
- Visuals: scorecard, table, pivot table, bar, line, combo, pie, donut, treemap,
  gauge, scatter, slicers, shapes and images, plus custom visuals.
- Semantic model: joins with cardinality, dimensions, measures, calculated
  fields, date intelligence (year-over-year, running totals), Row-Level Security.
- Connectors: PostgreSQL, Amazon Redshift, Snowflake, Databricks, ClickHouse,
  MySQL, Oracle, SQL Server, Azure SQL, BigQuery, DuckDB; file import for CSV,
  Excel, Parquet, JSON and TSV.
- Pre-aggregation cache with scheduled refresh.
- Workspaces, users and roles, public share links, embedding, OIDC single sign-on.
- Export to PDF, PNG and Excel; REST API with scoped tokens.
- Deployment: multi-arch Docker image (amd64, arm64), single-container compose
  file for plain HTTP, and a full nginx + Let's Encrypt stack for a public host.
