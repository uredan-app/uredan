# Compact task-card controls UX impact

Status: implementation gate

Reviewed: 2026-08-01

Decisions:
[ADR 0017](../adr/0017-expanded-completion-and-inline-task-properties.md) and
[ADR 0020](../adr/0020-card-surface-task-movement-and-translucent-planner-chrome.md)

## 2026-10-05 property-popup anchor stability

The complete checklist editing browser journey exposed a desktop pointer
regression: moving from an unset duration trigger into its portalled popup
hides neighboring unset controls. The action row wraps differently and moves
the anchor. A WebKit trace records the popup moving 32 px horizontally and
vertically during the Save click, which consequently misses the button. The
synthetic production planner, current shared CSS, TaskCard stories, and the
accepted compact-property pattern below establish the cause; no production
owner data was accessed.

The outcome remains a frequent inline property edit: open the picker, enter a
value, save. The step delta is zero. Keep all unset controls in that card's
direct action row revealed while one of its property popups is open. For a
nested checklist editor, hold its ancestor cards' direct rows too: collapsing
the parent's row above the checklist also moves the child anchor. Scope hover
reveal to each card's direct row: the previous descendant selector also reveals
other checklist cards when their parent is hovered, then collapses those rows
above the edited child on popup entry. This
preserves anchor geometry and the existing Escape/focus-return path. Keeping
only the active trigger revealed was rejected because sibling collapse moves
the anchor. Making every card's unset controls permanently visible was rejected
because it changes the accepted resting density. Retrying a missed click in
the test would conceal the interaction defect.

This is an exact repair of the accepted anchored-editor and stable-control
patterns in this document, revalidated against current code and the local
browser trace. It introduces no workflow or external-pattern choice. The brand
guide, paired Stone tokens, Figtree, icon and radius policy remain applicable.
The shared primitive remains TaskCard and its existing property pickers.

Only desktop fine-pointer hiding changes. Touch/narrow controls remain visible;
keyboard entry, focus return, and reduced-motion settings retain their current
behavior. Empty/unset properties still collapse at rest. Loading, disabled,
read-only, pending, error, and rollback continue to be owned by each existing
picker; the open editor keeps its anchor stable in those states. No destructive
action, task mutation, schema, ownership, or browser/MCP capability changes.
Only the editing card and its ancestors hold their direct rows; sibling cards
retain independent resting state.

Verify a shared narrow-card story with several unset controls: opening duration
and focusing its portalled input must keep sibling geometry, Save must submit,
and closing must return focus. A nested-editor story must also retain ancestor
row geometry and keep sibling controls collapsed. Verify the unmodified full checklist edit path
in desktop Chromium/WebKit, touch/mobile references, existing unset/assigned,
read-only, error and reduced-motion stories, Storybook accessibility, and the
root architecture, MCP, lint, type, unit and build gates.

## User outcome and frequency

A user can scan completed context immediately and adjust planned time,
priority, or due date from the task row without opening details. These are
frequent planning refinements. Success means each value is compact, directly
editable, understandable by keyboard and assistive technology, and saved as an
independent task property. Execution placement remains a drag action on
desktop and is available through an ellipsis control on mobile.

## Existing journey and regression surface

Planner days and weekly Backlog currently hide completed rows behind a closed
disclosure. List views do the same for their completed group. Task cards show
planned time as passive clock metadata, priority and due state as badges, and a
permanent execution-placement calendar action. Changing time, priority, or due
otherwise requires opening the inspector. The supplied production screenshots,
shared TaskCard and DayColumn stories, planner and Tasks code, and desktop,
mobile, keyboard, touch, read-only, and rollback tests were inspected. A live
authenticated local session was not required to establish the current
contract; the resulting layout will be rechecked in the deterministic planner
and Storybook browser surfaces.

Adjacent regressions are title width, action-row wrapping, completion/reopen,
remaining-minute totals, exclusive Planner/Braindump placement, inspector
editing, mobile placement, drag handles, day swipe exclusion, keyboard focus,
read-only entitlement, pending saves, isolated rollback, and long or dense
task metadata.

## Current pattern evidence

The accepted [Sunsama task workflow study](./sunsama-task-workflows.md) was
revalidated on 2026-08-01. It already records that planned time and priority
are card-level planning properties, that routine properties use direct
controls or anchored popovers, and that richer editing remains in the
non-modal inspector. It also requires a menu/editor alternative to drag and
keeps completed work legible but quieter. The independent due-date model and
shared Calendar are established in [Due date UX](./due-date-ux.md). This is a
narrow refinement of those exact patterns, so additional competitor research
would not change the integration choice.

## Options and rejected alternatives

1. Keep badges and require the inspector for editing. Rejected because it
   spends row space on decoration while preserving a slower frequent path.
2. Make the whole metadata region open task details. Rejected because it does
   not expose which property will change and adds an unnecessary inspector
   step.
3. Add labelled buttons for every property. Rejected because repeated labels
   crowd 288 px planner columns and 375 px mobile rows.
4. Use compact icon/value triggers with anchored editors, and move mobile
   placement under ellipsis. Chosen because the value remains at the point of
   use, the row stays compact, and keyboard/touch behavior reuses existing
   popover and Calendar primitives.

## Recommended integration and before/after steps

- Completed scan: disclosure → review becomes review, a one-step reduction;
  the disclosure remains for an optional local collapse.
- Priority: open details → open Priority → choose becomes priority circle →
  choose, a one-step reduction.
- Planned time: open details → edit minutes → blur becomes clock → edit →
  Save, without changing the page or opening details.
- Due date: open details → open Due → choose becomes calendar/date → choose, a
  one-step reduction.
- Desktop placement: the permanent card calendar action is removed; pointer,
  touch-hold, and keyboard drag retain the direct flow, while the inspector is
  the labelled non-drag alternative.
- Mobile placement: ellipsis → destination replaces the standalone card
  calendar trigger with the same two-step count and the same shared Calendar.

Priority options always show circle plus text. No priority uses a clearly
visible two-pixel neutral ring. The clock is always present on writable rows
and adds `45m`-style text only when set. The due trigger is calendar-only when
unset and calendar plus a short absolute date when set. Overdue and due-today
dates use semantic color; their accessible names continue to say the complete
state.

## State, responsive, accessibility, and data contract

- **Entry, completion, cancellation, and focus:** each trigger opens one
  anchored popover. Selecting a discrete value or submitting minutes saves and
  closes; Escape cancels and returns focus to the trigger. A failed save keeps
  the editor open with its attempted value and inline error.
- **Desktop and mobile:** controls fit the compact second row without title
  truncation changes. Mobile uses ellipsis for placement; desktop omits it.
  Every visible compact trigger retains a 44 px effective touch target.
- **Keyboard and touch:** triggers are normal buttons with textual accessible
  names. Priority options and date choices expose visible labels; the minutes
  field is labelled, bounded, and submits with Enter.
- **Reduced motion:** popovers use the shared reduced-motion treatment and
  value changes do not animate.
- **Loading, pending, disabled, and read-only:** an active editor disables only
  its own submission. Selected, pending, offline, or read-only rows expose
  current values as non-interactive metadata and never imply a save.
- **Empty:** an unset writable time, priority, or due value still exposes its
  icon trigger. Read-only unset properties add no empty controls.
- **Error and rollback:** client optimism remains property-scoped. Failure
  restores only that field, leaves newer edits intact, retains the popover, and
  associates its error with the control.
- **Completed and destructive:** completed rows expose the same Reopen action
  and property values. No delete, confirmation, overwrite, or irreversible
  state is introduced.
- **Data and parity:** `planned_minutes`, `priority`, and `due_date` keep their
  existing validated, owner-scoped, versioned browser and MCP semantics.
  Execution placement and due date remain independent.

## Verification plan

- Add shared component tests and Storybook interactions for unset and set
  duration, all four priority values, unset/future/today/overdue due values,
  keyboard focus return, pending/error, read-only, long title, 375 px, and
  reduced motion.
- Verify Planner completed tasks start collapsed on Today, future days, and
  weekly Backlog, start expanded on previous days, and can still be toggled
  locally in DayColumn; remaining-minute totals stay incomplete-only.
- End-to-end test priority, duration, and due changes from a row, visible and
  accessible due states, mobile ellipsis placement, exclusive placement
  updates, and failed property rollback.
- Re-run completion/reopen, inspector editing, desktop and keyboard drag,
  mobile touch/day swipe, read-only, focus, layout, accessibility, Tasks views,
  formatting, architecture, MCP parity, lint, typecheck, tests, Storybook, and
  application builds.

## Narrow follow-up: unified task timing row

Reviewed: 2026-08-13

### User outcome and frequency

People can scan scheduled starts and planned durations in one predictable place
on every task card. These values are read frequently while planning and edited
occasionally in place. Success means an assigned duration is always left-aligned
above the title without a clock icon, a scheduled start remains before it, and
the two values retain their quiet middle-dot separator when both are present.

### Existing journey and regression surface

The Planner, Plan, Braindump, and Tasks task cards already expose the same
planned-time popover and, where applicable, scheduled-time popover. Before this
follow-up, scheduled cards put `start · duration` in a leading row while
duration-only cards put a clock and duration at the title's trailing edge. The
standard flow, controls, focus transitions, and step count do not change. The
regression surface is task-title width and wrapping, assigned and unset duration
editing, scheduled-time editing, read-only metadata, completed and selected card
surfaces, mobile touch targets, desktop density, and card overflow.

The supplied production capture, current `TaskCard` implementation, Storybook
stories, shared component tests, and focused Planner tests were inspected. The
existing deterministic Storybook and Planner browser surfaces will be used for
rendered verification; no authenticated production data is required for this
presentation-only correction.

### Current pattern evidence

The compact task-card decision above was revalidated on 2026-08-13. It already
places frequent task properties at the point of use, keeps assigned values
visible, preserves 44 px effective mobile touch targets, and keeps richer editing
inside anchored popovers. The accepted Plan pattern also places timing metadata
above the title. This follow-up applies those exact patterns consistently and
does not create a new workflow, so another external product comparison would
not change the information hierarchy or interaction choice.

### Options and rejected alternatives

1. Keep duration on the trailing edge until a task is scheduled. Rejected
   because the same property moves when a scheduled start is added or cleared.
2. Put both timing values beside the title. Rejected because it reduces title
   width and makes wrapped titles harder to scan.
3. Give duration its own icon-labelled row. Rejected because the compact value
   is understandable beside the scheduled start and the extra glyph adds noise.
4. Use one leading timing row above the title, with scheduled start first,
   duration second, and a separator only when both exist. Selected because it
   preserves every editor while making placement stable.

### Recommended integration and before/after steps

