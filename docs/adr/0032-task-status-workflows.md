# ADR 0032: Global and List-specific task status workflows

- Status: Accepted
- Date: 2026-08-13
- Amended: 2026-08-14 (global-task enablement and opt-in default assignment)
- Extends:
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0013](./0013-personal-task-system-and-navigation.md), and
  [ADR 0017](./0017-expanded-completion-and-inline-task-properties.md)

## Context

Uredan has one authoritative active/completed/Trash lifecycle and direct
Complete/Reopen controls, but it cannot describe intermediate progress such as
New, To Do, or Doing. A free-standing status would conflict with that
lifecycle when a task said Done while remaining active. Making every List
configure a workflow would also add setup work to ordinary organization.

The user supplied the explicit product decision to add a Status property with
the defaults New, To Do, Doing, and Done; editable global statuses; and custom
statuses for each List. This changes the task-property and Settings contracts,
so the evidence, integration choice, state model, and regression plan are
recorded in [Task statuses UX](../research/task-statuses-ux.md).

## Decision

Status is a single owner-scoped task property. Each named status belongs to a
fixed progress category: Not started, In progress, or Complete. The default
global catalog is New (blue, Not started), To Do (Stone, Not started), Doing
(amber, In progress), and Done (green, Complete). Names and the curated color
token are always visible together where color appears.

Every catalog has exactly one default non-complete status and one default
complete status and retains at least one value on both lifecycle sides. Those
defaults are lifecycle fallbacks for tasks that already have a Status and are
also available for optional automatic assignment; they do not make Status a
property on every task.

Status and completion are one lifecycle truth. Choosing a Complete status uses
the canonical completion transition. Choosing a non-complete status reopens a
completed task. The existing Complete action selects the effective complete
default, while Reopen restores the most recent non-complete selection for that
catalog or its default. Recurrence, reminder cancellation, completed
projections, remaining-time totals, celebration, conflict, and rollback
semantics continue through their existing completion owners. No adapter may
write a Complete status while bypassing a required recurrence transition.

Global status configuration lives in the canonical authenticated
`/settings/statuses` section and provides the reusable vocabulary. Status is
enabled independently for tasks without a List and for each active List; every
scope is disabled by default. Enabling global-task Status applies the global
catalog to Braindump and other unlisted tasks. Enabling Status for a List uses
the global catalog unless the owner separately enables custom statuses. The initial custom
workflow is a copy of the current global workflow with List-owned identities.
Later global changes do not rewrite it. Returning a List to global inheritance
deactivates rather than deletes its private catalog, so re-enabling restores its
definitions and per-task selections.

Automatic assignment is a separate setting for the global-task scope and each
List, and is off by default. With it
off, eligible tasks show **Add status** and remain unassigned until the owner
chooses a value. With it on, active and completed tasks without an explicit
selection resolve to the applicable non-complete or complete default. Changing
this setting does not backfill stored task selections.

Task selections are stored per task and catalog. Moving a task therefore
changes the effective workflow without deleting its prior global or List-local
selection. A disabled scope or missing assignment resolves to no Status unless
automatic assignment is enabled. A removed or lifecycle-incompatible selection
for a task that already has Status resolves to the applicable default. Removing
a definition with stored selections is rejected until those tasks are
reassigned; catalog replacement never silently broadens or remaps workflow
meaning.

The compact task-card property row and task details share one anchored Status
picker. It groups visible named values by progress category, saves a discrete
choice immediately, returns focus to its trigger on dismissal, and shows
field-scoped failure. The client applies that choice optimistically, closes the
picker, and synchronizes in the background; a rejected write rolls back only
the affected Status and lifecycle fields and reopens an actionable error.
Status remains visible but immutable in read-only or offline state. Settings
catalog changes and task status assignment are online-only in this release;
offline-created tasks remain unassigned unless the List opts into automatic
assignment when they synchronize.

Settings uses the shared rich Base UI selection control for catalogs, colors,
categories, and defaults. The Status-set selector separates the global
vocabulary from a labelled **Lists** group and shows each List's configured
color and icon. Status rows reorder by pointer or keyboard drag. Less frequent
Move up, Move down, and Delete commands live in the row's trailing ellipsis
menu instead of occupying the primary editor surface.

Provider-neutral versioned `statuses.*` capabilities own global/List catalog
reads, catalog updates, scope enablement and automatic-assignment settings,
task-status reads, and assignments. Browser and MCP adapters use the same
strict schemas and `tasks:read` or `tasks:write` scopes. The nullable opt-in
List-only opt-in contract ships as v2 rather than widening v1 schemas; v3 adds
global-task scope settings without widening v2. The server derives the
owner from its validated principal and validates exact task/catalog versions,
List ownership, entitlement, and idempotency at every mutation.

The database adds owner-scoped catalog, definition, and task-selection tables.
The expand-only migration performs no backfill, rename, or drop. The application
materializes the default global catalog idempotently on first authenticated
Status access. An older build safely ignores the additive tables; rollback
disables Status writes and deploys the older build, while retained data remains
available to a forward fix.

## Consequences

- Uredan gains a customizable progress vocabulary without adding a board,
  project hierarchy, capture step, or second completion truth.
- Independent global-task and List enablement keeps Status out of ordinary
  capture until it is useful; global inheritance and custom List workflows
  remain isolated and reversible.
- Completion and Status changes must share lifecycle, recurrence, reminder,
  version, optimistic rollback, and projection coverage.
- Catalog changes can affect the text and color shown across many tasks, so
  clients refresh the authoritative catalog rather than copying names into task
  records.
