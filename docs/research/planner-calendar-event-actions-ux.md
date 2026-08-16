# Planner calendar-event actions UX impact

Status: decision brief

Reviewed: 2026-08-12

Decisions: [ADR 0027](../adr/0027-read-only-calendar-integrations.md),
[ADR 0022](../adr/0022-day-timeline-planning.md), and
[ADR 0010](../adr/0010-offline-first-task-sync.md)

## User outcome and frequency

A user can scan one Planner day and see both Uredan tasks and selected Google
Calendar commitments without opening Plan. Each external event looks compatible
with a task card, shows its all-day or local scheduled time and Google source,
and still identifies itself as a calendar event. The user can explicitly create
one populated Uredan task from it or dismiss only its Planner-list projection.
Google Calendar remains read-only.

Calendar-event scanning may happen on every Planner visit. Conversion is an
occasional action for an event that represents work; dismissal is an occasional
cleanup action. Automatic rollover remains daily and should make unfinished
work immediately actionable by clearing its old Timeline start and placing the
rolled group before tasks already on the destination day or Weekly Backlog.

Success means that a timed event converted from the selected day produces one
task with the event title, selected local date, clipped duration, and a start
snapped to Uredan's five-minute Timeline contract. An all-day event produces a
dated task without invented time or duration. A Busy event blocks only derived
automatic Timeline placement; a Free event remains visible but does not block
time.

## Existing journey and regression surface

Before this change, the ordinary Planner showed only tasks and planned-repeat
previews. Calendar events loaded only after Plan or the optional desktop
Timeline opened, exposed only an external Google link, and never affected task
placement. Automatic rollover kept an old fixed Timeline start and its prior
sort key.

The standard Planner visit gains zero steps. Selected events load with the
existing 28-day Planner window and appear between the contextual task composer
and the canonical task list. **Create task** is one direct action with no modal;
**Dismiss** is one direct action followed by a reversible Undo notification.
Plan, Timeline, Google Calendar opening, manual task creation, task ordering,
completion, and Calendar Settings retain their existing entry points.

The regression surface is Planner loading and offline cache isolation, desktop
continuous columns, the selected 375 px day, task drag and reorder, Plan/Done
focus return, Timeline fixed and flexible placement, stale provider state,
read-only entitlement, Calendar disconnect and projection epochs, task sync,
MCP scope parity, and private/redacted events.

## Current pattern evidence

The accepted [calendar integration research](./calendar-integrations-ux.md) was
revalidated on 2026-08-11 against current first-party documentation:

