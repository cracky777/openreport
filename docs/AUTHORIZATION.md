# Authorization model — Open Report

Who can do what, and how it is checked. This page names **functions, tables and columns** rather
than file locations, so it stays valid when code moves. For the HTTP surface, see
[API.md](../API.md).

## Roles

There are two levels of roles. They are independent (the self-hosted edition has no cross matrix).

### Global roles — column `users.role`
`admin` | `editor` | `viewer`. **The first account registered (`POST /api/auth/register`) becomes
`admin`**; every later one is `viewer`.

| Role | Can |
|---|---|
| `admin` | **Manage** everything: users (`/api/admin/*`), global settings, report history, every workspace, datasource, model and report (create, edit, move, share, delete, RLS, cache). But it **reads data** only where a workspace gave it a role: no `/query`, no SQL preview of a datasource, no RLS bypass without a role. |
| `editor` | What its workspace roles give it (below). |
| `viewer` | Same as `editor`: what its workspace roles give it (below). |

> Outside the `admin` case, the global role decides nothing about datasources, models and
> reports. Isolation rests on the **home workspace** of each resource and on **workspace
> membership** (below). Source of truth: `utils/workspaceAccess.js`. The only place where
> `editor` and `viewer` differ is the API token floor (`canUseApi`, Admin › API), which can
> require a minimum global role to hold a token.

### Workspace roles — column `workspace_members.role`
`admin` | `editor` | `viewer`. The workspace **owner** (`workspaces.owner_id`) holds an
**implicit** `admin` role. Every user owns a personal workspace (`workspaces.is_personal`, "My
Reports"), so every user is an admin somewhere. Roles are resolved by
`workspaceRoleOf(workspaceId, userId)` in `utils/workspaceAccess.js` (and `workspaceAccess(workspaceId, req)`
in the workspaces router, which the cloud edition overrides).

| Workspace role | Can |
|---|---|
| `admin` (owner or admin member) | Everything `editor` can, plus: create datasources in the workspace, hold their credentials, move and delete them; delete, move and share its models, set their RLS, drive their cache; edit or delete the workspace and manage its members. Reads every row of the workspace's models (RLS bypass). |
| `editor` | See the workspace's datasources and models, create models on its sources, edit its models, build reports on its models and on models shared into it; edit, delete, duplicate and move the workspace's reports. Can publish a report only when it may write the model (`canWriteModel`, i.e. the model lives in this workspace) and the instance sharing policy allows it. Cannot set RLS. |
| `viewer` | Read the workspace's reports, and so the data of their models (under RLS). |

### Home workspace and sharing — `workspace_id`, `workspace_datasources`, `workspace_models`, `workspace_reports`
Every datasource and every model lives in **one** workspace (by default the personal workspace of
its creator; rows created before the column existed are migrated on first read). Both can also be
**shared** into other workspaces.

- A **shared datasource** (`workspace_datasources`, `PUT /datasources/:id/shares`): the editors of
  the target workspace see its tables and create models on it (those models live with them),
  without holding its credentials.
- A **shared model** (`workspace_models`, `PUT /models/:id/shares`): editors there build reports on
  it, members read its data, nobody there edits the model.
- A **shared report** (`workspace_reports`, `PUT /reports/:id/shares`, by whoever can edit it,
  into a team workspace where its model is available): members open it and read its data
  (`canAccessReport`); admins and editors do everything except delete it (`canEditReport`).
  Deletion stays with its own workspace (`canWriteReport`). Publishing, minting an embed token or
  placing the report still require the model-level checks.

**A new workspace contains nothing.** A resource gets there by being created there, moved
(`PUT /:id/workspace`) or shared. A report can be placed in a workspace only if its model is
available there (home or share), except for whoever manages the model and for the author's own
personal workspace (`modelPlacementError`). The creator of a resource (`user_id`) keeps managing it
wherever it is.

Why: sharing a model never shares its datasource. Reading figures through a model and holding the
credentials to the database behind it are different trust levels.

## Authentication middleware

Defined in `middleware/auth.js` (passport-local + express-session, sessions stored in SQLite):

- `requireAuth` → **401** `Authentication required` when not signed in.
- `authFor('read' | 'write')` → the guard the routers actually use. In the self-hosted edition it
  is `requireAuth`; the cloud edition adds its organization role check through `cloudHooks.authz`.
- `requireAdmin` → 401 when not signed in, **403** when `role !== 'admin'`.

`requireRole(...roles)` is defined and exported but **has no callers**: do not read it as a
description of the role model.

Deserialization reloads `id, email, display_name, role, ui_mode, talk_theme` from `users`. In cloud
mode (`OPENREPORT_CLOUD=1`), `email_verified` is required at login; in the self-hosted edition it
is not.

## Cloud edition: where decisions are really taken

**Sources and models**: the rule is the same in both editions (`utils/workspaceAccess.js`). Every
decision takes an **actor** (`wsAccess.actorOf(req)`): in the self-hosted edition, the user; in the
cloud, `cloudHooks.workspaceActor` returns `{ id, role, orgId }`. `role` is `admin` for an admin of
the active organization, who plays the global admin's part there (manages everything, reads rows
only with a role). `orgId` bounds the scope: a row from another organization does not exist (404),
sharing or moving into a workspace of another organization is refused (403), and a request
without an active organization gets an `orgId` that matches nothing. The personal workspace is the
organization's one (`resolvePersonalWorkspaceFor`, `personalWorkspaceOfRow`).

