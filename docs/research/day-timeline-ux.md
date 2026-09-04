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
  snap to the saved 5/10/15/30/60-minute increment. Blocks and resize handles are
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
  increment is owner-scoped, constrained to 5/10/15/30/60, and defaults to 5.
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

The accepted Timeline contract lets the user choose a 5, 10, 15, 30, or 60-minute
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
   task context visible and follows the existing non-modal panel hierarchy. The
   2026-08-07 extension below refines its geometry to overlay the full-width
   rail instead of reserving a separate flex column.
4. Treat zoom as a planning preference. Rejected because pixels per hour are
   local presentation; syncing them would conflate display density with the
   server-authoritative 5/10/15/30/60-minute planning increment.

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

## Fixed-time hierarchy and theme treatment extension

Reviewed: 2026-08-06

### User outcome and frequency

A user scanning the Planner or either Timeline surface can immediately see a
task's deliberately saved start above its title, distinguish fixed work from
automatic placement using the selected theme, and notice when Today's saved
start has passed without mistaking it for a deadline. This is passive
information shown on every relevant scan; it adds no command or recurring step.

### Existing journey and regression surface

The accepted flow remains Planner -> optionally Plan or open the desktop
Timeline inspector -> move or resize a block -> return to the task rail. The
shared `DayTimeline` already exposes start, duration, fixed/automatic text,
keyboard movement, resize, and reset. The shared `TaskCard` already keeps
duration at the title row's top-right. The supplied current-product captures
and reference card were inspected; the accepted Sunsama evidence in this
document still covers the exact fixed-block hierarchy, so another product
comparison would not change the interaction.

Adjacent regression surfaces are automatic versus fixed meaning, due-time
independence, title wrapping, duration alignment, compact blocks, overlap lanes,
all visual themes and color modes, Today versus future days, completion,
keyboard focus, 375 px layout, zoom boundaries, and read-only/pending states.

### Options and rejected alternatives

1. Keep fixed blocks Stone gray. Rejected because it does not reflect the
   selected theme and makes deliberate placement too similar to neutral work.
2. Fill blocks with the ambient gradient. Rejected because gradients inside
   task surfaces conflict with the brand contract and reduce predictable text
   contrast.
3. Use one flat planning accent derived from each curated theme. Chosen because
   it provides theme recognition at low chroma while visible time and `Fixed`
   text preserve non-color meaning.
4. Treat a passed start as overdue. Rejected because a Timeline start is not a
   deadline. Only the transparent time text receives warning color; due state
   and task status remain unchanged.

### Recommended integration and before/after steps

- Planner scanning remains one step. A fixed task gains `HH:mm` above its title;
  automatic tasks show no derived time outside Timeline.
- Timeline blocks keep the same drag, resize, reset, and focus targets. Their
  metadata line moves above the title, and fixed blocks use the theme planning
  tint while automatic blocks remain neutral.
- Zoom keeps the same plus, visible scale, and minus controls but drops the
  enclosing border/background/shadow so it blends into the time scale.
- There is no completion or cancellation step. The normal edit, reset, and
  failed-mutation rollback paths remain authoritative.

### State, responsive, accessibility, and data contract

- **Responsive and input:** desktop, 375 px mobile Plan, pointer, touch,
  keyboard movement/resize, and reduced motion retain the same geometry and
  commands. Visible metadata may wrap, but controls and titles must not clip.
- **Color and semantics:** fixed blocks retain visible time and `Fixed` text.
  The theme tint never replaces focus, selection, priority, due, error,
  success, or warning tokens. The time label has no badge fill or border.
- **Time state:** only a persisted start on Today is compared with the user's
  current local minute. If it is earlier and the task is incomplete, its time
  text uses the warning token. Future-day and completed tasks do not warn.
- **Loading, empty, disabled, read-only, error, rollback, and destructive:** no
  state gains a new action. Existing stable scale, empty message, pending/read-
  only controls, and server-authoritative rollback remain unchanged. There is
  no destructive behavior.
- **Data authority:** this is presentation of existing
  `planned_start_minutes`; no schema, capability, MCP, ownership, entitlement,
  persistence, due-time, or reminder contract changes.

### Verification plan

- Storybook covers a themed fixed block, a neutral automatic block, a passed
  start, a future/completed start, transparent time text, borderless zoom,
  narrow layout, long title, read-only, and reduced motion.
- Unit coverage verifies Planner time formatting and warning-state semantics
  without changing metadata ordering or fixed/automatic arrangement.
- Focused Planner end-to-end coverage checks scheduled time above the card title,
  top-right duration, theme tint, warning color, zoom control appearance, Plan
  and inspector parity, and 375 px overflow.
- Re-run formatting, architecture, MCP, lint, typecheck, unit, Storybook,
  application build, and focused desktop/mobile Planner journeys.

## Viewport-following inspector and Planner history emphasis extension

Reviewed: 2026-08-06

### User outcome and frequency

A desktop user can pan or scroll the day rail while the Timeline inspector is
open and have the inspector follow the day now leading the visible task area.
The inspector reads as one floating card instead of a detached heading and
scale. Completed work and earlier days remain available but quieter, with full
emphasis restored whenever the user points to or focuses a card. These are
passive improvements to frequent Planner scanning and add no standard-flow
step.

### Existing journey and regression surface

The accepted journey remains Planner -> optionally open Timeline -> scroll or
pan the continuous rail -> inspect or adjust the leading day -> close Timeline.
The rail already owns horizontal scroll, bounded seven-day recycling, direct
pointer panning, Today alignment, keyboard navigation, and a sticky Braindump
offset. `DayColumn`, `TaskComposer`, and `TaskCard` already own the completed
disclosure and compact task anatomy. The supplied current-product capture was
inspected at original resolution.

The accepted Timeline inspector and continuous-rail research above covers this
exact workflow, so another competitor comparison would not change the chosen
panel or scrolling model. Adjacent regressions are Braindump expanded and
collapsed offsets, panel open and closed widths, rail recycling, week arrows,
Today, task focus, pointer panning, trackpad scrolling, past-day editing,
completed reopening, dark mode, touch/mobile Plan, read-only state, dense days,
and reduced motion.

### Options and rejected alternatives

1. Keep the detached header on the ambient canvas. Rejected because the title
   appears to belong to the day rail while the controls and scale form a
   separate card.
2. Require clicking a day to update Timeline. Rejected because it adds a step
   to an interaction whose primary navigation is already horizontal scrolling.
3. Select the day only when its left edge exactly aligns. Rejected because
   trackpads and pointer panning rarely stop at a precise pixel.
