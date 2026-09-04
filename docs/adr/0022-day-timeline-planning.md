# ADR 0022: Day timeline planning

- Status: Accepted
- Date: 2026-08-06
- Amended: 2026-08-20 (minute-precise scheduled-time entry); 2026-09-01
  (completed history retains a scheduled start); 2026-09-04 (empty-scale
  drag creates a scheduled task)
- Partially superseded by:
  [ADR 0027](./0027-read-only-calendar-integrations.md) and
  [ADR 0036](./0036-planner-and-task-library-flow-refinements.md)
- Extends: [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0014](./0014-advanced-personal-task-workflows.md),
  [ADR 0016](./0016-continuous-desktop-planner.md), and
  [ADR 0017](./0017-expanded-completion-and-inline-task-properties.md)

## Context

Uredan already records the day a task is intended for, its estimated duration,
and an independent due date with an optional local due time. A day list answers
what belongs today but not when the user intends to work on each task. The user
has explicitly requested a Sunsama-like day plan that begins in list order,
reflows flexible work around deliberate placements, supports direct duration
resizing, retains strict due times, and uses a configurable planning increment.

This expands the MVP planning contract. It must not turn planned estimates into
tracked time, make a due time into a start time, introduce a calendar
integration, or replace the continuous list Planner.

## Decision

Accept one in-context **Plan** mode for a selected planned day.

- A task on a planned day may have one nullable `planned_start_minutes` value,
  measured from local midnight in whole minutes. A value makes the
  task a fixed block. A null value keeps it flexible: Plan derives a display
  start from working-hours start, list order, and duration, flowing around fixed
  blocks without persisting the derived start. Timeline placement is planning
  metadata, not a deadline, reminder, event, or timer. A completed task may be
  projected as a static history block: a task with a fixed start keeps that
  scheduled slot, while a task that was never scheduled is projected from its
  recorded completion time. Either block is derived from the existing duration
  estimate and is not an actual-time record.
- Within each active or completed day section, scheduled tasks are always
  projected chronologically. Flexible tasks retain their manual slots and
  relative order; the scheduled-task subsequence replaces only the existing
  scheduled slots from earliest to latest, with equal starts stable. Pointer,
  touch, keyboard, browser, or MCP reordering cannot make a later scheduled
  task appear before an earlier one in Planner or Plan.
- The existing `planned_minutes` estimate determines the timeline block length.
  An unset estimate uses a 30-minute visual planning block without persisting a
  fabricated estimate. Direct resize updates the same duration value.
- A task due on the selected day with `due_time` keeps that independent strict
  deadline. Timeline placement never edits due fields, and due edits never move
  the timeline block.
- Moving a task to Braindump or Weekly Backlog clears its timeline start. Moving
  it to another planned day keeps the wall-clock start so deliberate multi-day
  rescheduling stays concise; the user may clear or move it afterward.
- The explicit **Move to tomorrow** action chooses a deterministic insertion
  point in tomorrow's list rather than always prepending or appending. It walks
  tomorrow's existing list order from working-hours start, treats scheduled
  tasks as fixed ordering boundaries, and places the moved task or selected
  block before the first boundary where the complete block's estimated durations
  fit. If it does not fit, it continues after that boundary. The existing
  Timeline projection then flows flexible work around Busy calendar intervals.
  The 30-minute unset-duration fallback and saved planning increment are used.
  This persists only canonical list order and the requested day move; it does
  not infer or persist start times or globally optimize the day.
- Owner preferences store one daily work window, defaulting to 09:00–17:00, and
  one planning increment, defaulting to five minutes. The increment may be 5,
  10, 15, 30, or 60 minutes. The work window guides shading and the initial flexible
  schedule but does not prevent planning before or after working hours.
- The list Planner remains the default. On desktop, **Plan** is a contextual
  action in each loaded day header; fine pointers reveal it when that header is
  hovered or contains focus, while keyboard and coarse-pointer access stay
  available. On mobile, the selected day's Plan action is a small circle beside
  the existing Add circle instead of occupying a header row above the list. It
  is absent for Backlog and Braindump. Plan remains an in-Planner mode, not a
  global-header duplicate, top-level destination, or recurring step. **Done**
  is contained in the focused Timeline card header and returns to the same
  selected day and contextual Plan trigger.
- On desktop, the task-list Planner may also show a reversible **Timeline**
  inspector at the right edge. The inspector represents the currently leading
  visible Planner day, overlays rather than truncates the full-width continuous
  list rail, and uses the same timeline blocks and authoritative writes as
  Plan. Its date header, feature icon, mirrored collapse action, zoom controls,
  and time scale use the shared near-translucent side-panel shell instead of
  painting another ambient canvas or separating the header. Horizontal rail
  scrolling updates its day after a small leading-edge offset so exact column
  alignment is unnecessary. It is absent below 768 px, where Plan remains the
  single timeline entry point. Opening, closing, or following the visible day
  does not move a task or persist planning data.
- Timeline scale zoom is device-local presentation state. Plus and minus
  controls change only the number of pixels per hour within bounded steps; they
  do not change the saved planning increment, task duration, fixed start,
  working hours, or due time. The compact control is borderless and visually
  belongs to the time scale rather than appearing as another card.
