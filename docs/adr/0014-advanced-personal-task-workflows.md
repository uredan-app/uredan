# ADR 0014: Advanced personal task workflows

- Status: Accepted
- Date: 2026-07-29
- Amended: 2026-08-09 (calendar overlay supersession); 2026-08-11
  (completion after moving a recurring occurrence); 2026-08-13
  (planned-start reminders and recurring reminder defaults); 2026-08-17
  (single-date planned-repeat exceptions); 2026-08-21
  (reopening the immediately previous completed occurrence); 2026-08-29
  (contextual planned-repeat dismissal visibility)
- Partially supersedes:
  [ADR 0013](./0013-personal-task-system-and-navigation.md)
- Partially superseded by:
  [ADR 0021](./0021-compact-task-label-actions-and-color-cues.md) and
  [ADR 0023](./0023-ai-assisted-task-suggestions.md) and
  [ADR 0025](./0025-reminder-delivery-production-rollout.md) and
  [ADR 0026](./0026-list-scoped-task-labels.md) and
  [ADR 0027](./0027-read-only-calendar-integrations.md) and
  [ADR 0028](./0028-task-library-action-and-list-identity-refinements.md) and
  [ADR 0029](./0029-tasks-direct-manipulation-and-bulk-placement.md) and
  [ADR 0046](./0046-list-hierarchy.md)

## Context

[ADR 0013](./0013-personal-task-system-and-navigation.md) accepted the Tasks
library and independent organization, execution placement, deadline, and
lifecycle axes. It deliberately left recurrence, subtasks, tags, native
capture, and other larger task-manager concepts out of scope.

The confirmed personal-task-system roadmap now includes recurring series,
timezone-aware reminders, one-level checklists, labels and saved views,
previewed CSV or Todoist-file import, and offline Quick Add. These workflows
can strengthen durable capture and retrieval, but naïve implementations would
overload the day-first planner, create nested projects, rely on a browser clock
for notifications, import destructive duplicates, or imply that all task
mutations work offline.

The product needs an explicit, bounded exception to ADR 0013. It must preserve
the existing information architecture, visual system, two-action capture, and
provider-neutral application boundary.

## Decision

### Scope and navigation

Accept only these additions:

- recurring task series with one active materialized occurrence plus bounded,
  non-canonical future Planner previews;
- one time-based reminder per active task occurrence;
- one level of checklist items inside a task;
- owner-managed flat labels and saved task-library views;
- previewed import from generic, Uredan, or Todoist CSV files; and
- title-only offline Quick Add into Braindump on a previously authenticated
  browser.

They use the existing Planner, Braindump, Tasks, and Account destinations.
Recurring tasks, reminder review, label management, saved views, and Import
are secondary surfaces inside Tasks or Account. None becomes top-level
navigation. Contextual and global title-only capture keep their current
two-action standard flow. No recurring standard-flow confirmation or modal is
introduced; the infrequent Import workflow uses a dedicated in-app route.

This ADR does not accept calendar integrations, nested subtasks or projects,
teams, collaboration, AI beyond the later bounded suggestions accepted by
[ADR 0023](./0023-ai-assisted-task-suggestions.md), voice capture, a native application, an
operating-system global shortcut, location reminders, file attachments,
arbitrary automation, or general offline task editing.

### Recurring series and occurrences

A recurring series is an owner-scoped schedule and a set of task defaults. It
is not a task projection or a nested parent task. The server materializes one
active occurrence at a time so Planner and Tasks do not fill with speculative
future copies. Every occurrence is a canonical task with its own stable ID,
completion history, placement, due fields, reminder, checklist state, and
projection instances.