4. Use a small probe inside the leading visible task area. Chosen because it
   changes context predictably after a meaningful portion of the next column is
   visible and works with or without the sticky Braindump rail.
5. Change completed and past cards to another background. Rejected because it
   adds nested surface colors; opacity preserves the semantic card and can be
   fully restored at the point of interaction. ADR 0031 later supersedes only
   this completed-card treatment with the accepted planned-repeat surface.

### Recommended integration and before/after steps

- Timeline entry and exit remain one toggle each. The header, Close action,
  zoom, and scale now share one rounded card; there is no nested card.
- While Timeline is open, horizontal rail scroll computes the day at a fixed
  inward leading-edge probe and updates only the inspector context. No focus or
  announcement fires for passive scroll tracking. Existing week/Today controls
  continue to select and align their explicit date.
- The Completed disclosure loses its top border. Under the current treatment
  in [ADR 0031](../adr/0031-near-transparent-completed-card-surfaces.md),
  completed cards use a 35% muted surface while every active card or Add task
  composer in a day before Today retains 70% whole-card opacity. Completed
  cards restore their opaque surface, and earlier-day active cards restore
  their full opacity, on pointer hover or keyboard focus.
- A completed task's Reopen control keeps the same 44 px target and accessible
  name but shows a green filled circle with a contrasting checkmark.

### State, responsive, accessibility, and data contract

- **Responsive and input:** the combined inspector and viewport tracking remain
  desktop-only. Trackpad, scrollbar, pointer pan, week arrows, and Today share
  the same leading-day result. Mobile retains selected-day Plan/Done and swipe.
- **Focus and keyboard:** passive scrolling never moves focus. Hover and
  `focus-within` both restore the opaque card surface, so keyboard users receive the same local
  emphasis. Completion remains named Complete/Reopen and uses the filled
  checked control plus the completed card/group state in addition to green;
  ADR 0030 removes the title strike and ADR 0031 preserves that decision.
- **Loading, empty, read-only, error, rollback, and destructive:** the combined
  panel keeps the existing stable scale and empty/read-only/pending/error
  behavior. Opacity does not disable controls. No destructive or rollback path
  changes.
- **Color, motion, and themes:** use semantic `bg-muted`, `bg-card`, shadow,
  success, and foreground tokens in every mode. Background and opacity
  transitions use the existing short hover duration and become immediate under
  reduced motion.
- **Data authority:** viewport day tracking and opacity are presentation only.
  No schema, capability, MCP, ownership, entitlement, placement, due, or
  Timeline mutation contract changes.

### Verification plan

- Storybook covers a combined panel surface, borderless Completed disclosure,
  completed surface, focus restoration, past-day composer/card opacity, and the
  filled Reopen icon in light/dark and reduced-motion states.
- Component tests verify semantic states without relying only on screenshots.
- Planner end-to-end coverage opens Timeline, scrolls far enough for the next
  day to cross the leading probe, verifies date/task context, returns to the
  prior day, checks panel containment, and exercises hover/focus opacity plus
  the completed control.
- Re-run format, architecture, MCP, lint, typecheck, unit, Storybook, build, and
  focused desktop/mobile Planner journeys, including rail recycling and the
  existing dense-day Completed geometry.

## Shared desktop side-panel shell and motion extension

Reviewed: 2026-08-07

### User outcome and frequency

A desktop user can open Braindump or Timeline and recognize the same calm,
bounded side-panel pattern: the underlying Planner remains continuous, the
panel is visually distinct without repainting the ambient theme, and its
feature and collapse controls are predictable on either edge. These panels are
optional, frequently toggled context surfaces. Success means Timeline no longer
clips day content at a separate layout boundary, both panel headers use the
same anatomy, and entry motion explains where the panel came from without
adding a step.

### Existing journey and regression surface

The current Planner journey is header toggle -> inspect or capture in the side
panel -> collapse and return focus to the same header toggle. Braindump already
uses a near-translucent desktop surface, Inbox header icon, mirrored-left
collapse glyph, sticky placement, and a flat mobile destination. Timeline uses
an independent opaque card in a separate flex column with a generic Close glyph;
the supplied screenshot shows the rail clipped at that column and the panel
edge reading like a second ambient canvas.

This is a narrow extension of the accepted Braindump and Timeline inspector
patterns above, so the current Uredan code, Storybook stories, production
screenshot, ADR 0022, and accepted research are the directly applicable pattern
evidence. Another competitor workflow would not change the choice of an
existing non-modal side panel. Adjacent regressions are sticky Braindump drag
targets, Timeline scroll tracking and zoom, horizontal panning and scrollbar,
header/popover stacking, focus return, Tasks-page Braindump, 375 px mobile,
dark and ambient themes, empty/loading/read-only/error states, and reduced
motion.

### Options and rejected alternatives

1. Raise Timeline's z-index and retain the split flex column. Rejected because
   the rail would still terminate at the panel and the visual seam would remain.
2. Copy Braindump classes into Timeline. Rejected because future panels could
   drift again and neither header anatomy nor layering would be authoritative.
3. Repaint the ambient gradient behind Timeline like the sticky Braindump mask.
   Rejected because the right panel is an overlay and must not create a second
   gradient origin or hide underlying context.
4. Introduce one shared side-panel shell and overlay Timeline above the full
   rail. Chosen because it centralizes surface, layer, header, mirrored collapse,
   and motion conventions while preserving the existing feature content.

### Recommended integration and before/after steps

- The standard flow remains one open action and one collapse action; step delta
  is zero.
- `SidePanel` in `@uredan/ui` owns the semantic complementary surface, feature
  icon, title/description, mirrored collapse icon, common layer, and edge-aware
  entry motion. Braindump and Timeline compose their existing content inside it.
- Timeline becomes a right-edge overlay inside the Planner task-mode region.
  The horizontal rail keeps its complete width and continues behind the panel;
  closing reveals the same content and scroll position.
- Collapse returns focus to the exact header toggle. Opening does not move
  focus, change the selected day, or announce passive scroll-follow updates.

### State, responsive, accessibility, and data contract

- **Desktop and mobile:** side-panel card treatment and slide motion apply at
  768 px and wider. Timeline remains absent on mobile; the dedicated Braindump
  mobile destination keeps its flat transparent outer surface.
- **Layering and themes:** panels use semantic `background`, `border`, and
  foreground tokens with restrained blur and overlay shadow at the inspector
  layer. The app header and portalled menus/popovers remain above them. Panels
  never recreate the ambient gradient.
