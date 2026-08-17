# Flat task list and day swipe UX impact

Status: accepted product direction

Reviewed: 2026-07-29

## User outcome and frequency

The single Uredan user should be able to scan the selected day's work with the
task title first, read the daily workload without duplicated date chrome, and
move to an adjacent day with a direct touch gesture. Task scanning and day
navigation are high-frequency planner actions.

The entry point remains the existing planner. Success means:

- the selected day stays clear in the mobile planning-list strip, which also
  shows remaining planned minutes for each dated day;
- the task list is one flat day surface with individually raised task rows;
- the inline composer reads as the first task surface instead of a separate
  form row, with its secondary submit action hidden until a draft exists;
- the title is the first visual and focusable item in a task;
- completion, date, and reorder controls sit together below the title;
- a horizontal swipe beginning on empty day space selects the previous or next
  day, including across a week boundary.

This does not expand the MVP contract. It changes the presentation and adds a
touch shortcut to the existing day-selection journey.

## Existing journey and regression surface

The current journey was traced in `PlannerClient`, `DayColumn`, `TaskCard`,
their Storybook stories, and planner, layout, and accessibility end-to-end
tests. The mock-auth planner was also run at the 375 px mobile reference width
and inspected through the repository's Playwright browser. The optional
`agent-browser` helper was unavailable in this checkout.

Before this change:

1. A mobile user taps a dated day in the planning-list strip to select it.
2. The day column repeats the selected date and shows remaining minutes in a
   bordered header.
3. The quick-add composer appears as a bare one-line form before the raised
   task stack, with a permanently present add control.
4. Each task begins with completion, then title/details, date, and drag.
5. Previous/next week requires one header-arrow tap; there is no day swipe.

The Backlog, weekday buttons, and week arrows remain available, so the standard
flow does not gain a step. The swipe shortcut removes one tap for adjacent-day
navigation. Keyboard users retain the same labelled paths, while the idle
composer removes its unavailable submit action from the focus order.

Adjacent regression surfaces are task opening, completion, date planning,
pointer and keyboard drag, quick-add submission and focus recovery, vertical
mobile scrolling, desktop horizontal week scrolling, Braindump, loading/failure
days, read-only entitlements, long titles, dense days, and inspector focus
return.

## Current pattern evidence

