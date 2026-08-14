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