- **Keyboard, focus, pointer, and touch:** each panel is a labelled
  complementary region. The labelled collapse button is a normal 44 px
  effective target with the edge-mirrored glyph. Focus return, drag exclusion,
  timeline block controls, zoom, and touch behavior stay unchanged.
- **Motion:** desktop entry uses only a short inward translate and opacity over
  the accepted 200 ms overlay duration. `prefers-reduced-motion: reduce`
  removes the animation. No continuous or task-content motion is added.
- **Loading, empty, error, disabled, read-only, rollback, and destructive:** the
  shell preserves stable geometry while each existing panel content owns these
  states. Toggling is local presentation state with no failure, rollback, or
  destructive path.
- **Data authority:** no task, preference, schema, capability, MCP, ownership,
  entitlement, offline, or persistence contract changes.

### Verification plan

- Add shared SidePanel Storybook coverage for left/right headers, mirrored
  collapse controls, semantic surface/layer, narrow use, and reduced motion.
- Retain Braindump stories and end-to-end focus/scroll tests while asserting the
  shared shell and header convention on Planner and Tasks.
- Extend Timeline end-to-end coverage to assert the shared shell/icon,
  right-collapse glyph, overlay geometry, full-width rail behind it, stacking,
  animation/reduced motion, zoom, scroll-follow date, close/focus return, and
  mobile absence.
- Re-run format, architecture, MCP, lint, typecheck, unit, Storybook, build, and
  focused desktop/mobile Planner and Tasks journeys.

## Contextual day Plan entry and canonical task-list extension

Reviewed: 2026-08-07

### User outcome and frequency

A user can start focused planning from the exact day they are scanning, keep
the complete task-card controls while arranging that day, reorder the list, and
drop a task onto the scale to give it a specific start. This is an optional
daily action. Success means the global header no longer duplicates day context,
the focused surface fills the available Planner height, persisted starts are
called **Scheduled**, and Done returns to the originating day.

### Existing journey and regression surface

The accepted flow is Planner day rail -> Plan -> automatic Timeline layout ->
move or resize blocks -> Done. The existing day header owns date context and
remaining duration; `SortableTask` owns the complete task-card, context-menu,
selection, details, property, pointer, touch-hold, and keyboard-reorder
contracts; `DayTimeline` owns snapped starts, duration resize, automatic
reflow, and rollback. The supplied Planner and Plan captures were inspected at
their original resolution.

This is a narrow relocation and composition of accepted behavior. The Sunsama
and Todoist evidence at the start of this brief was revalidated for contextual
day planning, an ordered task list beside a scale, and direct list-to-time-slot
placement. Another competitor comparison would not change the accepted model.
Adjacent regressions are dense and empty days, mobile selected-day entry, date
strip navigation while Plan is open, task details and property popovers,
selection and context menus, reorder insertion gaps, timeline drag and resize,
read-only access, optimistic rollback, offline sync, 200% zoom, and focus
return.

### Options and rejected alternatives

1. Keep Plan in the global header. Rejected because the action depends on an
   implicit selected day and duplicates context already visible in every day.
2. Add Plan to day headers but retain the global action. Rejected because two
   entries with different visible context can diverge and compete for header
   space.
3. Keep the passive Day plan summary. Rejected because it removes the familiar
   task actions and forces users to leave focused planning to reorder or edit.
4. Reuse canonical task cards in the left list and make the scale a snapped
   drop destination. Chosen because it preserves the normal task journey and
   adds no modal, new destination, or persistence contract.

### Recommended integration and before/after steps

- Standard task work remains Planner -> scan/edit day cards; step delta zero.
- Focused planning becomes day header **Plan** -> arrange the same task cards or
  drop one on the scale -> card-header **Done**. Entry remains one action, now
  with explicit day context.
- Reordering stays card drag/keyboard Move -> insertion position -> drop.
- Scheduling is card drag -> snapped scale slot -> drop. Keyboard users focus
  the task's automatic Timeline block and use Arrow Up/Down; this persists the
  same scheduled start without a pointer.
- The Timeline card header contains its CalendarClock icon, relative day,
  month/day description, and Done action. The task list and Timeline both fill
  the remaining Planner height and scroll independently when dense.

### State, responsive, accessibility, and data contract

- **Desktop and mobile:** every loaded desktop day header has a labelled Plan
  action. Fine pointers reveal it on header hover or focus without removing it
  from keyboard navigation; coarse pointers keep it visible. At narrow widths,
  the selected day exposes the same contextual action as a small circle beside
  Add without repeating date text or reserving a header row. Backlog and
  Braindump do not expose Plan. Plan stacks the task list and scale without
  horizontal overflow; wide layouts keep them adjacent and full height.
- **Focus and keyboard:** Plan moves focus into the focused surface's Done
  action; Done returns to the exact day's Plan trigger when it remains mounted.
  Existing task controls, context menu shortcuts, keyboard reorder, Timeline
  movement, resize, and Escape behavior remain unchanged.
- **Pointer and touch:** task-card direct manipulation remains distinct from
  its interactive controls. A scale drop snaps to the saved increment and does
  not reorder the source list. Touch-hold keeps its activation delay and mobile
  vertical scrolling before activation.
- **Loading, empty, disabled, and read-only:** unloaded days disable their Plan
  entry. Empty Plan retains the stable scale and existing empty explanation.
  Read-only users can inspect full cards and blocks but cannot reorder, edit,
  resize, reset, or schedule. Pending disables only the affected task.
- **Error and rollback:** list reorder uses the existing server-authoritative
  optimistic rollback. A failed scale drop restores only the prior start and
  leaves list order and newer edits intact. No destructive behavior exists.
- **Terminology and data:** **Scheduled** replaces the user-visible word
  **Fixed**; the nullable `planned_start_minutes` schema and internal fixed
  interval algorithm do not change. List membership, due fields, duration,
  ownership, entitlement, revisions, offline outbox, and MCP capability
  semantics remain unchanged.

### Verification plan

- Storybook covers the DayColumn header action, full-height Timeline header,
  canonical task-list slot, Scheduled/Automatic labels, empty/read-only states,
  long titles, narrow layout, and reduced motion.
- Component tests cover semantic header/action ordering and the renamed state.
- Planner end-to-end coverage enters Plan from a specific day, verifies the
  selected date and focus, exercises task-card controls and reorder, drops a
  card onto a five-minute slot, verifies Scheduled state and persisted time,
  exits to the same day, and checks mobile entry plus no global Plan action.
