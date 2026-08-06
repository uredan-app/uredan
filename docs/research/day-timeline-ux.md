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

## Desktop timeline inspector, zoom, and card rhythm extension

Reviewed: 2026-08-06

### User outcome and frequency

A desktop user can keep the ordinary multi-day task rail visible while checking
or adjusting the selected day's time plan in a right-side panel, and can zoom the time scale
without changing task data. This is an optional, repeatable inspection action.
The same request also corrects the compact task card so a wrapped title retains
the same vertical inset as a one-line title.

### Existing journey and regression surface

The default journey remains Planner -> scan or edit day columns. Plan still
opens the selected day's full planning surface and Done returns to that same
day. The existing `DayTimeline` owns automatic/fixed placement, keyboard and
pointer movement, resizing, working-hour shading, due markers, empty/read-only
states, and optimistic rollback. The desktop header already owns reversible
Planner controls, while Braindump establishes the non-modal side-panel pattern.

The supplied task-card and timeline captures were inspected at original
resolution. The accepted Sunsama and Todoist evidence above was revalidated for
the exact task-block and duration behavior; this extension changes only access
and scale, so another competitor workflow would not change the planning model.
Adjacent regression surfaces are header width, the continuous horizontal rail,
Braindump coexistence, Plan/Done, Today anchoring, dense and empty days, fixed
task highlighting, drag/keyboard math at every zoom, 200% browser zoom, 375 px
mobile, read-only state, and failed-save rollback.

### Options and rejected alternatives

1. Replace Plan with a permanent timeline. Rejected because Plan remains the
   focused selected-day planning journey and mobile entry point.
2. Put the timeline inside the horizontal day rail. Rejected because it would
   become another draggable day-like column and break the single-scroller
   contract.
3. Add a reversible desktop inspector outside the rail. Chosen because it keeps
   task context visible, follows the existing non-modal panel hierarchy, and
   returns all width when closed.
4. Treat zoom as a planning preference. Rejected because pixels per hour are
   local presentation; syncing them would conflate display density with the
   server-authoritative 5/10/15/30-minute planning increment.

### Recommended integration and before/after steps

- Standard task planning remains unchanged: open Planner -> work in day columns.
- Side inspection adds one optional step: activate **Timeline** -> inspect or
  adjust the selected day -> activate **Close timeline**. Focus returns to the toggle and
  the rail retains its horizontal position.
- Plan/Done keeps its existing selected-day behavior. Both surfaces compose the
  same shared timeline and mutation callbacks.
- Minus and plus change a visible bounded scale value. The scroll position keeps
  the same minute near the top, so zoom does not appear to jump to another part
  of the day.
- Task-card titles use explicit block padding rather than vertical centering in
  a minimum-height box, keeping equal space above and below any number of lines.

### State, responsive, accessibility, and data contract

- **Desktop and mobile:** the inspector and its header toggle render at 768 px
  and wider only. Plan remains available everywhere. The inspector is a bounded
  complementary region on the right and never creates page-level overflow.
- **Keyboard and focus:** Timeline is a labelled toggle with `aria-expanded` and
  `aria-controls`; close returns focus to it. Zoom buttons have explicit names,
  disabled boundary states, and a text scale value. Existing block and resize
  keyboard commands remain unchanged at every scale.
- **Pointer, touch, and reduced motion:** direct manipulation uses the current
  pixels-per-hour value and still snaps to the saved planning increment. No
  zoom animation is introduced, so reduced motion has no alternate path. Mobile
  touch keeps the existing full Plan surface.
- **Loading, empty, read-only, error, and rollback:** the inspector reuses the
  existing stable scale, empty message, read-only controls, pending task state,
  and per-mutation rollback. If preferences cannot load it uses the already
  accepted 09:00-17:00 and five-minute fallback. Opening, closing, and zooming
  are local presentation actions with no loading or destructive state.
- **Data authority:** no schema, capability, MCP, ownership, entitlement, or
  persistence contract changes. Timeline edits still use the same browser and
  MCP-backed canonical capabilities.

### Verification plan

- Storybook verifies full and panel variants, zoom boundaries, visible scale,
  stable time anchoring, empty/read-only states, keyboard movement after zoom,
  long titles, and reduced motion.
- Planner end-to-end coverage verifies the desktop toggle, selected-day
  context, panel/rail coexistence, zoom, close/focus
  return, unchanged Plan/Done, and absence of the panel control at 375 px.
- Task-card Storybook and Planner layout coverage compare one-line and wrapped
  title insets and retain wrapping, top-right duration, one-row completion, and
  no horizontal overflow.
- Re-run formatting, architecture, MCP, lint, typecheck, unit, Storybook,
  application build, and focused desktop/mobile Planner journeys.