Assigned duration remains a one-step popover entry and scheduled time remains a
one-step popover entry. Their order stays `scheduled start · duration` when both
exist. A duration without a scheduled start uses the same leading row and omits
the clock icon. The row retains the controls' full touch geometry while
vertically centering their visible text so the top and bottom insets are equal.
This removes the larger gap above the text without shrinking or overlapping hit
targets. Unset duration remains in the existing secondary action row with its
discoverability icon.

### State, responsive, accessibility, and data contract

- Desktop, 375 px mobile, keyboard, touch, focus return, and read-only behavior
  retain the same controls and accessible names. Assigned timing controls keep
  their effective 44 px mobile and 32 px desktop targets.
- Long titles continue to wrap at full card width below the timing row. Cards
  with no assigned timing retain their current title spacing. The separator is
  absent unless both timing values are visible.
- Loading, empty, error, disabled, optimistic rollback, destructive, and
  reduced-motion behavior do not change; the existing popovers continue to own
  pending and error states.
- No task value, ownership, entitlement, persistence, browser route,
  application capability, or MCP contract changes.

### Verification plan

- Add shared markup and Storybook layout assertions that duration-only and
  scheduled-plus-duration cards use the same leading row, assigned duration has
  no icon, timing precedes the title, and each timing button has equal top and
  bottom text insets.
- At 375 px and 1280 px, verify the timing controls retain their touch/control
  sizes, long titles do not overflow, and duration editing still returns focus.
- Re-run focused shared UI and Planner tests plus formatting, architecture, MCP,
  lint, typecheck, and relevant build gates.

## Narrow follow-up: visible no-priority ring

Reviewed: 2026-08-02

The user-provided 375 px task-details capture and the shared
`TaskPriorityPicker` were rechecked. The unset state is a 10 px circle with a
one-pixel muted outline on a transparent field, which becomes difficult to see
at mobile density. Priority is a frequent property, but this refinement adds no
step, control, focus transition, or task mutation.

The accepted circle-plus-text pattern above remains applicable. Removing the
circle was rejected because it would make the field option visually unlike the
set priorities. Filling it like a semantic priority was rejected because that
would imply a value. Enlarging every priority mark was rejected because the set
states are already legible. The chosen option keeps the same size and neutral
meaning while strengthening only the unset mark to a two-pixel semantic-neutral
ring with the field background inside it.

The change applies to compact rows, task details, Quick Add, and every shared
picker option on desktop and mobile. Visible text and accessible names remain
the source of meaning; color is supplemental. Hover, keyboard focus, touch
targets, loading, pending, disabled, read-only, error, rollback, reduced motion,
and destructive behavior do not change. Priority persistence and browser/MCP
parity are unaffected.

Verification covers the shared no-priority Storybook state and static component
contract, task details at 375 px in light and dark modes, picker accessibility,
and the existing priority save/rollback journeys.

## Narrow follow-up: denser task-card vertical rhythm

Reviewed: 2026-08-02

### User outcome and frequency

The user-provided 375 px Planner capture shows frequent task rows with more
visible space than needed between a one-line title and its action controls, and
again below those controls. Success means active and completed rows scan more
densely without making any title, property, placement, completion, or drag
target smaller. The entry point, completion path, and standard-flow step count
remain unchanged.

### Existing journey and regression surface

`TaskCard` reserves a 44 px mobile target for its details body and a second
44 px row for actions. The title content currently sits at the default button
alignment inside the first target, while the surface adds another 4 px after
the action row. The attached production capture, approved mobile and desktop
Planner baselines, shared TaskCard story, static component test, and compact
card guidance above were rechecked. The affected surface is the shared active,
completed, notes, long-title, read-only, selected, planner, Braindump, and Tasks
card presentation; task behavior and data are not affected.

### Current pattern evidence

The accepted compact-card decision above already requires a two-row anatomy,
an 8 px compact inset, 44 px effective mobile targets, and minimal empty
padding. That exact pattern remains applicable, so another external-product
comparison would not alter this narrow spacing decision.

### Options and rejected alternatives

Reducing the title or action target below 44 px was rejected because it would
trade density for worse touch access. Pulling the rows together with negative
margins was rejected because their hit areas could overlap. Removing the title
target or moving actions into another surface was rejected because it changes
the established details and property journeys. The chosen option preserves
both target boxes, aligns title and optional notes toward the action row within
the first box, and removes only the redundant surface padding after the second
box.

### State, responsive, accessibility, and data contract

The refinement applies to desktop and mobile TaskCard consumers in Planner,
Braindump, and Tasks. Keyboard order, focus rings, 44 px touch targets, title
truncation, note truncation, completed emphasis, read-only and disabled states,
selected state, hover, loading, pending, error, rollback, drag, reduced motion,
and destructive behavior remain unchanged. Empty lists and composers are
outside this card-only change. No task field, persistence, ownership,
entitlement, browser capability, or MCP contract changes.

### Verification plan

Storybook measures the one-line title-to-action and action-to-surface gaps
while asserting that the title and completion targets remain at least 44 px at
mobile width. Static component coverage pins the shared spacing classes.
Approved Planner baselines are refreshed and visually inspected at 375 px and
desktop widths. Existing card interactions, accessibility, layout, Planner,
Braindump, Tasks, formatting, architecture, MCP parity, typecheck, tests,
Storybook, and production builds are rerun.

## Follow-up: card-surface movement and translucent planner chrome

Reviewed: 2026-08-03

### User outcome and frequency

A user can scan and manipulate frequent task rows without labels, grip glyphs,
or unexplained gaps changing the action order. A completed row remains one tap
or click from reopening, unset properties stay discoverable, and a task can be
dragged from its title surface or card space that does not perform another
action. A stationary primary click on the title or any non-interactive card
space opens details. The ambient theme remains visible through navigation and
the Braindump rail, and the desktop horizontal scrollbar stays at the
viewport's bottom inset. Success adds no planning step or destination.

### Existing journey and regression surface

The user-provided authenticated Microsoft Edge Planner capture from 2026-08-02,
the shared card/composer/property components, Planner and Tasks clients,
accepted drag research, Storybook stories, and responsive Playwright coverage
were inspected. At 1280 x 800, dismissing the 41 px alpha notice moved the
content upward without changing its fixed entitlement-derived height, leaving
75 px below the planner scroller. Task cards currently show Complete or Reopen
text, reserve a grip glyph, hide unset clock and due controls with opacity while
retaining their width, and hard-code the no-priority border color.

Adjacent regressions are details clicks, completion rollback focus, property
popovers, mobile day swipe exclusion, pointer and touch scrolling, keyboard
movement and announcements, read-only rows, dense columns, completed groups,
Planner/Braindump/Tasks consistency, alpha-notice dismissal, safe areas,
ambient-theme contrast, sticky rails, and WebKit backdrop composition.

### Current pattern evidence

The accepted compact-card, continuous-planner, exclusive-placement, ambient-
theme, and action-notification research already establishes direct manipulation
with a keyboard alternative, quiet routine success, stable card property order,
semantic focus and color, one page-level horizontal scroller, and ambient color
behind product chrome. The supplied capture and measured local layout expose
integration defects inside those exact patterns rather than a new workflow.
The user supplied the explicit product decision that replaces the permanent
grip and labelled completion treatment, so additional competitor research
would not change the choice.

### Options and rejected alternatives

1. Keep the grip and only reduce its opacity. Rejected because it continues to
   reserve a permanent action slot and does not provide card-surface drag.
2. Make the entire card one interactive drag button. Rejected because a button
   cannot validly contain the card's details, completion, and property buttons.
3. Use the sortable wrapper for pointer starts from the title/card surface while
   retaining one card-sized, non-glyph keyboard Move control after ordinary
   controls. Chosen because secondary interactive descendants can opt out of
   pointer activation, a stationary primary click on the title or any
   non-interactive card space opens details, focus order stays valid, and
   keyboard drag retains a named, visible focus target.
4. Collapse unset controls when idle. Rejected because opening a portalled
   picker could collapse its anchor and because the action positions would
   still shift between idle, hover, and focus. Always-visible compact icons are
   both simpler and consistent after the completion label and grip are removed.
5. Adjust the fixed rail-height subtraction after alpha dismissal. Rejected
   because trial, sync, billing, and error notices would keep creating new
   height branches. A flex-fill shell responds to actual rendered content.
6. Make navigation fully transparent. Rejected because text and controls need
   a stable contrast surface over every approved ambient theme. A translucent
   semantic surface with restrained blur is chosen.

### Recommended integration and before/after steps

- Complete or reopen: labelled button -> activate becomes checkmark -> activate;
  step delta zero. Accessible names remain Complete or Reopen plus the title.
- Pointer move: find grip -> pick up -> choose insertion -> drop becomes start
  on the title/card surface -> choose insertion -> drop, one targeting
  simplification without a new command. A stationary click on the title or
  non-interactive card surface remains the details action.
- Keyboard move: Tab to Move -> Space/Enter -> arrows -> Space/Enter remains the
  same command count. The visual focus treatment moves from a grip to the card.
- Property edit, details, mobile placement, capture, cancellation, rollback,
  and focus-return step counts are unchanged. Planner capture now visibly says
  **Add a task**.
- Navigation and Braindump retain their position and controls; only their
  surface opacity and blur change. The desktop scroller fills remaining actual
  viewport space instead of guessing banner height, while dense task content
  scrolls vertically inside its own day column.

### State, responsive, accessibility, and data contract

- **Desktop, mobile, pointer, and touch:** the title/card surface activates
  pointer drag after the existing mouse threshold or touch hold; a stationary
  primary click or tap on the title or non-interactive card space opens
  details. Secondary interactive descendants never open details or start drag,
  touch movement before activation preserves vertical scrolling, and mobile
  day swipe continues to ignore every task row.
- **Keyboard and focus:** the Move control follows card actions in DOM order,
  retains full instructions and pickup/destination/drop/cancel announcements,
  and draws the standard ring around the whole card without a persistent glyph.
  Completion and property controls keep textual accessible names and 44 px
  effective touch targets.
- **Color and motion:** the completed check is green plus non-color completed
  cues. The no-priority ring follows current foreground on hover. Blur adds no
  animation; reduced-motion behavior is unchanged. The pinned desktop rail
  masks horizontally scrolled content with a matching ambient canvas layer so
  translucency reveals theme color rather than underlying task text.
- **Loading, empty, disabled, and read-only:** navigation translucency does not
  remove loading or error surfaces. Empty lists and composers retain their
  existing actions. Read-only rows expose values without drag or mutation.
- **Error, rollback, and destructive:** completion and movement retain their
  existing property-scoped optimism, failure feedback, and focus fallback.
  Placement remains reversible and no destructive behavior changes.