**Reports**: `canAccessReport`, `canWriteReport` and `canManageReportHistory` still delegate to
`cloudHooks.<same name>` when the cloud module is loaded (`OPENREPORT_CLOUD=1`): the self-hosted
logic described here is the **fallback**. All take `(object, user, req)`; `req` carries
`organizationId`.

## Access to reports and models

The data access checks are defined in the reports router and exported for the others.

**`canAccessReport(report, user, req)`** — reading a report:
1. a signed embed token for this very report (`req.embedPrincipal.reportId`); **or**
2. `report.is_public` is true and the instance public sharing policy is not `disabled`; **or**
3. `user` exists **and** (`user.role === 'admin'`; **or** `user.id === report.user_id`; **or**
   the report is in a workspace `user` owns or is a member of; **or** it is shared into a
   workspace where `user` has a role).

**`canAccessModel(model, user, req)`** — reading a model's data (`/query`):
1. the model behind the report of a signed embed token; **or**
2. `user.id === model.user_id` (creator); **or**
3. any role in the model's home workspace or in a workspace it is shared into
   (`wsAccess.canAccessModelData`); **or**
4. a report **uses this model** and the caller may read its data (`reportGrantsData`: embed token,
   public, their own, or a role in the report's workspace or one it is shared into — **never** the
   global admin through this path).

**`canReadModel`** — metadata (`GET /api/models/:id`): `canAccessModel`, or the global admin.
This route also answers anonymous callers: the Viewer of a public report or an embed needs the
model's dimensions and measures to build its queries. The RLS rules are stripped from the response
for anyone who does not manage the model.

**`canWriteModel(model, user, req)`** — self-hosted: admin/editor of the home workspace, creator,
or global admin. **`canManageModel`** (delete, move, share, RLS, cache): admin of the home
workspace, creator, or global admin.

**`canWriteReport(report, user, req)`** — self-hosted: report owner, global admin, or `admin` /
`editor` member of the workspace that holds the report (`workspaceRoleOf`). A `viewer` member gets
**403** (they can see the report, not change it). **`canEditReport`** adds the admins and editors
of a workspace the report is shared into.

**Read vs write**:
- Reads (`GET /api/reports/:id`, `GET /api/models/:id`, `POST /api/models/:id/query`) are guarded
  by `canAccessReport` / `canReadModel` / `canAccessModel`, **without** `requireAuth`, so an
  anonymous visitor can read a public report.