The existing Planner may also render bounded future-date planning projections for
an active fixed series whose anchor is **Planned date**. The application derives
those dates from the authoritative rule, current occurrence, saved local Today,
end date, occurrence-count limit, and owner-recorded single-date exceptions. A
projection is not a canonical occurrence: it has no task ID, completion,
editing, selection, drag, ordering, Timeline, search, or pagination semantics.
It does mirror the saved future-task template's title, notes, planned duration,
priority, List, labels, reset checklist count, and rule-based reminder, and its
duration contributes to the projected day's remaining planned-time total.
Due date, planned start, completion, attachments, and rollover are not
inferred. Paused, stopped, due-date-anchored, and after-completion series have
no Planner-day preview because their next planned day is not authoritative.
Browser and MCP recurrence results expose the same bounded dates; rendering the quiet preview
projection and resolving its named metadata are presentation concerns.

Each rendered future projection exposes one direct **Dismiss** action for that
exact local date. Dismissal records an owner-scoped exception on the recurring
series, removes only that projected date, recalculates projected capacity, and
offers Undo. It does not create, complete, skip, trash, or renumber a canonical
occurrence and does not change the repeating rule or future defaults. When the
current canonical occurrence later closes, authoritative materialization skips
recorded exception dates and continues with the next included rule date. Because
an exception is not an occurrence, it does not consume the occurrence-count
limit. The exception mutation is online-only, idempotent, versioned with the
series, and shared by browser and MCP adapters. A dismissed date can be restored
without a confirmation; read-only and offline projections remain visible but
cannot be changed.

On a desktop fine pointer, that trailing Dismiss action is visually hidden at
rest and revealed when its projection is hovered or contains keyboard focus,
matching Uredan's contextual Planner-action treatment. The action remains
mounted and in the normal tab order so keyboard focus reveals it before use;
touch and coarse-pointer layouts keep it visible because hover is unavailable.
A pending dismissal also stays visible so progress is not hidden. This is a
presentation-only refinement: accessible naming, focus return, disabled
reasons, Undo, server authority, and browser/MCP semantics do not change.

Supported schedules are:

- every _n_ days;
- selected weekdays every _n_ weeks;
- a calendar day every _n_ months;
- a month and day every _n_ years; and
- an interval after completion.

Every schedule may optionally stop after a bounded occurrence count. The
initial occurrence is number one; completing, skipping, or trashing the last
allowed occurrence stops the series without materializing another task. An end
date and occurrence count may both be present, in which case the first boundary
reached wins.

The user explicitly chooses planned date or due date as the schedule anchor.
Weekly Backlog is not a recurrence anchor. Fixed schedules normally calculate
the next valid future date from the rule. When the current occurrence's chosen
anchor is explicitly changed for completion, including when a user backdates
an automatically rolled task to its original day, completing that occurrence
calculates the next fixed date strictly after its current task anchor rather
than after local Today. This lets a user move a forgotten daily occurrence to
yesterday, complete it there, and materialize today's occurrence without
changing the rule. Automatic rollover alone does not re-phase a series: an
unchanged overdue fixed occurrence still skips missed dates and creates the
next future occurrence rather than producing a backlog of copies.
After-completion schedules continue to calculate from the local completion
date. A missing monthly day uses the last valid day of that month.

Ordinary field edits affect the current occurrence. Series controls make three
scopes explicit before a series default changes:

- **This task** changes only the current active occurrence through the normal
  task capability and leaves the series template unchanged.
- **Future tasks** changes only the template used after the current
  occurrence.
- **All tasks** changes the template and the current active occurrence in one
  owner-scoped transaction.

Completed, skipped, trashed, and detached historical occurrences are immutable
under every scope; **All tasks** never rewrites history. Skipping records the
occurrence as skipped and creates the next one. Stopping recurrence leaves the
current occurrence as a normal task. Moving an occurrence to Trash does not
silently stop its series; the action menu states that another occurrence will
be generated and offers a separate Stop repeating action.

New occurrences copy organization, priority, duration, notes, labels,
checklist titles/order, and the reminder rule from the series defaults.
For a planned-date series, they also copy the nullable scheduled Timeline time;
a due-date series stores no scheduled time because its occurrence has no
planned day. Checklist completion resets. A non-anchor planned or due date is
not inferred or copied as a stale absolute date.