- **Data and parity:** this is presentation and input routing only. Task fields,
  placement commands, ownership, entitlement, persistence, schemas, browser
  capabilities, and MCP contracts are unchanged.

### Verification plan

- Storybook and shared tests cover balanced top/bottom rhythm, icon-only active
  and completed states, stable unset-control order, no-priority hover color,
  Planner placeholder copy, narrow width, long title, read-only, and focus.
- End to end, verify pointer drag from title and non-interactive card surfaces,
  ignored pointer starts on completion and property controls, stationary
  details clicks across non-interactive card space, keyboard and touch
  movement, announcements, rollback, mobile swipe exclusion, and read-only
  behavior.
- At 375, 768, 1280, and 1440 px, verify translucent top/planning/bottom chrome,
  desktop and mobile Braindump surfaces, ambient-theme contrast, safe areas,
  dense-column reachability, and no document overflow.
- Dismiss and reload the alpha notice, then assert the planner scroller ends
  within the intended 16 px viewport inset. Run accessibility, Chromium and
  WebKit layout, visual baselines, formatting, architecture, MCP parity, lint,
  typecheck, unit tests, Storybook, and product builds.

## Narrow follow-up: whole-card details activation

Reviewed: 2026-08-06

### User outcome and frequency

A Planner user can open task details with a stationary primary click or tap on
the title, notes, metadata text, or otherwise empty non-interactive space inside
the task card. This is a frequent inspection action. Success removes the need
to target only the title without adding a new control, focus stop, or step.

### Existing journey and regression surface

The supplied August 6 Planner captures, the shared `TaskCard`, Planner and
Tasks compositions, Storybook stories, and pointer/touch end-to-end coverage
were revalidated. The title is currently a labelled details button, while the
surrounding card surface is already the pointer-drag activator. Therefore a
stationary click on padding or action-row gaps does nothing even though the
same point can begin a task drag.

This is the exact card-surface pattern accepted above, so additional product
comparison would not change the decision. Adjacent risks are duplicate details
activation from the title button, accidental details after drag, stolen
completion/property clicks, desktop modifier selection, right-click context
menus, mobile day swipe exclusion, touch-hold movement, keyboard focus order,
and consistency between Planner and Tasks.

### Options and rejected alternatives

1. Expand the title button over the whole card. Rejected because an interactive
   button cannot validly contain completion and property buttons.
2. Add a second transparent card-sized button. Rejected because it would
   overlap controls and duplicate the existing labelled keyboard action.
3. Route bubbled stationary clicks from the semantic card and reject every
   interactive descendant. Chosen because it reuses the existing details
   callback, preserves valid nested semantics and focus order, and lets the
   drag sensor keep its existing movement threshold.

### Recommended integration and before/after steps

- Pointer details: target title -> click becomes target any non-interactive card
  space -> click; step delta zero with a larger hit area.
- Keyboard details remains Tab to the labelled **View details** title button ->
  Enter/Space. The article does not become a nested button or a new focus stop.
- Completion, properties, mobile overflow, right-click, and modifier selection
  keep their existing callbacks. A drag remains movement rather than details.

### State, responsive, accessibility, and data contract

- Desktop and mobile use the shared behavior. Primary stationary click/tap
  opens details; secondary buttons, links, inputs, editable content, and marked
  exclusions do not bubble into details.
- Read-only task values still open details because inspection is available;
  mutation controls retain their disabled state. Loading, empty, error,
  rollback, reduced-motion, and destructive behavior do not change.
- Focus enters through the existing labelled title button and returns through
  the established inspector contract. The click expansion adds no ARIA role or
  focusable element.
- The existing details state and URL/history behavior remain authoritative.
  No task field, schema, ownership, entitlement, browser capability, or MCP
  contract changes.

### Verification plan

- Add a shared TaskCard interaction story that clicks title, notes, and empty
  non-interactive card space once each, while completion retains its own
  callback and does not open details.
- On Planner desktop, click non-interactive card padding and assert the details
  dialog opens once; repeat with Control/Command and Shift to preserve native
  multi-selection rather than opening details.
- Re-run pointer reorder from non-interactive card space and assert no details
  dialog opens after drop. Re-run property-control exclusion and right-click.
- At 375 px, tap the task text to open details, then re-run mobile day swipe
  exclusion and touch-hold task movement. Recheck Tasks-list details, exact
  desktop empty-space activation, and keyboard title activation.

## Narrow follow-up: terminal rollover counter

Reviewed: 2026-08-06

### User outcome and frequency

A user scanning Planner, Braindump, or Tasks can recognize how many times an
unfinished task rolled forward without hunting through the property controls.
The passive counter is relevant on every card with rollover history. Success
keeps it visible, places it after the card's standard actions, and makes the
number and rollover arrow read as one compact mark.

### Existing journey and regression surface

The supplied August 6 Planner captures, shared `TaskCard`, compact-card stories,
static component tests, and Planner and Tasks compositions were rechecked. The
counter currently renders a rotate-back icon followed by a separate number
between duration and List. It has no action, focus behavior, loading state, or
mutation; it simply presents the server-authored `rolloverCount` already
included in task metadata.

This is the neutral rollover-awareness pattern already accepted in this brief
and the Sunsama workflow translation, so another product comparison would not
change the decision. Adjacent regression surfaces are narrow cards with
wrapping actions, cards with no rollover history, completed and read-only
cards, mobile placement overflow, action order, card-surface details and drag,
and screen-reader metadata.

### Options and rejected alternatives

1. Keep the number beside the icon and only move both to the end. Rejected
   because it preserves the visual separation the user asked to remove.
2. Turn the count into a badge or button. Rejected because rollover history is
   passive metadata and must not add decoration, a focus stop, or an implied
   action.
3. Overlay the exact count inside the existing neutral rollover arrow and move
   that single mark after all standard metadata. Chosen because it reduces
   width, preserves meaning, and reuses the existing visual language.

### Recommended integration and before/after steps

- Before: scan priority and duration -> encounter a split arrow/count -> scan
  List, due date, labels, recurrence, reminder, and checklist metadata.
- After: scan the unchanged standard actions -> finish on one combined
  arrow/count mark. The step-count and focus-transition delta are zero.
- The mobile ellipsis remains the separate placement/overflow action after the
  standard action region; the rollover mark does not move or duplicate it.

### State, responsive, accessibility, and data contract

- Desktop, mobile, pointer, touch, keyboard, and reduced motion use the same
  passive indicator. It is fully opaque at rest and gains no hover-only state.
- Positive counts render inside the arrow; zero continues to render nothing.
  Completed, selected, read-only, pending, error, rollback, and offline cards
  use the same visibility because rollover history is not a mutation control.
- The indicator exposes one textual accessible name with correct singular or
  plural wording. Its decorative SVG and visible number are hidden from the
  accessibility tree to prevent duplicate announcements.
- No schema, storage, ownership, entitlement, server authority, browser
  capability, or MCP contract changes. Destructive and recovery behavior do
  not apply.

### Verification plan

- Add shared static coverage for final DOM order, an always-visible class, one
  accessible name, and the visible count nested inside the icon wrapper.
- Extend the TaskCard Storybook interaction to verify the counter is visible at
  rest, remains the final standard action, and fits the compact card at desktop
  and mobile widths.
- Inspect Planner at 1280 px and 375 px with rollover and no-rollover cards;
  retain completion, property, mobile ellipsis, details, drag, and focus
  behavior.
- Run formatting, architecture, MCP parity, lint, typecheck, UI/app tests,
  focused Storybook accessibility/interactions, product builds, and relevant
  Planner browser coverage.

## Narrow follow-up: quiet unset actions and stable contextual selection

Reviewed: 2026-08-06

### User outcome and frequency

A desktop user can scan the values a task actually has without a row of empty
property icons, right-click without the card changing anatomy under the menu,
and clear a modifier/context-menu selection by clicking ordinary empty Planner
space. These are frequent pointer interactions. Success adds no action,
destination, focus stop, or task mutation.

### Existing journey and regression surface

The supplied authenticated Microsoft Edge captures, shared `TaskCard`,
`SortableTask`, selection utilities, context menu, drag-pan handler, Storybook
stories, and Planner Playwright coverage were rechecked. The compact row keeps
unset duration, List, due, and Labels triggers visible. Opening the context
menu selects its task; `SortableTask` then removes those interactive controls
and asks `TaskCard` to render a different passive fallback set, changing widths
and wrapping beneath the pointer. Escape clears selection, but stationary
empty-board clicks currently only pass through the pan recognizer.

This is an exact refinement of the accepted compact-action and desktop
selection patterns, so additional external-product research would not change
the integration. Adjacent risks are keyboard discovery, touch controls,
assigned-value scanning, control order, context-menu focus, modifier ranges,
task drag, board pan, details activation, read-only rows, and rollover position.

### Options and rejected alternatives

1. Remove unset controls from layout. Rejected because values appearing later
   would reflow every following action and make hover targeting unstable.
2. Keep all empty icons permanently visible. Rejected because it preserves the
   visual noise identified in the production capture.
3. Keep stable control slots, hide only truly unset optional actions at desktop
   rest, and reveal them on hover or `focus-within`. Chosen because assigned
   values, touch access, keyboard discovery, and action order remain stable.
4. Replace controls with passive metadata while selected. Rejected because it
   is the source of the context-menu layout shift. The same controls remain
   rendered and become mutation-disabled until selection clears.

No priority remains visible because the neutral ring is its defined value.
Completion and rollover are never hover-only. Duration, List, due date, and
Labels are quiet only when unset; assigned values remain visible. A stationary
primary click on non-interactive Planner background clears selection, while a
horizontal move across the existing threshold continues into board panning.

### State, responsive, accessibility, and data contract

- Desktop fine pointers use opacity and pointer-event treatment without
  collapsing width. Hover reveals before click; keyboard focus reveals through
  `focus-within`. Context selection retains identical padding and DOM order.
- Mobile and coarse pointers keep all writable controls visible. The mobile
  ellipsis, tap-to-details, day swipe, and touch-hold movement do not change.
- Selected controls remain labelled but disabled; copy and context actions stay
  available. Escape and an empty-board click clear selection. Read-only rows
  keep their existing passive metadata.
- Assigned, loading, pending, error, offline, completed, and rollover states do
  not become hover-only. Reduced motion removes the opacity transition.
- Selection, visibility, and board panning are presentation-only. Task fields,
  owner scope, entitlement, optimistic rollback, browser capabilities, schema,
  and MCP contracts do not change.

### Verification plan

- Storybook-test unset desktop actions at rest, hover, and keyboard focus;
  assigned values and mobile actions stay visible; priority and rollover remain
  visible; action order and card dimensions do not change.