- Uredan's accepted
  [Sunsama task workflow research](./sunsama-task-workflows.md) and Sunsama's
  current
  [planned and actual time guide](https://help.sunsama.com/docs/usage-guides/tasks/planned-and-actual-times/)
  support presenting the sum of incomplete task estimates as the day's
  workload. The total belongs with day selection because it describes the day,
  not an individual task.
- Google Calendar's current mobile guidance uses horizontal swiping to move
  through calendar ranges while retaining explicit date selection and a
  return-to-today control:
  [View your day, week, or month](https://support.google.com/calendar/answer/6110849?co=GENIE.Platform%3DAndroid&hl=en).
  Uredan should likewise treat swiping as a shortcut, not the only navigation
  path.
- Todoist's current mobile guidance scopes swipe actions to the task row:
  [How to change your swipe actions](https://www.todoist.com/help/articles/how-to-change-your-swipe-actions-D5DQOQz6).
  Uredan therefore reserves task-originated gestures for task interaction and
  starts day navigation only from empty space.

These sources were reviewed through official help material because authenticated
competitor application state was not available. They establish workload
placement, redundant navigation, and gesture-conflict boundaries; Uredan retains
its own light visual language and day-first model.

The accepted [Sunsama task workflow study](./sunsama-task-workflows.md) already
establishes contextual inline capture and progressive disclosure as Uredan's
chosen pattern. Treating that composer as the first task surface is a narrow
visual and focus-order correction, not a new workflow, so additional external
research would not change the decision.

## Options and rejected alternatives

### 1. Swipe anywhere in the day

Rejected. It conflicts with task selection, date controls, quick add, long-press
drag, and vertical scrolling.

### 2. Swipe only on the weekday strip

Rejected as the primary gesture target. The strip already scrolls horizontally,
so a second horizontal meaning there is ambiguous and the target is narrow.

### 3. Swipe from empty task-list space with explicit controls retained

Chosen. It adds direct manipulation without relocating or hiding any control.
A clear horizontal threshold prevents taps and vertical scrolling from
navigating. Crossing the first or last visible day moves one day into the
adjacent week rather than adding a separate week-swipe mode.

### 4. Remove every desktop day label

Rejected. The mobile strip provides a single selected-day context, but desktop
shows several columns simultaneously. Desktop keeps a compact label while the
duplicated mobile header is removed.

### 5. Keep bordered day columns and add stronger task shadows

Rejected. Competing containers preserve the current visual nesting. The chosen
hierarchy makes the day flat and each task the actionable raised surface.

### 6. Keep quick add as a separate one-line form

Rejected. The different elevation, spacing, and always-present submit control
interrupt the task stack even though capture belongs to that same list.

### 7. Make quick add the first task surface with progressive actions

Chosen. The title field occupies the primary task row. The secondary row keeps
the same height as an existing task but does not expose a submit control to
pointer, keyboard, or assistive technology until a draft exists. A real task's
completion, date, and reorder controls are not imitated before creation.

## Recommended integration and before/after steps

Mobile before: tap day -> read repeated date and total -> scan task beginning
with checkbox.

Mobile after: tap day or swipe empty space -> read date and total once in the
planning-list strip -> encounter inline capture as the first task surface ->
scan title-first tasks -> use completion/date/reorder in the second row.

Desktop before: identify bordered day header -> scan checkbox-first cards.

Desktop after: identify the compact column label on a flat day -> scan
title-first raised task rows, beginning with the matching inline composer.

Entry, completion, and cancellation behavior:

- a swipe begins on one-finger touch only when the target is not a task or
  interactive control;
- at least 56 px of horizontal travel, with horizontal travel greater than
  vertical travel, commits the navigation;
- a shorter, vertical, multi-touch, cancelled, or interactive-origin gesture
  does nothing;
- navigation closes no inspector and changes no task data;
- the Backlog and weekday buttons plus week arrows remain the explicit recovery
  and keyboard paths;
- the gesture moves no focus because touch navigation does not create a new
  focus target.
- the idle composer exposes only its title field; typing any draft reveals the
  secondary submit control without moving the following tasks;
- Enter creates and keeps capture focused, Command/Ctrl + Enter creates and
  opens details, and Escape clears, collapses, and blurs exactly as before;
- pointer or keyboard activation of the revealed submit control restores focus
  to the title after a successful ordinary create. It never steals focus from
  task details or from a control the user moved to while a save was pending.

## State, responsive, accessibility, and data contract

- Desktop and tablet: bordered day containers become flat; desktop date labels
  remain. Existing horizontal column scrolling and week arrows are unchanged.
- Under 768 px: the day header is omitted, remaining planned minutes appear in
  every dated option after the weekly Backlog, and empty-space swiping selects
  one adjacent date.
- Touch: task cards, quick-add controls, planning controls, drag handles,
  popovers, and dialogs never start day navigation. Vertical scrolling remains
  available with `touch-action: pan-y`.
- Keyboard: DOM and focus order become composer title, its submit control only
  while a draft exists, then task title/details, completion, date, and reorder.
  Week arrows and weekday buttons remain labelled and operable.
- Reduced motion: no swipe animation is introduced.
- Loading and error: totals derive from currently authoritative visible task
  groups. An unloaded day remains disabled for mutation and keeps the existing
  loading/error message. A failed create retains its draft, visible submit
  action, and inline error; pending capture remains visible and read-only.
- Empty: the composer remains the first task surface, the empty-state copy
  remains visible, and its non-interactive area may start a day swipe.
- Disabled and read-only: day navigation remains available; task mutations
  remain disabled with their existing semantics. A read-only composer exposes
  only its disabled title field and no hidden focus target.
- Rollback and destructive behavior: not applicable because the gesture changes
  client navigation only. Failed task creation keeps the existing draft and
  inline recovery, while all other optimistic rollback and destructive
  confirmation behavior remains unchanged.
- Ownership and server authority: unchanged. Planned-time totals are derived
  from owner-scoped tasks already loaded for the visible week.

## Verification plan

- Storybook: verify flat populated, empty, read-only, narrow, long-title,
  completed, selected, and title-first task states; verify the composer's idle,
  draft, pointer-submit focus, pending, error, Escape, and read-only states; add
  touch interaction coverage for qualifying and rejected swipes.
- Unit/component: preserve remaining-minute calculation and metadata behavior.
- End to end at 375 px: verify totals in the weekday strip; one-day left/right
  navigation; Sunday-to-Monday and Monday-to-Sunday week boundaries; ignored
  swipes on tasks and quick add; composer action reveal/collapse and focus
  continuity; vertical gesture cancellation; task opening, completion,
  planning, and drag controls.
- End to end at 1280 px: verify compact date labels remain and horizontal week
  columns remain usable, with the composer aligned to the same raised-card
  rhythm as following tasks.
- Whole journey: rerun planner, layout, accessibility, reduced-motion,
  read-only, long-title, dense-day, and rollback coverage; inspect mobile and
  desktop screenshots for hierarchy and overflow.

## Desktop planner density and layout UX impact

Reviewed: 2026-07-31

### User outcome and frequency

The single Uredan user should see capture and planning in the order they use
them: Braindump first on the left, then the visible week's planning columns.
High-frequency scanning and capture should use less vertical space, the week
control should remain visually stable at the center of the desktop viewport,
and Planner and Tasks should keep the same icon-plus-label recognition used on
mobile. Success means the desktop planner is denser and easier to scan without
adding a step, destination, command, or task mutation.

### Existing journey and regression surface

The current authenticated production planner was inspected from the user-
provided Microsoft Edge capture, then traced in `PlannerClient`, `DayColumn`,
`BraindumpPanel`, `TaskComposer`, `TaskCard`, their Storybook stories, and the
planner layout and screenshot end-to-end coverage. Before this refinement,
Braindump is the second desktop grid column, the week columns own a nested
horizontal scroller, the week selector is offset by unequal header content,
desktop Planner and Tasks links omit their mobile icons, the idle composer
reserves an empty 44 px action row, and its shared `Input` retains a visible
input boundary.

The standard journey remains: open Planner -> capture or select work -> plan,
complete, inspect, or reorder it. The standard flow gains no step and no focus
transition. Adjacent regression surfaces are the mobile one-day and Braindump
views, desktop task inspector replacement, sticky rail height, page and nested
overflow, keyboard focus visibility, read-only composers, failed and pending
capture, long titles, completed disclosures, drag controls, and Tasks header
navigation.

### Current pattern evidence

This is a narrow extension of the accepted flat planner pattern in this
document and the current product UI guide. Those decisions already require a
flat day surface, a first-surface inline composer, explicit desktop horizontal
week scrolling, a pinned Braindump rail, icon-led mobile navigation, and no
page-level overflow on mobile. The live capture confirms the requested issues
are spacing and ownership defects inside that exact pattern, not a new
workflow. Additional competitor research would not alter the integration
choice.

### Options and rejected alternatives

1. **Keep Braindump on the right and only reduce spacing.** Rejected because it
   does not establish capture-before-planning order or satisfy the explicit
   product direction.
2. **Move Braindump left but retain the week-only nested scrollbar.** Rejected
   because the scrollbar remains confined to the smaller region beside the
   rail and keeps horizontal navigation visually prominent.
3. **Make the document itself overflow horizontally.** Rejected because the
   sticky app header and contextual notices would move outside their own
   viewport boundary, and it would weaken the established mobile containment
   contract.
4. **Use one full-width planner scroller with Braindump first and the week
   columns second.** Chosen. The scroller spans the complete planner content
   width, while the document and every mobile viewport remain contained.
5. **Remove input focus indication with the visible border.** Rejected. The
   input border is removed, but the shared 2 px focus treatment moves to the
   complete composer surface.

### Recommended integration and before/after steps

- Desktop before: scan week columns -> use a confined week scrollbar -> reach
  Braindump on the right.
- Desktop after: start with Braindump on the left -> scan the week's columns ->
  use one full-width planner scrollbar when more columns are needed.
- Header before: infer Planner and Tasks from labels and follow an offset week
  control. Header after: use the same Lucide icon-plus-label cues as mobile and
  keep the week controls centered in the viewport.
- Capture before: focus a visibly outlined input inside a card that reserves an
  empty second row. Capture after: focus the compact borderless title field,
  with focus visible around the card; the action row appears only with a draft,
  pending save, or error.
- Entry, completion, cancellation, inspector dismissal, drag, and focus return
  behavior do not change.

### State, responsive, accessibility, and data contract

- **Desktop and tablet:** at 768 px and wider, Braindump or the task inspector
  occupies the first 320 px grid column. The week columns remain in logical
  Monday-through-Sunday order after Backlog and use the outer planner scroller.
- **Mobile and touch:** below 768 px, the existing one-day and toggleable
  Braindump views, swipe navigation, bottom navigation, and document overflow
  containment are unchanged.
- **Keyboard and focus:** navigation links keep visible text and gain
  decorative icons. The composer input retains its accessible label and moves
  the shared focus ring to the outer surface. DOM order follows the visual left
  rail then weekly planner order on desktop.
- **Loading, empty, disabled, and read-only:** the same panels and messages
  remain in place. An idle or read-only composer reserves no action row; pending
  and failed drafts continue to expose the submit control and inline status.
- **Error, rollback, and destructive behavior:** unchanged because this work
  changes presentation only. Existing optimistic rollback, Undo, and Trash
  confirmation paths remain authoritative.
- **Reduced motion:** no motion is added. Header and layout changes are static.
- **Data and MCP:** no task schema, owner scope, capability, transport, or
  server-authority behavior changes; MCP parity is unaffected.

### Verification plan

- Storybook: rerun TaskComposer, TaskCard, DayColumn, and BraindumpPanel stories,
  including idle, draft, pending, error, read-only, narrow, selected, completed,
  and long-title states; verify the outer focus ring and compact dimensions.
- End to end at 768, 1280, and 1440 px: assert the rail precedes the weekly
  planner, the outer planner surface owns horizontal overflow, the nested week
  region does not, the week control is viewport-centered, and desktop Planner
  and Tasks links contain icons.
- End to end at 375 px: retain document containment, one-day navigation,
  Braindump switching, composer interaction, and fixed bottom navigation.
- Whole journey: update and inspect planner and task-details screenshots; rerun
  keyboard, accessibility, read-only, failed capture, task inspection, drag,
  date planning, and completed-task coverage.

## Narrow follow-up: quiet empty planner days

Reviewed: 2026-08-01

### User outcome and frequency

The single Uredan user should see an empty dated day as available planning
space, without a decorative icon and repeated instructions below the already
visible inline composer. Empty days are encountered frequently while scanning
or moving across the Planner. Success means the date context and **Add**
composer remain, while the `A clear day` block is absent.

### Existing journey and regression surface

The current journey was revalidated in `DayColumn`, its Storybook stories, and
the mobile/desktop layout end-to-end coverage. Before this follow-up, an empty
dated column renders its header or mobile day context, the inline composer, and
a vertically centered icon, `A clear day` heading, and instructional sentence.
The standard flow is unchanged: select or scroll to a day, then add or drop a
task. Removing the passive block changes no focus transition or task command.

Adjacent regression surfaces are empty-space mobile swiping, empty-column
drag/drop, Weekly Backlog guidance, read-only capture, loading and error
messages, accessibility, and responsive overflow.

### Current pattern evidence

This is a narrow refinement of the accepted flat-day pattern in this document
and the current product UI guide. The inline composer already supplies the one
contextual action for an empty dated day, so the centered empty-state block
duplicates guidance and competes with the intended open day surface. The
existing external research remains applicable; additional product research
would not change this presentation-only decision.

### Options and rejected alternatives

1. **Keep the icon and only remove the headline.** Rejected because the
   decorative block still occupies the quiet planning space.
2. **Keep one instructional sentence below the composer.** Rejected because
   **Add** already communicates the next action at the point of use.
3. **Remove the entire dated-day empty state while retaining the column.**
   Chosen. It removes visual repetition without changing capture, swipe, or
   drop behavior.
4. **Remove Weekly Backlog guidance too.** Rejected because Backlog is not a
   dated day and its flexible-work purpose benefits from distinct context.

### Recommended integration and before/after steps

- Before: open an empty day -> see date context -> see **Add** -> encounter a
  centered icon, headline, and repeated instruction.
- After: open an empty day -> see date context -> see **Add** -> use the open
  day surface for scanning, swiping, or dropping.
- Entry, completion, cancellation, loading, retry, drag, and focus-return
  behavior gain no step and do not change.

### State, responsive, accessibility, and data contract

- Desktop, tablet, and mobile remove the passive dated-day empty block. The
  existing responsive date context and composer remain unchanged.
- Pointer, touch, and keyboard drop targeting still use the day column. Mobile
  horizontal navigation can still begin on its non-interactive empty space.
- Loading and error messages remain in place because they describe actionable
  state rather than an ordinary empty day. Read-only composers retain their
  existing disabled semantics.
- Weekly Backlog keeps its specific empty guidance. Dense, completed, pending,
  failed, and populated columns are unchanged.
- No motion, focus target, mutation, ownership, schema, capability, or MCP
  behavior changes. Rollback and destructive states do not apply.

### Verification plan

- Storybook: assert an empty dated `DayColumn` omits empty-state copy while
  Weekly Backlog retains its contextual message; retain swipe interaction
  coverage over the open area.
- End to end: update the empty-day layout assertion and inspect mobile and
  desktop reference screenshots for quiet spacing and overflow.
- Whole journey: run shared UI tests, Storybook interaction/accessibility
  tests, and focused Planner layout coverage.

## Narrow follow-up: persistent mobile Backlog and selected-day alignment

Reviewed: 2026-08-02

### User outcome and frequency

A mobile user should open Planner with the current selected day visible and
should be able to open the visible week's Backlog without first scrolling back
through the weekday list. Day selection and Backlog access are high-frequency
planning actions. The standard journey remains open Planner, choose a date or
Backlog, then scan or capture work; it gains no step or destination.

### Existing journey and regression surface

The user-provided production capture and the current `PlannerClient` mobile
layout were inspected. Backlog and Monday-Sunday currently share one horizontal
scroller. When the current day is late in the week, bringing it into view
pushes Backlog off-screen; when the rail starts at Backlog, the current day can
begin outside the viewport. The existing selected-day state, week arrows,
Today action, empty-space swipe, date buttons, and week-scoped Backlog data are
otherwise correct.

Adjacent regression surfaces are week-boundary swipes, week arrows, the Today
action, selected and Backlog `aria-current` states, keyboard focus, touch
scrolling, remaining-minute labels, Braindump switching, narrow overflow,
loading and error days, offline state, and read-only navigation.

### Current pattern evidence

The exact selected-day and redundant-navigation pattern is already accepted in
this document and in [Continuous planner days UX](./continuous-planner-days-ux.md):
mobile keeps one selected day, explicit weekday and Backlog controls, a swipe
shortcut, and instant Today alignment that does not move focus. The supplied
capture confirms an integration defect inside that pattern rather than a new
workflow, so additional competitor research would not change the decision.

### Options and rejected alternatives

1. **Keep one scroller and always align Today.** Rejected because Today becomes
   visible at the cost of hiding Backlog, preserving half of the defect.
2. **Add Backlog to bottom navigation.** Rejected because Backlog is scoped to
   the visible week and is not a top-level authenticated destination.
3. **Stack Backlog on a separate full-width row.** Rejected because it consumes
   scarce vertical space and overstates a secondary planning list.
4. **Fix Backlog beside an independently scrollable weekday rail.** Chosen. It
   retains one compact row, keeps Backlog one tap away, and lets selected-day
   alignment operate only on dates.

### State, responsive, accessibility, and data contract

- **Responsive and touch:** below 768 px, Backlog occupies a fixed segment and
  only Monday-Sunday scroll horizontally. The selected date is aligned on
  initial Planner entry and after tap, swipe, week navigation, or Today return.
  Desktop layout and empty-space day swiping are unchanged.
- **Keyboard and focus:** buttons keep their existing accessible names and
  `aria-current` values. Programmatic alignment is instant and scroll-only; it
  never moves focus. Keyboard users can reach Backlog before the weekday rail
  in DOM order.
- **Loading, empty, error, disabled, read-only, and offline:** navigation
  remains enabled and uses the existing per-list state. The change neither
  adds nor suppresses content, retry, mutation, or entitlement behavior.
- **Reduced motion:** alignment is immediate, with no animated transition.
- **Rollback and destructive behavior:** not applicable; selecting or scrolling
  a planning list changes no task, schema, ownership, or persisted data.
- **Data and parity:** Weekly Backlog remains keyed by `backlog_week_start` and
  date selection remains client presentation. Browser and MCP task capability
  contracts are unchanged.

### Verification plan

- End to end at 375 px: assert Today is inside the weekday viewport on entry,
  selected dates realign after navigation, Backlog remains in the viewport
  while weekdays scroll, and their active states remain distinct.
- Re-run adjacent-day and week-boundary swipe, week arrows, Today return,
  Braindump switching, bottom navigation, narrow overflow, offline, read-only,
  accessibility, and mobile screenshot coverage.
- Run formatting, architecture, MCP parity, lint, typecheck, focused Planner
  tests, and the authenticated app build.

## Narrow follow-up: remove empty mobile document scrolling

Reviewed: 2026-08-03

### User outcome and frequency

A mobile user should be able to scan a sparse selected day or Braindump without
the page moving into blank space. This applies on every mobile Planner visit.
Success means the document fits the 375 x 812 reference viewport when the
visible content fits, while dense days still scroll far enough to reach every
task. No control, route, destination, modal, or standard-flow step is added.

### Existing journey and regression surface

The supplied mobile capture, `PlannerClient`, `DayColumn`, the mobile layout
tests, and the running mock-auth Planner at 375 x 812 were inspected. With the
alpha notice dismissed, the 812 px viewport produced an 874 px document and 62
px of blank scroll. With the notice visible, the document grew to 931 px and
119 px of blank scroll. The mobile day wrapper and column each reserve
`calc(100dvh - 12rem)` before the actual header, alpha notice, planning strip,
content gaps, and 84 px bottom-navigation clearance are added around them.

The adjacent regression surface is sparse and dense selected days, Weekly
Backlog, Braindump, the optional alpha and sync notices, fixed bottom
navigation, the floating add action, safe-area insets, empty-space swiping,
keyboard focus, tablet and desktop planner geometry, loading, error, offline,
and read-only states.

### Current pattern evidence

The exact mobile pattern is already accepted in this document: one selected
flat day, a fixed mobile navigation surface, an open empty area for swipe and
drop, and ordinary document scrolling when content is dense. ADR 0020 reserves
definite viewport-height flex geometry and internal column scrolling for the
desktop planner only. The rendered measurements confirm a responsive sizing
defect inside that accepted pattern, not a new workflow, so additional product
research would not change the decision.

### Options and rejected alternatives

1. Hide document overflow on mobile. Rejected because dense days, loading and
   error recovery, browser zoom, and software-keyboard states must remain
   reachable.
2. Replace the fixed subtraction with a larger hard-coded offset. Rejected
   because alpha, sync, entitlement, and safe-area content vary in height.
3. Make the entire mobile shell a fixed-height internal scroller. Rejected as
   a broader scroll-ownership change that could disrupt browser position,
   touch swiping, focus recovery, and software-keyboard behavior.
4. Remove the duplicate mobile viewport minimums and retain the existing
   `DayColumn` minimum plus the shell's `min-height: 100dvh`. Chosen because it
   removes only the false height claim, keeps a usable open day surface, and
   lets real content determine when the document scrolls.

### Recommended integration and before/after steps

Before: open Planner, scan or edit the selected day, then the document can move
into blank space even when every visible task fits. After: the same zero-step
journey remains, but a sparse day stops at the viewport edge and a dense day
continues to use normal document scrolling. Entry, completion, cancellation,
and focus-return behavior are unchanged because no interaction is added.

### State, responsive, accessibility, and data contract

- Below 768 px, sparse selected-day, Weekly Backlog, and Braindump surfaces use
  their intrinsic content and existing 30rem column minimum. The outer shell
  still fills at least `100dvh`; content taller than the viewport still grows
  and scrolls. Tablet and desktop height ownership remain unchanged.
- Touch swiping, pointer and keyboard drop targets, focus order, visible focus,
  fixed bottom navigation, and the floating add action keep their current
  geometry and behavior. No motion changes, including reduced motion.
- Loading, error, disabled, read-only, offline, alpha, entitlement, and sync
  notices remain in normal flow. Their real height can create scrolling when
  necessary; they no longer compound a viewport-derived false minimum.
- Empty state keeps the existing open day surface. Rollback and destructive
  behavior do not apply because no task or preference mutation changes.
- Brand, shared UI primitives, Storybook exports, ownership, schema, billing,
  browser capability contracts, and MCP parity are unchanged.

### Verification plan

- Add a focused 375 x 812 Playwright assertion that the document has no
  vertical overflow for sparse Planner and Braindump views, with the alpha
  notice both visible and dismissed.
- Confirm a deliberately dense mobile day remains document-scrollable and its
  final task can be reached. Retain horizontal overflow, selected-date,
  bottom-navigation, swipe, safe-area, read-only, offline, and error coverage.
- Re-run the focused mobile layout tests in Chromium and WebKit, desktop layout
  coverage, formatting, architecture, MCP parity, lint, typecheck, app tests,
  and the authenticated app build.

## Narrow follow-up: mark-only authenticated header

Reviewed: 2026-08-03

### User outcome and frequency

A signed-in user should see a quieter main navigation header without the
redundant visible `uredan` wordmark. This affects every Planner and Tasks visit.
Success means the circular identity mark remains, while the separate wordmark
is absent from both authenticated headers. No route, destination, control,
modal, or standard-flow step is added or removed.

### Existing journey and regression surface

`PlannerClient`, `TasksClient`, the shared `Logo`, desktop navigation tests,
and the accepted app-header guidance were inspected. Both authenticated
headers render the mark followed by a separate wordmark at `sm` and wider;
the wordmark is already hidden on compact mobile layouts. The mark keeps the
accessible image name `Uredan`. The adjacent regression surface is the
Planner and Tasks header layout, Alpha status and notice focus return, primary
navigation, centered week controls, Account, Quick Add, desktop spacing, and
mobile containment.

### Current pattern evidence

The brand guide already prefers the mark alone for app navigation, and this
document's accepted header pattern keeps navigation icon-labelled and
visually light. This is a narrow simplification of that exact pattern rather
than a new workflow, so additional external product research would not change
the decision.

### Options and rejected alternatives

1. Keep the mark and visible wordmark. Rejected because the wordmark is the
   redundant header content identified for removal.
2. Remove the complete identity. Rejected because the mark anchors the app
   shell, carries the accessible product name, and remains the Alpha notice's
   focus-return target.
3. Keep the mark and remove only the separate wordmark. Chosen because it
   follows the accepted app-navigation brand variant without changing any
   destination or interaction.

### Recommended integration and before/after steps

Before and after, entering Planner or Tasks presents the same primary
navigation and account actions with zero additional steps. After the change,
the header begins with the mark and Alpha flag rather than mark, wordmark, and
Alpha flag. Entry, activation, cancellation, navigation, and focus-return
behavior stay unchanged.

### State, responsive, accessibility, and data contract

- Desktop and tablet remove the visible wordmark from Planner and Tasks;
  compact mobile layouts are visually unchanged because it was already hidden.
- The mark retains its `Uredan` accessible image name. Keyboard order, visible
  focus, touch targets, Account, Quick Add, and Alpha notice focus return do not
  change.
- Loading, empty, error, disabled, read-only, offline, rollback, destructive,
  and reduced-motion behavior are unaffected because no state or interaction
  changes.
- Shared UI exports, ownership, task data, server authority, billing,
  capability contracts, and MCP parity are unchanged.

### Verification plan

- Add focused desktop Playwright assertions that Planner and Tasks headers
  retain the named mark and omit the separate visible wordmark.
- Re-run desktop header/navigation coverage and the mobile navigation
  regression, plus formatting, architecture, MCP parity, lint, typecheck,
  relevant app tests, and the authenticated app build.

## Narrow follow-up: Planner workload and task-card reading order

Reviewed: 2026-08-06

### User outcome and frequency

The single Uredan user should see each loaded day's remaining planned workload
while scanning the desktop Planner, read complete task titles without opening
details, and find an assigned estimate beside the title it qualifies. The
completion action should remain a single action-row control even when other
properties wrap. These are high-frequency scan and completion behaviors.
Success means the existing Planner journey gains no step, dialog, destination,
or mutation while restoring the accepted workload cue and legible card
hierarchy.

### Existing journey and regression surface

The user-provided authenticated production capture was inspected and traced
through `PlannerClient`, shared `DayColumn` and `TaskCard`, Storybook stories,
component tests, and Planner end-to-end coverage. Desktop day headers currently
show only the relative day and date. `DayColumn` still owns the canonical
incomplete-minute calculation, and the mobile planning strip still exposes the
same total, but the desktop header rendering was removed when day columns were
flattened. Task titles use single-line truncation, while assigned duration sits
among wrapping action controls. The completion control is centered against the
entire wrapping action area instead of belonging to its first row.

The unchanged standard journey is open Planner -> scan workload and tasks ->
inspect, edit, complete, plan, or reorder a task. The step and focus-transition
delta is zero. Adjacent regression surfaces are Backlog, loaded and unloaded
days, empty and completed groups, long titles and notes, assigned and unassigned
duration, read-only cards, narrow Planner/Braindump/Tasks projections, keyboard
focus order, touch targets, drag handles, multi-select, and context menus.

### Current pattern evidence

This document's accepted Uredan translation already states that each day
header sums remaining planned minutes, task cards are title-first, and mobile
shows the total once in its planning strip. The product UI guide also requires
compact hours-and-minutes formatting and shared raised task rows. The supplied
production view confirms defects inside that exact accepted pattern, not a new
workflow. Additional competitor research would not change the least-disruptive
integration.

### Options and rejected alternatives

1. Keep workload visible only in the mobile strip. Rejected because it removes
   an accepted desktop planning cue where the user compares adjacent days.
2. Add a new workload bar or summary panel. Rejected because it duplicates the
   day header, adds visual weight, and creates a new scanning surface.
3. Truncate or clamp titles to preserve fixed-height cards. Rejected because it
   hides primary task content and forces routine detail opening.
4. Restore the compact total in the existing desktop header, let the shared
   title grow naturally, place assigned duration beside it, and align completion
   to the first action row. Chosen because it restores information hierarchy
   without adding a control or step.

### Recommended integration and before/after steps

- Desktop before: read day/date -> infer workload from individual cards.
  Desktop after: read day/date and the right-aligned remaining total -> scan
  complete task titles and their adjacent assigned estimates.
- Card before: scan a clipped title -> search wrapping metadata for duration ->
  use a completion control centered across that metadata. Card after: scan the
  full title and top-right duration -> use completion in the first action row.
- Unassigned duration remains available in the existing action controls; once
  assigned, the same anchored control moves beside the title. Opening details,
  saving duration, completion, planning, selection, context menus, drag, and
  focus return keep their current interaction semantics.

### State, responsive, accessibility, and data contract

- Desktop and tablet: loaded Backlog/day headers show remaining incomplete
  planned time, including `0m`; loading or failed groups show an unavailable
  value. Assigned duration stays at the top-right while the title wraps without
  a line limit. Completion aligns to the first action row when properties wrap.
- Below 768 px: the desktop day header remains omitted and totals stay only in
  the existing planning strip. The shared task-card hierarchy applies without
  creating horizontal overflow; long titles grow the card vertically.
- Keyboard and touch: the assigned duration control follows the title/details
  control in visual and DOM order. Completion remains one accessible target in
  the following action row. Focus rings, labels, minimum touch targets, drag,
  swipe exclusion, selection, and context-menu behavior remain intact.
- Empty, completed, disabled, and read-only: empty loaded groups show `0m`;
  completed task estimates do not count. Read-only cards render the assigned
  estimate without making it editable. Existing completed disclosure and
  disabled mutation semantics remain unchanged.
- Loading and error: unavailable groups never claim `0m`; existing loading and
  error messages remain. Rollback and destructive behavior are unchanged
  because this work adds no mutation.
- Reduced motion, branding, ownership, schema, browser capabilities, server
  authority, and MCP parity are unchanged.

### Verification plan

- Component and Storybook: assert incomplete-only totals with compact duration
  formatting, loaded-empty and unavailable states, full long-title wrapping,
  assigned duration placement, unassigned duration action placement, and
  one-row completion alignment with wrapped actions.
- End to end at 1280 px: verify right-aligned day totals update after duration
  and completion changes; inspect a dense card with a long title and multiple
  action rows for layout and overflow.
- End to end at 375 px: retain one total in the planning strip, verify the long
  title and assigned duration fit without horizontal overflow, and rerun
  completion, details, planning, drag, selection, and context-menu coverage.
- Run formatting, architecture, MCP parity, lint, typecheck, UI/app tests,
  Storybook interaction/accessibility coverage, production builds, and the
  relevant Chromium Planner suite.

## Narrow follow-up: daily planned-time breakdown

Reviewed: 2026-08-09

### User outcome and frequency

A user can inspect where a day's remaining planned time is going without
opening tasks or leaving the Planner. This is a frequent planning scan across
adjacent days. Success means activating or hovering the existing day total
shows the same incomplete planned minutes grouped by List, Label, and Priority,
while the ordinary day-selection and task flows remain available.

### Existing journey and regression surface

The current mock Planner was exercised through the repository Playwright setup
at 1280 px and 375 px, then traced through `PlannerClient`, shared `DayColumn`,
task projections, Storybook, component tests, and Planner end-to-end coverage.
Desktop exposes the incomplete planned-time total at the trailing edge of each
loaded day header. Mobile renders the same total inside each day-selection
control. The total already includes planned recurrence previews and excludes
completed tasks. Lists, Labels, and Priority are present on the same loaded
task and preview projections, so the breakdown needs no additional request or
server state.

The standard journey remains open Planner -> scan days -> optionally inspect a
total -> continue with day selection or task work. A user who does not inspect
the total gains no step or focus transition. Adjacent regressions are desktop
Plan-action disclosure and total alignment, mobile day selection and horizontal
scrolling, planned recurrence previews, completion and duration updates,
loading or failed groups, past zero-total suppression, touch targets, popover
dismissal, and keyboard focus return. The baseline mobile run also emitted the
existing development-only app-canvas hydration warning; the exercised Planner
journey still passed and this presentation change does not alter that canvas
state.

### Current pattern evidence

This document already establishes one incomplete planned-time total per day,
and the product UI guide requires frequent contextual information to use an
anchored popover before a panel or dialog. Shared Base UI popovers already open
from compact property triggers, dismiss on outside press, close with Escape,
return focus to their trigger, and remove motion under reduced-motion
preferences. This request is a narrow disclosure from that exact total, not a
new workflow, so additional external-product research would not change the
least-disruptive integration.

### Options and rejected alternatives

1. Add a permanent workload chart to every day column. Rejected because three
   repeated summaries would crowd the continuous Planner and compete with task
   content.
2. Open a modal or side inspector. Rejected because read-only contextual data
   should not interrupt or replace the day being scanned.
3. Make the mobile day-selection button also open the breakdown. Rejected
   because every navigation press would add an unwanted disclosure and one
   control would have two unclear outcomes.
4. Turn the existing total into a hover-, click-, touch-, and keyboard-capable
   anchored popover. On mobile, keep the day selector and a separate 44 px total
   trigger as two controls inside one selected tile. Chosen because it preserves
   context, gives each action one outcome, and adds no top-level surface.

### Recommended integration and before/after steps

- Desktop before: scan day/date -> read remaining total. After: scan day/date ->
  read remaining total -> optionally hover or activate it -> inspect Lists,
  Labels, and Priority -> leave or dismiss and continue.
- Mobile before: tap one stacked day/total control to select the day. After: tap
  the day label to select it, or tap the adjacent total to inspect that date
  without changing the selected day. The grouped tile keeps the sticky strip's
  current height and horizontal scrolling.
- Lists and Priority are exclusive views of the displayed total. Label rows
  include `No labels`; a task with multiple labels contributes its duration to
  each matching label, so the Labels section explicitly states that rows may
  overlap. Rows are sorted by duration, while Priority keeps High, Medium, Low,
  then No priority order.

### State, responsive, accessibility, and data contract

- **Entry, completion, cancellation, and focus:** fine-pointer hover, pointer
  click, touch, Enter, or Space opens the anchored breakdown. Pointer leave or
  outside press dismisses hover/click state; Escape closes and returns keyboard
  focus to the same total. The trigger exposes button and expanded-state
  semantics, and the popover has a labelled title and date description.
- **Desktop, mobile, keyboard, touch, and motion:** desktop keeps the total at
  the header's trailing edge and Plan immediately before it. Mobile uses
  separate day and total controls with at least 44 px touch targets in one
  horizontally scrollable tile. The portalled popover collision-shifts inside
  the viewport and inherits the shared reduced-motion treatment.
- **Loading, error, empty, disabled, and read-only:** an unavailable day keeps
  `—` and is not interactive; a loaded `0m` day opens a concise empty
  explanation. Past desktop days continue omitting loaded zero totals. Read-only
  access can inspect the same local presentation because it mutates nothing.
- **Rollback and destructive behavior:** not applicable; the breakdown is
  derived presentation and creates no optimistic, persisted, or destructive
  action.
- **Data and parity:** only incomplete tasks and planned recurrence previews
  with positive planned minutes contribute. Existing task List, Label, and
  Priority metadata is grouped in memory. Ownership, entitlement, schema,
  browser routes, application capabilities, and MCP contracts do not change.

### Verification plan

- Unit-test total filtering, List grouping, overlapping Labels, Priority order,
  recurrence-preview inclusion, and empty data.
- Add shared Storybook interaction coverage for hover, click/touch, Escape and
  focus return, loaded-empty, unavailable, narrow viewport, and reduced motion.
- End to end at 1280 px: hover and click a day total, assert all three grouped
  sections and exact durations, dismiss with Escape, then verify completion and
  duration edits still update the trigger and breakdown.
- End to end at 375 px: assert separate 44 px day and total targets, inspect an
  unselected date without changing `aria-current`, verify focus return, and
  retain horizontal navigation without document overflow.
- Re-run desktop Plan alignment, mobile Today/Backlog scrolling, planned-repeat,
  completed-total, accessibility, formatting, architecture, MCP parity, lint,
  typecheck, UI/app tests, Storybook, app/web builds, and focused Chromium
  Planner coverage.

### Narrow extension: task counts in each segment

Reviewed: 2026-08-09

#### User outcome and frequency

A user scanning a day can understand both scheduled effort and the number of
remaining tasks represented by each List, Label, and Priority row. This matters
whenever one or more tasks have no duration. Success means every segment shows
an incomplete task count alongside its duration, including zero-minute segments
for undurationed tasks, without changing the daily planned-time total.

#### Existing journey and regression surface

The current shared calculation was revalidated in `DayTimeBreakdown`, its
Storybook stories, component tests, Planner projections, and desktop/mobile
end-to-end coverage. It stops processing an item when planned minutes are zero
or unset, so an incomplete undurationed task contributes to neither its List,
Labels, nor Priority. The existing projection already carries all metadata
needed for counts, including planned recurrence previews, and needs no request
or persisted field.

The standard flow and step count remain unchanged: open Planner -> optionally
open a day total -> scan the same three sections -> dismiss and continue. The
regression surface is segment ordering, multi-label overlap, completed-task
exclusion, zero-total days, recurrence previews, accessible count wording,
popover height at 375 px, and the existing duration bars and focus behavior.

#### Current pattern evidence and options

The accepted breakdown already pairs each named segment with a compact duration
and explains overlapping Labels. Uredan task-library and completed disclosures
use visible counts where item quantity matters, so a count in the same trailing
metadata row extends the current pattern. External workflow research would not
change this narrow information addition.

1. Count only tasks with duration. Rejected because it preserves the exact gap
   the follow-up identifies.
2. Add a separate count-only section. Rejected because it duplicates the same
   List, Label, and Priority hierarchy and makes comparison harder.
3. Pair count and duration in every existing segment row. Include every
   incomplete task or recurrence preview in counts, even when duration is unset,
   while minute sums and proportional bars continue to use only positive
   planned minutes. Chosen because it adds no surface, control, or step.

#### Recommended integration and states

- Each segment's trailing metadata reads `1 task · 30m`, `2 tasks · 1h`, or
  `1 task · 0m`, with tabular numerals and correct singular/plural wording.
- Lists and Priority remain exclusive counts of incomplete projections. Labels
  deduplicate repeated names within one task but count that task once in every
  distinct assigned label; `No labels` remains explicit.
- Duration remains the primary segment sort, followed by task count and name;
  Priority retains High, Medium, Low, then No priority order. Zero-minute rows
  remain visible below segments with planned time.
- A loaded zero-minute day with incomplete tasks shows the same three sections
  and their zero-minute counts. Only a day with no incomplete task projections
  shows the existing empty explanation. An unavailable day remains
  non-interactive.
- Pointer, hover, touch, Enter, Space, Escape, outside dismissal, focus return,
  reduced motion, collision handling, read-only access, and 44 px mobile
  targets do not change. Counts use visible text and are available to assistive
  technology; color and bar width are never their only meaning.
- The calculation remains derived presentation. No loading request, mutation,
  optimistic rollback, destructive state, ownership, entitlement, schema,
  route, application capability, or MCP contract changes.

#### Verification plan

- Unit-test undurationed tasks in List, Label, and Priority counts, completed
  exclusion, label deduplication/overlap, zero-minute segments, duration-first
  sorting, and priority order.
- Extend Storybook interaction coverage to assert visible, accessible singular
  and plural counts plus a zero-duration task without changing the total.
- Extend desktop and 375 px Planner coverage with an undurationed task and exact
  count-plus-duration assertions; retain selected-day, focus-return, touch
  target, and no-overflow checks.
- Re-run the shared UI and app tests, Storybook interactions/accessibility,
  focused Chromium Planner tests, formatting, architecture, MCP parity, lint,
  typecheck, database check, and production builds.

### Mobile trigger revision: selected date opens the breakdown

Reviewed: 2026-08-09

#### User outcome and frequency

A mobile user can open the selected day's time breakdown from the date tile
they already use to orient themselves. This is the same frequent planning scan
as the accepted breakdown. Success means tapping the selected date, including
Today, opens Lists, Labels, and Priority with counts and zero-minute tasks,
while tapping another date still performs only day selection.

#### Existing journey and regression surface

The shipped mobile strip splits each day tile into a date-selection button and
an adjacent 44 px duration button. The selected date and duration already share
one visual tile, and the breakdown is derived from the same loaded task
projection. The earlier brief rejected combining selection and disclosure to
avoid two outcomes on every press. The product direction on 2026-08-09 resolves
that tradeoff: an unselected date selects, while the already-selected date
opens the breakdown. Each activation therefore retains one outcome.

Before: tap a day label to select it -> tap the adjacent total to inspect it.
After: tap an unselected date-and-total tile to select it -> tap that selected
tile to inspect it. Today is already selected on normal Planner entry, so its
standard inspection remains one tap. Users who only navigate days gain no
step, modal, route, or persistent control.

Adjacent regressions are selected-date styling and `aria-current`, horizontal
strip scrolling, the Backlog segment, loading and failed dates, focus return,
touch target size, mobile Plan/Add placement, desktop total triggers, and
document overflow.

#### Current pattern evidence and options

This is an explicit revision to the accepted Uredan mobile strip rather than a
materially new workflow, so additional external-product research would not
change the product choice. The existing anchored Base UI popover remains the
least disruptive disclosure surface and retains Escape, outside dismissal,
collision handling, focus return, and reduced-motion behavior.

1. Keep separate date and duration buttons. Rejected by the updated product
   direction because the extra compact target is harder to discover as the
   breakdown entry on mobile.
2. Make every date activation both select and open. Rejected because one press
   would have two outcomes and ordinary day navigation would become
   interruptive.
3. Use the selected date-and-total tile as the breakdown trigger, while an
   unselected tile remains a date-selection button. Chosen because the visible
   date provides the requested trigger, each press has one outcome, and no new
   surface or top-level destination is introduced.

#### State, responsive, accessibility, and data contract

- **Entry, completion, cancellation, and focus:** touch, click, Enter, or Space
  on the selected date opens the anchored breakdown. Escape or outside press
  closes it; keyboard focus returns to the same date. An unselected date first
  becomes selected and receives `aria-current="date"` without opening a
  disclosure.
- **Responsive, touch, keyboard, and motion:** the mobile tile is one full
  minimum-44 px target containing the day label and compact total. The adjacent
  duration trigger is removed. Desktop day-header totals keep their existing
  hover and activation behavior. Shared popover collision and reduced-motion
  behavior does not change.
- **Loading, error, empty, disabled, and read-only:** unselected dates remain
  selectable while loading. A selected unavailable date shows `—` and does not
  open false data; once loaded, `0m` opens either zero-minute task segments or
  the existing no-remaining-tasks explanation. Read-only users can inspect the
  derived breakdown.
- **Rollback and destructive behavior:** not applicable. The interaction is
  read-only presentation with no request, mutation, optimism, persistence, or
  destructive action.
- **Data and parity:** grouping, incomplete task counts, planned recurrence
  previews, ownership, entitlement, routes, schema, application capabilities,
  and MCP contracts do not change.

#### Verification plan

- Add shared Storybook coverage for a date-and-total trigger, its selected
  semantics, touch size, disclosure, Escape, and focus return.
- At 375 px, verify Today is one selected date trigger, an undurationed task is
  represented in all three breakdown sections, another date selects without
  opening, the second tap opens, Backlog remains separate, and there is no
  document overflow.
- At 1280 px, retain hover/click behavior on the desktop total and exact grouped
  counts. Re-run component tests, Planner accessibility, mobile strip, Plan/Add,
  formatting, architecture, MCP parity, lint, typecheck, Storybook, production
  builds, and focused Chromium coverage.

### Compact calendar date in the mobile day tile

Reviewed: 2026-08-17

#### User outcome and frequency

A mobile user can distinguish the exact calendar date while scanning or
selecting days, just as they can in desktop day headers. This context is visible
on every Planner visit and every mobile day change. Success means each dated
tile shows a compact month and day immediately left of its remaining planned
time without adding a control, step, or second header.

#### Existing journey and regression surface

The mobile strip already renders one minimum-44 px date-and-total tile per day.
Its first line is Today, Tomorrow, or the weekday; its second line currently
contains only planned time. Desktop already places the calendar date beneath
the relative day label and keeps planned time at the header's trailing edge.

Before: scan weekday -> scan planned time -> optionally select or inspect the
day. After: scan weekday -> scan compact date and planned time -> optionally
select or inspect the day. Entry, activation, focus transitions, and the
standard-flow step count do not change. Adjacent regressions are 375 px tile
width, long planned-time values, horizontal strip scrolling, selected contrast,
Backlog separation, loading and failed dates, task-progress disclosure, and
document overflow.

#### Current pattern evidence

ADR 0016 and the product UI guide already accept desktop's relative day plus
calendar date hierarchy, while this document owns the mobile date-and-total
tile and its selected-day disclosure. This is a narrow responsive completion of
that exact pattern, so external workflow research would not change the
information hierarchy or interaction choice.

#### Options and rejected alternatives

1. Add the full date above the mobile task list. Rejected because it duplicates
   the selected-day context and consumes vertical space on every visit.
2. Add a third line to each tile. Rejected because it increases the sticky
   strip height and reduces visible task space.
3. Place abbreviated `MMM d` text at the left of the existing secondary row and
   planned time at the right. Chosen because it matches desktop hierarchy,
   preserves the 52 px strip and 44 px target, and adds no interaction.

#### Recommended integration and before/after steps

Keep the relative day or weekday centered on the first line. Use one quiet,
single-line secondary row with `MMM d` on the left and the existing compact
planned time or unavailable dash on the right. Backlog remains unchanged
because it represents a week-scoped list rather than one calendar date.
Selection and breakdown activation keep their current one-outcome behavior.

#### State, responsive, accessibility, and data contract

- **Responsive, touch, keyboard, focus, and motion:** keep one minimum-44 px
  target inside the existing 52 px strip. The date truncates before the time if
  space becomes constrained; the time remains visible. Touch, Enter, Space,
  Escape, focus return, scrolling, and reduced-motion behavior do not change.
- **Loading, error, empty, disabled, and read-only:** the compact calendar date
  remains visible in every dated tile. Planned time keeps its existing `—`,
  `0m`, or compact duration state. Selected unavailable dates remain disabled
  for disclosure, and read-only users see the same derived presentation.
- **Accessibility:** the visible date is supplemental because every tile's
  accessible name already contains weekday, month, day, and year. The visual
  date and planned time remain hidden from duplicate screen-reader output; the
  existing accessible description continues to announce planned-time state.
- **Rollback and destructive behavior:** not applicable. This is derived
  presentation with no mutation, persistence, optimistic state, or destructive
  action.
- **Data and parity:** date-only values, timezone behavior, ownership,
  entitlement, routes, schema, application capabilities, and MCP contracts do
  not change.

#### Verification plan

- At 375 px, assert Today and a later weekday visibly render their compact
  dates to the left of planned time, preserve minimum target size, stay inside
  the horizontally scrolling strip, and create no document overflow.
- Re-run selection, second-tap breakdown, Escape focus return, Backlog, loading,
  dark selected-state contrast, touch scrolling, and desktop day-header tests.
- Run formatting, architecture, MCP parity, lint, typecheck, focused Planner
  Chromium coverage, and the app production build.

### Completion breakdown revision

Reviewed: 2026-08-10

#### User outcome and frequency

A user inspecting a day can understand how much of that day's work is complete
versus still remaining. This is a frequent progress check at the same desktop
total and selected mobile date entry points. Success means Completed and
Remaining include every loaded task, task counts communicate the proportion,
and planned time remains useful supporting context even when some tasks have no
estimate.

#### Existing journey and regression surface

The shipped disclosure groups only incomplete tasks by List, Label, and
Priority. Those overlapping metadata groups explain task organization, but they
do not directly answer what portion of the day's tasks is complete. The trigger
already displays remaining planned time, so the disclosure can correct its
content without adding a route, destination, recurring step, or control.

Before: activate a desktop total or selected mobile date -> compare incomplete
work across three metadata sections. After: activate the same control -> compare
Completed and Remaining task counts with their planned time. The step count is
unchanged.

Adjacent regressions are remaining-time totals, completed-task visibility,
undurationed tasks, completed-only past dates, planned recurrence previews,
mobile selection semantics, desktop hover, focus return, loading and failed
days, empty days, narrow collision handling, and document overflow.

#### Current pattern evidence and options

This corrects the information hierarchy inside the accepted anchored
disclosure, so no new external workflow research is required. The existing
Base UI popover remains the least disruptive surface and preserves touch,
keyboard, dismissal, focus-return, collision, and reduced-motion behavior.

1. Keep List, Label, and Priority and merely include completed tasks. Rejected
   because overlapping groups still do not present one legible completion
   proportion.
2. Nest Completed and Remaining inside every metadata group. Rejected because
   it repeats the same status comparison and makes a compact daily disclosure
   dense.
3. Replace the metadata sections with one Completion section containing
   Completed and Remaining. Chosen because it directly answers progress with
   two mutually exclusive rows and leaves task organization to its existing
   task surfaces.

#### State, responsive, accessibility, and data contract

- **Content and proportion:** when a day has tasks, show both Completed and
  Remaining, including a zero-count row. Use each status's task count divided
  by all task projections for bar width. Show visible singular or plural task
  counts and summed planned time beside every row; bar width and color are not
  the only meaning.
- **Duration and previews:** a task without an estimate still contributes to
  its status count and contributes `0m` to planned time. Planned recurrence
  previews remain Remaining. The trigger continues to show remaining planned
  time rather than total scheduled time.
- **Responsive, touch, keyboard, focus, and motion:** desktop totals retain
  hover and activation. The selected mobile date remains the single minimum
  44 px trigger. Enter, Space, Escape, outside dismissal, focus return,
  collision handling, and reduced-motion behavior do not change.
- **Loading, error, empty, disabled, and read-only:** unavailable days remain
  non-interactive. A day with no task projections shows a no-tasks explanation.
  A completed-only past day retains an available `0m` trigger and shows zero
  Remaining. Read-only users can inspect the derived result.
- **Rollback and destructive behavior:** not applicable. The disclosure is
  derived presentation with no request, mutation, optimism, persistence, or
  destructive action.
- **Data and parity:** ownership, entitlement, date storage, routes, schema,
  application capabilities, and MCP contracts do not change.

#### Verification plan

- Unit-test mixed, completed-only, remaining-only, and undurationed task
  projections, including count-based proportions and planned-time sums.
- Update Storybook interaction coverage for the two status rows, singular and
  plural counts, zero-minute tasks, empty data, mobile touch size, Escape, and
  focus return.
- At 375 px, verify the selected Today/date trigger opens completion progress,
  another date selects before it opens, completed tasks are included, and
  there is no horizontal overflow.
- At 1280 px, verify desktop hover and click, exact Completed and Remaining
  counts and durations, and a completed-only past date's `0m` trigger. Re-run
  component tests, Planner accessibility, formatting, architecture, MCP parity,
  lint, typecheck, Storybook, production builds, and focused Chromium coverage.

### Combined overall and metadata progress revision

Reviewed: 2026-08-10

#### User outcome and frequency

A user inspecting a day can first scan overall task completion, then understand
progress inside each List, Label, and Priority without leaving the existing
disclosure. Success means one compact overall bar answers how much of the day is
complete, while every metadata row states how many matching tasks are complete
and how much planned time remains.

#### Existing journey and regression surface

The current disclosure replaced Lists, Labels, and Priority with separate
Completed and Remaining rows. That made overall completion legible but removed
the accepted organizational breakdown. The existing anchored disclosure can
carry both levels of information without adding a route, control, modal step,
or persistent surface.

Before: activate a desktop total or selected mobile date -> compare two status
rows. After: activate the same control -> scan one overall progress bar ->
compare progress within Lists, Labels, and Priority. Entry and step count do not
change.

Adjacent regressions are count and duration aggregation, overlapping Labels,
completed-only segments and days, undurationed tasks, planned recurrence
previews, mobile collision and scrolling, desktop hover, keyboard dismissal and
focus return, loading and failed days, empty days, read-only access, and
document overflow.

#### Current pattern evidence and options

This combines two already accepted Uredan patterns inside the same Base UI
popover: metadata segmentation and count-based completion progress. The product
direction resolves the information hierarchy explicitly, so additional
external-product research would not change the decision.

1. Keep only Completed and Remaining rows. Rejected because it removes the
   requested List, Label, and Priority context.
2. Show separate Completed and Remaining bars plus metadata progress bars.
   Rejected because the repeated overall status rows add height without more
   information.
3. Show one overall progress bar, then one count-based progress row per List,
   Label, and Priority. Chosen because it preserves the fast completion scan
   and restores organizational detail with no new interaction.

#### Recommended integration and before/after steps

- The overall section reads `1 of 5 tasks completed` and `2h 15m remaining`
  beside one completed-over-total progress bar.
- Every metadata row reads, for example, `1/3 completed · 1h 30m remaining`.
  Its fill is completed matching task count divided by all matching task
  projections; remaining planned time sums only incomplete matching tasks.
- Lists and Priority remain mutually exclusive. Labels deduplicate repeated
  names within one task but include that task once in every distinct matching
  Label. `No list`, `No labels`, and `No priority` remain explicit.
- Sort Lists and Labels by remaining planned time, remaining count, total count,
  then name. Priority remains High, Medium, Low, then No priority.

#### State, responsive, accessibility, and data contract

- **Completed and undurationed tasks:** completed tasks remain in denominators
  and completed counts but contribute no remaining time. An incomplete task
  without an estimate contributes to total and remaining counts and adds `0m`.
  Completed-only segments remain visible at 100% with `0m remaining`. Planned
  recurrence previews remain incomplete projections.
- **Responsive, touch, keyboard, focus, and motion:** desktop total hover/click
  and the selected mobile date's single minimum-44 px trigger do not change.
  The bounded popover may scroll vertically on narrow or short viewports.
  Enter, Space, Escape, outside dismissal, focus return, collision handling,
  and reduced-motion behavior remain unchanged.
- **Loading, error, empty, disabled, and read-only:** unavailable days remain
  non-interactive. A loaded day with no tasks shows the no-tasks explanation.
  Completed-only past days retain their `0m` trigger. Read-only users can
  inspect the derived result.
- **Rollback and destructive behavior:** not applicable. This is derived
  presentation with no request, mutation, optimism, persistence, or destructive
  action.
- **Data and parity:** ownership, entitlement, date storage, routes, schema,
  application capabilities, and MCP contracts do not change.

#### Verification plan

- Unit-test overall progress plus List, Label, and Priority aggregation across
  mixed, completed-only, remaining-only, overlapping-label, and undurationed
  projections.
- Update Storybook interactions for exact overall and segment copy, count-based
  widths, empty/unavailable states, completed-only segments, mobile touch size,
  Escape, and focus return.
- At 375 px and 1280 px, complete a fixture task, add an undurationed task, then
  verify overall progress and exact Planning/No list, No labels, and Priority
  segment results. Retain selection-before-disclosure and no-overflow checks.
- Re-run formatting, architecture, MCP parity, database checks, lint, typecheck,
  unit tests, Storybook interactions/accessibility, production builds, focused
  Chromium coverage, and rendered mobile/desktop inspection.