- Re-run the existing inspector, list Planner, context-menu/selection, task
  details, duration, due, recurrence, offline, read-only, accessibility,
  architecture, MCP, format, lint, typecheck, unit, Storybook, build, and focused
  desktop/mobile Planner suites.

## Responsive Plan action refinement

Reviewed: 2026-08-07

### User outcome and frequency

A desktop user can scan uncluttered day totals and reveal Plan at the day being
considered. A mobile user keeps more vertical room for tasks and reaches Plan
beside the existing thumb-accessible Add action. Entry still takes one action
and opens the same selected-day Plan surface.

### Existing journey and regression surface

Desktop currently keeps Plan permanently visible in every day header. Mobile
renders the selected day's otherwise-empty header solely to hold Plan above the
composer. The command, selected date, Done return, loading state, and Timeline
mode already exist; only responsive placement and visual disclosure change.
The regression surface is desktop pointer and keyboard discovery, coarse
pointer access, mobile safe-area positioning, Add, Backlog and Braindump,
loading/read-only behavior, focus return from Done, and narrow overflow.

### Current pattern evidence

ADR 0022 and the Plan integration research above already establish one
contextual selected-day command and reject a global duplicate. This refinement
keeps that command at the point of use and introduces no new step, destination,
or persistence behavior, so additional competitor research would not change
the accepted workflow.

### Options and rejected alternatives

1. Keep Plan permanently visible everywhere. Rejected because repeated desktop
   controls add noise and the mobile header consumes a full row for one action.
2. Move Plan back to the global header. Rejected because the selected day is
   implicit and the accepted contextual ownership would regress.
3. Reveal desktop Plan on header hover/focus and place mobile Plan immediately
   left of Add. Chosen because it preserves context, keyboard access, coarse
   pointer access, safe-area ownership, and the one-action flow.

### State, responsive, accessibility, and data contract

- Desktop fine-pointer hover and header focus reveal Plan; planned duration
  remains visible. The labelled button stays in tab order and coarse pointers
  do not depend on hover.
- Mobile shows a 40 px circular Plan action left of the existing 48 px Add
  action only in the selected-day task view. It is absent in Backlog,
  Braindump, details, and focused Plan mode.
- Unloaded days keep Plan disabled. Read-only users may still inspect Plan;
  Add retains its existing entitlement behavior. Done returns focus to the
  exact contextual trigger after task-list mode remounts.
- Reduced motion changes no layout behavior. Loading, error, rollback,
  destructive actions, task data, ownership, entitlements, browser/MCP
  contracts, and persistence are unchanged.

### Verification plan

- Assert desktop fine-pointer opacity at rest, reveal on header hover and
  keyboard focus, action activation, and visible coarse-pointer fallback.
- At 375 px, assert the header row is absent, Plan is a smaller circle left of
  Add, only selected-day mode exposes it, Done returns to it, and the document
  has no horizontal overflow.
- Re-run Plan, Add, Backlog/Braindump, mobile navigation, accessibility,
  formatting, lint, typecheck, architecture, MCP, tests, and production build.

## Automatic placement list-order repair

Reviewed: 2026-08-07

### User outcome and frequency

A user opening Plan sees automatic tasks arranged in the same sequence as the
day's task cards, even when a scheduled task much later in the day appears
between them. This applies on every Plan or Timeline render. Success means a
task listed after a 22:00 scheduled task is placed after that task, rather than
filling an earlier open slot and visually reversing the list order.

### Existing journey and regression surface

The accepted journey remains day **Plan** -> inspect automatic placement ->
optionally reorder, schedule, resize, or clear a start -> **Done**. Scheduled
starts remain authoritative and automatic starts remain derived presentation
state. The existing algorithm already skips scheduled intervals that overlap an
automatic task, but it does not advance its automatic cursor when it encounters
a non-overlapping scheduled task in list order. That lets a later automatic
task appear before an earlier scheduled card.

This is a narrow repair of ADR 0022 and the accepted Sunsama/Todoist evidence at
the start of this document; another competitor comparison would not alter the
existing deterministic list-order decision. Adjacent regressions are multiple
scheduled blocks, a scheduled block before the current-time anchor, overlap
avoidance, midnight clipping, duration fallback, list reorder, Plan/inspector
parity, zoom, pointer/keyboard scheduling, read-only rendering, and rollback.

### Options and rejected alternatives

1. Sort the Plan summary by clock time. Rejected because it hides the mismatch
   instead of preserving the user-controlled task order.
2. Fill every available gap before a scheduled block. Rejected because a later
   card can then appear earlier on the scale, contradicting deterministic list
   order.
3. Advance automatic placement past each scheduled block as it is encountered
   in list order. Chosen because scheduled times remain unchanged while later
   automatic work never crosses that ordering boundary.

### Recommended integration and before/after steps

The standard flow and step count do not change. During derived layout, a
scheduled task keeps its saved start and advances the automatic cursor to at
least its end. The next automatic task starts from that cursor and continues to
skip any remaining scheduled interval. Reordering the cards recomputes the same
rule immediately; no task write occurs merely from opening Plan.

### State, responsive, accessibility, and data contract

- **Desktop, mobile, pointer, touch, keyboard, focus, and reduced motion:** no
  controls, focus transitions, gestures, announcements, or animation change.
  Plan and the desktop inspector consume the same corrected arrangement.
- **Loading, empty, disabled, read-only, error, rollback, and destructive:** no
  state or recovery surface changes. Derived placement remains available for
  inspection in read-only mode, and failed explicit mutations retain their
  existing task-scoped rollback. There is no destructive behavior.
- **Data authority:** scheduled `planned_start_minutes`, list sort order,
  duration, working hours, and planning increment keep their existing
  server-authoritative contracts. Automatic starts remain unpersisted
  presentation state, so browser/MCP schemas and offline data do not change.

### Verification plan

- Unit-test an automatic task after a much-later scheduled task, multiple
  scheduled boundaries, and the existing overlap/current-time cases.
- Exercise the shared DayTimeline Storybook interaction to confirm the summary
  and scale reflect the same corrected arrangement.
- Re-run focused Planner Plan/Done and inspector journeys plus format,
  architecture, MCP, lint, typecheck, unit tests, and the application build.

## Timeline entry icon and inspector expansion refinement

Reviewed: 2026-08-08

### User outcome and frequency

A desktop user can recognize the Timeline navbar toggle by the same
Calendar/Clock glyph used throughout planning, then expand the inspector's
current day directly into the full Plan view. Timeline inspection remains
optional and repeatable; success means the transition takes one labelled action
without losing the day being inspected.

### Existing journey and regression surface