- Planner-test identical card bounds and control order before/during a
  right-click menu, disabled inline editing while selected, empty-board click
  clearing, Escape clearing, and ordinary details activation.
- Re-run modifier range/toggle selection, clipboard actions, pointer/keyboard/
  touch task movement, board panning, mobile swipe exclusion, read-only state,
  responsive layout, accessibility, formatting, architecture, MCP parity,
  typecheck, tests, Storybook, and app build.

## Narrow follow-up: collapsed unset actions and card-level Repeat settings

Reviewed: 2026-08-07

### User outcome and current-pattern evidence

A user can scan only the properties a task actually has without empty actions
leaving gaps between Priority, List, and Labels. When the compact action row
wraps, every line begins at the same leading edge. A repeating task's repeat
glyph is the same size and interaction class as the other property actions and
opens the existing repeat settings in place.

The supplied authenticated Planner capture, shared `TaskCard`, task-card
stories, Planner and Tasks compositions, accepted compact-card research, and
the existing `TaskRecurrenceControl` were rechecked. This is a narrow
refinement of the accepted desktop quiet-action and anchored-property patterns;
additional competitor research would not change the integration. The current
opacity-only treatment leaves the full width of each unset control in the row,
and completion is a sibling of the wrapping property group, so subsequent
lines inherit a completion-width indent. Repeat is passive metadata with a
12 px glyph even though standard property actions use a 16 px glyph.

### Options, decision, and step delta

1. Keep reserved widths and reduce gaps with negative margins. Rejected because
   it preserves empty hit-target geometry and becomes fragile as values change.
2. Remove unset controls from the DOM. Rejected because touch access, stable
   property order, and keyboard discovery would diverge.
3. Keep unset controls in stable DOM order, collapse their visual boxes to zero
   width only at desktop fine-pointer rest, and restore them for card hover,
   `focus-within`, or selection. Chosen because assigned values become adjacent
   while touch controls and keyboard order remain intact.
4. Keep Repeat passive or route through task details. Rejected because every
   other card property opens an anchored editor and the extra details step is
   unnecessary.
5. Use a standard-size Repeat trigger with an anchored popover that reuses the
   existing recurrence editor and mutations. Chosen for consistent focus,
   error, offline, and conflict behavior.

Completion becomes the first child of the same wrapping action group instead
of a reserved leading column. Completing a task is unchanged. Editing repeat
changes from open task details -> open Repeat -> edit to click Repeat -> edit,
removing one navigation step.

### State, responsive, accessibility, and data contract

- Desktop fine pointers collapse only truly unset duration, List, due date, and
  Labels boxes. Hover, `focus-within`, and selected/context states restore the
  controls before interaction. Assigned values, Priority, completion, Repeat,
  reminders, checklist progress, and rollover never become hover-only.
- Touch and narrow layouts keep all writable actions visible. Completion keeps
  its existing effective target and joins the same flex-wrap sequence, so a new
  row starts at the action group's leading edge.
- Keyboard focus on the first stable action reveals the collapsed controls in
  their existing DOM order. The Repeat trigger has a task-specific accessible
  name; its popover opens with the repeat settings expanded, Escape closes it,
  and focus returns to the trigger.
- Loading keeps the recurrence surface labelled and busy. Pending mutations
  disable only recurrence controls. Offline, read-only, validation, conflict,
  and rollback messages reuse the existing recurrence behavior. A passive
  same-size Repeat glyph remains available when a card has no writable control.
- This changes presentation and entry points only. Recurrence storage,
  ownership, task versions, optimistic reconciliation, browser capability,
  schema, and MCP contracts do not change.

### Verification plan

- Storybook-test zero-width unset desktop controls, restored hover/focus
  controls, adjacent assigned values, mobile visibility, and shared leading-edge
  wrapping with completion as the first action.
- Storybook-test the 16 px Repeat trigger, expanded anchored recurrence editor,
  Escape/focus return, pending, offline, error, and narrow viewport behavior.
- Planner-test opening repeat settings from a card and retaining the existing
  recurrence summary and mutation behavior. Re-run context selection, task
  details activation, completion, drag, board pan, responsive layout,
  accessibility, formatting, architecture, MCP parity, lint, typecheck, unit,
  Storybook, and app build checks.

## Narrow follow-up: hours-and-minutes duration display and entry

Reviewed: 2026-08-03

### User outcome and frequency

A user can read multi-hour task estimates and day totals without converting a
large minute count, and can enter a larger estimate such as five hours directly.
Duration is a frequent planning property on task cards, contextual composers,
Quick Add, and task details. Success keeps the same clock trigger and anchored
editor while showing `6h 45m` instead of `405m` and accepting separate Hours and
Minutes values.

### Existing journey and regression surface

The user-provided 375 px production Planner capture, shared
`TaskDurationPicker`, task-card fallback metadata, mobile planning strip,
Quick Add details, Storybook interactions, and Planner end-to-end coverage were
inspected. The current flow is clock -> anchored editor -> preset or custom
minutes -> Save. It returns focus to the clock on cancellation, closes after a
successful save, and retains an attempted value with inline error on failure.

Adjacent regressions are compact action-row width, mobile day-strip width,
popover fit at 375 px, preset selection, task-detail and composer reuse, Quick
Add Escape handling, read-only presentation, pending/error behavior, remaining
time totals, and the existing 1-1,440 minute persistence boundary.

### Current pattern evidence

The accepted planned-time pattern in this document and ADR 0017 was revalidated
against the supplied production capture on 2026-08-03. It already chooses a
compact clock trigger, anchored editor, bounded custom value, keyboard focus
return, and property-scoped rollback. This request is a narrow representation
and input refinement inside that exact workflow, so additional external-product
research would not change the integration choice.

### Options and rejected alternatives

1. Keep minute-only display and entry. Rejected because values such as 300,
   360, and 405 impose avoidable mental arithmetic.
2. Accept one free-form string such as `5h 30m`. Rejected because parsing,
   partial input, mobile keyboards, and error guidance become less predictable.
3. Keep the existing picker and presets, format values as compact hours and
   minutes, and replace Custom minutes with separate numeric Hours and Minutes
   fields. Chosen because a user can enter `5` hours directly while validation,
   focus, persistence, and the anchored context remain explicit.

### Recommended integration and before/after steps

- Scan a multi-hour value: interpret `405m` becomes read `6h 45m`; no action or
  focus step is added.
- Enter five hours: open clock -> calculate and enter `300` -> Save becomes open
  clock -> enter Hours `5` -> Save, with the same three interaction steps.
- Presets remain 15m, 30m, 45m, and 1h. Existing smaller estimates remain
  minute-based. Exact-hour values omit a redundant `0m`.
- Task cards, field triggers, read-only metadata, mobile Backlog/day totals, and
  Quick Add use the same formatting and hours/minutes entry model.

### State, responsive, accessibility, and data contract

- **Entry, completion, cancellation, and focus:** the existing clock or field
  trigger opens the same anchored popover. Save combines the two fields;
  successful saves close, Escape cancels, and focus returns to the trigger.
- **Desktop, mobile, keyboard, and touch:** Hours and Minutes are separately
  labelled numeric fields with bounded whole-number input. They fit side by
  side inside the existing popover at 375 px and keep the existing 44 px
  triggers and actions. No motion is added.
- **Loading, empty, disabled, and read-only:** an unset writable value keeps the
  clock. Empty custom fields clear an existing estimate; zero or invalid totals
  receive inline guidance. Pending disables only this editor. Read-only rows
  show the formatted value without a mutation control.
- **Error, rollback, and destructive:** invalid input never calls persistence.
  A failed save keeps both attempted fields and the inline error while the
  authoritative value remains visible on the trigger. No destructive state is
  introduced.
- **Data and parity:** the browser continues to persist one integer
  `planned_minutes` value from 1 through 1,440. Ownership, entitlement,
  optimistic rollback, capability schemas, and MCP minute semantics do not
  change.

### Verification plan

- Add formatter coverage below one hour, exact hours, hours plus minutes,
  pluralized accessible text, and the 1,440-minute boundary.
- Add Storybook interactions for a multi-hour compact value, prefilled Hours
  and Minutes, custom save, invalid input, pending/error, field trigger, and
  375 px layout.
- Extend Planner end-to-end coverage to enter a multi-hour value without minute
  conversion and verify the task trigger plus mobile day total formatting.
- Re-run Quick Add, composer, task details, task-card, remaining-total,
  read-only, rollback, keyboard/Escape, responsive, accessibility, formatting,
  architecture, MCP parity, lint, typecheck, unit, Storybook, and app build
  checks.

## Narrow follow-up: immediate properties after local-first creation

Reviewed: 2026-08-08

### User outcome and frequency

A user can create a Planner task and immediately assign a label, List, due
date, checklist, or another canonical property without waiting for background
sync or receiving a transient not-found or version-conflict error. This is a
frequent capture-to-clarify sequence. Success keeps the newly created card
interactive and makes the first property change wait only for the required
create acknowledgement internally, with no user-visible retry step.

### Existing journey and regression surface

The local-first Planner create path, mutation queue, replica snapshot merge,
inline property controls, task inspector, sync protocol, ADR 0010, ADR 0013,
ADR 0017, and ADR 0021 were revalidated. Creation becomes durable in the local
replica before its server upload completes. Core edits already join that local
queue, but labels, due dates, Lists, checklists, recurrence, and reminders use
canonical task-system endpoints. Those requests can overtake the create upload.
The snapshot merge also preserves the optimistic task's missing or older
version after the server has returned the authoritative one.

This is a repair of the accepted local-first and independent-property pattern,
not a new workflow, so additional product comparison would not change the
decision. Adjacent risks are duplicate submission, stale sync responses
overwriting a newer property response, offline messaging, task-detail loading,
property-scoped optimism and rollback, duplicate Planner projections, focus,
and mock-mode determinism.

### Options and rejected alternatives

1. Disable property controls for a fixed delay after creation. Rejected because
   it adds an unexplained waiting state and cannot guarantee server readiness.
2. Retry failed property requests after a timer. Rejected because it masks the
   ordering bug, produces avoidable errors, and makes latency nondeterministic.
3. Sequence canonical property work behind the replica create upload and adopt
   the synced task version before sending it. Chosen because it preserves the
   existing zero-step interaction, server authority, and local-first contract.

### Recommended integration and before/after steps

- Before: create -> immediately choose a property -> error -> wait -> retry.
- After: create -> immediately choose a property -> the client orders create
  before property persistence -> success. The user loses one wait and retry;
  no control, modal, destination, or recurring step is added.
- Core local-replica edits remain immediate. A canonical property mutation uses
  the task's queue, awaits the active sync when needed, and submits the synced
  task ID and exact version.
