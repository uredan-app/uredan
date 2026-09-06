# Continuous planner days UX

Status: accepted implementation brief

Date: 2026-07-31

Decision: [ADR 0016](../adr/0016-continuous-desktop-planner.md)

The Braindump projection rule in the narrow follow-up below is superseded by
[ADR 0019](../adr/0019-exclusive-braindump-placement.md): Planner now renders a
task in exactly one of Braindump, weekly Backlog, or a day.

## User outcome and insertion point

The user can scan and place work across upcoming dates without stopping at a
Sunday boundary. On desktop, Today starts at the left edge of the visible day
rail, dates remain identifiable below relative day names, and a drag shows the
exact insertion space without pretending the move has already completed.

This is a high-frequency change to the primary Planner journey. It replaces
week-at-a-time desktop paging with continuous horizontal day discovery. It
does not add a destination, modal, confirmation, persisted field, server
mutation, or MCP tool. Mobile retains its selected-day path.

## Current journey and evidence

The running alpha and repository implementation were inspected on July 31, 2026. The desktop layout has a left Braindump rail followed by Weekly Backlog
and seven Monday-Sunday columns inside one page-width scroller. Previous and
next buttons replace that week. Task dragging updates rendered groups on every
hover, so the source card appears inside the destination before drop and the
entire target receives a two-pixel ring. Task rows use an unlabelled checkbox,
and desktop day headers omit their month and day.

The authenticated running product was available for visual inspection. Local
code, shared stories, range pagination tests, keyboard drag instructions, and
the date-only application contract were also inspected. No production data or
identity behavior is changed by this work.

## Current-product comparison