- Status definitions use the existing bounded recognition palette; this does
  not authorize arbitrary colors or color-only state.

## 2026-11-08 amendment: offline status assignment

- Status: Accepted on 2026-11-28. It replaces the sentence above that keeps
  task status assignment online-only.
- Backlog item: LF-13. Framework:
  [ADR 0055](./0055-multi-entity-offline-replica-and-outbox.md).
- UX brief:
  [Offline status and List label assignment](../research/offline-status-and-list-label-assignment-ux.md).

### Context

Today the Status picker calls `PUT /api/task-system/tasks/:taskId/status`
directly. Planner and Tasks both throw "Connect to the internet to change
status." offline, and the shared picker is disabled while offline. Each
synchronized task already carries its effective `status` and `statusOptions`,
so a cached task can render its picker. A task created offline has neither.

### Decision

Status assignment becomes an ordinary replica command. Status catalog editing
in Settings stays online, as ADR 0025 keeps Settings server-authoritative.

- **Mutation.** Add a task-addressed `set-status` kind with:
  - `catalogId`, the catalog the client resolved for the task;
  - `statusId`, the chosen definition;
  - `previousStatusId`, the task's selection in that catalog as the client last
    saw it, or null;
  - `expectedCategory`, the chosen definition's progress category as the
    client knows it.
- **Local projection.** The replica sets `status` from the cached catalog. A
  Complete-category choice also sets `completedAt`, and a non-complete choice
  on a completed task clears it, exactly as `set-completion` does locally. The
  server still runs the canonical completion transition, including recurrence,
  reminder cancellation, and completed projections. The Complete and Reopen
  actions keep using `set-completion`; the server picks the effective default
  status, and the replica shows that default from the cached catalog.
- **Catalog cache.** Add a read-only `status-catalog` entity kind under
  ADR 0055: the global catalog and each List catalog, with scope enablement,
  automatic assignment, definitions, defaults, and the catalog version. Every
  writer of catalogs, definitions, and scope settings records an entity change.
  The picker for a task, including one created offline, reads the catalog that
  applies to the task's current List. Automatic assignment for a task created
  offline is still decided by the server when the create synchronizes, as
  today.
- **Server checks**, under the owner lock, in this order:
  1. The task's current effective catalog must be `catalogId`. A task that
     moved to another List, a scope that was disabled, or a List that switched
     between global inheritance and its own catalog is a `changed-field`
     conflict on `status`.
  2. A current selection already equal to `statusId` is applied as a no-op.
  3. A current selection that differs from `previousStatusId` is a
     `changed-field` conflict on `status`.
  4. A definition that no longer exists is a `changed-field` conflict on
     `status`.
  5. A definition whose category is no longer `expectedCategory` is a
     `changed-field` conflict on `status`, because the lifecycle effect would
     differ from what the owner chose.
  6. Otherwise the canonical assignment runs. A read-only entitlement settles
     the mutation as `rejected/read-only`.

**Concurrent catalog changes.** Identity is the definition ID. A rename, colour
change, reorder, or new default does not conflict: the assignment applies and
the next pull shows the new text and colour. A change that alters what the
choice means conflicts: removing the definition, changing its category,
disabling the scope, or replacing the catalog through inheritance changes. The
conflict keeps the attempted status recoverable in Review, and server state
stays canonical. Mapping the attempted status to a same-named definition in the
new catalog was rejected, because this ADR forbids silently remapping workflow
meaning.

**Parity.** Add `statuses.assign_v4`, which accepts the optional expected
`catalogId`, `previousStatusId`, and `category`, and ship its MCP tool
`statuses_assign_v4` with `tasks:write` in the same change. The sync adapter
calls it with the current task version read under the lock. `statuses.assign_v3`
and earlier stay unchanged.

**Rollout and rollback.** The `status-catalog` kind and `set-status` are
advertised separately under ADR 0055's feature switch. While `set-status` is not
advertised, the picker keeps today's online behavior and offline state. Turning
it off leaves queued assignments unsettled until it returns. No schema change
is needed beyond ADR 0055's change table.

### Accepted decision

The owner accepted every recommended option on 2026-11-28. Each alternative
below is recorded as rejected.

- **S1 Concurrent catalog change.** Accepted: apply on cosmetic changes (rename,
  colour, order, default), conflict when the definition, its category, the
  scope, or the catalog identity changed. Rejected alternative: conflict
  whenever the catalog version changed since the client's read.
- **S2 Offline status catalog.** Accepted: a read-only `status-catalog` entity
  kind, so tasks created offline get a picker. Rejected alternative: offer
  Status offline only on tasks that already carry `statusOptions`.

### Implementation notes

- **Task rows after a workflow write (2026-12-12).** A synchronized task embeds
  its effective `status` and `statusOptions`, which a catalog, mode, or
  settings write changes without touching the task. So `replaceCatalog`,
  `setListMode`, and `setListSettings` also move each affected active task to
  the write's revision and record a task change, in one revision group with
  the `status-catalog` change. Affected tasks are those whose workflow has
  Statuses on before or after the write. An automatic-assignment change touches
  only the tasks with no applicable stored choice, and a replacement that
  changes no definition touches none. The task `version` is not bumped: the
  owner edited nothing on the task, so an online edit already in flight still
  applies, and queued sync changes stay valid because conflicts compare the
  values a change expects, not the revision. Without this, a stale row would
  make a `set-status` choice of the status it showed a lost no-op, so it gates
  turning `set-status` on. The cost is one change row per affected task per
  workflow write, measured by the opt-in sync-cost benchmark.