- A replica snapshot adopts canonical task metadata when its task version is at
  least as new as the current projection, while a genuinely newer direct
  property response remains protected from a late older snapshot.

### State, responsive, accessibility, and data contract

- **Loading and pending:** the selected property keeps its existing optimistic
  or loading treatment while creation is acknowledged. The whole card is not
  disabled and no arbitrary timer is exposed.
- **Success, conflict, and rollback:** authoritative responses still determine
  task versions and values. A real conflict rolls back only the initiating
  property and uses existing guidance; a creation failure remains recoverable
  through the replica conflict state.
- **Offline and read-only:** existing offline-disabled canonical properties and
  read-only controls remain disabled. Local-replica-supported edits keep their
  current saved-on-device behavior. No false online success is introduced.
- **Responsive and input modes:** desktop, mobile, pointer, keyboard, touch,
  focus return, reduced motion, and destructive behavior do not change because
  the repair is inside mutation sequencing and reconciliation.
- **Data and parity:** task IDs, versions, ownership, entitlements, schemas,
  browser capabilities, MCP contracts, and storage remain unchanged. The
  canonical application service is still the authority.

### Verification plan

- Unit-test version-aware replica snapshot reconciliation for a just-synced
  create and for a late snapshot older than a direct property response.
- Browser-test create followed immediately by label, duration/priority, due
  date, and List assignment without a sleep or retry, including a delayed sync
  response that makes the former race deterministic.
- Open task details immediately and verify canonical property loading waits for
  creation rather than surfacing transient not-found errors.
- Re-run offline local edits, property-scoped rollback, duplicate projections,
  keyboard/focus, narrow viewport, formatting, architecture, MCP parity, lint,
  typecheck, focused unit and end-to-end tests, Storybook, and app build checks.

## Narrow follow-up: wrapped capture and complete card metadata

Reviewed: 2026-08-08

### User outcome and frequency

A user can read a long title while composing it, set every routine property
that applies before submitting a contextual task, and scan scheduled time,
priority, List, and Labels wherever that task is represented as a card or
Timeline block. Capture and task scanning are frequent. Success adds no
required decision, destination, modal, or standard-flow step: title-only Enter
submission remains unchanged and every added property stays optional.

### Existing journey and regression surface

The shared contextual `TaskComposer`, Braindump and day compositions, global
Quick Add safe-create path, `TaskCard`, `DayTimeline`, Planner/Tasks clients,
stories, and focused browser journeys were rechecked. The composer currently
uses a fixed one-line input and reveals only Priority, Planned time, and Due.
List and Labels are already loaded and editable immediately after creation,
but cannot be chosen in this pre-submit row. Planner task cards opt into the
persisted start-time line while Tasks-library cards do not. Timeline receives
only title, duration, start, and due time, so it cannot render existing
priority, List, or Labels.

Adjacent regressions are Enter and Command/Control+Enter submission, Escape,
focus restoration, long-title height, 375 px wrapping, portalled picker focus,
read-only/offline capture, idempotent retry after a committed create, partial
label-assignment failure, Planner/List placement independence, task-card
density, short and overlapping Timeline blocks, completed history, theme
contrast, and screen-reader metadata.

### Current pattern evidence

The accepted compact-card decision in this document, the global Quick Add
brief, ADR 0019, and the contextual Timeline extension in
`day-timeline-ux.md` were revalidated. They already require title-first capture,
progressively disclosed routine properties, stable compact property order,
independent List/placement semantics, persisted time above the title, and
complete canonical cards inside Plan. This change fills missing data and
presentation inside those exact patterns, so another external-product
comparison would not alter the integration.

### Options and rejected alternatives

1. Keep the one-line input and rely on horizontal scrolling. Rejected because
   the draft becomes unreadable before submission.
2. Open task details after every contextual create to set List or Labels.
   Rejected because it adds a recurring step and makes optional classification
   interrupt capture.
3. Put every advanced property in the composer. Rejected because recurrence,
   reminders, and checklists require a canonical task and are already
   progressively disclosed in details.
4. Grow a one-row textarea as text wraps, add compact List and existing-Labels
   controls beside the accepted routine actions, and use the existing
   idempotent create plus retryable label follow-up. Chosen.
5. Show metadata only in a Timeline tooltip or accessible name. Rejected
   because assigned properties would remain invisible to scanning users.
6. Render a quiet wrapping metadata row in Timeline blocks and enable the
   existing scheduled-time line in every task-card projection. Chosen.

### Recommended integration and before/after steps

- Long title: type while the text scrolls horizontally becomes type while the
  title wraps and the composer grows; step delta zero.
- Contextual List or Labels: create -> open details/card control -> assign
  becomes choose optional List/Labels -> create, removing one later edit while
  preserving title-only Enter.
- Scheduled time in Tasks: open details to find the saved start becomes scan
  `HH:mm` above the card title; step delta zero.
- Timeline metadata: open another projection/details to identify priority,
  List, or Labels becomes scan the same block; step delta zero.
- Plain Enter submits, Command/Control+Enter submits and opens details, Escape
  clears and blurs, and successful pointer submission returns focus to the
  wrapping title control exactly as before.

### State, responsive, accessibility, and data contract

- The title textarea starts at one 44 px row, wraps naturally, grows to a
  bounded height, then scrolls vertically. It has the same label, shortcuts,
  disabled/read-only state, draft retention, and outer-surface focus ring.
- Desktop and touch layouts expose List and Labels in stable order with the
  existing compact controls. Assigned names remain visible; unset controls use
  icons with complete accessible names. At 375 px the action group wraps from
  its leading edge and every control keeps an effective 44 px target.
- Label/List catalog loading and offline state disable only those unavailable
  choices. Title, Priority, Planned time, and Due retain their current offline
  behavior. No labels or Lists is a valid empty state.
- A successful task create clears the draft. If the separate label assignment
  fails after creation, the composer reports that partial outcome and offers a
  retry bound to the original task and idempotency key; it never repeats task
  creation. A failed create retains the complete draft and operation keys.
- Read-only prevents submission and property changes. Pending prevents Escape
  from discarding the active draft. Reduced motion and destructive behavior do
  not change.
- Timeline metadata uses visible text plus priority/List/label icons, wraps or
  truncates within a dense block, remains included in the accessible task
  description, and uses the existing muted treatment for completed work.
- Existing owner-scoped task create, List assignment, label assignment,
  priority, planned-start, and offline contracts remain authoritative. No
  schema, ownership, entitlement, browser capability, or MCP semantic changes.

### Verification plan

- Storybook-test long-title wrapping and bounded growth, Enter and modified
  Enter, Escape, focus return, List and multi-label selection, loading,
  read-only, offline, pending, partial-label retry, and 375 px action wrapping.
- Component-test scheduled time plus Timeline priority/List/label rendering,
  accessible descriptions, long names, more-label count, short blocks,
  completed state, and absent metadata.
- End-to-end test a Braindump draft with List and Labels through creation,
  ordinary title-only capture, scheduled time in Planner and Tasks cards, and
  visible priority/List/Labels in full and docked Timeline.
- Re-run task details, immediate property edits, placement/List independence,
  offline capture, rollback, accessibility, layout, formatting, architecture,
  MCP parity, lint, typecheck, unit tests, Storybook tests/build, application
  build, and focused desktop/mobile Planner and Tasks suites.

## Narrow follow-up: consume outside dismissal and hide unset priority

Reviewed: 2026-08-08

### User outcome and current-pattern evidence

A task-card user can dismiss an open property popover without the same pointer
press opening, selecting, dragging, or changing the card underneath. A desktop
user also sees only assigned properties at rest; **No priority** follows the
same quiet reveal rule as unset duration, List, due date, and Labels.

The shared Base UI popover wrapper, TaskCard action slots, property stories,
and Planner/Tasks pointer journeys were rechecked. Base UI's current Popover
documentation confirms that a Backdrop is the overlay beneath an open popover;
the shared transparent backdrop consumes the dismissal sequence and stops its
portal event from bubbling into the task card. This is a narrow correction of
the accepted anchored-property and quiet-unset-control patterns, so another
competitor comparison would not change the decision.

### Options, decision, and step delta

1. Close on outside press and allow the browser click to continue. Rejected
   because one gesture then performs two unrelated actions.
2. Require Close buttons on every compact property popover. Rejected because
   it adds a recurring step and visual control to reversible anchored pickers.
3. Make task property popovers consume outside pointer interaction while
   retaining outside dismissal and Escape. Chosen because the first press only
   closes; the next deliberate press can activate the underlying target.
4. Keep the neutral no-priority ring always visible. Rejected because the user
   has no assigned value and every other unset property is quiet at desktop
   rest.

The standard property flow and step count remain unchanged. Outside dismissal
changes from **press -> dismiss plus underlying action** to **press -> dismiss**.
No-priority stays in stable DOM/focus order, collapses at desktop fine-pointer
rest, and reveals on card hover, `focus-within`, or selection.

### State, responsive, accessibility, and data contract

- **Keyboard/focus:** Escape closes and returns focus to the trigger. Tab order
  remains priority after completion even while its desktop box is collapsed.
- **Pointer/touch:** the first outside press is consumed. Touch keeps every
  writable unset property visible; no long-press or swipe behavior changes.
- **Loading/error/disabled/read-only/rollback:** busy pickers retain their
  existing dismissal rules and recovery. Read-only cards do not gain an unset
  action. No mutation or rollback is caused by dismissal.
- **Reduced motion/destructive/data:** no new animation, destructive action,
  schema, owner input, persistence, browser capability, or MCP contract.

### Verification plan

- Browser-test outside clicking a second control: the popover closes and the
  underlying action does not run until a second click.
- Update unset-control stories and static coverage so no priority collapses at
  desktop rest, reveals on focus/hover, stays visible on mobile, and assigned
  priority remains visible.
- Re-run Planner and Tasks details, drag, modifier selection, property save,
  Escape/focus return, 375 px touch, accessibility, format, architecture, MCP,
  lint, typecheck, Storybook, app build, and focused browser checks.

## Narrow follow-up: vertically centered capture prompt

Reviewed: 2026-08-08

### User outcome and current-pattern evidence

A user sees **Add a task** and **Add a thought** centered in their compact
capture cards before typing. This is visible on every Planner and Braindump
visit and changes no capture step.

The supplied authenticated desktop capture, shared `TaskComposer`, DayColumn
and Braindump stories, and focused Planner layout coverage were inspected. The
textarea is fixed to a 44 px first row with a 20 px line box, but desktop
breakpoints reduce its vertical padding from 12 px to 8 px. Textareas lay out
the line from the content area's start, so the remaining space sits below the
prompt instead of centering it. This is a narrow correction of the accepted
compact composer pattern; external workflow research would not change it.