The navbar Timeline toggle currently uses a generic right-panel glyph even
though the day-header Plan action, focused timeline, task start metadata, and
inspector header already use Calendar/Clock. The inspector header offers only
Collapse, so moving from inspection to the full task-list-and-scale Plan view
requires collapsing, finding that day's contextual Plan action, and opening it.
The panel already follows the leading visible day, and `openDayPlan` already
selects a day, closes the panel, opens Plan, and focuses Done.

ADR 0022, the shared side-panel research, and the Plan integration research
above cover this exact journey. This narrow control refinement adds no workflow,
destination, or data behavior, so another product comparison would not change
the accepted pattern. Adjacent regressions are navbar recognition and width,
side-panel header spacing and action order, the scroll-following selected date,
Plan/Done focus return, loading state, 375 px mobile exclusion, read-only
inspection, reduced motion, and panel collapse focus return.

### Options and rejected alternatives

1. Keep the generic panel glyph in the navbar. Rejected because it describes
   panel placement rather than the Timeline feature and conflicts with the
   established Calendar/Clock icon.
2. Make the inspector title or feature icon activate Plan. Rejected because a
   heading should not hide an unlabeled navigation action.
3. Replace Collapse with Expand. Rejected because collapsing the optional panel
   remains a distinct, frequent recovery path.
4. Add a labelled icon-only Expand action immediately before Collapse. Chosen
   because it preserves both paths, follows header action order, and reuses the
   existing Plan transition.

### Recommended integration and before/after steps

- Default Planner and Timeline toggle flows keep the same step count.
- Inspector-to-Plan changes from Collapse -> find the day's Plan action -> Plan
  to one Expand action, a reduction of two actions.
- Expand uses the inspector's current selected date, closes the inspector via
  the existing Plan transition, and focuses Done. Done returns to that day's
  contextual Plan trigger in the task rail. Collapse still returns focus to the
  navbar Timeline toggle.

### State, responsive, accessibility, and data contract

- **Responsive and input:** the new action is part of the desktop-only inspector
  at 768 px and wider and works with keyboard, pointer, and coarse-pointer input.
  Mobile continues to use its existing contextual Plan action. No touch gesture
  or motion is added.
- **Semantics and focus:** Expand is a native button with a date-specific
  accessible name and title. It precedes Collapse in DOM and visual order.
  Existing focus transfer to Done and back to the contextual Plan trigger stays
  authoritative.
- **Loading, empty, disabled, read-only, error, and rollback:** Expand is disabled
  until the selected day is loaded, matching the existing Plan trigger. Empty
  and read-only days remain inspectable in Plan. The transition is local
  presentation state with no error, rollback, or destructive behavior.
- **Data authority:** no task, preference, schema, capability, MCP, ownership,
  entitlement, or persistence contract changes.

### Verification plan

- Storybook verifies the shared side-panel header action appears immediately
  before its mirrored Collapse action and both remain keyboard-operable.
- Desktop Planner end-to-end coverage verifies the Calendar/Clock navbar icon,
  the date-specific Expand label, header action order, selected-day Plan entry,
  focus on Done, panel removal, and Done return to the same day's Plan trigger.
- Preserve the existing collapse/focus, scroll-following, reduced-motion,
  desktop-only, zoom, accessibility, and no-overflow assertions; re-run format,
  architecture, MCP, lint, typecheck, focused tests, Storybook, and app build.

## Header Timeline toggle hierarchy follow-up

Reviewed: 2026-08-08

The desktop authenticated header already owns one optional Timeline inspector
toggle. The user outcome is faster recognition with less navigation weight:
the control uses the same `CalendarClock` glyph as the Timeline surface and no
visible label or outline, while retaining **Timeline** as its accessible name,
tooltip, expanded state, and focus target. This is the exact accepted inspector
entry point; current code and the existing Timeline research were revalidated,
so no additional product comparison or new surface is needed.

Keeping the panel glyph, outline, and text was rejected because it reads like a
primary navigation destination and duplicates the panel's own title. Moving or
removing the toggle was rejected because it would change the accepted journey.
The chosen icon-only ghost control has zero step, focus, data, loading, error,
read-only, rollback, destructive, touch, mobile, or reduced-motion delta.
Timeline remains desktop-only and the panel still returns focus to this exact
control when collapsed.

Verification checks the `CalendarClock` icon, absence of visible Timeline text
and border, accessible name/tooltip, `aria-expanded`, open/collapse focus
return, 200% zoom, and absence below 768 px, followed by the existing focused
Timeline, accessibility, format, lint, type, build, and browser gates.

## Timeline details and scheduled-card time controls refinement

Reviewed: 2026-08-12

### User outcome and frequency

A user scanning a planned day can open task details directly from either the
canonical Day plan card or its Timeline block, and can change a deliberately
scheduled start or planned duration from the compact card without first opening
details. These are frequent inspection and planning actions. Success means the
card reads `HH:mm · duration` in the same order as its Timeline block, both
values remain independent controls, and the Day plan header no longer repeats
the list-order instruction already expressed by the interface.

### Existing journey and regression surface

The current focused journey is day **Plan** -> inspect or edit the canonical
task cards on the left -> optionally drag, resize, or keyboard-move the same
tasks on the Timeline -> **Done**. A card body already opens the accepted task
details dialog, its planned duration already opens an anchored picker, and a
Timeline block already owns pointer/keyboard scheduling. The saved start is
visible above the card title but is part of the details button rather than its
own control; Timeline blocks do not currently open details.

The supplied production capture, shared `TaskCard` and `DayTimeline`, Planner
composition, stories, component tests, and desktop/mobile Playwright coverage
were inspected. The accepted Task details, compact-card, and Timeline research
already covers this exact direct-manipulation hierarchy, so another competitor
comparison would not alter the integration. Adjacent regressions are
stationary click versus drag, arrow movement, resize/reset controls, task-detail
history and focus return, duration and start rollback, long titles, 375 px
wrapping and touch targets, read-only/completed tasks, passed-start warning
color, Timeline panel/Plan parity, and reduced motion.

### Options and rejected alternatives

1. Keep Timeline blocks scheduling-only. Rejected because the same task then
   has inconsistent inspection behavior across two adjacent projections.
2. Make the complete `HH:mm · duration` string one control. Rejected because
   scheduled start and estimate are independent values with different editors
   and mutation contracts.
3. Make scheduled time open the complete details dialog. Rejected because it
   adds a recurring step while duration remains directly editable beside it.