- [Sunsama](https://help.sunsama.com/docs/getting-started/basics/importing-events-the-basics/)
  presents calendar events for explicit **add to tasks** conversion and lets a
  user remove an imported item from the task list without deleting its calendar
  event. Uredan adopts the explicit conversion and local-list hiding, but not
  automatic import, completion, or provider writes.
- [Structured](https://help.structured.app/en/articles/329730) renders imported
  events like regular timeline or all-day tasks. Uredan adopts the compact
  task-card hierarchy but keeps an external-event label and does not offer task
  completion until a canonical task is explicitly created.
- Google's current
  [Events reference](https://developers.google.com/workspace/calendar/api/v3/reference/events)
  defines `transparency: opaque` as blocking time/Busy and `transparent` as not
  blocking time/Available. Uredan retains only the provider-neutral Busy/Free
  result and continues to discard descriptions, attendees, locations,
  conference data, attachments, and raw payloads.

## Options and rejected alternatives

1. Automatically create a task for every event. Rejected because calendar
   annotations, holidays, meals, and meetings do not all need task lifecycle;
   it would also duplicate records without consent.
2. Add event conversion to a modal or daily-planning prompt. Rejected because
   it adds a recurring interruption and relocates a point-of-use decision.
3. Hide events globally or modify Google Calendar when dismissed. Rejected
   because dismissal is a Planner-list preference; the source event must remain
   available in Plan/Timeline and continue to protect Busy time.
4. Show a task-like external-event card with inline **Create task**, labelled
   **Dismiss**, and the existing validated Google link. Chosen because it adds
   no destination or standard-flow step, preserves source authority, and makes
   both actions local and explicit.

## Recommended integration and before/after steps

The Planner card shows scheduled time or **All day**, title, Google Calendar,
calendar provenance, and **Busy** or **Free**. It has no checkbox, selection,
drag, priority, List, label, due, recurrence, reminder, completion, or context
menu semantics. **Create task** creates at most one canonical task for the exact
owner/event identity, hides the external card from Planner to avoid duplication,
refreshes the canonical task range, and announces the result. **Dismiss** hides
only the card and offers Undo. Both actions retain the event in Plan/Timeline.

Rollover keeps the existing automatic read path. In its one owner-locked
transaction it clears every rolled task's fixed Timeline start and assigns the
rolled group deterministic leading Planner positions while preserving the
group's prior relative order. Existing destination tasks follow it.

Timeline derives flexible task starts from working-hours/current-time, list
order, fixed task intervals, and Busy timed calendar intervals. Free events do
not constrain placement. An automatic task with no remaining non-Busy interval
in the local day is shown as having no open time instead of being placed inside
a Busy event; fixed tasks stay user-authoritative and may overlap visibly.

The existing brand and product UI guidance was rechecked for this insertion.
The Stone surfaces, Figtree hierarchy, planning accent, Lucide icon set, radius
policy, and compact task-card density remain unchanged. The reusable
`CalendarEventCard` lives in `@uredan/ui` with colocated Storybook coverage; it
uses Base UI-backed Uredan controls and introduces no Radix dependency or new
token family.

## State, responsive, accessibility, and data contract

- Desktop shows event cards in each loaded day column; 375 px shows them in the
  selected day. Cards and actions wrap without horizontal scrolling. Touch
  actions are at least 44 px; desktop controls retain compact visual geometry.
- Tab order follows composer, event-card actions, and task controls. Create or
  dismiss returns focus to the next usable control in the same day; Undo is
  keyboard accessible. The actions require no hover, drag, or gesture. Reduced
  motion adds no new animation.
- Loading keeps the day usable and exposes a quiet Calendar status; failure
  leaves tasks untouched. Stale cached events remain labelled and readable but
  cannot be converted or dismissed until online. Read-only entitlement disables
  writes without hiding events or their Google link. Failed writes keep the
  card, focus, and complete source data and show a recoverable error.
- Empty days may still contain calendar-event cards. Dismissal is reversible
  and non-destructive; task creation is idempotent per owner/event identity.
  Google events and credentials are never mutated.
- The expand-only database change stores Busy/Free on source observations and
  one owner/event Planner disposition. It adds no provider content. Browser and
  MCP adapters call the same provider-neutral list-v2, visibility, and
  create-task capabilities. `calendar:write` changes only Uredan projection
  preferences; event-to-task creation also requires `tasks:write`.

## Migration and rollout safety

Migration 0019 adds the Planner-state table and a nullable, metadata-only
availability column. Existing observations intentionally project null as Busy,
so the currently deployed application and the new application are compatible
throughout migration and promotion. New synchronization writes Busy or Free
explicitly. No provider content is backfilled, renamed, or dropped.

Rollback is application-only: disable the existing Calendar rollout gate or
promote the previous compatible application while leaving the additive table
and column in place. A forward fix may correct projection or action behavior
without replaying provider events; Planner dispositions and source observations
remain owner-scoped. Removing the additive schema is deferred to a separately
reviewed contract migration after all compatible versions stop using it.

## Verification plan

- Repository tests prove rollover clears `plannedStartMinutes`, prepends the
  complete rolled group deterministically, retains List membership, increments
  rollover/version/revision once, and excludes Trash.
- Provider and database tests prove missing/`opaque` transparency becomes Busy,
  `transparent` becomes Free, duplicate source observations remain one event,
  Planner disposition is owner-scoped, dismissal restores, and event-to-task
  creation is idempotent with correct local date/time/duration.
- Application, browser-route, registry, and MCP tests prove validated
  principals, scopes, entitlements, ownership, safe errors, v1 compatibility,
  and list-v2/action parity.
- Shared UI stories cover timed, all-day, Busy, Free, stale, loading, disabled,
  failure, keyboard focus, narrow width, and action callbacks. Timeline unit and
  interaction tests prove automatic tasks flow around Busy but not Free events,
  including no-open-time behavior, while fixed tasks remain unchanged.
- Planner Playwright coverage at desktop and 375 px verifies initial event
  loading, card hierarchy and targets, Create task, Dismiss/Undo, focus return,
  Plan/Timeline retention, and task-only fallback when Calendar is unavailable.

## Calendar-created task provenance amendment

Reviewed: 2026-08-12

### User outcome and frequency

After explicitly creating a task from an event, the user can still recognize
the task as originating in Google Calendar, open the exact source event, or
intentionally sever that association. Conversion remains occasional and gains
no additional step. Success means the origin is visible on task cards and at
the bottom of task details across Planner and Tasks, including after the task
is moved or completed, until the owner unlinks it.

### Existing journey and regression surface

The current one-click conversion copies title, selected day, scheduled start,
and duration, then hides the external Planner card. Its resulting task shows a
compact source link on cards and a larger **Created from** notice near the top
of task details, but offers no way to sever the association. The affected
surface is the shared task card, task inspector, browser task payload, offline
replica, conversion transaction, and additive task persistence. Manual tasks,
event cards, task editing, Google Calendar read-only behavior, and conversion
idempotency must remain unchanged.

### Current pattern evidence

The first-party evidence already accepted above remains directly applicable:
Sunsama preserves source-calendar context after explicit import, while
Structured keeps imported events legible in its task hierarchy. Notion's
[relation guidance](https://www.notion.com/en-gb/help/relations-and-rollups)
places removal beside the related item, and Linear's
[Intercom integration guidance](https://linear.app/docs/intercom) exposes
**Unlink** with the integration relationship instead of moving it to account
settings. Reviewed 2026-08-16. These patterns support a local relationship
action; Uredan adds a confirmation because unlinking also changes which event
projection may reappear. The existing task metadata row already communicates
List, labels, recurrence, reminder, and rollover without adding a new surface;
provenance belongs in that same quiet hierarchy.

### Options and rejected alternatives

1. Put the event URL in editable task notes. Rejected because it conflates user
   content with system provenance and can disappear through ordinary note
   editing.
2. Keep provenance only in the temporary calendar projection. Rejected because
   disconnect and retention cleanup could erase the explanation from a durable
   task.
3. Add a new inspector tab, modal, or conversion confirmation. Rejected because
   origin is compact read-only metadata and needs no recurring step.
4. Persist a bounded task origin and render one shared Google Calendar link in
   card metadata and details. Chosen because it is durable, direct, and does
   not imply two-way synchronization.
5. Keep the large **Created from** block near the title and add Unlink there.
   Rejected because it gives occasional provenance priority over task content.
6. Remove provenance when the owner selects Unlink without confirmation.
   Rejected because the association cannot be restored directly and the source
   event may reappear beside the still-existing task.
7. Keep the compact provider link on cards, and put a bottom-of-details provider
   row with a contextual Unlink confirmation. Selected because it keeps the
   relationship inspectable without interrupting ordinary editing.

### Recommended integration and before/after steps

Before: choose **Create task**, then see a compact source link on the task and a
larger **Created from** notice near the top of task details. After: the compact
link uses the official Google Calendar mark, while task details replace the
notice with the same source link and **Unlink** action after the task
properties, immediately before inspector status and errors. Opening the source
is optional and uses the existing validated external URL. Unlink opens one
confirmation explaining that the Uredan task and Google event remain unchanged
while the event may appear again. Confirming clears only the owner-scoped task
association and refreshes calendar projections. Cancelling returns focus to
**Unlink**. Task title, notes, time, completion, movement, and deletion retain
their current behavior and never modify Google. Ordinary editing keeps the same
step count; intentional unlinking takes two actions.

### State, responsive, accessibility, and data contract

- The shared origin link uses the official colored Google Calendar mark rather
  than a grayscale generic-calendar glyph or repeated provider/external-link
  text. Its accessible name identifies both the task and Google Calendar, so
  provider identity and purpose never depend on the mark alone.
- Cards wrap the origin with existing metadata at desktop and 375 px without
  horizontal overflow. Task details use a wrapping bottom row. The icon-only
  link and Unlink control retain 44 px touch targets and 32 px desktop targets;
  no gesture, hover-only action, or motion is introduced.
- A missing or invalid external URL keeps the accessible Google Calendar origin
  as a non-interactive mark while Unlink remains available when the canonical
  origin exists. Read-only, offline, or pending state disables Unlink without
  hiding provenance. A failed mutation leaves the association intact, keeps
  the dialog open, focuses retry, and reports an inline error. Success removes
  the row, announces the result, and focuses the stable completion control.
- Unlinking clears `origin_kind`, `origin_url`, and `origin_event_id` together,
  releases the matching Planner projection state, advances the owner projection
  epoch, and increments the task version in one owner-scoped transaction. The
  provider event is not changed. A missing task, another owner, a stale version,
  or a task without an origin fails closed.
- Additive nullable task columns retain only the provider kind and previously
  validated external URL. Existing tasks remain null. Browser payloads and the
  offline replica receive presentation-safe origin metadata; task create and
  update inputs cannot set or modify it. Google remains authoritative for the
  source event while the Uredan task remains independently editable.
- Rollback promotes the previous compatible application and leaves nullable
  columns in place. A forward fix may correct presentation without rewriting
  tasks or provider events.

### Verification plan

- Repository integration coverage proves conversion persists owner-scoped
  origin and remains idempotent.
- Browser and replica tests prove origin survives task serialization and local
  caching while manual tasks remain unchanged.
- Shared Storybook interaction and accessibility coverage verifies the
  official-mark linked and link-unavailable variants, accessible provider and
  task names, 32/44 px targets, keyboard access, completed state, and narrow
  overflow. Inspector coverage verifies bottom placement, confirmation,
  cancellation, pending, read-only/offline, failure, success, and focus return.
- Database and application tests verify owner and version predicates, atomic
  origin clearing, projection release, idempotent replay, browser/MCP parity,
  and that Google provider data is never mutated.
- The existing end-to-end journey verifies Dismiss/Undo and one-click conversion
  remain unchanged; the shared browser story verifies the resulting task shows
  the Google Calendar icon and can open the exact validated event URL.

## Linked-task recovery and Timeline deduplication amendment

Reviewed: 2026-08-12

### User outcome and frequency

After creating a task from an event, the user sees one Timeline item rather than
two overlapping copies. The task carries a visible Google Calendar indicator.
If the final linked task moves to Trash or is permanently deleted, the event
returns with **Create task** in the Planner card and Timeline block so the user
can explicitly create a fresh task at the point of use.
Undo or Restore makes the task authoritative in the projection again. Conversion
and recovery remain occasional; an ordinary Planner visit gains no step.

### Existing journey and regression surface

The current server stores one event disposition pointing at the first created
task. Planner hides the event card, but Plan and Timeline continue to render the
source event beside the linked task. Trash preserves the task row, so the stored
`task_created` disposition also keeps the event invisible after the user has
deleted the task from active work. The regression surface is event-to-task
idempotency, Trash/Undo/Restore/permanent deletion, Planner event caching,
Timeline Busy placement, task provenance, completed or moved linked tasks,
owner isolation, and browser/MCP parity.

### Current pattern evidence

The first-party Sunsama and Structured evidence revalidated earlier in this
brief remains exact: conversion is explicit, imported task provenance stays
visible, and local removal must not mutate the source calendar. Additional
competitive research would not change this narrow recovery rule. Uredan's
existing Trash contract already defines deletion as recoverable and its task
origin row already defines the quiet provider treatment.

### Options and rejected alternatives

1. Keep the event permanently consumed after the first conversion. Rejected
   because the user loses the point-of-use recovery path after deleting the
   task.
2. Always render both the source event and linked task. Rejected because it
   duplicates one commitment in Timeline and makes overlap look like two pieces
   of work.
3. Treat the validated provider URL as the canonical join key. Rejected because
   URLs are presentation metadata, not the owner-scoped event identity.
4. Persist the exact event identity on created tasks, derive visibility from
   active linked tasks, suppress only the duplicate event block, and keep its
   Busy interval in placement. Chosen because it preserves independent records,
   Trash reversibility, and one-item Timeline scanning.

### Recommended integration and before/after steps

Before: **Create task** hides the Planner event forever, while Timeline shows
both task and event. After: **Create task** produces one active linked task;
Planner, Plan, and Timeline show that task with a calendar indicator and no
duplicate event block. An unlinked Timeline block offers the same direct
**Create task** action as the Planner card. **Move to Trash** restores the event after the
server-authoritative mutation and refreshes the bounded projection. Activating
**Create task** again creates a fresh task and hides the event. Undo or restoring
any linked task hides the event again. The standard conversion remains one
action and deletion keeps its existing Undo action.

### State, responsive, accessibility, and data contract

- The indicator is visible text plus a calendar icon inside existing task
  metadata at desktop and 375 px; it is included in the Timeline block's
  accessible name and adds no focus stop, hover dependency, gesture, or motion.
- Timed and all-day event blocks expose **Create task** as a labelled 44 px icon
  button with the validated external link. It follows ordinary tab order,
  shows the existing pending state, and is disabled for read-only, offline,
  stale, unloaded, or unavailable calendar states.
- Loading and failed calendar refresh never remove tasks. After a confirmed
  Trash/Restore mutation, a failed projection refresh may retain the previous
  cached state until the existing focus/online/30-second recovery refresh; the
  task mutation and Undo remain authoritative and available.
- Read-only access retains the last confirmed task/event choice. Offline Trash
  may keep a stale suppressed event until synchronization because event creation
  is online-only; it never claims that a new task was created.
- Dismissal remains independent: it hides only the ordinary Planner card.
  Hidden linked Busy events still constrain flexible placement. Unrelated
  overlapping events remain visible.
- An additive nullable task column stores only the internal owner-scoped event
  projection ID. Existing links remain recognized through the current Planner
  state and receive the internal ID lazily on their next conversion action; the
  migration performs no data backfill and adds no provider identifier, title, or
  URL. Task payloads do not expose the internal ID. Multiple historical linked
  tasks are allowed, while creation is idempotent whenever at least one is
  active.
- Rollback promotes the previous compatible application and leaves the nullable
  column in place. A forward fix can recompute projection state without
  changing Google Calendar or deleting tasks.

### Verification plan

- Database integration coverage proves an active linked task keeps conversion
  idempotent, Trash restores the event, a second conversion creates a new task,
  restoring either historical link hides the event, permanent deletion restores
  it only when no other active link remains, and owners cannot affect each
  other's associations.
- Timeline helper and Storybook interaction coverage proves `task_created`
  events do not render a block, linked Busy time still constrains automatic
  placement, unrelated events still render, and linked tasks expose visible and
  accessible Google Calendar metadata at narrow width.
- Planner end-to-end coverage proves conversion directly from Timeline leaves one Timeline item,
  confirmed Trash refetches and restores **Create task**, recreation hides the
  event again, and task Undo/Restore returns to the one-task projection.
- Run formatting, architecture, MCP registry, lint, typecheck, database checks,
  focused repository/UI/browser tests, Storybook, and the app build.