Reopening the immediately previous completed occurrence is a recurrence-aware
inverse transition. It is available only while the generated following
occurrence is still the current occurrence and remains incomplete. In one
owner-scoped transaction, Uredan reopens the completed occurrence as the
series current occurrence, moves the generated following task to recoverable
Trash, cancels that task's pending reminder, and removes its occurrence link
so restoring it later produces a standalone task. This preserves edits made to
the following task without retaining two active occurrences or blocking the
series sequence. If the following occurrence is complete, the series has
advanced again, or either task changed concurrently, reopening conflicts and
preserves the authoritative state. The direct Reopen control gains no
confirmation or additional step.

### Reminders and time authority

Each active task occurrence may have one time-based reminder. A reminder may
use an exact local date and time, remain linked to a task's due date and due
time, or, when that pair is absent, remain linked to a planned task's scheduled
start by a bounded number of minutes. A due-relative reminder requires both due
fields. A planned-start-relative reminder requires both planned date and
scheduled time. Each follows authoritative changes and is cancelled when
either field in its anchor is removed. Setting or removing a reminder on the
current occurrence of an active or paused recurring series updates the series
reminder default in the same owner-locked transaction; Snooze and Dismiss stay
occurrence-only. Exact reminders remain independent of planned and due dates.
Every reminder stores its effective local date, local
time, schedule kind, and the user's authoritative saved IANA timezone
semantics; it is not a calendar event or a persistent alarm.

The server schedules and deduplicates delivery. Browser timers and an open tab
are never authoritative. The initial delivery channel is Web Push to each
explicitly subscribed browser plus an in-app reminder state. Notification
permission is requested only after the user activates **Enable
notifications** in Account. Setting a reminder without a subscribed browser is
allowed but visibly marked **Notifications off**.

A confirmed timezone change preserves the displayed reminder date and
wall-clock time, then recomputes its delivery instant in the new saved zone.
For a daylight-saving gap, resolve to the first valid local instant after the
gap. For an ambiguous repeated time, use the earlier occurrence. The resolved
instant and rule version are stored so authoritative reminder state records at
most one accepted-delivery outcome per schedule version. Push handoff and
platform display use best-effort topic and service-worker deduplication; a
failure after provider acceptance but before the receipt commits can repeat a
handoff. Completing, trashing, or changing a task cancels the pending schedule
server-side; a push already handed to a platform may still arrive and must open
the current task state.

Read-only entitlement preserves reminder data but suspends future delivery,
because the user cannot edit or remove reminders while writes are disabled.
Past reminders are not replayed when write access returns.

After a delivery is accepted, the in-app reminder state offers **Dismiss** and
bounded **Snooze** actions. Dismiss records that the delivered reminder was
acknowledged and schedules nothing else. Snooze creates one new exact reminder
schedule in the saved timezone with a new version and delivery key; it never
reuses an accepted delivery receipt or bypasses the normal scheduler. These
actions do not weaken the production delivery gate. ADR 0025 defines the
separate scheduled Production and manual Preview delivery modes and the
remaining physical-device evidence required after activation.

### One-level checklists

A checklist item belongs directly to one task or series template. It has a
title, completion state, stable order, and no children, notes, dates, reminder,
List, labels, priority, duration, or independent smart-view membership. A task
supports at most 100 items.

Checklist completion and parent-task completion are independent. Completing
all items does not complete the task, and completing a task with unfinished
items is allowed. This avoids a blocking standard-flow decision. Reopening the
task preserves its occurrence's checklist state. A recurring occurrence gets
fresh incomplete items from the series template.

Checklist editing lives in the task inspector or mobile task-details view.
Planner rows show only a quiet completed/total count. Item deletion is direct
with Undo; deleting the task follows the existing Trash contract.

### Labels and saved views

