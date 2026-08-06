# Day timeline UX impact

Reviewed: 2026-08-06

## User outcome and frequency

A user can turn a selected day's task list into a realistic time plan, move a
task earlier or later without changing its deadline, and see whether the plan
fits their normal work window. This is an optional daily-planning action. Entry
is a **Plan** button in the Planner header; success means every active task is
immediately visible in list order, deliberate fixed starts remain authoritative,
flexible tasks flow around them, due times remain independent, and **Done**
returns to the original list journey.

## Existing journey and regression surface

The list Planner is the primary execution journey: select a day, review its
remaining planned duration, add or move tasks, edit compact properties, and
complete work. Desktop uses a bounded continuous day rail; mobile uses one
selected day. Planned duration is stored as minutes. Due date/time is an
independent deadline property and does not move execution placement.

The running production capture, current timeline, shared task controls, task
repository, offline replica, capability registry, Settings preferences,
Storybook stories, and Planner end-to-end coverage were inspected. The supplied
Sunsama capture was inspected at its original resolution. No paid live
competitor account was available, so current official help material was used.

Adjacent regression surfaces are list-mode task movement, day totals, details
and property focus, due-time editing, mobile day swipes, touch scrolling,
read-only access, optimistic rollback, rollover, offline sync, dense days,
completed groups, 375 px layout, continuous desktop scrolling, and MCP schemas.

## Current pattern evidence

