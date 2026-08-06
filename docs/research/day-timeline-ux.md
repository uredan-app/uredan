# Day timeline UX impact

Reviewed: 2026-08-06

## User outcome and frequency

A user can turn a selected day's task list into a realistic time plan, move a
task earlier or later without changing its deadline, and see whether the plan
fits their normal work window. This is an optional daily-planning action. Entry
is a **Timeline** mode beside the existing Planner list; success means every
scheduled block has an authoritative local start, due times remain visibly
independent, and returning to Tasks preserves the original list journey.

## Existing journey and regression surface

The list Planner is the primary execution journey: select a day, review its
remaining planned duration, add or move tasks, edit compact properties, and
complete work. Desktop uses a bounded continuous day rail; mobile uses one
selected day. Planned duration is stored as minutes. Due date/time is an
independent deadline property and does not move execution placement.

The current journey, shared task controls, task repository, offline replica,
task capability registry, Settings preferences, Storybook stories, and Planner
end-to-end coverage were inspected. The supplied Sunsama capture was inspected
at its original resolution. No paid live competitor account was available, so
current official help material was used.

Adjacent regression surfaces are list-mode task movement, day totals, details
and property focus, due-time editing, mobile day swipes, touch scrolling,
read-only access, optimistic rollback, rollover, offline sync, dense days,
completed groups, 375 px layout, continuous desktop scrolling, and MCP schemas.

## Current pattern evidence