Labels are owner-scoped, flat, many-to-many task metadata. Names are unique
case-insensitively per owner. Labels have no nesting, inheritance, or team
scope. Each label stores one of eight curated visual tokens: Stone, blue,
teal, green, amber, orange, rose, or violet. The token is not semantic,
searchable task data: every surface retains the label text, and no state is
communicated by color alone. Archiving a label removes it from active pickers
while preserving task assignments and saved-view references; Restore is
direct.

Permanent deletion is a separate destructive operation available only after
archive and exact-version confirmation. It removes the label's assignments
and advances the version and sync revision of every affected task without
deleting, moving, completing, or otherwise mutating those tasks. Saved-view
definitions are not rewritten: a stable deleted label ID becomes an explicit
invalid reference, never a silently broadened query.

Saved views are named, owner-scoped task-library queries composed from the
existing validated search, List, label, planned date, due date, priority,
completion, and sort controls. Uredan does not expose a free-form query
language. Views store stable IDs and validated operators, remain
URL-addressable, and appear only in Tasks local navigation. Creating, renaming,
reordering, archiving, and restoring use the same inline or anchored patterns
as Lists.

Labels and saved views do not alter organization or execution placement.
Planner rows do not become a field dashboard; label detail stays in the
inspector and task-library rows use at most two quiet named chips plus a
count. Color is a subordinate recognition cue within those named controls.

#### Label filtering across task projections

For issue #54, “filter and search by labels across Braindump, Lists, planner,
and smart views” is a projection-eligibility contract, not a requirement for
filter controls in every surface. The provider-neutral `tasks.query`
capability and its Tasks browser adapter are the shared filter/search
implementation. A label criterion matches canonical tasks regardless of
whether they are unassigned, List-assigned, planner-placed, or present in a
smart view, and it composes with the supported List, placement, date,
completion, priority, and smart-view predicates. These are projections of one
task; no duplicate record is created.

Planner remains execution-first. Labels remain editable through task details
and Quick Add, but the Planner canvas, Braindump rail, and day columns do not
gain label chips, search fields, filter chrome, saved-view navigation, or
hidden-task filtering. Adding Planner-local filtering is a separate material
workflow change that requires the UX-safe feature gate and an explicit product
decision.

### Previewed import

Import is a one-time, file-based migration, not a continuing integration.
Tasks local navigation exposes an **Import** action that opens a dedicated
route. Uredan accepts a generic CSV with an explicitly reviewed column map, its
documented CSV schema, and Todoist CSV exports. Generic mapping is
deterministic: Title is required, a source column can map to only one Uredan
field, and populated ignored columns remain visible as Preview warnings. Uredan
does not request Todoist credentials, retain OAuth access, or sync changes
back.

Upload parses into an owner-scoped staging batch. Before any product record is
visible, Preview shows:

- valid tasks and the fields that will be created;
- new versus matched Lists and labels;
- checklist and supported recurrence mappings;
- unsupported or ambiguous values with row-level warnings;
- invalid rows that block commit; and
- the exact task, List, label, and completed-item totals.

The user must explicitly commit the preview. Source IDs, normalized file
fingerprint, reviewed mapping version, row numbers, and a client idempotency
key prevent duplicate commits. Titles are never used as duplicate identity.
Imported content is escaped as text, never logged, and removed from staging
after commit, cancellation, or a bounded expiry.

Commit is atomic from the user's perspective: imported records remain hidden
until the bounded batch succeeds. A failure rolls back the batch without
leaving partial Lists or tasks. A successful result offers **Undo import**,
which moves imported tasks to Trash and archives only Lists or labels created
by that batch that have no other use. If an imported task changed after
commit, Undo previews those exceptions before acting.

### Offline Quick Add

Offline support is limited to title-only Quick Add into Braindump with no
execution placement. It is available only after the authenticated shell has
successfully loaded online on that browser. Authentication, entitlement, and
owner identity are revalidated when connectivity returns.