- [Sunsama's official Timeboxing guide](https://help.sunsama.com/docs/usage-guides/timeboxing/)
  and [Timeboxing feature page](https://www.sunsama.com/features/timeboxing)
  were revalidated on 2026-08-06. They use planned duration for block length,
  allow direct calendar placement, lock deliberately placed tasks, and flow
  other tasks around a locked block.
- [Todoist's official Today guide](https://www.todoist.com/help/articles/plan-your-day-with-the-today-view-UVUXaiSs)
  was reviewed on 2026-08-06. Its Plan surface keeps unscheduled/all-day tasks
  available and creates a time slot by dragging to a specific hour.
- [Todoist's official duration guide](https://www.todoist.com/help/articles/set-a-task-duration-L1kYkZv8d)
  was revalidated on 2026-08-06. Its calendar supports direct bottom-edge
  duration adjustment. Uredan reuses its existing duration value and keeps it
  independent from due time.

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
3. Persist a start for every task when Plan opens. Rejected because opening a
   presentation mode would cause a batch mutation, stale versions, sync churn,
   and surprising cross-device edits before the user changes anything.
4. Derive every start only from list order. Rejected because a deliberate task
   move could not remain fixed or be shared across devices and MCP clients.
5. Derive flexible starts and persist only deliberate placements. Chosen: it
   fills the day immediately, preserves list order, lets one fixed block flow
   flexible work around it, and keeps canonical user edits cross-device.

## Recommended integration and before/after steps

- Ordinary planning remains select day -> scan/add/move tasks; delta zero.
- Time planning is select day -> **Plan**. Active tasks are placed from working
  start in current list order with no modal and no write merely for opening.
- Moving a block is drag vertically -> drop. Keyboard is focus block -> Arrow
  Up/Down (Shift for one hour); the moved block becomes fixed and is announced.
  Unfixed tasks recompute around all fixed intervals.
- Resizing is drag the bottom handle, or focus it and use Up/Down. The existing
  planned-duration value is saved; following flexible work reflows.
- Clear time is the fixed block's automatic-placement action. Focus stays on
  the block and it returns to its computed list-order position after save.
- **Done** exits to the same selected day. Day navigation in Plan recomputes the
  selected day's layout and does not make Plan a top-level destination.

## State, responsive, accessibility, and data contract

- **Entry and exit:** Plan/Done is a labelled header action. It preserves the
  selected day and returns focus to the same action. No top-level route, modal,
  content-level mode switch, or recurring prompt is added.
- **Pointer, touch, and keyboard:** blocks drag directly and movement and resize
  snap to the saved 5/10/15/30-minute increment. Blocks and resize handles are
  separately focusable and expose time, duration, deadline, fixed/flexible
  state, overlap, and movement help. Arrow movement uses one increment and Shift
  uses 60 minutes. Reduced motion needs no alternate behavior because placement
  has no transition animation.
- **Responsive:** at 1280 px and wider, an ordered day summary and scale are
  adjacent. At narrower widths they stack, and the scale remains touch-scrollable
  without page-level horizontal overflow at 375 px.
- **Loading and empty:** stable scale rows remain visible while preferences load.
  An empty day explains that tasks must first be planned for the day. A day with
  no fixed blocks still displays all active tasks automatically.
- **Disabled and read-only:** read-only users can inspect blocks and deadlines;
  movement, resizing, and reset actions are absent. Pending disables only the
  affected task. Offline restore remains read-only until its authoritative
  replica is active.
- **Error and rollback:** the server response is authoritative. A failed move or
  resize restores only the attempted value, keeps unrelated edits, announces
  failure, and leaves the task focusable for retry. No destructive state exists.
- **Overlaps and boundaries:** fixed overlaps use deterministic lanes and text
  alternatives. Flexible work skips fixed intervals in list order. Starts may
  be outside working hours. Blocks crossing midnight are clipped at the day edge
  with the full duration still announced.
- **Ownership:** `planned_start_minutes` is nullable, 0–1439, and a multiple of
  five. It is valid only with a planned date. Working start/end are owner
  preferences, default 540/1020, with 0 <= start < end <= 1440. Planning
  increment is owner-scoped, constrained to 5/10/15/30, and defaults to 5.
  Server writes derive owner from validated auth, enforce entitlement and task
  version, and emit task sync revisions.
- **Due-time authority:** only due date plus due time creates a strict deadline
  marker. Due time stays a local wall-clock value in the saved timezone. A
  timeline start does not create a reminder, notification, calendar event, or
  overdue state.

## Verification plan

- Unit-test five-minute validation, configurable snapping, deterministic
  list-order placement around fixed intervals, display labels, work-hour ranges,
  overlap lanes, midnight clipping, due markers, resizing, and placement reset.
- Integration-test the additive preference migration, owner-scoped timeline and
  planning-increment writes, exact version conflicts, read-only rejection,
  replica serialization, and working-hours behavior.
- Add Storybook interaction/accessibility coverage for empty, automatic, fixed,
  overlapping, due-time, outside-hours, read-only, pending, narrow, long-title,
  keyboard, touch, and reduced-motion states.
- End-to-end test header Plan/Done, initial automatic layout, vertical movement,
  fixed-task reflow, duration resize, automatic-placement reset, due-time
  independence, Settings, 375 px scrolling, keyboard focus, reload persistence,
  and failed-save rollback.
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

## Five-minute sync contract repair

Reviewed: 2026-08-06

The accepted Timeline contract lets the user choose a 5, 10, 15, or 30-minute
planning increment and stores every fixed start on the shared five-minute grid.
The Timeline writer, application capability, and database already accept that
contract, but the offline sync protocol retained a quarter-hour validator for
`plannedStartMinutes`. A valid start such as 15:35 was therefore committed to
the durable local outbox and then rejected while the browser serialized the
sync batch. The untouched pending work stayed recoverable, but the user saw a
raw schema error and Retry could not drain the queue.

The outcome, frequency, entry point, and standard-flow step count remain those
of the accepted Timeline and offline-sync journeys. This is a narrow contract
repair, so the revalidated ADR 0022 and existing Timeline research are the
applicable pattern evidence; another product comparison would not change the
decision. Rounding valid starts to 15 minutes was rejected because it would
silently move deliberate placements. Clearing IndexedDB or discarding the
queue was rejected because it would lose durable local work. Adding a second
timeline-specific recovery surface was rejected because the existing sync
notice and Retry action already own this failure state.

The sync task, mutation value, and expected-base schemas will share the same
five-minute validator as the canonical application contract. After deployment,
the existing page reload and Retry path can upload already queued five-minute
starts without another mutation or migration. There is no focus, keyboard,
pointer, touch, responsive, loading, empty, disabled, read-only, destructive,
rollback, or reduced-motion delta. Server authentication, ownership,
entitlement, version, revision, and conflict checks remain authoritative.
Verification covers five-minute values that are not also quarter-hour values
at task serialization, local mutation replay, and the authenticated sync route,
plus the existing Timeline, MCP, architecture, type, and focused app tests.