- Writes go through these functions, **not** through a SQL `WHERE user_id = ?` clause (none is
  left: datasources also go through `utils/workspaceAccess.js`).

**`canBuildOnModel(model, user, req)`** — self-hosted: admin/editor of the model's home workspace
or of a workspace it is shared into, creator, or global admin. A report already placed in a
workspace stays editable by that workspace's editors (`canAuthorReport`): whoever put it there
put the data in front of that team.

**Creating or editing a report requires `canBuildOnModel`**, not just `canAccessModel`. Reading
someone else's model through a **public** report is therefore not enough to build on it.
Otherwise any account could create a report on that model, publish it, and open anonymous
`/query` on data that is not theirs. Publishing is guarded by `canWriteModel` anyway (below),
including for a workspace editor.

**`GET /api/models`** lists the models of the workspaces where the caller is admin/editor and
those shared into them (everything for the global admin). Each row carries `workspace_id`,
`shared_in` and `access` (`manage` / `edit` / `build`). **`GET /api/datasources`** works the same
way (`access`: `manage` / `read`, the latter for the source behind a model the caller edits).

**Datasources**: structure (`GET /:id`, `/tables`, `/columns`) for whoever may read it
(`canReadDatasource`); rows (`/query`) only for an admin/editor of its workspace or of one it is
shared into (`canQueryDatasource`, never the global admin without a role); credentials, deletion
and moving for whoever manages it (`canManageDatasource`: workspace admin, creator, global admin);
creation by an admin of the target workspace (`canCreateDatasourceIn`).

> `canBuildOnModel` is **not** `canWriteModel`, even though both answer the same in the
> self-hosted edition. Writing a report never required the right to edit the model, and mixing the
> two breaks the cloud: an organization `viewer` who is `editor` on a workspace is a legitimate
> report author (once the model is available in that workspace), without being able to touch the
> model.

**Setting `is_public = 1` also requires `canWriteModel`** on the underlying model: publishing
exposes the data, not just the report, and the person who holds the data decides. On top of that,
the instance-wide policy (`public_sharing_policy`: `everyone` | `admins` | `disabled`) can limit
publishing to global admins or turn it off. `disabled` is also a kill switch: already-public
reports stop serving anonymously.

**The target workspace is checked** at creation and on every move (`canPlaceReportIn`): real
membership, with a role other than `viewer`. The refusal is the same whether the requested title
already exists or not, so the uniqueness 409 cannot be used to enumerate titles.

## Row-level security (RLS)

Defined per model (`models.rls`, JSON column) and applied when the SQL is compiled
(`utils/rls.js`).

**Shape**:
```
rls = {
  enabled: true,
  table: "<RLS table>",          // must be reachable through the model's joins
  primaryKey: "<key column>",
  rules: { "<keyValue>": ["<email pattern or group:name>", ...] }
}
```

**Patterns**: case-insensitive email globs, where `*` matches any run of characters —
`alice@x.com` (exact), `*@x.com` (domain), `alice*`, `*admin*`, `*` (any signed-in user).
`group:<name>` matches members of that user group (`groups` / `group_members` tables; an embed
token carries its own group names). An **empty identity matches nothing, not even `*`**: an
anonymous viewer of a public report, or an embed token minted without an email, gets no rows from
an email rule. Otherwise `*` would publish those rows to the internet the moment a report on the
model went public. `getAllowedRlsKeys(rls, email, groupNames)` returns the allowed key values for
that requester (`[]` = none, `null` = RLS not active).

**Application**:
- **Bypass** for the **model's creator** and the **admins of its home workspace**
  (`bypassesRls`). The global admin is not exempt: without a role it cannot reach `/query`, and
  with an editor or viewer role it is filtered like everyone else. An embed request never
  bypasses, even when the owner's session cookie rides along.