- [Sunsama's official Timeboxing guide](https://help.sunsama.com/docs/usage-guides/timeboxing/)
  was reviewed on 2026-08-06. It keeps tasks beside a calendar and schedules a
  block by dragging; planned duration controls the resulting block length.
- [Todoist's official Today guide](https://www.todoist.com/help/articles/plan-your-day-with-the-today-view-UVUXaiSs)
  was reviewed on 2026-08-06. Its Plan surface keeps unscheduled/all-day tasks
  available and creates a time slot by dragging to a specific hour.
- [Todoist's official duration guide](https://www.todoist.com/help/articles/set-a-task-duration-L1kYkZv8d)
  was reviewed on 2026-08-06. Its calendar uses 15-minute placement and supports
  direct duration adjustment. Uredan reuses its existing duration control and
  does not merge duration with due time.

The accepted Uredan due-date research remains authoritative: the compact
calendar means deadline, due time is a saved local wall-clock value, and neither
field changes planned placement or creates a notification.

## Options and rejected alternatives

1. Replace the continuous Planner with a calendar. Rejected because it makes a
   new optional planning method the standard execution journey and harms broad
   week scanning.
2. Treat due time as the timeline start. Rejected because a deadline and an
   intended start answer different questions and would move one when editing the
   other.
3. Derive starts from list order and duration without persistence. Rejected
   because one task move would silently shift every later block and could not be
   shared across devices or MCP clients.
4. Add a selected-day Timeline mode with independent persisted starts. Chosen
   because it preserves the list default, supports direct manipulation, and
   keeps the existing task and deadline mental model.

## Recommended integration and before/after steps

- Ordinary planning remains select day -> scan/add/move tasks; delta zero.
- Time planning is select day -> Timeline -> choose a suggested start for an
  unscheduled task; three new, intentional actions with no modal.
- Moving a scheduled task is drag vertically -> drop. Keyboard is focus block ->
  Arrow Up/Down (Shift for one hour); each move saves directly and is announced.
- Clear time is task block menu -> Remove from timeline. Focus returns to that
  task in the unscheduled list after confirmation from the server.
- Desktop retains the task list at left and the 24-hour scale at right. Mobile's
  Tasks/Timeline mode control swaps the content under the unchanged selected-day
  strip; Back, browser refresh, and day navigation retain the selected day.

## State, responsive, accessibility, and data contract

- **Entry and exit:** Timeline is a labelled in-Planner mode. Tasks returns to
  the existing list and focus returns to the mode trigger. No top-level route,
  modal, or recurring prompt is added.
- **Pointer, touch, and keyboard:** scheduled blocks drag directly and timeline
  movement snaps to 15 minutes. Unscheduled tasks expose a labelled suggested
  start action. Blocks are focusable and expose their time, duration, deadline,
  overlap, and movement help. Up/Down commits a 15-minute move and Shift changes
  60 minutes. Reduced motion requires no alternate behavior because placement
  has no transition animation.
- **Responsive:** at 1280 px and wider, the selected-day list and scale are
  adjacent. At narrower widths, Tasks and Timeline are mutually visible modes.
  The scale has its own vertical scroll and starts near the workday without
  hiding the full 24 hours. It has no page-level horizontal overflow at 375 px.
- **Loading and empty:** stable scale rows remain visible. An empty day explains
  that tasks must first be planned for the day. A day with no scheduled blocks
  keeps its tasks in the unscheduled region and invites drag or keyboard
  scheduling.
- **Disabled and read-only:** read-only users can inspect blocks and deadlines;
  movement and removal actions are absent. Pending disables only the affected
  task. Timeline changes remain unavailable in the offline restore shell until
  its authoritative replica includes the new field; cached values remain
  readable.
- **Error and rollback:** the server response is authoritative. A failed move
  restores only the attempted start, keeps unrelated task edits, announces the
  failure, and leaves the task focusable for retry. No destructive state is
  introduced.
- **Overlaps and boundaries:** overlapping blocks use deterministic lanes and
  text alternatives; they are not auto-moved. Starts may be outside working
  hours. Blocks crossing midnight are clipped at the day edge with the full
  duration still announced.
- **Ownership:** `planned_start_minutes` is nullable, 0–1439, and must be a
  multiple of 15. It is valid only with a planned date. Working start/end are
  owner preferences, default 540/1020, with 0 <= start < end <= 1440. Server
  writes derive the owner from validated auth, enforce entitlement and task
  version, and emit task sync revisions.
- **Due-time authority:** only due date plus due time creates a strict deadline
  marker. Due time stays a local wall-clock value in the saved timezone. A
  timeline start does not create a reminder, notification, calendar event, or
  overdue state.

## Verification plan

- Unit-test minute validation, 15-minute snapping, display labels, work-hour
  ranges, overlap lanes, midnight clipping, due markers, and placement clearing.
- Integration-test additive migration defaults/checks, owner-scoped timeline
  writes, exact version conflicts, read-only rejection, replica serialization,
  and dedicated working-hours read/update behavior.
- Add Storybook interaction/accessibility coverage for empty, scheduled,
  overlapping, due-time, outside-hours, read-only, pending/error, narrow, long
  title, keyboard, touch, and reduced-motion states.
- End-to-end test desktop task-to-timeline drag, vertical movement, removal,
  due-time independence, work-hours Settings, 375 px switching and scrolling,
  keyboard movement/focus, reload persistence, and failed-save rollback.
- Re-run list Planner capture, reorder, day swipe, due edits, duration totals,
  details, rollover, offline restore, read-only, MCP parity, migrations,
  formatting, architecture, lint, typecheck, unit, Storybook, build, and focused
  Chromium/WebKit journeys.

## Cached-task sync compatibility repair

Reviewed: 2026-08-06

The first production Timeline release exposed a compatibility gap for tasks
already cached by the offline Planner. Those records predate
`plannedStartMinutes`, so the field is absent rather than explicitly `null`.
When a user assigns a timeline start, the local mutation contains the new value
but JSON omits the missing expected base value. The sync request then fails
schema validation with HTTP 400 before the server can settle any mutation in
the batch.

The user outcome remains unchanged: assigning, moving, removing, and retrying a
Timeline start must synchronize without clearing the Planner cache or losing
other queued work. The ordinary flow retains the same controls, focus behavior,
announcements, and step count on desktop, mobile, keyboard, pointer, and touch.
No additional product research is required because this repairs the accepted
Timeline and offline-sync contracts rather than introducing a new interaction.

Clearing IndexedDB, discarding rejected changes, or rebuilding the replica was
rejected because each option loses or obscures durable local work. A database
version bump solely to rewrite this nullable field was also rejected as more
disruptive than the contract requires. The chosen compatibility rule treats a
missing expected base for the newly introduced timeline field as the historic
canonical value `null`. The sync boundary normalizes both already queued and
newly uploaded legacy mutations, while the server accepts the same narrow
legacy shape so an open pre-fix tab can use Retry after deployment. All other
missing expected fields remain invalid.

The repair has no loading, empty, disabled, read-only, destructive, responsive,
or reduced-motion delta. Existing optimistic rollback and persistent rejected
sync notices remain the failure behavior, and server ownership, entitlement,
task-version, and revision checks remain authoritative. Verification covers
protocol normalization, an old cached task with a durable queued Timeline
mutation, whole-batch settlement, retained local work, and the existing focused
Timeline, replica, route, MCP-parity, architecture, and type checks.
