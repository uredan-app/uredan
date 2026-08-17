# Weekly backlog and task-move picker UX impact

Status: implementation gate

Reviewed: 2026-07-29

Placement projection amended: 2026-08-01 by
[ADR 0019](../adr/0019-exclusive-braindump-placement.md). Braindump now means
no execution placement, so a task leaves Braindump when moved into Backlog or a
day while any List assignment remains unchanged.

Mobile chooser summary and placement feedback amended: 2026-08-02.

## User outcome and frequency

The user can hold work they intend to address in a particular calendar week
without pretending that it already belongs to a specific day. This is a
frequent weekly-planning action and a routine alternative to repeatedly moving
an overcommitted task between days.

Braindump remains the default capture and no-placement queue. A weekly backlog
is an exclusive execution commitment with rough week-level intent. Success
means a task can be created in, moved to, ordered within, and moved out of the
visible week's backlog without opening task details, losing the current week,
or changing its List membership.

## Existing journey and regression surface

The planner currently shows Monday through Sunday as ordered task lists, with
Braindump pinned as a separate desktop rail and exposed through mobile bottom
navigation. A task's calendar action opens an anchored popover containing
Today, Tomorrow, every visible day, Braindump, and a full calendar. The
descriptive quick-move rows make the popover taller than the available mobile
space, so reaching the calendar often scrolls the quick actions out of view.

The existing standard move takes two actions: open the calendar control, then
choose a destination. Custom-date selection also takes two actions. The
popover returns focus to its trigger on Escape, closes after a successful
selection, remains open with inline feedback on failure, and is disabled in
read-only or placement-pending states.

Adjacent regression surfaces are week navigation, Braindump capture, task
creation, date-only persistence, drag and keyboard movement, exact ordering,
success announcements, rollover, inspector editing, range loading, read-only
entitlements, and 375 px layout.

The current experience was inspected through the shared component and stories,
planner code, interaction and accessibility tests, and the Chromium desktop
and 375 px visual baselines. Live account access was not needed because the
repository's mock planner exercises the same rendered interaction and the
server contract is covered independently.

## Current pattern evidence

### Sunsama