### Options, decision, and step delta

1. Reduce the capture card to the current 36 px text-and-padding total.
   Rejected because it weakens the established 44 px touch target.
2. Add a flex wrapper around the textarea. Rejected because textarea wrapping,
   height measurement, paste handling, focus, and submission already work
   without another layout surface.
3. Keep the 44 px row and use equal 12 px vertical padding around its 20 px
   line at every breakpoint. Chosen because the prompt and first typed line
   center exactly while bounded multiline growth retains the same behavior.

Before and after remain composer -> type -> Enter or submit. Step delta: zero.

### State, responsive, accessibility, and data contract

- **Desktop, mobile, pointer, keyboard, and touch:** the idle placeholder and
  first line share one centered 44 px row. Focus, Enter, modified Enter,
  Escape, paste, submit, and focus restoration do not change.
- **Wrapping, long text, loading, error, disabled, read-only, and rollback:**
  growing textarea measurement continues to include the same padding and 160
  px maximum. Action disclosure and every async state retain their geometry.
- **Motion, destructive, and data:** no motion, destructive action, schema,
  owner input, persistence, browser capability, or MCP contract changes.

### Verification plan

- Storybook-test the 44 px row, equal 12 px padding, and 20 px line height, then
  retain long-title growth and narrow-view interaction coverage.
- Browser-test both the Planner and Braindump composers at desktop and retain
  the existing 375 px layout, accessibility, focus, capture, and wrapping
  checks.
- Run formatting, architecture, MCP parity, lint, typecheck, unit and
  Storybook tests, focused layout/theme browser coverage, and the app build.

## Narrow follow-up: task drag performance

Reviewed: 2026-08-10

### User outcome and frequency

A user can pick up and move tasks through Planner, Braindump, weekly Backlog,
and Plan without the application freezing as the task collection grows. Drag
and drop is a frequent planning action. Success keeps the existing card-surface
pickup, insertion preview, drop, cancellation, and alternative controls while
removing main-thread work that scales quadratically with rendered drop targets.

### Existing journey and regression surface

The supplied production performance trace and the shared Planner drag adapter
were inspected. The standard pointer flow remains press non-interactive card
space -> cross the 5 px activation threshold -> choose an insertion -> drop.
Touch retains its 250 ms hold and keyboard retains the card-level Move control.
The standard-flow step delta is zero.

In the trace, activation led to a 2.73-second main-thread task. Collision
recomputation accounted for 98.5% of that task and repeated whole-document
selectors accounted for about 91%. Fresh droppable metadata and enabling every
card insertion target during the drag-start render each caused the drag library
to recompute the complete target registry; the custom detectors then searched
the document again for every target. Layout, paint, and garbage collection were
not the primary cost.

The regression surface is pointer and touch activation, upper/lower-card and
terminal insertion targeting, the source ghost, empty destinations, keyboard
movement and announcements, Timeline drops, details clicks, property-control
exclusion, board panning, read-only and incomplete-range disabling, drop-only
persistence, optimistic rollback, and focus fallback.

### Current pattern evidence

The accepted drag contract in this document, ADR 0019, ADR 0020, and the
exclusive Braindump placement brief remains exact: direct manipulation keeps a
keyboard and picker alternative, opens only the destination insertion gap,
persists only on drop, and rolls back only the failed move. This correction
changes internal collision bookkeeping inside that established interaction, so
additional external-product research would not change the integration choice.

### Options and rejected alternatives

1. Virtualize or hide task projections only while dragging. Rejected because it
   would alter the accessibility tree, visible context, focus, and valid
   destinations.
2. Remove the precise card-half and terminal insertion targets. Rejected
   because it would make the interaction faster by weakening accepted drop
   behavior.
3. Keep per-target document selectors and only throttle pointer events.
   Rejected because the measured multi-second work is triggered by registry
   updates as well as pointer movement and would still scale poorly.
4. Keep droppable metadata referentially stable, leave pointer insertion
   targets registered between drags, and calculate collisions from each
   droppable's already measured shape and data. Chosen because it removes the
   repeated registry churn and document scans without changing any target or
   user-visible state.

### Recommended integration and before/after steps

Before and after, pointer, touch, and keyboard movement use the same pickup,
destination, drop, and cancellation steps. The source task remains the moving
object; only the matched insertion gap expands; persistence still begins after
drop. Internally, a Planner render no longer replaces equivalent drag metadata,
and collision detectors consume the target instance supplied by the drag
manager instead of rediscovering it through the document.

### State, responsive, accessibility, and data contract

- Desktop, 375 px mobile, touch, keyboard, and reduced-motion behavior remains
  unchanged. The pointer optimization does not remove the mobile ellipsis,
  details placement field, keyboard Move control, focus ring, or announcements.
- Loading, empty, disabled, selected, read-only, incomplete-range, and pending
  destinations keep their current eligibility. Empty space and the natural area
  below the last task retain their exact terminal index.
- Stationary clicks still open details; completion, property, editable, link,
  context-menu, and marked no-drag descendants never start movement.
- Success remains quiet and reversible. Error, rollback, offline outbox, and
  destructive behavior do not change.
- No task field, placement value, ordering command, ownership rule,
  entitlement, persistence, browser capability, schema, or MCP contract
  changes.

### Verification plan

- Unit-test collision targeting from supplied droppable geometry and data,
  including card halves, live and initial rectangles, invalid targets, and
  keyboard exclusion, without document queries.
- Add a deterministic dense Planner pointer regression that exercises pickup,
  movement, and drop under a catastrophic long-animation-frame ceiling while
  retaining exact insertion and announcement assertions.
- Re-run existing pointer control exclusion, stationary details click,
  upper/lower and terminal insertion, cross-day and Braindump movement,
  keyboard cancellation, touch hold, read-only, rollback, Timeline, and board
  pan coverage.
- Run formatting, architecture, MCP parity, lint, typecheck, unit tests,
  Storybook checks/build, the app build, and focused desktop/mobile Planner
  browser suites.

CI revalidation on 2026-08-14 found the unchanged wall-clock Long Tasks probe
alternating between success and repeated 1.1-1.4 second failures on standard
shared runners. It remains directly runnable and part of the complete manual
browser matrix, but is excluded from ordinary pull-request smoke. Deterministic
collision-unit coverage and stable functional pointer checks remain
merge-blocking; no product interaction or accepted performance implementation
changed.

## Narrow follow-up: legible completed-task treatment

Reviewed: 2026-08-10

### User outcome and frequency

A user can scan completed task titles without reading through a strike, while
completed work remains slightly quieter than active work. Completed cards are
reviewed frequently in Planner, Braindump, Plan, and Tasks. Success means the
shared card keeps normal title decoration and reduces opacity by exactly 10%
at rest. There is no new entry point, action, focus transition, or standard-flow
step.

### Existing journey and regression surface

The shared `TaskCard`, its completed Storybook state and static contract, the
Planner completed-card browser journey, ADR 0017, ADR 0020, and the product UI
guidelines were revalidated. Completion currently applies a title strike and
70% card opacity, then restores full opacity on hover, `focus-within`, or
selection. The filled checked Reopen control, accessible Reopen name, completed
card state, and Completed grouping already communicate completion without the
strike.

The regression surface is active and completed titles, Planner/Braindump/Plan/
Tasks consistency, earlier-day de-emphasis, selected cards, hover and keyboard
focus restoration, read-only cards, long titles, metadata contrast, narrow
layouts, and reduced motion.

### Current pattern evidence

The accepted compact-card pattern already keeps completed work legible but
quieter and restores full opacity during interaction. The explicit product
decision changes only the strength of that existing presentation. It does not
introduce a workflow or alter information hierarchy, so additional external
product research would not change the integration choice.

### Options and rejected alternatives

1. Keep the strike and increase opacity. Rejected because the title remains
   unnecessarily harder to scan.
2. Remove the strike and keep 70% opacity. Rejected because the requested 10%
   reduction is 90% opacity and retains more metadata contrast.
3. Remove the strike, render completed cards at 90% opacity, and retain the
   existing full-opacity hover, focus, and selection states. Chosen because it
   preserves the established structural completion cues and interaction
   feedback with no new surface or step.

### Recommended integration and before/after steps

Before and after, a user activates the same completion control and may reopen
the task through the same control. The title loses only its strike decoration;
the shared completed card changes from 70% to 90% opacity at rest. Active
earlier-day cards and composers keep their separate 70% de-emphasis. Standard
flow step delta: zero.

### State, responsive, accessibility, and data contract

- Desktop, mobile, pointer, touch, keyboard, read-only, long-title, and narrow
  layouts use the same shared presentation. Hover, `focus-within`, and selected
  cards restore full opacity; reduced motion removes only the existing opacity
  transition.
- The filled checked Reopen control and completed grouping/state keep
  completion structural and labelled instead of depending on green alone.
- Loading, empty, error, disabled, optimistic rollback, and destructive
  behavior do not change because this presentation appears only after the
  existing task state is available.
- Task persistence, versions, ownership, entitlement, schemas, browser
  capabilities, and MCP contracts do not change.

### Verification plan

- Static shared-component coverage asserts that a completed title has no
  `line-through`, the card owns the 90% completed treatment, earlier-day
  de-emphasis remains 70%, and hover/focus/selection restore full opacity.
- Storybook checks the completed state at desktop and narrow widths, including
  the filled Reopen control and unstruck long-title rendering.
- Focused Planner browser coverage completes a task and verifies computed 90%
  rest opacity, normal text decoration, full-opacity hover/focus, and unchanged
  earlier-day active-card/composer de-emphasis.
- Re-run shared UI tests, accessibility, formatting, architecture, MCP parity,
  lint, typecheck, Storybook, the app build, and focused Planner browser checks.

## Narrow follow-up: priority flag indicator

Reviewed: 2026-08-14

### User outcome and frequency

People can recognize priority as an importance marker wherever task priority
appears. Priority is scanned frequently and changed occasionally from task
cards, details, capture, filters, menus, and planning summaries. Success means
the existing circle is replaced consistently by the Lucide
`FlagTriangleRight` icon while the current labels, colors, and picker behavior
remain unchanged.

### Existing journey and regression surface

The shared `TaskPriorityIndicator`, its Storybook coverage, task-card tests,
Planner and Tasks priority interactions, current product UI guidance, and ADRs
0017, 0018, 0020, 0021, and 0029 were revalidated. Every production surface
already consumes the shared indicator, so the standard flow remains open the
existing priority picker and choose a named value. The step-count delta is
zero. The regression surface is assigned and no-priority rendering, task cards,
task details, Quick Add, inline composers, context menus, task filters, Timeline
metadata, progress breakdowns, narrow layouts, dark mode, and read-only rows.