4. Add a compact anchored scheduled-time picker, place it immediately before
   the existing duration picker, and let a stationary Timeline activation open
   the existing details dialog. Chosen because it preserves context and the
   direct-manipulation hierarchy without adding a destination or modal.

### Recommended integration and before/after steps

- Timeline inspection changes from find the adjacent card -> open details to
  stationary click/tap or Enter/Space on the Timeline block -> details, reducing
  one cross-projection step. Drag and Arrow movement keep scheduling instead.
- Scheduled-time editing changes from open details -> edit Scheduled time to
  click `HH:mm` -> edit -> Save in an anchored popover, removing one step.
- Duration editing keeps click duration -> edit; only its visual position moves
  immediately after scheduled time with a quiet `·` separator.
- Card details remain click non-control card space -> details. Removing the
  helper sentence changes no task ordering, entry, completion, or cancellation
  step.
- Closing details returns focus to the Timeline block that opened it; closing a
  time or duration popover returns focus to its exact trigger.

### State, responsive, accessibility, and data contract

- **Pointer, touch, and keyboard:** a Timeline press that crosses the existing
  scheduling threshold must not also open details. Stationary activation and
  Enter/Space open details; Arrow and Shift+Arrow keep their current scheduling
  commands. Start and duration keep separate labelled buttons and at least
  44 px effective touch targets below the desktop breakpoint.
- **Responsive and focus:** the compact time row may wrap without clipping the
  title or creating horizontal overflow at 375 px. The details dialog retains
  its centered desktop/full-screen mobile boundary, history entry, Escape/Back,
  and exact-origin focus return. Reduced motion gains no new animation.
- **Loading, empty, disabled, read-only, and completed:** removing helper copy
  does not alter the empty message or stable scale. Pending disables only the
  affected start or duration mutation. Read-only cards/blocks retain visible
  time metadata and details access but expose no mutation picker or
  movement/resize/reset action. Completed tasks retain their existing card
  action policy and details access, while their Timeline history remains
  inspection-only.
- **Error, rollback, and destructive:** a failed start save keeps the popover
  open with an inline retryable error and leaves the last confirmed card value
  visible; duration keeps its existing behavior. Timeline move/resize rollback
  remains task-scoped. No destructive behavior is added.
- **Semantics and data:** `HH:mm` remains scheduled planning metadata, not a due
  time, reminder, or tracked start. The existing owner-scoped
  `planned_start_minutes` Timeline capability, five-minute validation,
  entitlement, version, revision, and offline replica remain authoritative. No
  schema, route, capability, MCP, ownership, or persistence contract changes.

### Verification plan

- Storybook-test start and duration trigger order, independent popovers, Save,
  Clear, error, read-only, passed-start, long-title, 375 px, focus return, and
  removal of the Day plan helper sentence.
- Component-test compact `HH:mm · duration` ordering and semantics plus
  Timeline stationary activation, drag suppression, keyboard details, completed
  details, and unchanged move/resize/reset behavior.
- Focused Planner end-to-end coverage opens details from full Plan and the
  desktop inspector, returns focus to the originating block, edits scheduled
  time and duration from the card, verifies persistence/rollback, and checks
  desktop and 375 px layout without overflow.
- Re-run format, architecture, MCP, lint, typecheck, unit, Storybook,
  application build, and focused desktop/mobile Planner journeys.

## Duration-aware Move to tomorrow insertion amendment

Reviewed: 2026-08-13

### User outcome and frequency

Moving one task or a selected block to tomorrow produces a plausible workday
order immediately: work that fits before the first scheduled commitment goes
there, while work that would overfill the gap follows that commitment. This is
a frequent rescheduling shortcut and adds no prompt or planning step.

### Existing journey and regression surface

The existing Planner appends moved tasks and the Tasks surface prepends them,
so the same action can put work at opposite ends of tomorrow. Neither path uses
estimated duration or scheduled boundaries. The affected surface includes
single and multi-select movement, canonical order, offline replica placement,
working-hours and increment preferences, unset estimates, scheduled tasks,
Busy events, rollover, fixed-start preservation, and later Timeline rendering.

### Current pattern evidence

The accepted Uredan Timeline contract already derives flexible work from
working-hours start, list order, estimated duration, scheduled blocks, and Busy
intervals without persisting automatic starts. Its automatic-placement repair
also makes list order authoritative across a fixed block. This amendment reuses
that exact model to choose one insertion index, so no new competitor workflow
or research track is needed.

### Options and rejected alternatives

1. Always prepend or append. Rejected because it ignores both free capacity and
   the user's deliberate schedule.
2. Persist calculated start times for moved tasks. Rejected because an insertion
   shortcut must not turn flexible work into scheduled work.
3. Globally optimize tomorrow by duration. Rejected because it would reorder
   unrelated tasks and make the shortcut unpredictable.
4. Select the first list-order gap where the complete moved block fits.
   Selected because it is deterministic, bounded, and preserves existing and
   selected-task relative order.

### Recommended integration and before/after steps

On **Move to tomorrow**, collect tomorrow's active tasks in canonical order and
the moved task or selected block in its current visible order. Starting at the
saved workday start, consume flexible durations and fixed intervals. Before
each scheduled boundary, insert only when the full moved block fits at the saved
planning increment; otherwise continue after the boundary. Use 30 minutes for
an unset estimate. With no scheduled boundary, append after existing flexible
work. Persist the requested date and resulting canonical order atomically.

### State, responsive, accessibility, and data contract

The existing action label, confirmation, focus, touch target, loading, offline,
read-only, destructive, and rollback behavior is unchanged. A selected block
keeps its relative order. Completed tasks do not consume automatic placement;
fixed task starts choose the canonical insertion index, and the existing
Timeline projection subsequently flows flexible work around Busy events. Moving
a task retains its own fixed wall-clock start under ADR 0022. The calculation is
local and pure; the server remains authoritative for versioned placement and
conflict handling.

### Verification plan

- Unit tests cover fit before 10:00 from a 09:00 start, overflow after 10:00,
  multiple boundaries, unset duration, no boundary, saved increment, and a
  multi-task block whose combined duration must fit.
- Planner and Tasks interaction tests verify the same insertion index, selected
  order, optimistic/offline replica placement, and rollback/conflict behavior.
- Timeline regression tests prove no overlap, no inferred start persistence,
  fixed-start preservation, and unchanged rollover semantics.
- Inspect tomorrow movement and the resulting Timeline at desktop and mobile,
  then run required format, architecture, MCP, lint, type, unit, build, and
  focused Playwright gates.

## Chronological scheduled-task ordering amendment

Reviewed: 2026-08-14