[Sunsama's current Backlog documentation](https://help.sunsama.com/docs/usage-guides/backlog/)
was reviewed on 2026-07-28. It keeps undated work adjacent to the daily plan,
lets the calendar control move a task into a rough time bucket, and supports
dragging tasks back to a specific day. Its current backlog is global and uses
coarse buckets such as the next week or two; Uredan should borrow the rough
planning commitment, not Sunsama's folders, global destination, shortcuts, or
branding.

### Todoist

[Todoist's current calendar-layout documentation](https://www.todoist.com/help/articles/use-the-calendar-layout-in-todoist-lPHRQTu0o)
was reviewed on 2026-07-28. Its desktop calendar opens a nearby "No date"
sidebar and lets users drag undated tasks into the week; mobile exposes the
same tasks before asking for a date. This supports keeping an undated reservoir
inside the planning context instead of forcing a date or opening task details.
Todoist's project-wide no-date list is not week-scoped and would duplicate
the role of Uredan's task library if copied directly. Uredan instead keeps
organization and week-level execution intent as independent projections.

Both products keep rough work next to the calendar and make a date picker or
direct manipulation the exit path. Neither pattern justifies a new Uredan
top-level destination or blocking planning flow.

## Options and rejected alternatives

1. **Reuse Braindump and add a week filter.** Rejected because capture and
   organization would become dependent on execution intent, and changing weeks
   could make unlisted work disappear from its organization home.
2. **Add a second pinned rail or mobile bottom-navigation destination.**
   Rejected because it displaces Braindump, adds permanent navigation, and
   separates the backlog from the week it qualifies.
3. **Add the visible week's backlog as the first planner column and as an
   inline choice in the mobile week strip.** Selected because it preserves the
   planner context, reuses the existing list, composer, drag, keyboard, and
   loading patterns, and adds no modal or top-level destination.

The date picker remains the existing anchored popover. Its quick-move section
becomes a short, single-line list for Today, Tomorrow, the visible week's
backlog, next week's backlog, and **Remove from plan**. The last action clears
execution placement and returns the Planner view to Braindump without changing
List organization. The
current destination is omitted from that action list. A divider and the shared
shadcn Calendar follow under the label "Choose a date." Descriptive duplicate
date lines and one row for every visible day are removed.

## Recommended integration and before/after steps

Desktop shows **Backlog** immediately before Monday inside the horizontally
scrollable weekly planner. It has its own inline composer, planned-minute
total, ordering, and drop zone. Braindump stays in the right rail. Mobile keeps
**Backlog** in a fixed segment beside the independently scrolling weekday rail,
shows its remaining planned minutes or `0m`, and renders one planner column at
a time.

The visible behavior of Backlog does not change when Lists are added. A task
assigned to a weekly Backlog also remains visible in its optional List, but not
in Braindump. Those are view instances of one canonical task. Backlog ordering
belongs only to the Backlog instance and does not reorder the List instance.

- Quick move before: open calendar action → choose a quick day or Braindump.
- Quick move after: open calendar action → choose a quick day, weekly backlog,
  or Remove from plan. Step delta: 0.
- Custom date before and after: open calendar action → choose a calendar date.
  Step delta: 0.
- Weekly backlog creation on desktop: focus its inline composer → enter title.
- Weekly backlog creation on mobile: select Backlog in the week strip → enter
  title. This mirrors selecting a day and does not add a persistent
  navigation step.

Escape closes the picker and restores its trigger. Successful moves close it
and retain the current week. Failed moves keep it open with inline error
feedback. Successful placement moves show no toast; the changed destination
and one polite status announcement confirm completion. Reversing uses the same
picker or drag command.

## State, responsive, accessibility, and data contract

- **Desktop:** Backlog is the first 288–320 px planner column. It scrolls with
  the week instead of competing with the pinned Braindump rail.
- **Mobile:** Backlog is a fixed segment in the labelled week chooser, not
  bottom navigation. It displays the same incomplete planned-minute summary as
  a day, including `0m` for an empty loaded Backlog. Only its selected column is
  rendered visibly, like a day.
- **Keyboard and touch:** Backlog participates in the existing dedicated drag
  handle, keyboard ordering, drop announcements, 250 ms touch hold, calendar
  keyboard navigation, and 44 px effective targets.
- **Focus:** Focus belongs to the initiating Backlog view instance, not only
  the task ID. Moving, cancelling, moving to Trash, or rolling back restores
  that instance, its next or previous row, or the Backlog composer. It must
  not jump to another appearance of the same task in a List or Braindump.
- **Loading:** The week query loads its backlog with the seven dates. An
  unavailable live week keeps current content and exposes the existing retry
  path through week navigation.
- **Empty:** "Nothing waiting this week" plus the inline composer explains the
  next action without hiding the column.
- **Error and rollback:** Server responses remain authoritative. Failed create,
  move, reorder, or delete operations remove only their optimistic layer and
  preserve newer work.
- **Disabled and read-only:** Every backlog mutation path is disabled under the
  existing entitlement and placement locks while tasks remain readable.
- **Reduced motion:** No new movement is introduced; existing reduced-motion
  drag and popover behavior applies.
- **Destructive behavior:** Backlog adds no destructive action. Move to Trash
  is direct with Undo; only permanent deletion from Trash uses a named
  confirmation.

Tasks gain nullable `backlog_week_start`, stored as a date-only Monday. Exactly
one placement may be set: `planned_date` for a day, `backlog_week_start` for a
weekly backlog, or neither for no execution commitment. Organization is a
separate nullable `list_id`; null means Braindump. Existing placement rows need
no Backlog backfill. Moving between execution placements updates the two
placement fields transactionally, preserves organization and due fields, and
assigns a server-authoritative destination sort key. Every query and mutation
remains owner-scoped.

### Migration rollout and forward fix

The implemented weekly-Backlog migration adds only nullable
`backlog_week_start`. It needs no backfill, so the previous application
continues to read and write existing dated and no-placement tasks while the
migration is applied before application promotion. The automatic migration
policy does not allow adding an index or constraint to an existing table;
Monday and mutually exclusive placement rules therefore remain enforced by
strict request validation and server-owned repository writes in this release.
The later List migration is additive and does not rewrite
`backlog_week_start`.

An application rollback can leave the nullable column and any weekly backlog
values in place without deleting data. Do not drop or rewrite the column in a
rollback. If a forward fix is needed, hide or disable weekly backlog mutation
entry points while continuing to return and preserve the stored placement,
then repair the application and re-enable the same server contract.

### Provider-neutral tool parity

Weekly backlog placement is not a browser-only state. The shared task schemas,
serialized task shape, and owner-scoped repository all expose
`backlogWeekStart`, so the planned provider-neutral `tasks_list`,
`tasks_create`, `tasks_update`, `tasks_move`, and `tasks_reorder` tools can use
the same mutually exclusive execution-placement contract while preserving
independent List and due fields. The provider-neutral application boundary is
defined by
[ADR 0012](../adr/0012-mcp-first-application-access.md). A live MCP transport is
delivered separately; its adapter must use this same contract rather than
recreating placement in transport code.

## Verification plan

- Unit-test placement validation, grouping, range merging, optimistic layering,
  exact-list reorder validation, and week labels.
- Integration-test owner-scoped create, move, reorder, range loading, and
  unaffected rollover behavior with weekly backlog tasks.
- Add Storybook coverage for the backlog DayColumn variant and the simplified
  picker's success, pending, error, read-only, narrow, and keyboard paths.
- Exercise desktop and 375 px creation, picker moves among day, Backlog, and
  no execution placement, week isolation, drag and keyboard movement, quiet
  success feedback, read-only state, failure rollback, dual List/Braindump
  projections, and view-instance focus.
- Re-run the existing planner, inspector, Braindump, accessibility, layout,
  reduced-motion, and cross-browser visual journeys.

## Narrow follow-up: mobile Backlog time summary

Reviewed: 2026-08-02

The user-provided mobile capture and the fixed Backlog/weekday chooser were
rechecked. Every day already shows remaining incomplete planned minutes, while
the adjacent Backlog control shows only its label. This makes the rough-week
workload less scannable than dated work even though both use the same canonical
planned-minute calculation. The standard planning flow gains no step or focus
transition.

Leaving Backlog label-only was rejected because it preserves inconsistent
information hierarchy. Showing task count was rejected because weekday buttons
show time and mixing units makes comparison harder. Hiding the summary when
empty was rejected because the control height would shift and absence would be
ambiguous. The chosen option displays the same incomplete remaining-time total
as days, including `0m` for an empty loaded Backlog and the existing loading
placeholder until its week is available.

The summary appears in the fixed mobile Backlog button on light and dark themes.
Its accessible description states loading or remaining minutes; the visible
compact value is supplementary. Keyboard order, touch target, focus, active
state, week isolation, empty guidance, errors, disabled/read-only navigation,
offline loading, reduced motion, rollback, ownership, storage, and browser/MCP
placement contracts remain unchanged.

Verification asserts empty and populated totals, completed-minute exclusion,
loading semantics, fixed-button geometry, selected Backlog contrast, 375 px
overflow, accessibility, and the existing week-navigation journey.

## Narrow follow-up: desktop access across the continuous rail

Reviewed: 2026-08-07

### User outcome and frequency

A desktop user scanning the continuous day rail can open the Backlog that
belongs to any mounted Monday-Sunday week without leaving the dates in view or
pretending that those tasks already belong to a day. This is a routine planning
action whenever work is held at week-level intent. Success means the matching
canonical Backlog is visible, writable when entitled, and collapsible at the
week boundary while every task retains exactly one Planner placement.

### Existing journey and regression surface

The supplied authenticated Planner and the repository's 1280 px baseline were
inspected on August 7, 2026. Planner aligns Today as the first visible day, so
the active range's complete Backlog and earlier days normally sit to the left.
The bounded 28-day rail mounts later weeks, but their Backlogs are not rendered
until one of those weeks becomes the range start. A user scanning across the
Sunday-Monday boundary therefore sees the new week's days without its
week-level work. The existing route to that Backlog requires changing the
seven-day range and scrolling back before Monday, which loses the continuous
scan context.

The standard Planner journey remains entry -> scan days -> act on a task or
composer. Adjacent regression surfaces are Today alignment, horizontal
recycling, previous/next week navigation, drag panning, task movement and
ordering, loading and pagination guards, task-details focus recovery, the
Timeline inspector, mobile's fixed Backlog segment, read-only access, and
reduced motion. A local baseline Playwright run was initially unavailable
because this clean worktree did not yet contain a production build; the
checked-in rendered baseline, supplied authenticated product, code, and
existing browser coverage exposed the current journey.

### Current pattern evidence

[Sunsama's Backlog guide](https://help.sunsama.com/docs/usage-guides/backlog/)
was revalidated on 2026-08-07. Its desktop backlog is available through an
explicit panel toggle, keeps rough time buckets separate from dated columns,
and lets tasks move from that backlog into a day. Uredan should retain the
nearby disclosure and direct movement pattern without copying Sunsama's global
backlog, folders, or shortcuts.

[Todoist's calendar-layout guide](https://www.todoist.com/help/articles/use-the-calendar-layout-in-todoist-lPHRQTu0o)
was revalidated on 2026-08-07. Its desktop calendar exposes one **No date**
control that expands a nearby sidebar, then supports dragging an undated task
onto a day. This supports an explicit contextual reservoir instead of
repeating unscheduled task rows inside every date.

Both current products disclose a separate list beside planning dates. Neither
supports duplicating backlog work inside each day as an unordered pre-list,
and neither requires a modal or top-level destination for the task.

### Options and rejected alternatives

1. **Repeat the week's Backlog tasks inside every day.** Rejected because the
   same canonical task would look placed in multiple day columns, day ordering
   would become ambiguous, and routine planning controls would be duplicated.
2. **Render a complete Backlog column before every mounted Monday.** Rejected
   because three additional full-width columns interrupt continuous date
   scanning even when their Backlogs are empty.
3. **Add a separate persistent header or destination control.** Rejected
   because one global action cannot clearly identify which of several mounted
   weeks it owns and would duplicate the existing week-local surface.
4. **Use a compact expandable Backlog disclosure at each later week
   boundary.** Chosen because it keeps week ownership visible, expands the
   existing canonical list at the point of use, preserves the day rail, and
   adds no duplicate projection or navigation destination.

### Recommended integration and before/after steps

The range-start Backlog remains a complete first column. Immediately before
every later mounted Monday, desktop renders a compact separator with the
relative week, **Backlog**, and that Backlog's remaining planned time. One
activation expands the full Backlog column in place with its existing composer,
tasks, completed disclosure, ordering, drop target, empty guidance, and error
state. Its header action collapses it and returns focus to the compact
disclosure. Independent week disclosures keep local presentation state without
changing the bounded range or persisted task data.

- Before: scan into a later week -> change the seven-day range -> scroll before
  Monday -> use Backlog.
- After: scan into a later week -> expand Backlog at the boundary -> use
  Backlog. The navigation and recovery detour is removed.
- Range-start Backlog, day planning, task details, and mobile Backlog: step
  delta 0.

### State, responsive, accessibility, and data contract

- **Desktop and tablet rail:** the compact disclosure is a normal flex item
  immediately before Monday. Expanding changes only that item's width; the
  complete Planner scroller, week order, and day columns remain intact.
- **Mobile and touch:** below 768 px, later-week disclosures are absent. The
  fixed selected-week Backlog segment, weekday strip, swipe navigation, and
  bottom navigation remain unchanged. At desktop-width touch layouts, the
  disclosure keeps the same 44 px minimum target and direct activation.
- **Keyboard and focus:** the disclosure is a labelled button with
  `aria-expanded`. Enter or Space expands it and moves focus to the equivalent
  collapse control; collapsing returns focus to the remounted disclosure.
  Backlog task and composer order then follow the existing keyboard contract.
- **Loading and error:** the compact disclosure shows an unavailable total
  while its range is not loaded. It remains expandable so the full canonical
  loading or retry message is visible without a modal.
- **Empty:** an empty expanded Backlog retains **Nothing waiting this week**,
  its contextual explanation, and its composer. The compact state still shows
  `0m` after loading.
- **Disabled and read-only:** disclosure and collapse remain available. The
  existing entitlement, pagination, and placement guards disable every
  mutation while preserving readable tasks.
- **Reduced motion:** no expansion animation is added, so the state change is
  immediate.
- **Rollback and destructive behavior:** expanding and collapsing are local
  presentation state. Task mutations continue to use their existing
  server-authoritative optimistic rollback; no destructive action is added.
- **Data and parity:** `planned_date`, `backlog_week_start`, ownership, sort
  keys, browser application capabilities, and MCP schemas do not change. The
  change renders Backlog groups already returned for the bounded range.

### Verification plan

- Add browser coverage that finds the following week's compact disclosure at
  the Sunday-Monday boundary, verifies its relative label and `0m` total,
  expands it by keyboard, checks focus on the collapse control, creates a task
  in the matching canonical Backlog, then collapses and verifies focus return.
- Verify an expanded non-empty Backlog preserves task controls, ordering, drag
  destinations, exact week isolation, loading/error/read-only guards, and
  completed disclosure through the existing Planner suites.
- Recheck Today alignment, previous/next navigation, 28-day recycling, pointer
  panning, Timeline follow, task-details scroll preservation, mobile's fixed
  Backlog, 375 px overflow, 768/1280/1440 layouts, reduced motion, formatting,
  architecture, MCP parity, lint, typecheck, Storybook, build, and focused
  Chromium/WebKit Planner coverage.

## Narrow follow-up: keep an empty desktop Backlog compact

Reviewed: 2026-08-10

### User outcome and frequency

A desktop user scanning later mounted weeks should not open a full Backlog
column when that week has no tasks. This is a routine boundary-scan interaction.
Success means a loaded empty Backlog stays compact, communicates `0m`, and
becomes expandable without navigation as soon as a task is placed there.

### Existing journey and regression surface

The current following-week boundary is a disclosure even when its loaded task
group is empty. Activating it adds one step and replaces the compact boundary
with a full column containing only the composer and empty guidance. The
accepted range-start Backlog and mobile selected-week Backlog remain complete
creation surfaces and are not disclosure transitions.

The standard non-empty flow remains scan boundary -> expand -> use Backlog, so
its step delta is zero. The empty flow changes from scan -> expand an empty
column to scan the `0m` boundary with no unavailable action, removing one
unproductive step. Adjacent regressions are non-empty expansion, keyboard focus
transfer and return, task placement into the empty week, loading/error recovery,
read-only visibility, range recycling, desktop-width touch targets, and mobile
Backlog selection.

The repository's Chromium 1280 px browser baseline was run on August 10, 2026
and confirmed that an empty following-week Backlog currently expands and
focuses its collapse action. The accepted August 7 Sunsama and Todoist evidence
in the preceding section still applies: both justify a separate contextual
reservoir, but neither requires an actionable empty disclosure. This is a
narrow state correction to that exact Uredan pattern, so further external
workflow research would not change the integration choice.

### Options and rejected alternatives

1. **Keep expanding the empty Backlog.** Rejected by the requested behavior and
   because it interrupts day scanning with a full column that has no work.
2. **Hide the empty boundary entirely.** Rejected because the relative week,
   Backlog ownership, and truthful `0m` summary help users read the rail.
3. **Render a disabled disclosure button.** Rejected because it looks like an
   action while native disabled behavior removes its ordinary focus and offers
   no useful outcome.
4. **Render the loaded empty boundary as compact information, then restore the
   existing disclosure when a task arrives.** Chosen because it removes the
   no-op expansion without adding a control, step, modal, or persisted state.

### Recommended integration and before/after steps

When a later week's canonical Backlog has loaded with zero task projections,
render the existing compact relative-week, Backlog, and `0m` content without a
button, disclosure state, hover treatment, or chevron. Moving or creating a
task into that week makes the same boundary use the existing labelled
disclosure. Loading and failed boundaries remain expandable so users can reach
the full status or retry guidance.

Do not automatically close an already expanded Backlog if its last task moves
or disappears. The user may still be working in its composer, and the initiating
task mutation owns focus recovery. Once the user collapses that now-empty
column, it returns to the non-actionable compact boundary and cannot be opened
again until a task arrives. Focus the informational boundary programmatically
after that collapse without adding it to the ordinary tab order.

### State, responsive, accessibility, and data contract

- **Desktop and tablet rail:** the empty boundary keeps the same compact width,
  week label, Backlog label, and `0m`; the day rail order and scroll anchor do
  not change.
- **Mobile and touch:** mobile's fixed Backlog segment remains selectable even
  when empty because it is the accepted selected-week creation surface.
  Desktop-width touch layouts receive the same informational empty boundary and
  existing 44 px disclosure target when tasks exist.
- **Keyboard and focus:** loaded empty boundaries add no unavailable focus stop.
  Non-empty Enter/Space expansion, focus transfer to Collapse, and focus return
  remain unchanged. An open column is not automatically removed when it becomes
  empty; explicitly collapsing it returns programmatic focus to the
  informational boundary.
- **Loading and error:** an unknown or failed task group remains expandable so
  the canonical loading or recovery message is available. Only a successfully
  loaded zero-task group is informational.
- **Disabled and read-only:** task presence, not write entitlement, controls
  disclosure availability. A non-empty read-only Backlog remains inspectable.
- **Reduced motion:** no motion is added; compact/expanded state changes remain
  immediate.
- **Empty, rollback, and destructive behavior:** no task mutation or destructive
  action is added. Optimistic placement can make the boundary actionable, and a
  failed move returns it to the empty informational state through the existing
  rollback.
- **Data and parity:** this is presentation-only. Placement, ordering,
  ownership, browser capabilities, MCP schemas, persistence, and server
  authority do not change.

### Verification plan

- In the 1280 px Planner, assert the loaded following-week `0m` boundary is
  visible but has no Show Backlog action, disclosure state, hover action, or
  expanded region.
- Move an existing task into that week's Backlog, assert the disclosure appears,
  expand it with the keyboard, verify the matching canonical task and collapse
  focus, move the last task away without automatically closing the column, then
  collapse and verify focus returns to the informational boundary without
  restoring an expansion action.
- Retain existing loading/error/read-only, task ordering, Today alignment,
  recycling, pointer panning, mobile Backlog, accessibility, reduced-motion,
  formatting, architecture, MCP, lint, typecheck, build, and focused browser
  coverage.

## Narrow follow-up: remove the special range-start Backlog

Reviewed: 2026-08-17

### User outcome and frequency

Every desktop week exposes one standard compact/expandable Backlog boundary.
When the current day is Monday and that Backlog has work, it is expanded by
default. A non-empty Backlog remains the first visible item on week entry; an
empty week begins at Monday and keeps its `0m` boundary compact to the left.

### Existing journey and regression surface

The supplied authenticated Monday Planner and current repository behavior were
inspected. The range-start Backlog is currently a permanent full column, while
every later week already uses the accepted compact disclosure and in-place
canonical expansion. This creates two behaviors for the same week-owned
concept. The standard flow does not gain a step: Monday's non-empty Backlog is
still open, while other weeks retain their existing optional expansion.

Regression surfaces are initial and explicit week alignment, collapse focus
return, an expanded Backlog becoming empty, loading/error/read-only states,
bounded virtualization, Today and week navigation, Timeline follow, and
mobile's separate fixed Backlog segment. The existing Sunsama and Todoist
evidence above remains exact because this change reuses the already accepted
Uredan boundary rather than introducing a new workflow.

### Options and rejected alternatives

1. Keep the permanent range-start column. Rejected because it preserves the
   special case reported by the user.
2. Collapse the current Monday Backlog too. Rejected because it adds a routine
   planning step when flexible work is already waiting.
3. Reuse the standard boundary for every week, default the current Monday's
   non-empty Backlog open, and align empty weeks at Monday. Chosen because one
   interaction contract covers every week without hiding existing work.

### Recommended integration and before/after steps

Render the range-start week through the same desktop disclosure state as later
weeks. Task presence selects the explicit week-entry anchor: Backlog when
non-empty, Monday when empty. Only `today === weekStart` and a non-empty
canonical group supply the initial expanded state. Once initialized, local
expand/collapse intent is preserved even if tasks move.

Mobile remains unchanged: its fixed Backlog segment always opens the complete
selected-week creation surface, including when empty.

### State, responsive, accessibility, and data contract

- Desktop and tablet reuse the standard compact and expanded widths, labels,
  focus transfer, touch targets, and immediate reduced-motion behavior.
- Loaded empty Backlogs remain informational without a Show action. Loading and
  failed Backlogs keep the existing expandable recovery state.
- Non-empty read-only Backlogs remain inspectable; mutation guards, optimistic
  rollback, ownership, ordering, persistence, browser capabilities, and MCP
  schemas do not change.
- Default expansion never moves focus. Explicit collapse returns focus to the
  compact disclosure or empty informational boundary.

### Verification plan

- Cover Monday/non-Monday and empty/non-empty entry anchors with focused pure
  and desktop browser checks.
- Verify the current Monday's non-empty Backlog exposes Collapse immediately,
  explicit collapse restores the standard disclosure and focus, and moving its
  final task does not close an already open column.
- Retain previous/next week, Return to Today, recycling, Braindump widths,
  loading/error/read-only, accessibility, 375 px mobile Backlog, formatting,
  architecture, MCP, lint, typecheck, build, and Planner interaction coverage.