### Current pattern evidence

Uredan already requires Lucide for interface icons and requires priority to
retain visible text or an accessible name instead of relying on color. The
existing shared picker already owns pointer, touch, keyboard, focus return,
pending, error, disabled, and rollback behavior. This follow-up changes only
the indicator geometry within that exact accepted interaction, so external
workflow research would not change the integration choice.

### Options and rejected alternatives

1. Replace circles independently at each call site. Rejected because task
   cards, filters, menus, and summaries could drift in color or accessibility.
2. Use a filled generic `Flag` or custom flag artwork. Rejected because the
   requested `FlagTriangleRight` is available in the accepted Lucide set and
   needs no new asset or icon policy.
3. Replace the shared indicator with `FlagTriangleRight` and retain the existing
   semantic priority colors and labels. Selected because it changes every
   current surface consistently without adding a control or behavior branch.

### Recommended integration and before/after steps

The shared indicator renders one 16 px `FlagTriangleRight`. Low, medium, and
high retain their existing information, warning, and high-priority colors; no
priority uses the neutral current foreground without implying an assigned
value. Picker options keep visible names, and icon-only triggers keep their
complete accessible names and hover titles. Entry, selection, cancellation,
Escape dismissal, and focus return are unchanged; standard-flow step delta is
zero.

### State, responsive, accessibility, and data contract

- Desktop, 375 px mobile, pointer, touch, keyboard, focus, read-only, disabled,
  loading, pending, error, and rollback states keep the existing shared control
  geometry and behavior. The icon adds no animation, so reduced-motion behavior
  is unchanged.
- Empty/no-priority remains a neutral flag paired with visible or accessible
  `No priority` text. Assigned priority remains named in every accessible label
  or adjacent visible option, so color is never the only meaning.
- There is no destructive or permission state. No task value, ownership,
  entitlement, persistence, browser route, capability, schema, or MCP contract
  changes.

### Verification plan

- Update the shared Storybook interaction to assert the no-priority flag and
  semantic color classes for assigned flags while retaining accessible names.
- Update static task-card coverage to assert the Lucide flag instead of circle
  styling, then run the shared UI tests and Storybook interactions.
- Re-run focused Planner and Tasks priority journeys, including 375 px and
  desktop rendering, followed by formatting, architecture, MCP, lint,
  typecheck, and the relevant build gates.

## Narrow follow-up: near-transparent completed-card surfaces

Reviewed: 2026-08-11

### User outcome and frequency

Completed work recedes visually like the already accepted future
planned-repeat projection while its title and actions remain readable. People
encounter this state after every completion and whenever they expand completed
work in Planner, Braindump, Plan, or Tasks. Success means the shared completed
card uses the future projection's 35% muted surface at rest without fading its
foreground content. There is no new entry point, action, focus transition, or
standard-flow step.

### Existing journey and regression surface

The shared `TaskCard`, future `PlannedRepeatProjection`, completed Storybook
state, Planner browser journey, ADR 0030, and product UI guidelines were
revalidated. The current completed card uses 90% whole-card opacity and returns
to full opacity on hover, `focus-within`, or selection. The future projection
uses `bg-muted/35` with legible foreground content and no interaction.

The regression surface is active and completed cards across every projection,
earlier-day de-emphasis, selected cards, hover and keyboard focus restoration,
read-only cards, long titles, metadata contrast, narrow layouts, dark mode,
reduced motion, and completion rollback.

### Current pattern evidence

The future planned-repeat projection is an accepted Uredan pattern for making
a task-shaped surface clearly provisional and visually quiet without fading
its readable content. The explicit product decision reuses that exact surface
strength for completed cards. This is a narrow visual-state correction with no
workflow or information-hierarchy change, so external product research would
not alter the choice.

### Options and rejected alternatives

1. Keep 90% whole-card opacity. Rejected because completed work does not recede
   enough from active work.
2. Reduce whole-card opacity to 35% or 40%. Rejected because it also fades text
   and controls, weakening contrast and making enabled controls look disabled.
3. Reuse the future projection's 35% muted surface, retain normal foreground
   opacity, and restore the opaque card surface on hover or focus. Chosen
   because it achieves the requested near-transparency with the existing
   semantic pattern and preserves legibility.

### Recommended integration and before/after steps

Before and after, a user completes and reopens a task through the same control.
The completed card changes from 90% whole-card opacity to `bg-muted/35` at
rest. Hover and `focus-within` restore `bg-card`; selection retains its stronger
opaque selection surface. Earlier-day active cards and composers keep their
separate 70% whole-card de-emphasis. Standard-flow step delta: zero.

### State, responsive, accessibility, and data contract

- Desktop, mobile, pointer, touch, keyboard, read-only, long-title, narrow,
  dark, and 200% zoom layouts use the same shared presentation. The foreground
  is never faded, so completion remains readable and controls do not resemble
  a disabled state.
- The filled checked Reopen control and completed grouping/state keep
  completion structural and labelled instead of depending on surface color.
- Loading, empty, error, disabled, optimistic rollback, and destructive
  behavior do not change. Reduced motion removes the existing background
  transition without changing either stable state.
- Task persistence, versions, ownership, entitlement, schemas, browser
  capabilities, and MCP contracts do not change.

### Verification plan

- Static shared-component coverage asserts the completed 35% muted surface,
  opaque hover/focus and selection states, unstruck title, and unchanged 70%
  earlier-day de-emphasis.
- Storybook checks the completed state and long title at desktop and narrow
  widths, including the filled Reopen control and computed surface transition.
- Focused Planner browser coverage completes a task and verifies the resting
  surface, unchanged foreground opacity and title decoration, opaque hover and
  focus treatment, and unchanged earlier-day card/composer de-emphasis.
- Re-run shared UI tests, accessibility, formatting, architecture, MCP parity,
  lint, typecheck, Storybook, the app build, and focused Planner browser checks.

## Narrow follow-up: consistent task-action emphasis

Reviewed: 2026-08-26

### User outcome and frequency

People can scan task-card and task-composer actions without neutral property
icons appearing to have different importance. Task actions are encountered on
every Planner, Braindump, Plan, and Tasks visit; contextual creation is frequent.
Success means neutral property and attachment actions use one muted foreground,
while Complete and the creation Add action use the full text foreground. Assigned
semantic states, including priority and label colors, retain their meaning.

### Existing journey and regression surface

The shared `TaskCard`, `TaskComposer`, compact property controls, current stories,
and static component tests were revalidated. Completing remains activate the
check control; creating remains type a title and press Enter or activate Add.
The task-composer action row currently gives most unset property actions muted
foreground, lets Attachment inherit full foreground, and lets the no-List glyph
apply its separate Stone token. The task-card Complete control is explicitly
muted even though it is the row's primary action. Standard-flow step delta is
zero. The regression surface is active/completed cards, contextual composers,
light/dark themes, 375 px wrapping, keyboard focus, touch targets, disabled and
read-only states, and assigned semantic property colors.

### Current pattern evidence

The accepted compact-card decisions in this document already distinguish quiet
routine property actions from the structurally explicit Complete/Reopen control.
The shared ghost button defines full `text-foreground`, while compact property
pickers consistently opt into `text-muted-foreground`. The current discrepancy
comes from two local overrides inside those exact components, so additional
external workflow research would not change the insertion point or hierarchy.

### Options and rejected alternatives

1. Make every action full foreground. Rejected because routine property actions
   would compete with Complete and Add.
2. Make every action muted. Rejected because it would flatten the primary
   completion and submission affordances into secondary metadata controls.
3. Keep neutral property and attachment glyphs muted, explicitly keep Complete
   and Add at full foreground, and preserve assigned semantic colors. Selected
   because it restores the existing hierarchy without changing behavior.

### Recommended integration and before/after steps

Attachment adopts the same muted foreground as unset Priority, Planned time,
List, Due date, and Labels. The neutral List glyph inherits its control's current
foreground instead of applying an independent Stone token. Complete and Add use
the full foreground token explicitly so they remain white-equivalent on dark
themes and dark-equivalent on light themes. Reopen retains its filled success
treatment, and assigned priority, label, List, due, and status semantics remain
unchanged. Entry, activation, cancellation, and focus return are unchanged;
standard-flow step delta is zero.

### State, responsive, accessibility, and data contract

- Desktop, 375 px mobile, pointer, touch, keyboard, focus, disabled, read-only,
  loading, error, and rollback states retain existing control geometry and
  behavior. Disabled opacity still composes with the chosen foreground token.
- Light, dark, and approved themes resolve through semantic foreground tokens;
  no hard-coded color is added. Icons add no motion, so reduced-motion behavior
  is unchanged.
- Accessible names, hover titles, DOM order, touch targets, destructive behavior,
  task values, ownership, entitlement, persistence, browser routes, schemas, and
  MCP contracts do not change.

### Verification plan

- Extend shared TaskComposer Storybook coverage to compare computed neutral
  action colors and confirm Add resolves to full foreground in light and dark
  themes, including the 375 px layout.
- Extend shared TaskCard coverage to pin Complete to full foreground while
  retaining the completed success treatment, accessible names, and disabled
  behavior.
- Re-run shared UI tests, Storybook interactions and accessibility, focused
  Planner browser coverage, formatting, architecture, MCP parity, lint,
  typecheck, and relevant builds.

## Narrow follow-up: Braindump placement and aligned leading-row icons

Reviewed: 2026-08-26

### User outcome and frequency

Someone scanning a mixed Tasks result can tell at a glance which rows are still
unplanned Braindump capture and which already hold a day, a Backlog week, or a
duration, and the planned-date value above the title reads as one item rather
than an icon floating above its own date. Reading a mixed result list is a
frequent planning and triage action. Success means placement is visible without
opening details, Braindump's existing Inbox glyph carries that meaning, and no
new action, destination, or step is added.

### Existing journey and regression surface

The running mock app, the shared `TaskCard`, its Storybook stories and shared
tests, and the Tasks composition in `tasks-client.tsx` were inspected on
2026-08-26 at 1280 px and 375 px. Tasks results already print a planned day,
scheduled start, planned duration, and checklist total in the leading row above
the title, and the Braindump rail beside those results renders the same card
without that row. Before this follow-up a Braindump result is indistinguishable
from a Backlog result that simply has no duration, and the library's planned-date
trigger nudges only its date text down by 4 px, leaving its calendar glyph
optically 4 px high inside the same button.

The journey remains open Tasks, read a row, and use the same inline property,
completion, details, drag, or keyboard controls. The standard-flow step delta is
zero. The regression surface is the leading row's separator sequence, planned
day and scheduled start values, duration and checklist totals, the automatic
duration progress indicator, cards with no leading metadata, Planner and
Braindump projections that must stay unchanged, title spacing and wrapping,
44 px mobile and 32 px desktop control targets, accessible card summaries, and
read-only, completed, and selected surfaces.