### User outcome and frequency

A user scanning any planned day always sees an 11:00 scheduled task before a
13:00 scheduled task. This applies on every Planner, Plan, and Timeline render
and after every start-time edit or task move. Success means scheduled work is
chronological without turning flexible work into a time-sorted list.

### Existing journey and regression surface

The journey remains open Planner -> scan or reorder the day -> optionally set
or edit a scheduled start. The standard-flow step delta is zero. The current
day rail and focused Plan list allow manual ordering, while scheduled time is
edited inline, in task details, or by direct Timeline movement. The regression
surface is initial range and replica loading, active and completed sections,
scheduled-time edits, same-time tasks, single and selected-task drag, keyboard
Move, cross-day placement, optimistic reconciliation and rollback, Plan and
Timeline parity, read-only rendering, desktop, and 375 px mobile.

### Current pattern evidence

ADR 0022 and this document already establish scheduled starts as deliberate,
server-authoritative planning metadata and preserve flexible work in manual
order. The supplied current-product capture demonstrates the narrow defect: a
13:00 card appears above an 11:00 card. This amendment changes only the relative
projection of scheduled tasks inside the accepted day list, so the existing
Sunsama and Todoist evidence remains applicable and another competitor review
would not change the interaction choice.

### Options and rejected alternatives

1. Sort the complete day by scheduled time. Rejected because flexible tasks
   have no clock value and would lose their intentional manual positions.
2. Remove movement from scheduled cards. Rejected because they still need
   accessible cross-day placement and movement across flexible work.
3. Sort only scheduled tasks as one separate leading group. Rejected because it
   would push flexible work away from its existing slots.
4. Keep flexible slots unchanged and replace only scheduled slots with the
   scheduled subsequence sorted earliest to latest. Chosen because it satisfies
   chronological scanning with the smallest change to the manual plan.

### Recommended integration and before/after steps

Initial load, local replica hydration, and server refresh normalize each active
and completed day section before rendering. Changing a start time recomputes the
same order optimistically; failure restores the prior start and order. Pointer
or keyboard movement can relocate a scheduled task across flexible slots, but
normalization prevents it from crossing another scheduled task incorrectly.
Equal starts keep their prior relative order. There is no new control,
confirmation, cancellation, focus transition, or persistence step.

### State, responsive, accessibility, and data contract

- Desktop, mobile, pointer, touch, keyboard, focus, and reduced-motion behavior
  retain the existing card and Move controls. Drag announcements report the
  effective normalized position.
- Loading, empty, disabled, and read-only surfaces use the same derived order.
  A failed optimistic start or reorder restores only that mutation while newer
  work remains applied. There is no destructive state.
- Active and completed sections normalize independently because the interface
  already renders them as separate lifecycle groups. Equal times are stable and
  untimed tasks keep their slots and relative order.
- `planned_start_minutes`, task versions, manual sort keys, ownership,
  entitlement, offline outbox, browser routes, MCP tools, and schemas do not
  change. The chronological projection derives from already-authoritative
  fields at every client materialization boundary.

### Verification plan

- Unit-test 13:00 before 11:00, flexible slots, equal times, separate active and
  completed sections, initial grouping, optimistic time edits, and drag
  normalization.
- End-to-end schedule two tasks in reverse clock order, verify 11:00 before
  13:00 in Plan and the ordinary day rail, and retain existing keyboard,
  touch, read-only, rollback, and focus coverage.
- Run format, architecture, MCP, lint, typecheck, app tests, the focused desktop
  Planner journey, and the relevant application build.

## Whole-day zoom floor and context-aware header stepping amendment

Reviewed: 2026-08-26

### User outcome and frequency

A user scanning a plan can zoom the Timeline out until the whole 24-hour day is
on screen at once, and can step the expanded one-day surface to the previous or
next day from the header chevrons they already use for the week. Both are
frequent, reversible presentation actions during daily planning.

### Existing journey and regression surface

The accepted journey is unchanged: Planner -> Plan or the desktop Timeline
inspector -> optional zoom. Zoom stayed a bounded 0.75x-2x pixels-per-hour scale,
so a short viewport could not show the whole day, and the header chevrons always
moved one week even while the expanded Timeline showed a single day. The
regression surface is the existing zoom boundaries and stable time anchoring,
drag/keyboard placement math at every scale, hour-label legibility, the
multi-day rail's week stepping, Today anchoring, weekly backlog state, the
selected-day loading range, mobile Plan, and read-only rendering.

### Current pattern evidence

The accepted "Desktop timeline inspector, zoom, and card rhythm extension" and
"Contextual day Plan entry" sections of this document already govern both
controls, and ADR 0022 keeps display density separate from the
server-authoritative planning increment. Both were re-read against the current
code and remain applicable: zoom is still local presentation on a bounded scale,
and the expanded Plan surface still owns exactly one selected day. This
amendment only extends the existing scale downward and reuses the existing
chevrons for the range already on screen, so no new workflow is introduced and
additional external product research would not change the decision. No live
competitor UI was inspected for this amendment.

### Options and rejected alternatives

1. Add more fixed levels below 0.75x. Rejected because no fixed pixels-per-hour
   value fits every viewport, which is the actual request.
2. Persist a fit preference. Rejected for the accepted reason that zoom is local
   presentation, not planning data.
3. Keep 0.5x visible alongside a fit level. Rejected because a viewport that
   already shows the day at 0.5x makes that level a duplicate of the smallest
   scale, and offering both reads as two different minimums.
4. Add a second pair of day chevrons for the expanded Timeline. Rejected because
   it duplicates an existing control in the same header region.
5. Offer 0.5x plus a viewport-fitting **min** level that hides any fixed level it
   already replaces, and let the existing chevrons step by the range the current
   surface shows. Chosen because it adds no control and no step.

### Recommended integration and before/after steps

- Zoom out now runs 1x -> 0.75x -> 0.5x -> **min**, where **min** sizes an hour to
  the timeline's measured on-screen height so all 24 hours fit without scrolling.
  A viewport tall enough to show the day at 0.5x or 0.75x drops that level, so
  **min** stays the smallest offered scale instead of a second one.
- Below roughly 22 px per hour the grid keeps every hour line but prints labels
  every 2, 3, 4, 6, or 12 hours, so a fitted day stays readable at 375 px.
- Header chevrons keep their week step on the multi-day rail. While the expanded
  Plan/Timeline surface shows one day they step one day and read "Go to previous
  day" / "Go to next day"; Done restores the week step. Stepping past a week
  boundary moves the underlying range, and Return to Today is unchanged.