- Otherwise the `WHERE` gets `<pk cast to string> IN ('key1', 'key2', …)` (cast written for the
  source's dialect), or `1 = 0` when no key is allowed (deny-all).
- `tablesReachableFrom` checks that the RLS table joins every table the query reads. If one is
  unreachable the query is denied (`1 = 0`): an orphan table would otherwise be cross-joined and
  leak all its rows.

## Public sharing, embeds and anonymous access

A report becomes public when someone who may edit it and write its model sends
`PUT /api/reports/:id` with `is_public: true` (column `reports.is_public`). From then on:

- `GET /api/reports/:id` returns the report to an anonymous visitor, **but** `widget.data` (the
  owner's precomputed snapshot) is **removed** for non-owners. The client queries each widget
  again through `/query`, which **forces evaluation under RLS**.
- `POST /api/models/:id/query` serves the underlying model's data, with RLS applied to an empty
  identity for an anonymous visitor (so an RLS model returns no rows to them).

A **signed embed token** (`/embed/<reportId>?token=…`, minted by `POST /api/reports/:id/embed-token`,
which requires write access to the model) opens exactly one report and the model behind it. It
carries an identity (email and/or groups) that RLS reads like a signed-in viewer's, and locked
filters appended server-side to every `/query`. It works even when public sharing is disabled:
each token is minted on purpose and can be revoked.

### The "extras / free SQL" guard
Report-scoped measures and dimensions can hold arbitrary SQL, which could bypass RLS. When `/query`
runs:
- **unsaved extras** (sent in the request body) are accepted only from whoever may write the
  model (`canWriteModel`, creator included) or a global admin. That is how the editor previews
  unsaved changes;
- for anyone else, only the extras **saved** in the report are loaded, **after** a
  `canAccessReport` check, and their `custom` / `expression` entries are **removed**. Custom
  measures defined **on the model** (controlled by those who may write it) still run for everyone.

## Access matrix (summary)

| Operation | Anonymous | `viewer` | `editor` | `admin` |
|---|:--:|:--:|:--:|:--:|
| Read a **public** report | ✅ | ✅ | ✅ | ✅ |
| Read a **private** report (not shared) | ❌ | own | own | ✅ (all) |
| Query a model through a public report | ✅ (RLS) | ✅ | ✅ | ✅ |
| Create a report | ❌ | ✅ ¹ | ✅ ¹ | ✅ |
| Edit / delete a report | ❌ | owner ² | owner ² | ✅ (all) |
| Create a model / a datasource | ❌ | ✅ ¹ ³ | ✅ ¹ ³ | ✅ |
| Read a model's data without a role in its workspace | ❌ | ❌ | ❌ | ❌ |
| Manage a workspace's members | ❌ | workspace admin | workspace admin | ✅ |
| See / restore a report's history | ❌ | ❌ | ❌ | ✅ |
| Global settings (`/api/admin/*`) | ❌ | ❌ | ❌ | ✅ |

¹ The global role does not block creation; the workspace role does. Every user is the admin of
their personal workspace, so they can create there. In a team workspace it takes an admin/editor
role, and a report also needs `canBuildOnModel` on its model.

² Or an `admin`/`editor` member of the workspace concerned (the workspace's reports, the models that
live there or are shared into it), whatever the global role.

³ A model by an admin/editor of the target workspace, a datasource by an admin of it.

---

Reference files: `middleware/auth.js` (authentication), `utils/workspaceAccess.js` (workspace
roles, sources and models), the reports router (`canAccessReport`, `canAccessModel`,
`canWriteReport`), the workspaces router (`workspaceAccess`), `utils/rls.js` (RLS),
`utils/embedToken.js` (embeds), `routes/admin.js` (admin), `db/schema.sql` (tables `users`,
`workspaces`, `workspace_members`, `reports`, `groups`, `group_members`).