- [Sunsama's Kanban guide](https://help.sunsama.com/docs/getting-started/basics/kanban-task-view/)
  uses one column per day, lets people move forward or backward through dates,
  and supports direct reordering within and between day lists. Its
  [calendar integration guide](https://help.sunsama.com/docs/integrations/calendar/)
  describes horizontal scrolling as changing the left-justified day. Uredan
  adopts the continuous, left-anchored day model without adding Sunsama's
  calendar panel or focus mode.
- [Google Calendar's navigation guide](https://support.google.com/calendar/answer/6110849?co=GENIE.Platform%3DDesktop&hl=en)
  keeps an explicit Today recovery action alongside previous and next date
  navigation. Its
  [keyboard guide](https://support.google.com/calendar/answer/6101541?hl=en)
  documents Today and adjacent-date keyboard commands. Uredan keeps its
  existing centered Today control and labelled week jumps as equivalents.
- [Trello's card movement guide](https://support.atlassian.com/trello/docs/moving-cards-or-lists/)
  and [Jira's ranking guide](https://support.atlassian.com/jira-software-cloud/docs/rank-an-issue/)
  treat dragging as relative placement within a destination list. Uredan uses
  a gap at that relative position, then persists only on drop.

## Options considered

### Keep fixed Monday-Sunday weeks

This has the smallest implementation delta but preserves the navigation step
that prompted the request and prevents direct cross-boundary scanning.

### Append every visited day forever

This feels continuous initially but makes DOM size, drag collision work,
network range size, and accessibility traversal grow without a bound.

### Recycle a bounded rolling range

Chosen. A 28-day range gives enough runway for normal desktop scrolling. The
rail adds dates in seven-day increments and recycles a week at the far edge,
preserving scroll position. Existing date-only range reads, weekly Backlog,
seven-day jump controls, and one-day mobile selection remain intact.

## UX impact brief

| Dimension          | Contract                                                                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Responsive         | Continuous multi-column rail is desktop-only. Under 768 px, keep one selected day, the weekly strip, Backlog toggle, swipe gesture, and bottom navigation.                |
| Pointer            | Horizontal page scrolling reveals later dates. Dragging keeps the source under the pointer while the sortable list opens a positional gap.                                |
| Keyboard           | Previous/next buttons jump seven days; Today returns and aligns Today. The existing Space/Enter drag contract and arrow-key position changes remain.                      |
| Touch              | Long-press drag and mobile day swipe remain unchanged. Continuous multi-column scrolling is not introduced into the one-day mobile view.                                  |
| Focus              | Loading or recycling days never moves focus. Today alignment follows an explicit Today action or initial mount. Focus rings remain distinct from the quiet drop boundary. |
| Loading            | Mounted but unloaded dates show the existing per-day loading state. Range requests remain bounded and reuse the existing pagination guard.                                |
| Empty              | Empty day and Backlog guidance remain in their owning column. Appending empty dates does not create a global empty state.                                                 |
| Error              | A failed range preserves current tasks and labels the affected dates. Retry remains navigation or revalidation; no blocking dialog is added.                              |
| Disabled/read-only | Range navigation and scrolling remain available. Task completion, date movement, drag, and creation use the existing server-authoritative disabled contract.              |
| Offline            | The device replica can materialize empty date groups locally. Sync and entitlement behavior do not change.                                                                |
| Reduced motion     | Programmatic alignment is instant and drag/list transitions use existing motion-reduce fallbacks.                                                                         |
| Rollback           | Drag does not mutate application state during hover. A failed dropped reorder removes only its optimistic mutation and restores the authoritative ordering.               |
| Destructive        | Not applicable: no delete, overwrite, billing, or irreversible action is added.                                                                                           |

## Whole-journey verification plan

- Unit-test rolling date generation, range boundaries, Today labels, and
  date-only behavior.
- Storybook-test the month-and-day header, Complete/Reopen labels, disabled
  state, focusability, long titles, and narrow layout.
- Exercise pointer and keyboard drag within and across day columns; verify the
  hover state uses an insertion gap, the target boundary stays quiet, exact
  order persists only on drop, Escape cancels, and a failed save rolls back.
- Verify initial desktop load and the Today control align Today to the left,
  then scroll far enough to extend and recycle the range without a visible
  jump or lost focus.
- Recheck mobile day selection, week-boundary swipe, Backlog, Braindump,
  inspector, Quick Add, read-only, loading, pagination, offline replica, and
  reduced-motion states.
- Run formatting, architecture, MCP parity, lint, typecheck, relevant unit and
  Storybook tests, Storybook build, application build, and planner E2E checks.

## Narrow follow-up: connected sticky mobile planning strip

Reviewed: 2026-08-07

### User outcome and frequency

Mobile users keep the current week and selected-day controls in reach while
scrolling a long day. The planning strip visually continues the persistent app
header instead of floating below an empty gutter. This is encountered on every
mobile Planner visit; success means the two surfaces meet at one divider and
remain pinned as one navigation stack.

### Existing journey and regression surface

The supplied 375 px Planner and repository implementation were inspected. The
app header is already sticky, but the mobile planning strip follows a 12 px
`main` top inset and scrolls away with the task list. The standard journey stays
Planner entry -> choose Backlog or day -> review tasks. This refinement adds no
step, control, focus transition, mutation, preference, or server capability.
Adjacent risks are the dismissible Alpha notice, safe-area top inset, horizontal
weekday scrolling, mobile page scrolling, Plan/Add floating controls, bottom
navigation, Braindump, task details, and desktop planner spacing.

### Current pattern evidence and options

The accepted mobile contract in this document already keeps the planning strip
and app navigation as persistent translucent chrome, so additional competitor
research would not change this narrow spacing and positioning correction.

1. Remove only the gap. Rejected because the day selector still disappears on
   a dense day.
2. Make the whole page header taller. Rejected because it couples unrelated
   controls and complicates the dismissible notice.
3. Keep two adjacent sticky surfaces. Chosen: preserve each surface and its
   semantics, remove the mobile-only top gutter, and pin the strip immediately
   below the existing header and safe area.

### State, responsive, accessibility, and data contract

- **Mobile/touch:** the strip retains horizontal touch scrolling and selected
  state while the document scrolls vertically beneath it. The Alpha notice may
  temporarily separate the surfaces until dismissed.
- **Desktop:** existing 12 px planner-shell spacing and continuous day rail are
  unchanged.
- **Keyboard/focus:** DOM order, tab order, labels, and focus behavior do not
  change. Sticky positioning does not move focus.
- **Reduced motion:** no animation is added.
- **Loading, empty, dense, error, disabled, read-only, and offline:** the strip
  position is independent of task state and stays navigable under the existing
  entitlement and replica rules.
- **Rollback/destructive/data:** not applicable; this is responsive layout only
  and changes no persisted or server-authoritative value.

### Verification plan

- At 375 px, dismiss the Alpha notice and assert zero vertical gap and one
  divider between header and planning strip.
- On a dense mobile day, scroll the document and assert the strip remains
  immediately below the sticky header.
- Recheck horizontal date selection, safe-area layout, Braindump/Planner bottom
  navigation, page overflow, desktop spacing, formatting, lint, typecheck,
  Storybook, build, and focused Chromium/WebKit Planner E2E coverage.

## Narrow follow-up: balanced Today recovery inset

Reviewed: 2026-08-07

### User outcome and frequency

A desktop user opening Planner or activating the centered current-range control
recovers Today with a small amount of breathing room before the day column.
This happens on every Planner entry and whenever the user returns from another
week. Success means Today remains the first visible day without looking flush
against the page edge or the pinned Braindump, while every mounted earlier-day
column and task card remains fully outside the viewport.

### Existing journey and regression surface

The supplied authenticated Planner and current continuous-rail implementation
were inspected. Initial entry and the centered range control already call the
same instant `alignPlannerDate` path. The first follow-up made that path use a
32 px inset in both Braindump states. The supplied late-week Planner view shows
that this exceeds the 12 px gap between day columns, leaving a strip of the
previous day and its cards visible. The standard journey is unchanged: Planner
entry -> scan Today, or another week -> centered range control -> Today.

Adjacent regressions are expanded and collapsed Braindump geometry, previous
and next week navigation, bounded range recycling, Timeline scroll-follow,
pointer panning, keyboard focus, task details scroll preservation, and mobile
selected-day navigation.

### Current pattern evidence

The accepted continuous-day research and ADR above remain exact: programmatic
Today recovery is desktop-only, instant, scroll-only, and keeps Today as the
first visible day. This follow-up refines only the alignment spacing in the
supplied Uredan surface, so another competitor comparison would not change the
existing navigation or interaction decision.

### Options and rejected alternatives

1. Keep the 32 px inset. Rejected because it is wider than the day-column gap
   and exposes the preceding day and task cards.
2. Remove the inset. Rejected because Today again looks flush against the
   scroller edge when Braindump is collapsed.
3. Use the existing 12 px inter-column gutter after either visible rail edge.
   Chosen because it preserves quiet breathing room while placing the previous
   day's trailing edge exactly outside the visible rail.

### Recommended integration and before/after steps

The existing alignment helper uses one 12 px desktop inset after the pinned
Braindump when present, otherwise after the planner scroller edge. Initial
mount, current-range recovery, and existing programmatic date alignment reuse
that helper. No control, step, focus transition, announcement, or persisted
preference is added. Standard-flow step delta: zero.

### State, responsive, accessibility, and data contract

- **Desktop, pointer, keyboard, focus, and reduced motion:** alignment remains
  an immediate `scrollLeft` adjustment. It never moves focus or announces a
  passive scroll. Trackpad, scrollbar, pointer pan, and week controls retain
  their existing behavior.
- **Mobile and touch:** not applicable to the multi-column rail. The selected
  day, centered weekday strip alignment, swipe navigation, and touch scrolling
  are unchanged.
- **Loading, empty, error, disabled, read-only, rollback, and destructive:**
  task state does not affect the alignment. Navigation remains available in
  every entitlement state, there is no mutation or rollback, and no
  destructive action is introduced.
- **Panels and recycling:** expanded/collapsed Braindump and optional Timeline
  keep their existing geometry and date-follow logic. Range recycling still
  preserves the user's live scroll anchor instead of reapplying Today.
- **Data and parity:** no task, preference, browser capability, MCP schema, or
  server-authoritative value changes.

### Verification plan

- End-to-end assert the 12 px Today inset on initial desktop load and again
  after moving away and activating the centered current-range control.
- Use a late-week Today with mounted earlier days and assert the immediately
  preceding column ends at or before the visible rail edge.
- Cover both expanded and collapsed Braindump alignment, while retaining the
  existing mobile Today-in-viewport test.
- Re-run horizontal pan, week navigation, range recycling, Timeline follow,
  task-details scroll preservation, keyboard focus, formatting, architecture,
  MCP parity, lint, typecheck, and the focused desktop Planner suite.

## Narrow follow-up: Braindump-to-planner dragging

### User outcome and frequency

A user can pull an unplanned task from the desktop Braindump directly into a
visible day or weekly Backlog and choose its relative position in one drag.
This is a frequent planning action and uses the existing task handle. Success
means the task gains the dropped execution placement while remaining in
Braindump as the same canonical, unlisted task.

### Existing journey and regression surface

The accepted product model and current UI already offer the same move through
the task date popover, and day-to-day dragging already persists exact planning
order. The rendered drag adapter separates Braindump organization sorting from
planning sorting so strictly that a Braindump source is rejected by day and
Backlog targets. The repair adds no standard-flow step. Adjacent risks are
Braindump-only reordering, day-to-day reordering, duplicate projections,
optimistic rollback, read-only controls, and mobile touch or keyboard input.

The production screenshot supplied on July 31, 2026 confirms that the desktop
Braindump and day columns are simultaneously visible. Repository code, the
existing pointer and keyboard E2E cases, Storybook states, ADR 0013's
independent organization and execution axes, and this brief's accepted
insertion-gap behavior were revalidated for the follow-up.

### Current pattern evidence

The exact interaction is already accepted in
[Sunsama task workflow study](./sunsama-task-workflows.md): tasks move among
Braindump, weekly Backlog, and visible days, while the date picker remains the
non-drag alternative. ADR 0013 requires an unlisted planned task to remain in
both Braindump and its execution placement. Additional competitor research
would not change this narrow parity repair.

### Options and rejected alternatives

1. Keep date-picker moves only. Rejected because it leaves the visible drag
   handle unable to complete the primary Braindump planning action.
2. Treat Braindump as another planning list. Rejected because it would remove
   planned unlisted tasks from their organization home and violate ADR 0013.
3. Let the drag operation adopt the destination's planning dimension when it
   crosses from Braindump. Chosen because it reuses the existing placement
   mutation, relative ordering, rollback, and accessibility contract without
   adding UI.

### State, responsive, accessibility, and data contract

- **Entry and completion:** pointer, touch-hold, or keyboard pickup starts on
  the existing Braindump handle. A day or Backlog drop persists placement and
  exact destination order only on drop.
- **Cancellation and focus:** Escape cancels without mutation. The drag handle
  and live region keep the existing focus and pickup/destination/drop
  announcements.
- **Responsive:** desktop supports the simultaneous Braindump-to-column path.
  Mobile retains its separate Planner and Braindump views, date picker, and
  current touch behavior; no hidden cross-view drag target is introduced.
- **Hover and motion:** the source stays the moving object and the planning
  destination opens only a quiet insertion gap. Reduced-motion behavior is
  unchanged.
- **Loading, disabled, and read-only:** unloaded or incomplete ranges keep the
  existing placement guard. Read-only and pending task handles remain disabled.
- **Error and rollback:** the existing server-authoritative planning reorder
  is reused. A failed drop removes only its optimistic layer, leaves the task
  in Braindump, and reports the existing non-blocking error.
- **Empty and destructive:** an empty day is a valid drop target. No deletion,
  overwrite, permission, billing, or destructive state is added.
- **Data and parity:** `planned_date` or `backlog_week_start` changes; `list_id`,
  due fields, organization order, ownership, entitlement, and the existing
  browser/MCP placement contract do not.

### Verification plan

- Unit-test that planning reorder materialization preserves the Braindump
  projection and organization order for an unlisted task.
- Exercise pointer dragging from Braindump to a visible day and keyboard
  dragging from Braindump into a planning column, including destination
  announcement and persisted placement.
- Re-run Braindump-only, day-to-day, failed reorder, read-only, mobile touch,
  accessibility, layout, and build coverage.

## Narrow follow-up: end-of-list pointer reordering

### User outcome and frequency

A user can drag the first task in a planner list to the end and see a quiet,
unambiguous gap at the final insertion position before dropping. Reordering is
a frequent direct-manipulation action in the primary Planner journey. Success
means the visible target and the persisted exact order both place the task
last, without adding a step, control, dialog, or destination.

### Existing journey and regression surface

The accepted drag contract already keeps the source under the pointer, opens a
positional gap during hover, and persists only on drop. Repository inspection
on August 3, 2026 found three adapter defects: dated planner insertion slots
collapse to a zero-height collision target, rendered lists do not include an
insertion slot after the last task, and same-list downward movement clamps the
requested index before accounting for removal of the source task. Together
these defects hide the intended drop position and turn a first-to-end request
into placement before the last task.

The regression surface is same-list and cross-list pointer ordering,
Braindump ordering, empty destinations, keyboard movement, touch-hold drag,
read-only and pending states, exact server-authoritative reorder payloads, and
optimistic rollback. Loading, permissions, billing, deletion, task fields,
MCP schemas, and navigation are unchanged.

### Current pattern evidence

This is a narrow repair of the exact interaction already accepted in this
brief and the [Sunsama task workflow study](./sunsama-task-workflows.md). The
existing evidence compares relative card placement in Sunsama, Trello, and
Jira and chooses an inline insertion gap with a keyboard Move equivalent.
Additional product research would not change the established pattern.

### Options and rejected alternatives

1. Rely only on collision with task cards. Rejected because it leaves no
   addressable boundary after the final card and gives no visible insertion
   feedback.
2. Render the task inside its tentative destination on every hover. Rejected
   because it visually implies completion before drop and reverses the
   accepted source-under-pointer contract.
3. Keep the source stable, give every insertion boundary a collapsed but
   hittable area, render the trailing boundary, and correct same-list index
   normalization. Chosen because it restores the accepted behavior with no
   data or journey change.

### State, responsive, accessibility, and data contract

- **Entry and completion:** pointer or touch-hold pickup remains on the card
  surface. Hover opens only the targeted gap; drop persists the exact order.
- **Cancellation and focus:** Escape cancels without mutation or focus loss.
  The card-level keyboard Move control and live-region announcements remain
  unchanged and continue to provide the non-pointer path.
- **Responsive and motion:** desktop and the selected mobile list use the same
  insertion boundaries. The gap transition is disabled under reduced motion.
- **Loading, empty, disabled, and read-only:** empty columns remain whole-list
  drop targets. Insertion slots stay disabled whenever placement is blocked,
  loading is incomplete, a save is pending, or the planner is read-only.
- **Error and rollback:** hover does not mutate application state. The existing
  optimistic reorder and failure rollback remain server-authoritative.
- **Destructive and data:** no destructive action or task-field change is
  added. Browser and MCP reorder schemas, ownership, entitlement, and exact
  list payloads remain unchanged.

### Verification plan

- Add a desktop pointer regression that drags the first task to the trailing
  insertion slot, verifies the gap opens before release, and verifies the
  first task persists as the last task.
- Re-run keyboard reorder and failed-reorder rollback coverage, plus pointer
  movement across planner lists and Braindump.
- Recheck focused formatting, lint, typecheck, application tests, architecture,
  MCP parity, the application build, and relevant desktop/mobile E2E coverage.

## Narrow follow-up: card-hover insertion targeting

### User outcome and frequency

A user moving a task can hover directly over another task card and immediately
see the destination list open a full card-height gap before or after that card.
The upper half selects the boundary before the card and the lower half selects
the boundary after it. This is a frequent part of direct reordering, especially
in dense task stacks where the collapsed gaps are harder to target precisely.

### Existing journey and regression surface

The accepted planner interaction already renders an insertion boundary before
every task and after the final task. Repository inspection on August 7, 2026
found that those collapsed boundaries have only six pixels of pointer hit slop.
When the pointer is over the body of a task, the sortable task becomes the
active target, so the corresponding insertion boundary does not expand. The
drop can still reorder, but the visible feedback is delayed until the pointer
reaches a narrow gap or empty list space.

This follow-up affects pointer and touch-hold collision projection, same-list
and cross-list exact ordering, multiline cards, terminal placement, keyboard
movement, read-only and pending states, drag cancellation, and optimistic
rollback. Task content, navigation, loading, permissions, billing, deletion,
MCP schemas, and server mutation contracts are unchanged.

### Current pattern evidence

This is a narrow completion of the exact source-under-pointer and projected-gap
pattern already accepted in this brief, ADR 0016, ADR 0019, and the
[Sunsama task workflow study](./sunsama-task-workflows.md). That evidence
already compares relative card placement in Sunsama, Trello, and Jira. No new
workflow or recurring step is introduced, so additional external research
would not change the established decision.

### Options and rejected alternatives

1. Permanently enlarge every insertion boundary. Rejected because it reduces
   task density and adds visual noise even when no drag is active.
2. Move the task into its tentative list position while hovering. Rejected
   because it visually implies that the drop has completed and conflicts with
   the accepted source-under-pointer contract.
3. Resolve an active task-card target to its nearest insertion boundary using
   the card midpoint, mirror that target into the existing full-height gap, and
   persist the same boundary on drop. Chosen because it adds immediate feedback
   without new controls, layout, data, or mutation behavior.

### State, responsive, accessibility, and data contract

- **Entry and completion:** pointer or touch-hold pickup remains on the task
  card. Above the card midpoint opens the preceding gap; at or below the
  midpoint opens the following gap. Hover never persists a change.
- **Cancellation and focus:** Escape still cancels without mutation or focus
  loss. Keyboard movement keeps the existing sortable projection and live
  region rather than using pointer geometry.
- **Responsive and motion:** desktop and the selected mobile task list share
  the same card geometry. Multiline cards use their measured height, and the
  existing reduced-motion rule disables the gap transition.
- **Loading, empty, disabled, and read-only:** empty-space and terminal targets
  remain available. Card and insertion targets remain disabled whenever the
  planner is read-only, loading is incomplete, or placement is pending.
- **Error and rollback:** the projected gap is presentation-only. Drop keeps
  the existing server-authoritative optimistic mutation and focused rollback.
- **Destructive and data:** no destructive action or task-field change is
  added. Browser and MCP reorder contracts, ownership, entitlement, and exact
  list payloads remain unchanged.

### Verification plan

- Unit-test midpoint resolution for the upper and lower halves of both compact
  and multiline card rectangles.
- Add a desktop pointer regression that hovers each half of a task card,
  verifies only the matching full-height insertion gap opens, and drops into
  the matching exact order.
- Re-run terminal empty-space placement, cross-day pointer movement, keyboard
  reorder, failed-reorder rollback, reduced-motion, mobile, formatting, lint,
  typecheck, architecture, MCP parity, application tests, and the app build.

## Narrow follow-up: stable day-header planned-time edge

### User outcome and frequency

Desktop users can scan each day's planned-time total at one consistent trailing
position whether or not the contextual Plan action is revealed. This is visible
on every Planner visit and changes no interaction step.

### Existing journey and regression surface

The supplied Planner view and shared `DayColumn` were inspected. Plan is already
correctly hidden only by opacity on fine-pointer desktop and revealed by header
hover or keyboard focus, but it currently follows the duration in the flex row.
Its reserved width therefore pushes the always-visible duration inward even
while Plan is visually hidden. The regression surface is desktop header
alignment, hover and focus disclosure, coarse-pointer visibility, long duration
labels, and the separate mobile floating Plan action.

### Current pattern evidence and options

The accepted contextual-Plan pattern in this brief and the product UI guide is
still exact, so additional product research would not change this narrow visual
ordering correction. Removing Plan's reserved width would shift the duration on
reveal; placing Plan after the duration preserves the current offset. Placing
Plan before the duration is chosen because the total can stay anchored while
Plan keeps its existing disclosure, focus, and hit-target behavior.

### State, responsive, accessibility, and data contract

- **Desktop, pointer, keyboard, and focus:** Plan remains in DOM and tab order,
  reveals on hover or `focus-within`, and sits immediately before the duration.
- **Coarse pointer and mobile:** coarse-pointer desktop keeps Plan visible;
  mobile retains the separate floating Plan control and hidden desktop header.
- **Loading, empty, error, disabled, read-only, reduced motion, and long text:**
  the duration keeps the trailing edge for every value, Plan retains its current
  disabled state, and only the existing opacity transition is involved.
- **Data, rollback, and destructive behavior:** not applicable; no task,
  preference, capability, mutation, or server state changes.

### Verification plan

- Storybook asserts Plan precedes the planned-time total in DOM order while
  retaining hidden-at-rest and focus-reveal behavior.
- Desktop E2E asserts Plan is left of the total and the total's horizontal
  position does not move across hover disclosure.
- Recheck coarse-pointer visibility, mobile floating Plan placement, formatting,
  lint, typecheck, accessibility, and the focused Planner tests.

## Narrow follow-up: activity-fading app scrollbars

### User outcome and frequency

Desktop users can move through the Planner with a scrollbar visible when they
need it and absent after input stops, keeping the page-level horizontal rail
and dense-day vertical rails from visually dominating the calm canvas. Scroll
remains a frequent part of the primary Planner journey, but this presentation
change adds no step, control, setting, or persisted preference.

### Existing journey and regression surface

The authenticated Planner capture supplied on August 8, 2026 and the current
desktop implementation, shared styles, theme tests, and scrollbar-gutter
pointer exclusion were inspected. The app intentionally keeps one native
horizontal rail at the viewport's bottom inset and gives dense day columns
their own native vertical overflow. The current thin themed thumb is
persistent even after scrolling stops.

Scrollbar gutters are also explicit gesture owners: Planner drag-pan must not
start from them. The adjacent regression surface is therefore horizontal and
vertical pointer scrolling, wheel and trackpad scrolling, drag-pan exclusion,
bounded rail recycling, light and dark appearance, touch-device overlay
scrollbars, keyboard focus, narrow layouts, and document overflow. Loading,
empty, error, read-only, rollback, destructive, ownership, entitlement, and
task-data behavior do not change.

### Current pattern evidence

The accepted scrollbar, drag-pan, and responsive contracts in this brief,
[Desktop Planner drag-pan UX](./desktop-planner-drag-pan-ux.md), ADR 0016, and
ADR 0020 remain exact. They already establish the native scrollbar as one of
several parallel navigation paths and reserve touch scrolling for the
platform. This is a narrow visual refinement of that same path, so additional
external workflow research would not change the decision.

### Options and rejected alternatives

1. Keep the browser default. Rejected because an always-visible desktop
   scrollbar can be much heavier than the app's semantic borders and varies
   sharply by browser and operating-system preference.
2. Hide the native scrollbar gutter with the thumb. Rejected because layout
   and pointer ownership would shift, and mouse users would lose the direct
   drag surface.
3. Reveal a thin neutral thumb on app pointer movement, native scrolling,
   keyboard scroll input, focus, or direct thumb hover; fade it to transparent
   after activity stops while retaining the transparent native gutter. Chosen
   because it follows the requested idle behavior, keeps direct navigation
   discoverable on pointer approach, and leaves native touch overlay or
   auto-hide behavior alone.

### Recommended integration and before/after steps

Before and after remain identical: enter Planner -> scroll with the native
thumb, wheel, trackpad, empty-board drag, keyboard, or week controls -> stop at
the desired dates. The only presentation delta is visible thumb -> input stops
-> thumb fades away. Activity detection belongs to the authenticated app shell
and styling remains in the existing themed app scope so every app scroller
uses one coherent treatment. It reuses semantic border and muted-foreground
tokens rather than adding an ambient-theme color or a second visual
preference.

### State, responsive, accessibility, and data contract

- **Entry, completion, cancellation, and focus:** native scroll entry and exit
  are unchanged. Scrolling does not move focus; there is no cancellation path
  or focus-return change.
- **Desktop, pointer, and keyboard:** pointer approach and movement reveal every
  scoped thin thumb, scrolling extends visibility, and inactivity fades it
  away. Direct thumb hover and focus keep it visible. Keyboard users retain
  week controls, Today, tab order, and native focused scrolling.
- **Touch and narrow viewports:** coarse/touch pointers keep platform overlay
  and auto-hiding scrollbars; mobile day swipe and vertical scrolling are
  unchanged.
- **Light, dark, and themes:** the thumb uses paired neutral semantic tokens
  that resolve with light or dark mode. Ambient theme gradients never tint the
  scrollbar or convey meaning.
- **Loading, empty, error, disabled, read-only, rollback, and destructive:**
  navigation remains available in every state. No mutation, request, failure,
  rollback, disabled state, or destructive action is introduced.
- **Motion and data:** only thumb visibility fades. Reduced motion switches the
  visibility state immediately while retaining the same inactivity delay. No
  schema, capability, owner-scoped data, MCP, or server contract changes.

### Verification plan

- Assert the desktop Planner scroller is transparent at rest, reveals the
  correct light and dark neutral thumb during activity, and returns to
  transparent after inactivity. Assert reduced motion removes the transition.
- Re-run desktop empty-board drag-pan and scrollbar-gutter ownership, wheel and
  horizontal scrolling, dense day-column overflow, Today recovery, and bounded
  range recycling.
- Confirm coarse-pointer mobile keeps native scrollbar behavior and has no
  document overflow at 375 px; inspect desktop light and dark screenshots.
- Run formatting, architecture, MCP parity, lint, typecheck, application tests,
  focused Planner/theme Playwright coverage, and the app build.

## Narrow follow-up: visibility-driven day rendering

Reviewed: 2026-08-16

### User outcome and frequency

Planner opens with the current week ready instead of building every task card
in the bounded 28-day rail before the user can interact. As a desktop user
scrolls horizontally, the next day or week Backlog mounts just before it
reaches the viewport. A mobile user mounts only the selected day or the
explicitly selected Backlog. This affects every Planner entry and every
horizontal date traversal. Success means off-screen columns retain their exact
rail geometry without retaining their complete interactive card trees.

### Existing journey and regression surface

The current implementation keeps the accepted 28-day data and DOM bound, aligns
the current week's Backlog at the leading desktop edge, and hides non-selected
mobile days with CSS.
It still constructs every `DayColumn`, task card, composer, drag target, and
later-week Backlog in React, including off-screen days and all mobile-hidden
dates. The normal journey remains **open Planner -> scan the week from Backlog
-> scroll to or choose a date when needed**. The
standard-flow step delta is zero.

The regression surface is Today alignment, seven-day recycling, previous and
next week navigation, the current and later-week Backlogs, desktop pointer pan,
trackpad and scrollbar navigation, Timeline scroll-follow, pointer and keyboard
drag, task-card focus and focus return, per-day loading/error/empty/read-only
states, mobile swipe and weekday selection, and offline-replica startup.

The deterministic mock product and focused desktop/mobile continuous-rail test
were re-run before implementation on 2026-08-16. Both reference journeys
passed. The existing Uredan research and ADR already define the exact continuous
rail, Today recovery, selected-day mobile, focus, and recycling patterns; this
change adds no workflow or information hierarchy, so another external product
comparison would not change the insertion point.

### Options and rejected alternatives

1. Keep all 28 interactive trees and rely on CSS `content-visibility`.
   Rejected because it may skip browser layout and paint work but still creates
   every React component, task-card hook, and drag registration.
2. Remove off-screen columns from the rail entirely. Rejected because week
   alignment, scroll width, week jumps, recycling anchors, and direct horizontal
   discovery depend on stable chronological geometry.
3. Keep one size-preserving item for every bounded day or Backlog, and mount its
   interactive contents only inside a viewport plus one-column horizontal
   overscan. Selected mobile content is mounted synchronously. Chosen because it
   preserves the accepted rail while deferring card construction until the
   content is about to be useful.

### Recommended integration and before/after steps

Each bounded day and week-Backlog position keeps its existing width, height,
snap position, chronological key, and date-group marker. An
`IntersectionObserver` rooted in the Planner scroller mounts the interactive
column within one day-column of the viewport and unmounts it after it leaves
that render window. On normal desktop entry the selected Today content remains
an eager target while the Backlog and Monday mount as the leading week columns.
A requested historical week still retains its explicitly selected date rather
than silently returning to Today.

Mobile renders the selected day synchronously and keeps every other day as a
non-rendered, hidden placeholder. Selecting Backlog mounts that one Backlog;
weekday buttons and swipes mount the newly selected day in the same state
transition. During an active pointer or keyboard drag, mounted destinations are
retained so scroll-assisted movement cannot remove a source, focus target, or
drop target. Browsers without `IntersectionObserver` retain the safe existing
behavior by mounting all bounded items.

### State, responsive, accessibility, and data contract

- **Desktop, mobile, pointer, and touch:** visible layout and controls do not
  change. Desktop receives one-column overscan; mobile mounts only its selected
  Planner destination. Scroll, pan, swipe, week controls, Today, and Backlog
  selection retain their existing input ownership.
- **Keyboard and focus:** chronological placeholder order stays stable.
  Focused column content remains mounted until focus leaves, and active drag
  retains its mounted destinations. Week navigation and Today mount the target
  before programmatic alignment. Off-screen placeholders contain no focus stop
  or duplicate accessible day content.
- **Loading, empty, error, disabled, read-only, and offline:** the existing
  column-specific state renders when that column enters the render window.
  Virtualization adds no spinner, global loading phase, retry, entitlement
  rule, or network requirement. The replica and server remain authoritative.
- **Reduced motion:** mounting is immediate and adds no animation or scroll
  transition.
- **Rollback and destructive behavior:** task mutation, optimistic rollback,
  deletion, and recovery semantics are unchanged. No destructive action is
  introduced.
- **Data and parity:** the bounded 28-day date window, range pagination,
  browser/application/MCP capabilities, owner predicates, and persisted
  date-only values do not change. This is presentation-only.

### Verification plan

- Unit-test that the selected item renders immediately, an off-screen item
  stays a placeholder, intersection mounts it, leaving the overscan unmounts
  it, focus prevents premature unmounting, and missing observer support falls
  back safely.
- At 1280 px, assert the current Backlog and Monday have interactive content on
  initial entry while a later off-screen day remains a placeholder; scroll
  forward and assert its day/cards mount. Recheck the 12 px Backlog inset,
  forward recycling, previous/next week, Return to Today, Timeline follow, and
  desktop drag.
- At 375 px, assert only the selected day has a mounted `DayColumn`; selecting
  and swiping mounts the next day and unmounts the prior day, while Backlog and
  bottom navigation remain unchanged.
- Re-run focused Planner accessibility and interaction coverage, format,
  architecture, MCP, lint, typecheck, app tests, application build, and the
  relevant desktop/mobile Playwright matrix.

## Narrow follow-up: week-first desktop entry

Reviewed: 2026-08-16

Superseded on 2026-08-17 by the uniform desktop Backlog behavior recorded in
the follow-up below. The canonical rail order remains Backlog before Monday,
but empty-week alignment and the range-start expansion treatment changed.

### User outcome and frequency

A desktop user enters any week with its planning structure intact: Backlog,
then Monday through Sunday. This affects every Planner entry, both week arrows,
and recovery through **Return to Today**. Success means a late-week Today never
becomes an isolated first column followed by the next week's Backlog and Monday.
Mobile continues to show one selected date and its fixed Backlog segment.

### Existing journey and regression surface

The rail already renders the canonical order Backlog -> Monday -> ... -> Sunday
for every bounded week. The confusing state is caused by aligning the horizontal
viewport to Today on entry and recovery, which hides the active week's Backlog
and earlier weekdays. On Sunday this exposes **Today -> next-week Backlog ->
Tomorrow**, even though the underlying DOM order is correct.

The standard desktop journey changes from **open Planner -> start at Today** to
**open Planner -> start at the week's Backlog -> scan Monday through Sunday**.
This adds no action or modal, but it can place Today off-screen later in the
week. The regression surface is initial layout, both week arrows, current-week
recovery, pinned and collapsed Braindump widths, bounded recycling, Timeline
scroll-follow, virtualization, keyboard and pointer navigation, and mobile date
selection.

The supplied authenticated Planner state and the accepted continuous-rail and
Weekly Backlog research were revalidated on 2026-08-16. They already establish
Backlog as the week boundary immediately before Monday and mobile as a separate
selected-day interaction. The reported product decision resolves which of
those existing anchors should own desktop entry, so another external-product
comparison would not change the integration choice.

### Options and rejected alternatives

1. Keep Today left-aligned and move the next week's Backlog after Monday.
   Rejected because it breaks the canonical week boundary and separates Monday
   from its flexible work.
2. Keep Today left-aligned and hide the Backlog until explicitly opened.
   Rejected because week-level work becomes undiscoverable and the week still
   begins outside the viewport.
3. Align the active week's Backlog before Monday on every explicit desktop week
   entry while retaining Today as the selected date. Chosen because it changes
   only the viewport anchor and preserves task placement, focus, and mobile
   behavior.

### Recommended integration and before/after steps

Use the active week's canonical `backlog:<week-start>` group as the desktop
alignment target on initial load, previous/next week navigation, and **Return
to Today**. Keep the 12 px leading inset and existing scroll mechanics. Both
week arrows still select Monday in the destination week; **Return to Today**
still selects Today. The desktop viewport simply starts at Backlog so Monday
through Sunday follow in one stable sequence.

Do not reorder tasks, duplicate Backlogs, add a destination, move focus, or
persist scroll state. Mobile continues to center the selected date in its strip
and shows Backlog through the existing fixed segment.

### State, responsive, accessibility, and data contract

- **Desktop, mobile, pointer, and touch:** desktop entry and explicit week jumps
  align Backlog; horizontal pan, wheel, scrollbar, and drag behavior stay native.
  Mobile date buttons, swipe, Backlog segment, and Today recovery are unchanged.
- **Keyboard and focus:** the existing week controls keep their names and focus.
  Alignment moves only scroll position; it never focuses Backlog, Monday, or
  Today. Chronological DOM and tab order remain Backlog before Monday.
- **Loading, empty, error, disabled, read-only, and offline:** the canonical
  Backlog column owns its existing loading, empty, retry, entitlement, and
  replica states and remains the anchor in each case.
- **Reduced motion:** alignment remains immediate and introduces no animation.
- **Rollback and destructive behavior:** no mutation or destructive action is
  introduced, so rollback behavior does not change.
- **Data and parity:** no task, placement, schema, owner, application capability,
  browser route, or MCP contract changes. This is presentation-only.

### Verification plan

- At 1280 px with a late-week Today, assert Backlog has the 12 px leading inset,
  Monday follows it, and Today remains later in the same week.
- Assert initial load, next week, previous week, and **Return to Today** use the
  same desktop anchor with Braindump expanded and collapsed.
- At 375 px, retain Monday selection for week arrows and Today selection for
  recovery; Backlog remains a fixed separate segment.
- Re-run Planner unit and browser coverage, formatting, architecture, MCP, lint,
  typecheck, and the app build.

## Narrow follow-up: uniform desktop Backlog behavior

Reviewed: 2026-08-17

### User outcome and frequency

A desktop user sees one predictable Backlog treatment at every week boundary
instead of a permanent full range-start column and compact disclosures for the
other weeks. A Backlog with work remains the first visible week item. On the
current Monday it is already open; on other days it stays compact until the
user expands it. An empty week starts at Monday and does not spend the primary
viewport on an empty planning column.

### Existing journey and regression surface

The supplied authenticated Monday Planner, current code, and focused browser
coverage were inspected on August 17, 2026. The range-start Backlog is currently
the only non-collapsible full column. Later weeks already use the accepted
compact disclosure, focus transfer, empty informational boundary, and canonical
in-place expansion. The standard journey remains enter Planner -> scan the
week -> expand Backlog when needed -> act on a task or composer. Monday removes
the one expansion step for a non-empty current Backlog; other days and mobile
add no step.

Adjacent regressions are initial and explicit week alignment, Today recovery,
previous/next week navigation, desktop virtualization and recycling, Backlog
task creation and movement, collapse focus return, loading and failed ranges,
read-only state, Timeline scroll-follow, mobile's fixed Backlog segment, and
375 px layout.

The accepted Weekly Backlog research already compares Sunsama and Todoist and
selects Uredan's week-local expandable boundary. The current request applies
that exact existing pattern to the remaining special range-start case, so new
external workflow research would not change the insertion point or hierarchy.

### Options and rejected alternatives

1. Keep the permanent range-start column and only change Monday. Rejected
   because it preserves two Backlog behaviors for the same canonical concept.
2. Collapse every Backlog on every entry. Rejected because Monday planning
   routinely begins with the current week's flexible work and would add a
   repeated expansion step.
3. Use the standard disclosure everywhere, default the current Monday's
   non-empty Backlog open, and choose the entry anchor from task presence.
   Selected because it removes the special case while keeping non-empty work
   visible and empty weeks focused on dated planning.

### Recommended integration and before/after steps

Every desktop week renders the same compact Backlog boundary before Monday.
The current Monday's boundary starts expanded only when its canonical group has
at least one task. Explicit expansion and collapse then own that week's local
presentation state; moving the final task out never tears down an open composer
or focus target.

Initial entry, both week arrows, and **Return to Today** align the Backlog when
the destination group is non-empty and align Monday when it is empty. The
compact empty `0m` boundary remains immediately to Monday's left in canonical
rail order and is still reachable by horizontal scrolling. Mobile retains its
fixed selected-week Backlog segment and complete creation surface.

- Monday non-empty before: enter -> full special Backlog -> use it.
- Monday non-empty after: enter -> standard Backlog already expanded -> use it.
  Step delta: 0.
- Other non-empty weeks: enter -> compact Backlog -> optionally expand. Step
  delta: 0.
- Empty weeks: enter -> Monday. The unavailable empty expansion adds no step.

### State, responsive, accessibility, and data contract

- **Desktop and tablet:** compact and expanded widths, week order, 12 px entry
  inset, focus transfer, and horizontal scrolling reuse the accepted standard
  boundary.
- **Mobile and touch:** below 768 px, the fixed Backlog segment remains
  selectable even when empty. Desktop-width touch retains the standard 44 px
  disclosure and collapse targets.
- **Keyboard and focus:** Enter or Space expands a non-empty compact boundary
  and focuses Collapse; collapse returns focus to the disclosure or the
  informational boundary. Default Monday expansion does not move focus.
- **Loading and error:** the existing standard loading and failed disclosures
  remain expandable. Entry alignment uses confirmed task presence; incomplete
  data never claims that a Backlog has work.
- **Empty, disabled, and read-only:** loaded empty boundaries remain compact
  information without an unavailable action. Non-empty read-only Backlogs stay
  inspectable, while existing mutation guards remain authoritative.
- **Reduced motion, rollback, and destructive behavior:** expansion is
  immediate and presentation-only. Task rollback and destructive contracts do
  not change.
- **Data and parity:** no task, placement, schema, ownership, browser
  capability, or MCP contract changes.

### Verification plan

- At 1280 px on Monday with a non-empty Backlog, assert the standard collapse
  control is present, Backlog owns the 12 px leading inset, and collapsing
  restores the compact disclosure and focus.
- On a non-Monday non-empty week, assert Backlog is first but compact. On an
  empty week, assert Monday owns the 12 px leading inset and no Backlog
  expansion action appears.
- Exercise initial entry, next/previous week, **Return to Today**, Braindump
  expanded/collapsed, virtualization, task movement that empties an open
  Backlog, accessibility, loading/error/read-only behavior, and mobile's fixed
  Backlog at 375 px.
- Run formatting, architecture, MCP parity, lint, typecheck, focused tests,
  app build, and the relevant desktop/mobile Planner browser matrix.

## Narrow follow-up: Today recovery without incomplete current-Backlog work

Reviewed: 2026-08-20
Clarified: 2026-08-30

### User outcome and frequency

Activating **Return to Today** makes Today the leading desktop day when the
current Backlog has no incomplete tasks, while preserving Backlog-first recovery
when it contains incomplete work. A Backlog containing only completed tasks is
therefore non-empty for history but empty for navigation. The selected date
remains Today in both cases.

### Existing journey and regression surface

Initial Planner entry and week arrows currently use the accepted Backlog-or-
Monday week overview. Today recovery reuses that same helper, which means an
empty current week aligns Monday even after the user explicitly asked for
Today. The action count remains one. Regressions include confirmed Backlog
loading, compact/expanded boundaries, pinned or collapsed Braindump width,
bounded recycling, Timeline scroll-follow, focus, mobile date selection,
read-only/offline state, and the separate initial/week-arrow contract.

The accepted continuous-rail research already establishes the 12 px alignment
helper, canonical Backlog-before-Monday order, and mobile's separate selected-
date treatment. This refinement chooses between existing targets for one
existing command, so another external-product comparison would not change the
integration.

### Options and rejected alternatives

1. Keep Monday as the empty-week Today-recovery target. Rejected because the
   explicit Today command can leave Today off-screen.
2. Always align Today, even when Backlog has work. Rejected because it would
   hide the accepted current-week work boundary.
3. Change initial entry and week arrows too. Rejected because those commands
   enter a week rather than recover a named day.
4. Give Return to Today a Backlog-or-Today target while preserving ordinary
   Backlog-or-Monday week entry. Selected because it changes only scroll
   recovery and keeps the complete canonical rail.

### Recommended integration and before/after steps

Return to Today continues to set the selected date to saved-local Today and
mobile continues to bring that date into view. On desktop, wait for the current
entry data boundary, then align `backlog:<week-start>` when it has incomplete
tasks or the Today group when it does not. Completed tasks remain reachable
through the existing completed disclosure and do not trigger Backlog
auto-expansion. Keep the same 12 px inset, immediate scroll, focus,
announcements, and bounded range.

### State, responsive, accessibility, and data contract

Loading waits for confirmed replica data before choosing an empty target.
Errors, read-only, offline, expanded Backlog, reduced motion, pointer, touch,
keyboard, and focus behavior do not change. Alignment is presentation-only and
changes no task, placement, schema, ownership, entitlement, application,
browser, or MCP contract.

### Verification plan

- Unit-test ordinary empty-week entry at Monday, incomplete entry at Backlog,
  empty and completed-only current-week Today recovery at Today, and incomplete
  recovery at Backlog.
- In desktop browser coverage, displace the rail before Return to Today and
  assert the 12 px target for both Backlog states with Braindump expanded and
  collapsed. Retain mobile Today selection and week-arrow coverage.
- Run focused Planner/navigation tests, browser accessibility and layout,
  formatting, architecture, MCP, lint, typecheck, tests, and app build.

## Narrow follow-up: current-week visit uses Backlog or Today

Reviewed: 2026-09-06

### User outcome and frequency

Opening `/planner` for the saved-local current week shows incomplete Backlog
work first, or Today when that Backlog has no incomplete tasks. This is the
default Planner entry and happens on every ordinary visit. Success means a
Sunday or other late-week visit with an empty current Backlog starts at Today
rather than Monday, while incomplete Backlog work remains the leading column.

### Existing journey and regression surface

Initial desktop entry currently reuses week-arrow alignment: Backlog when the
current group has incomplete tasks, otherwise Monday. On Sunday 6 September
2026 that empty-week path made Monday 31 August the first visible column.
Return to Today already uses Backlog-or-Today. Week arrows still enter a week
overview, so they keep Backlog-or-Monday. The standard-flow step delta is zero.

Adjacent regressions are restored `?date=` URLs, previous/next week, compact
and expanded Backlog, pinned or collapsed Braindump, dismissed or visible Quick
Links, bounded recycling, Timeline follow, virtualization, mobile selected-day
navigation, and read-only/offline replica startup.

The accepted continuous-rail, uniform Backlog, and Today-recovery briefs remain
exact for inset, canonical order, and incomplete-work priority. The 2026-08-20
brief rejected changing initial entry because week commands enter a week; this
follow-up accepts that distinction for week arrows and applies Backlog-or-Today
only to a current-week visit without a restored date.

### Current pattern evidence

No new workflow is introduced. Sunsama's left-justified day and Google
Calendar's Today recovery already informed the accepted 12 px alignment helper.
Additional external research would not change this target choice.

### Options and rejected alternatives

1. Keep Monday as the empty current-week visit target. Rejected because visiting
   Planner hides Today later in the week.
2. Always start at Today, even with incomplete Backlog work. Rejected because it
   hides the accepted week-boundary work.
3. Change week arrows to Backlog-or-Today as well. Rejected because those
   commands enter another week, where Today is not a meaningful leading column.
4. Use Backlog-or-Today for current-week visits and Return to Today, keep
   Backlog-or-Monday for other weeks, and measure the 12 px inset from the
   visible Braindump rail or, when that rail is collapsed, from the scroller
   edge after Quick Links. Selected because it matches the reported visit
   outcome without adding a control or changing week overview.

### Recommended integration and before/after steps

On desktop, a current-week visit without a restored date waits for the current
entry data boundary, then aligns `backlog:<week-start>` when it has incomplete
tasks or the Today group when it does not. Completed-only Backlogs stay empty
for navigation. The 12 px inset uses the pinned Braindump right edge when that
panel is open, otherwise the Planner scroller's left edge, which already sits
after a visible Quick Links sidebar. Re-apply that same target when Braindump or
Quick Links visibility changes before the owner scrolls. Mobile keeps one
selected day.

- Incomplete current Backlog before/after: enter -> Backlog first. Step delta: 0.
- Empty current Backlog before: enter -> Monday first.
- Empty current Backlog after: enter -> Today first. Step delta: 0.

### State, responsive, accessibility, and data contract

- **Desktop:** alignment remains an immediate `scrollLeft` adjustment with the
  existing 12 px inset relative to the currently visible left chrome.
- **Mobile and touch:** not applicable to the multi-column rail.
- **Keyboard and focus:** alignment still does not move focus.
- **Loading:** wait for confirmed replica data before treating a Backlog as
  empty. Incomplete work may align as soon as it is present.
- **Empty, completed-only, error, disabled, read-only, offline:** empty and
  completed-only current Backlogs use Today; incomplete Backlogs use Backlog;
  navigation remains available.
- **Reduced motion, rollback, destructive, data, and parity:** unchanged and
  presentation-only.

### Verification plan

- Unit-test late-week current visits at Today when empty or completed-only, and
  at Backlog when incomplete. Keep other-week arrows at Monday when empty.
- In desktop browser coverage, visit a Sunday current week with Braindump and
  Quick Links visible, then collapsed/dismissed, and assert the 12 px target.
- Retain restored-date alignment, week-arrow empty Monday, Return to Today,
  mobile Today selection, formatting, architecture, MCP, lint, typecheck, and
  focused Planner tests.