Offline Quick Add uses the owner-and-session-bound IndexedDB replica and
semantic outbox accepted in
[ADR 0010](./0010-offline-first-task-sync.md). It must not create a second
database, queue, lease, account token, or replay path. The local create uses a
client-generated stable task ID and immutable mutation ID, stores only the
title plus normal task defaults, and commits its task projection and outbox
record atomically. The existing session activation marker, ending fence,
cross-tab synchronization lock, entitlement lease, conflict records, and
server mutation receipt govern capture exactly as they govern contextual
planner creation.

Show **Saved on this device — waiting to sync**, the shared pending count,
Retry, Copy title, and Delete local capture. Never imply server durability.
Reconnect sends the create through the versioned planner synchronization
protocol, whose server implementation invokes the same provider-neutral task
creation policy. The canonical acknowledgement clears the outbox record; retry
retains the same mutation ID, and same-title tasks are not merged. Rejected
entitlement, expired session, or field conflict stays in the replica's
**Needs attention** recovery state with copy and discard choices. Another
signed-in account cannot open or upload that partition.

The broader replica already supports contextual task commands offline under
ADR 0010. This decision adds no second offline domain and does not make
browser-only operations such as notification permission or Import available
offline. Browser storage can be evicted, so the interface states that pending
work is device-local and should be synced before clearing site data, signing
out, or uninstalling.

### Authority, migrations, and parity

Every series, occurrence, reminder, checklist item, label, saved view, import
batch, and offline sync submission is validated at the provider-neutral
application boundary defined by
[ADR 0012](./0012-mcp-first-application-access.md). Browser and MCP adapters use
the same owner-scoped operations, idempotency rules, timezone calculations,
series transitions, preview results, and stable errors.

Presentation-only behavior such as Web Push permission, file selection,
browser storage, online detection, and focus remains adapter-specific.
Application capabilities for recurrence, reminder state, checklist edits,
label lifecycle, saved queries, import preview/commit, and idempotent create
are not browser-only exemptions. Permanent label deletion is isolated behind
`tasks:delete`; other label mutations use `tasks:write`.

Schema changes are additive and backward-compatible. Background occurrence
and reminder work is transactional, owner-scoped, idempotent, and safe to
retry. Logs contain no titles, notes, checklist content, label names, uploaded
rows, notification payload text, or local queue content.

The initial rollout creates the advanced task tables and adds only a nullable
compatibility version column to `tasks`; it performs no data backfill or
existing-table index build. Application rollback therefore redeploys the prior
compatible build and leaves the additive schema and any newly written
owner-scoped rows intact. Database rollback is forward-only: repair defects in
a later expand-only migration, never by dropping these tables, constraints, or
the compatibility column from a shared environment.

## Consequences

- ADR 0013's exclusions are superseded only for flat labels, one-level
  checklist items, recurring task series, time-based reminders, file import,
  and browser/PWA offline Quick Add as defined here.
- ADR 0013 still excludes calendar integrations, nested subtasks or projects,
  teams, AI beyond ADR 0023's bounded task suggestions, voice, native
  applications, and operating-system global capture. ADR 0027 later accepts
  only its bounded read-only external calendar-event overlay and preserves the
  remaining calendar exclusions.
- Planner remains day-first and visually quiet. These features add metadata
  and secondary task-library controls, not destinations or dashboard chrome.
  Planned-repeat projections may forecast the loaded day rail and capacity but
  never become canonical or actionable task cards.
- Reminder correctness depends on server scheduling and Web Push delivery;
  notification permission or platform delivery can still fail and must be
  visible rather than silently treated as success.
- Import requires explicit staging. Offline capture reuses the planner
  replica's idempotent semantic outbox; neither may bypass normal ownership,
  entitlement, or validation.
- The focused UX briefs govern implementation:
  [recurrence](../research/recurring-tasks-ux.md),
  [reminders](../research/task-reminders-ux.md),
  [checklists](../research/task-checklists-ux.md),
  [labels and saved views](../research/labels-saved-views-ux.md),
  [import](../research/task-import-ux.md), and
  [offline Quick Add](../research/offline-quick-add-ux.md).