### Current pattern evidence

The unified task timing row follow-up above already owns this row: it places
placement and duration values above the title, keeps each control's full touch
geometry while nudging the visible text so its insets are equal, and adds a
separator only between two visible values. The accepted exclusive-placement
decision in [Exclusive Braindump placement UX](./exclusive-braindump-placement-ux.md)
already makes Braindump one of three mutually exclusive execution destinations,
and the product UI guidelines already reserve the Inbox glyph for Braindump as a
destination in its panel, navigation, and planning controls. This follow-up
applies those exact accepted patterns to a surface that mixes placements, so an
external product comparison would not change the hierarchy or interaction.

### Options and rejected alternatives

1. Print a visible **Braindump** word beside the icon. Rejected because the
   leading row is reserved for compact values and ADR 0038 keeps card metadata
   icon-only apart from an assigned List or Labels name.
2. Show the placement as a List-style action in the second row. Rejected
   because Braindump is an execution destination, not List membership, and the
   guidelines explicitly forbid an unassigned task inheriting the Braindump icon
   as a List.
3. Make the indicator an interactive placement trigger. Rejected because
   placement already has drag, the mobile ellipsis, the context menu, and the
   task-details **Plan for** field; a fourth control would duplicate an existing
   capability without shortening the flow.
4. Give the Inbox glyph the leading placement slot as a passive indicator, and
   let the existing separator logic join it to any duration. Selected because a
   Braindump row then reads exactly like a planned row with its date replaced,
   and every editor stays where it already is.
5. For the misaligned trigger, translate the whole planned-date button instead
   of its contents. Rejected because a 44 px mobile target would then overhang
   the title row and lose taps to the details surface. The shared row nudges the
   trigger's icon and text together and leaves the button box untouched.

### Recommended integration and before/after steps

A task with no planned day and no Backlog week shows the Inbox glyph where a
planned date would print, followed by the existing separator and any duration or
checklist total. It is passive, exposes **In Braindump** as its accessible name,
and joins the card's accessible metadata summary ahead of other values. Surfaces
already scoped to Braindump — the desktop rail and the Planner panel — do not set
the flag and keep their current card, so nothing there gains a row. A planned or
Backlog task is unchanged. The planned-date trigger keeps its size, hit area,
popover, and focus return; only its glyph moves onto the value's optical line.
Step delta: zero.

### State, responsive, accessibility, and data contract

- Desktop and 375 px keep the same leading row: 44 px mobile and 32 px desktop
  targets for interactive values, and a passive 12 px glyph for placement. A
  Braindump row that previously had no leading metadata now uses the same row
  height as its neighbours instead of the taller unrowed title inset.
- Keyboard order, focus rings, popover focus return, drag, day swipe, pointer
  targets, and reduced-motion behavior do not change; the indicator adds no
  focus stop.
- The indicator is `role="img"` with a text name, so meaning never depends on
  the glyph alone, and `getTaskMetadata` reports **In Braindump** for alternate
  presentations.
- Loading, empty, error, disabled, read-only, optimistic rollback, offline, and
  destructive behavior do not change. The flag is derived from the placement the
  server already returns; nothing is stored or mutated.
- No task value, ownership, entitlement, persistence, browser route, application
  capability, or MCP contract changes.

### Verification plan

- Shared markup coverage asserts the indicator appears above the title, joins a
  duration through exactly one separator, stays absent when the flag is unset,
  and reaches the accessible metadata summary.
- Storybook covers Braindump with and without a duration, a Braindump-scoped
  projection with no row, and measures that the library planned-date trigger's
  icon and value share one vertical center above the title.
- Tasks browser coverage asserts a Braindump result carries the indicator, a
  Backlog and a planned result do not, the desktop rail projection stays
  unrowed, and the planned-date icon and value stay centered together.
- Re-run shared UI tests, Storybook accessibility, formatting, architecture,
  MCP parity, lint, typecheck, and the app build.

## Narrow follow-up: date-relative Planner completed disclosure

Reviewed: 2026-09-06

### User outcome and frequency

People reviewing a previous Planner day can see what they finished without
opening a disclosure. People working Today or a future day keep remaining work
in front, with completed rows one expand away. This is the resting state of an
existing per-column control, encountered whenever a day has completed tasks.
Success means previous days start expanded, Today/future/Backlog start
collapsed, local expand/collapse still works, and completion itself stays one
action.

### Existing journey and regression surface

Planner columns already group completed tasks behind **Completed, _n_**. The
current product and compact-card follow-up start that group expanded on every
day, while Braindump stays collapsed and lazily loads history. Completing a
visible task is one action. Opening a collapsed group and reopening is two
actions. Adjacent regressions are remaining-minute totals, dense-day geometry,
keyboard complete/reopen, selection after completion, completed-card surfaces,
past-day de-emphasis, weekly Backlog, Plan/Timeline (which do not use this
disclosure), List sections, and 375 px single-day navigation.

The current `DayColumn` disclosure, Planner stories, shared component tests,
and Planner completion e2e were inspected. Mock planner data uses a fixed
Today of 2026-07-27. No live authenticated account was required.

### Current pattern evidence

This revises the default of an accepted Planner disclosure rather than adding
a workflow. [Task library UX](./task-library-ux.md) already chose a collapsed
Planner completed group so historical work stays one expand away.
[Compact task-card controls](#user-outcome-and-frequency) later expanded that
group by default so completed context could be scanned immediately. Braindump
already starts collapsed. Things keeps finished work out of Today via Logbook;
Todoist Today also hides completed tasks by default. Sunsama keeps completed
rows in the day, which remains useful for reviewing a previous Uredan day.
Additional live competitor passes would not change the date-relative split:
remaining-work days stay collapsed, review days stay expanded.

### Options and rejected alternatives

1. Keep every Planner day expanded. Rejected because Today and future days
   bury remaining work under finished rows.
2. Collapse every Planner day, including previous days. Rejected because
   reviewing yesterday would add a disclosure step before completed work is
   visible.
3. Auto-expand when the owner completes a task during the session. Rejected
   because that would dump earlier completed rows back onto Today as soon as
   one more task is finished.
4. Date-relative default on the existing disclosure: previous days expanded,
   Today/future/Backlog collapsed, local toggle unchanged. Chosen because it
   uses the current control, keeps completion at one action, and matches how
   people use current vs historical days.

### Recommended integration and before/after steps

- No new surface, destination, or recurring step.
- Standard completion stays one action. On a collapsed day the row leaves the
  active list and the **Completed, _n_** count updates.
- Previous-day completed scan stays one step (already visible).
- Today/future completed scan is disclosure → review, `+1` versus the previous
  expanded default, matching Braindump and the original task-library choice.
- Local expand/collapse, remaining-minute totals, and reopen-after-expand are
  unchanged.

### State, responsive, accessibility, and data contract

- **Entry/completion/focus:** the disclosure remains the existing ghost
  button. Completing does not open it. Reopening a hidden completed task
  requires expanding first, then Reopen; focus fallback after that reopen is
  unchanged.
- **Desktop/mobile:** the same per-column default applies to the rolling
  desktop week and the selected mobile day. Weekly Backlog is not a previous
  day, so it starts collapsed.
- **Keyboard/touch:** the disclosure stays a named button with
  `aria-expanded`. No new shortcut.
- **Loading/empty:** no completed rows means no disclosure. The empty day
  remains composer-only.
- **Error/rollback:** failed completion keeps the active row and its focus.
- **Read-only:** the disclosure still toggles locally; mutation controls stay
  disabled.
- **Data/parity:** presentation-only. No schema, owner, entitlement, browser
  capability, or MCP contract changes.

### Verification plan

- Shared DayColumn markup and Storybook: Today/future start
  `aria-expanded="false"` with completed titles absent; a past day starts
  expanded; local toggle still hides and shows the group.
- Planner e2e: complete a future-day task and assert the disclosure starts
  collapsed; expand to reopen; complete on Today and inspect completed-card
  treatment after expand; keep a previous-day column expanded for review;
  dense-day geometry still places the disclosure below the last active card.
- Re-run DayColumn stories, shared UI tests, focused Planner completion
  journeys, formatting, architecture, MCP parity, lint, typecheck, and the app
  build.

## 2026-11-07 accessible visible-value labels

### User outcome and existing journey

People using speech input and screen readers must be able to identify the same
compact property, date, progress, work-kind, source, and icon controls that a
sighted user sees. These are existing frequent Planner and task-editing paths;
entry, completion, cancellation, and the standard flow retain zero extra steps.
The adjacent regression surface includes picker focus return, calendar day
selection, Timeline keyboard placement, read-only rows, and narrow touch targets.

### Evidence and options

Revalidated ADR 0017 and the accepted compact-control and keyboard-accessibility
research against the shared components, their interaction stories, and PR #756's
browser logs. Storybook 10.6.6 resolves axe-core 4.14, which makes the visible-label
check report abbreviated values and names that omit other visible text. The
local Calendar stories reproduce the failures. This repairs the exact accepted
patterns; a new workflow or competitor comparison would not change the choice.
Brand guidance, the Stone tokens, Figtree, logo assets, icons, and radii remain
applicable. The existing public primitives already have colocated stories.

Keeping mismatched names or disabling the accessibility rule was rejected.
Expanding visible labels was rejected because it changes compact-row density.
Keep the visible controls and include their actual text in accessible names;
use visible Timeline content as its name and retain fuller instructions as a
description. Closing the duration picker explicitly returns focus to its
trigger unless another picker is already open, preserving rapid property edits. Calendar day names retain date context with numeric day values.

### State and input contract

Desktop and 375 px layouts, pointer, touch, keyboard shortcuts, tab order,
Escape, and focus return keep their existing semantics. Loading, empty,
disabled, read-only, offline, pending, and error states receive the same naming
repair whenever their control is rendered. Reduced motion remains immediate;
no new animation or destructive action is introduced. Existing optimistic
rollback, ownership, server authority, and browser/MCP capabilities are
unchanged: accessible labels and focus are presentation only.

### Verification plan

Run all shared Storybook interaction and accessibility cases, including compact
and field variants, unset values, custom-icon saving/disabled states, numeric
calendar selection, nested pickers, source counts, and Timeline metadata. Retain
assertions for picker save/Escape focus return and responsive control geometry.
Then run the root formatting, architecture, environment, MCP, recovery, lint,
type, unit, database, Storybook build, production-build, and browser smoke gates.
Use the existing CI PostgreSQL and desktop/mobile browser lanes as final merge
qualification. Live production identities are unnecessary for this mock-data
presentation repair.