- Persisted start blocks are labelled **Scheduled** in the interface, use the
  selected visual theme's flat planning accent, and retain a visible start
  time, while automatic placements stay neutral.
  A persisted start is also shown above the title on the ordinary Planner card.
  When that start has passed on Today and the task is still incomplete, only its
  transparent time text changes to the semantic warning color. This is planning
  feedback, not a due, overdue, reminder, or priority state.
- Pointer and touch dragging snap to the saved increment. A focusable task block
  supports Up/Down by one increment and Shift+Up/Down by one hour. Dragging a
  flexible task persists that start and fixes it. Clearing a fixed start returns
  the task to automatic placement.
- Dragging empty Timeline scale space with a mouse or pen creates one new
  scheduled task on the visible day. The drag range becomes the saved start and
  planned duration after snapping to the planning increment; releasing focuses
  an inline title field in that slot. Enter or an explicit save commits through
  the existing day-placement create and Timeline start writes. Escape or a
  pointer down outside the draft cancels without creating. A stationary click
  does not create. Touch keeps native vertical scrolling and does not start this
  gesture. Keyboard users keep the day composer plus existing block movement.
  MCP clients compose the same `tasks.create` and `tasks.set_timeline`
  capabilities; this adds no new authenticated contract.
- Direct scheduled-time entry accepts any valid whole minute of the local day.
  The saved planning increment belongs only to automatic arrangement and direct
  Timeline drag, resize, and keyboard stepping; it never rounds or rejects a
  time the owner types into the scheduled-time control.
- The focused Plan surface uses the canonical task cards in effective day
  order, including their details and property actions, context menu, selection,
  and pointer/keyboard reorder behavior. Dropping one of those cards onto the
  scale persists the snapped start and immediately recomputes the chronological
  scheduled subsequence without changing flexible-task order, deadline, or List
  membership. The scale block's existing keyboard movement remains the
  non-pointer scheduling path.
- A task block's bottom resize handle changes `planned_minutes` in the saved
  increment. Resizing a flexible task reflows following flexible tasks; fixed
  blocks remain anchored and flexible blocks flow around them.
- A completed task remains on its canonical planned day and may remain visible
  on that day's Timeline. A task that carries `planned_start_minutes` keeps that
  scheduled slot when it completes: its history block begins at the fixed start
  and lasts one planned duration, wherever `completed_at` falls, and its
  accessible name states that scheduled start rather than a completion time.
  Only a task with no fixed start is placed from its completion: until
  explicitly corrected, that block ends at `completed_at` in the owner's saved
  timezone and begins one planned duration earlier. Both forms use the existing
  30-minute display fallback and clip at local midnight. ADR 0036 later allows
  the owner to move or resize that block by pointer, touch, or keyboard. One atomic correction stores the fixed start,
  duration, and corresponding completion instant within the same planned local
  day. Completed blocks still do not influence active automatic placement and
  expose no reset-to-automatic action. Reopening removes the history treatment
  and restores normal planning behavior with the corrected fixed start and
  duration.

Timeline placement, planning increment, and working-hours preferences are
owner-scoped and server-authoritative. They ship through browser and MCP
adapters with versioned schemas. Timeline and duration writes use the existing
owner lock, task version, revision, change log, entitlement, and offline-replica
contract.

Calendar publishing, optimization beyond deterministic list order and the
bounded Busy-time rule below, multiple blocks per task, actual-time tracking,
timers, and per-weekday work schedules remain out of scope. Completion history
does not claim when work actually started or how long it took.

ADR 0027 later accepts a read-only external calendar-event projection. A timed
event marked Busy is a fixed unavailable interval for derived automatic task
placement; a Free event is display-only. Fixed task starts remain
user-authoritative and may overlap visibly. If no non-Busy interval remains in
the local day, a flexible task is presented as having no open time instead of
being placed inside a Busy event. This does not persist an inferred start,
optimize list order, or change duration.

## Consequences

- The task schema and offline task record retain one nullable fixed-start field.
  Flexible derived starts are presentation state and cause no write on entry.
- Working hours and the planning increment have dedicated versioned read and
  update capabilities, so existing preference contracts remain unchanged.
- The timeline schema accepts any whole minute from 00:00 through 23:59. This is
  a backward-compatible widening: every previously accepted five-minute value
  remains valid, while planning-increment preferences continue to govern only
  arrangement and direct Timeline manipulation.
- Fixed overlaps remain visible in deterministic side-by-side lanes with an
  accessible conflict description. Flexible tasks never overlap a fixed block;
  later flexible tasks reflow deterministically.
- Chronological scheduled-task order is derived from the existing fixed-start
  and manual-order fields on initial load, optimistic edits, explicit reorder,
  reconciliation, and rollback. It changes no schema or transport shape;
  existing browser and MCP timeline/reorder capabilities remain the shared
  owner-scoped mutation boundary.
- Rollback disables Plan while additive preference columns remain for a forward
  fix. No destructive migration is required.

The complete interaction and verification contract is recorded in
[`day-timeline-ux.md`](../research/day-timeline-ux.md).