### State, responsive, accessibility, and data contract

- **Desktop, mobile, and touch:** both behaviors work in the full Plan surface,
  the desktop inspector, and mobile Plan. Blocks keep their existing minimum
  target size at every scale, so a fitted day compresses spacing, not hit areas.
- **Keyboard and focus:** the zoom buttons keep their names, disabled boundary
  states, and a text scale value that reads "min" with the accessible name
  "Timeline zoom minimum, whole day visible". The chevrons keep their position,
  tooltip-from-name behavior, and focus; a day step announces the new date
  through the existing planner announcement region.
- **Pointer and reduced motion:** placement math still derives from the current
  pixels-per-hour value and snaps to the saved planning increment. No animation
  is added, so reduced motion has no alternate path.
- **Loading, empty, error, read-only, and rollback:** stepping a day reuses the
  existing selected-day loading, empty, and read-only states and the same range
  loading as week stepping. Zoom and stepping are local presentation actions with
  no destructive state and no rollback path.
- **Data authority:** no schema, capability, MCP, ownership, entitlement, or
  persistence change. Zoom stays local to the surface and is not persisted.

### Verification plan

- Unit tests cover the offered zoom levels for unmeasured, short, and tall
  viewports, the fit scale, and the hour-label step at each density.
- Storybook covers reaching **min** through 0.75x and 0.5x, a fitted day that does
  not scroll, thinned hour labels on a short viewport, and zooming back in.
- Planner end-to-end coverage verifies day stepping and its labels in the
  expanded Timeline, the restored week stepping after Done, unchanged rail
  navigation, and the panel reaching a non-scrolling **min**.
- Re-run format, architecture, MCP, lint, typecheck, unit, Storybook, the
  application build, and the focused desktop and 375 px Planner journeys.

## Empty-scale drag to create a scheduled task

Reviewed: 2026-09-04

### User outcome and frequency

A user looking at Plan or the desktop Timeline inspector can press empty scale
space, drag to the intended end time, and create one scheduled task for that
visible day. This is a frequent planning shortcut. Success means the drag range
becomes the saved start and duration, the title is entered in that slot, and
the new task appears on the same day list without opening a destination or
modal.

### Existing journey and regression surface

The accepted journey remains Planner -> Plan or Timeline inspector -> arrange
existing work -> Done. Users already add untimed tasks from the day composer
and schedule them by dropping a card on the scale or moving a Timeline block.
Empty scale space currently only scrolls. Adjacent regressions are existing
block move/resize, card-to-scale drops, calendar-event actions, zoom, current-
time rule, empty and event-only days, desktop inspector, mobile Plan scrolling,
read-only/offline/pending, optimistic rollback, chronological scheduled order,
and automatic-duration enrichment.

### Current pattern evidence

Accepted ADR 0022 and this document already cover scheduling existing tasks by
direct Timeline manipulation. This amendment only adds capture on empty space,
so the existing Sunsama list-to-scale evidence remains applicable for
scheduling, not for origin. Two current products were reviewed on 2026-09-04:

- [Google Calendar: Create an event](https://support.google.com/calendar/answer/72143)
  documents click-or-drag on empty time, then a title, then Save. Dragging
  sets a custom duration instead of the default hour. Live UI was not available
  in this environment; official help is the evidence source.
- [Sunsama calendar integration](https://help.sunsama.com/docs/integrations/calendar/)
  documents click or click-and-drag on the calendar to create a calendar event,
  while [timeboxing](https://help.sunsama.com/docs/usage-guides/timeboxing/)
  still schedules existing tasks by dragging them onto the scale. Uredan must
  not create an external calendar event from this gesture.

### Options and rejected alternatives

1. Click empty time to create a default-duration task. Rejected because a
   stationary click currently focuses the scrollable day region, and accidental
   creates would compete with that recovery path.
2. Create immediately with a placeholder title. Rejected because Uredan capture
   never commits an empty or untitled task.
3. Open the full day composer or task details after the drag. Rejected because
   it leaves the scale, adds a step, and duplicates existing capture.
4. Enable the same drag on touch. Rejected because it would steal vertical
   Timeline scrolling on mobile Plan.
5. Drag empty space, preview a scheduled block, then edit the title in that
   slot before creating. Chosen: it is direct manipulation, reversible, and
   reuses existing create-plus-timeline writes.

### Recommended integration and before/after steps

- Standard capture remains day composer -> Enter. Step delta is zero.
- Empty-space capture is press empty scale -> drag to the end time -> release
  -> type a title -> Enter. Escape or a pointer down outside the draft cancels.
- Existing card-to-scale drops, block movement, resize, and calendar-event
  Create task keep their owners. The new task is prepended on the day, then
  chronological scheduled-task projection places it.

### State, responsive, accessibility, and data contract

- **Pointer:** mouse and pen only. The drag must travel at least 4 px. Start and
  duration snap to the saved planning increment with a minimum of one increment
  and a midnight clamp. The preview uses the scheduled theme treatment.
- **Touch and mobile:** touch pointers never start create; Plan and inspector
  keep native vertical scrolling. Keyboard users keep the composer and Arrow
  movement. Reduced motion adds no animation.
- **Focus:** release focuses the inline title field. Successful create focuses
  the new block. Cancel returns focus to the day-plan region. The region gets a
  visually hidden create hint when the gesture is available.
- **Loading, empty, disabled, read-only:** read-only, pending entitlement, and
  unloaded days omit the gesture. An empty day keeps the stable scale; its
  overlay does not capture pointers and explains the drag when create is
  available. Failed create keeps the draft and a retryable inline error.
- **Data authority:** browser create places the task on the visible day with an
  explicit duration, then the existing Timeline start write persists
  `planned_start_minutes`. Offline replica records both mutations in one local
  transaction so the scheduled block does not flash as automatic. MCP clients
  compose the same capabilities. No schema, route, or new capability ID.

### Verification plan

- Unit-test drag-range snapping, minimum increment, midnight clamping, and
  reversed drags.
- Storybook: drag to draft, submit, Escape cancel, click-without-drag, touch
  ignored, read-only ignored, failed save, empty-day overlay, and reduced
  motion.
- Replica test: local create with a start remains scheduled after one refresh
  and syncs as create then timeline patch.
- Planner e2e: desktop Plan drag on empty afternoon space, title, Enter,
  scheduled block and day-list card, inspector parity, and unchanged 375 px
  scroll.
- Re-run format, architecture, MCP, lint, typecheck, unit, Storybook, app
  build, and focused desktop/mobile Planner journeys.
