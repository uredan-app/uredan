# Planner and task-library interaction polish UX impact

Status: implementation gate

Reviewed: 2026-08-05

Decision: [ADR 0019](../adr/0019-exclusive-braindump-placement.md)

## User outcome and frequency

A user can capture from Braindump while planning or working in Tasks, see an
unclipped task/composer focus treatment, reorder a two-task list by dropping
the first task naturally below the second, assign Lists and labels without
waiting for a round trip, and open a List or its creation editor without losing
context. These are frequent desktop planning and organization actions. Success
keeps every standard flow at the same step count while making its result
immediate and spatially predictable.

The 2026-08-05 follow-up makes the authenticated header mark the persistent
desktop Braindump toggle on Planner and Tasks. A separate Inbox glyph inside
the same control identifies the behavior without altering the mark. Closing
Braindump removes its entire rail column, and reopening remains available from
the same header position after route navigation.

A later production capture on the same date exposed three presentation
regressions in the Tasks composition: the selected ambient theme was absent,
the header control reserved logo geometry without visibly painting the mark,
and the local navigation and result pane read as one opaque edge-bound sheet.
The repair keeps the accepted information architecture and behavior, but makes
Tasks use the Planner theme scope, protects the 30 px mark from generic icon
sizing, and renders the desktop local navigation and result pane as aligned
floating semantic surfaces.

## Existing journey and regression surface

The supplied authenticated production captures from 2026-08-05 were inspected
with `PlannerClient`, `TasksClient`, `TaskCard`, `TaskComposer`,
`BraindumpPanel`, `TaskInspector`, shared stories, and Planner/Tasks Playwright
coverage. Planner already owns a bounded desktop Braindump rail, while Tasks
starts with its local library sidebar and therefore removes capture from the
desktop work surface. Mobile already exposes Planner, Braindump, and Tasks as
three distinct destinations.

The New List action is in the left Tasks sidebar but its editor uses a fixed
top-right viewport class. List URLs encode the `list:` segment and the server
parser accepts only the decoded form, so a client/server navigation boundary
can fall back to Today. Task details label the List field as `Organization`
even though the trigger and supporting copy call it a List. Planner cards show
an assigned List as metadata but expose no control when no List is assigned.

Task labels in the Planner card already use the canonical optimistic mutation
layer, but Tasks cards and task details wait for the label endpoint before
updating controlled state. Pointer reordering renders only a narrow trailing
insertion target and moves the source card without a stationary ghost. A
two-task list therefore leaves a visually empty source area and makes the
natural space below task two a fragile drop target. Focus rings that extend
outside a full-width row/composer can also be clipped by the column's vertical
overflow boundary.

Adjacent regression surfaces are Planner horizontal and column scrolling,
Tasks local navigation, URL Back/Forward, list CRUD focus return, task-details
autosave, canonical task projection updates, label conflict rollback, read-only
and offline behavior, keyboard drag announcements, mobile navigation, 375 px
layout, Storybook accessibility, and the no-duplicate-placement contract.

The follow-up production captures show that Tasks has no collapse path and the
expanded panel begins above the padded **Smart views** navigation content.
Planner leaves a 48 px restore column after collapse. Those states retain
horizontal cost or create inconsistent alignment even though the authenticated
header is stable on both routes.

The later production capture shows a second, narrower inconsistency after the
collapse path shipped: Tasks carries the canvas class without the theme-scope
attribute that paints the selected ambient gradient, while opaque task-library
children cover the remaining canvas. Hidden mobile and visible desktop marks
also reuse the same SVG paint identifiers, and the shared button applies a
generic descendant-icon rule; geometry-only checks can therefore pass while
the visible brand circle resolves no paint or is resized. These are
presentation defects in the accepted journey, not a new workflow.

## Current pattern evidence

The accepted [exclusive Braindump placement](./exclusive-braindump-placement-ux.md),
[task details and Braindump](./task-details-and-braindump-ux.md),
[task library](./task-library-ux.md), and
[compact task controls](./compact-task-card-controls-ux.md) research was
revalidated on 2026-08-05. It already requires a bounded desktop Braindump
rail, anchored contextual editors, direct card property controls, immediate
optimism with field-scoped rollback, quiet drag insertion gaps, predictable
focus return, and independent List versus placement semantics. The requested
changes apply those exact accepted patterns to inconsistent surfaces; another
external product comparison would not alter the integration decision.

## Options and rejected alternatives

1. Keep Braindump Planner-only and add another capture button in Tasks.
   Rejected because it duplicates capture and hides the queue the user asked to
   keep visible.
2. Replace the Tasks local sidebar with Braindump. Rejected because Lists,
   labels, saved views, and recovery routes still need their accepted local
   navigation.
3. Add the same canonical Braindump rail before the Tasks library on desktop,
   while retaining the dedicated mobile destination. Chosen because it adds no
   navigation step or task model.
4. Keep the fixed List editor or convert it to a modal. Rejected because a
   reversible contextual creation belongs in an anchored popover.
5. Grow the idle gap after every task. Rejected because it makes lists sparse.
   A zero-layout trailing hit area, visible gap on hover, and source ghost give
   pointer clarity without permanent spacing.
6. Wait for label responses or optimistically refresh the entire page.
   Rejected because both delay local confirmation and make rollback broader
   than the changed field.
7. Keep a per-page restore strip or add another header button. Rejected because
   either continues to reserve width or duplicates an always-present control.
8. Use the existing desktop identity as the shared toggle, preserving the
   unmodified mark and adding an adjacent Inbox cue. Chosen because collapse
   becomes zero-width, route-stable, and available at one predictable point.
9. Keep Tasks as one opaque edge-bound sheet. Rejected because it hides the
   selected theme and conflicts with the Planner's open-gutter composition.
10. Give the Tasks root the same theme scope as Planner and present the desktop
    local navigation and result pane as separate aligned translucent surfaces.
    Chosen because it restores an existing shell rule without changing
    navigation, task density, or the mobile hierarchy.

## Recommended integration and before/after steps

- Tasks entry: open Tasks -> choose a view becomes open Tasks -> choose a view,
  with the same live Braindump rail already visible on desktop. Step delta: 0.
- New List: activate the sidebar action -> scan the upper-right viewport becomes
  activate -> type in the editor anchored to that action -> create/cancel.
  Step delta: 0; Escape, Cancel, and completion return focus to the trigger or
  selected List as appropriate.
- Open List: activate its local navigation row -> the encoded List route opens
  that List and remains Back/Forward-addressable rather than falling back to
  Today. Step delta: 0.
- Assign List in Planner: activate the compact List icon/name -> choose
  Braindump or a user List -> see the card update while placement and due date
  remain unchanged. This exposes an existing capability at the point of use.
- Apply/remove label: toggle the checkbox -> checkbox, count, details, and every
  mounted task projection update immediately -> background persistence confirms
  or rolls back only that label change. Step delta: 0.
- Pointer reorder: pick up task one -> source ghost remains -> move below task
  two -> trailing gap opens -> drop. No precision targeting of a zero-height
  line is required. Keyboard reorder remains unchanged.
- Braindump visibility: activate the header identity -> the 320 px rail and its
  gutter disappear while focus stays on the toggle -> activate the same control
  to restore it. The panel Close action performs the same collapse and returns
  focus to the header. Step delta: 0; the state carries between Planner and
  Tasks.

## State, responsive, accessibility, and data contract

- **Desktop:** Planner and Tasks show the 320 px Braindump rail by default.
  Tasks keeps its 240 px local sidebar and flexible result pane. Braindump,
  local navigation, and results align as sibling floating surfaces over the
  selected ambient theme with 12 px gutters. The header mark plus separate
  Inbox glyph exposes `aria-expanded`; collapse removes the Braindump rail and
  its gutter completely while the other two surfaces reflow.
- **Mobile/touch:** no simultaneous rail is added below 768 px. Existing bottom
  navigation, touch targets, task-details List field, and non-drag placement
  controls remain unchanged. Touch drag retains its hold delay and source
  ghost after activation.
- **Keyboard/focus:** focus treatment is inset or given enough scroll padding so
  it is never clipped. List creation is an accessible labelled popover;
  Escape/Cancel returns to its trigger. List URLs preserve browser navigation.
  Keyboard drag pickup, arrows, drop, cancellation, and announcements retain
  the existing contract. The Braindump header toggle keeps focus after either
  direction; using the panel Close action transfers focus to it.
- **Loading/empty/error:** the Tasks Braindump rail preserves its geometry while
  active tasks load, supports the existing empty and completed disclosure, and
  shows contextual retry on load failure. The task library continues loading
  independently. The List popover preserves its attempted name on failure.
- **Disabled/read-only/offline:** the Braindump projection remains readable;
  composer and task mutations are disabled by the same entitlement and online
  gates. List and label controls expose the current value without mutation.
- **Optimism/rollback:** List and label changes update only the affected
  canonical task projections. Server responses remain authoritative; failures
  restore the previous field when it is still the active optimistic revision,
  preserving newer edits and showing the existing inline/contextual error.
- **Reduced motion:** no new movement is added. Popover and insertion-gap
  transitions keep existing reduced-motion behavior.
- **Destructive:** none of these changes is destructive. Trash and permanent
  deletion flows remain unchanged.
- **Data/parity:** no schema or capability change. `list_id`, label assignments,
  placement, ownership, entitlement, and existing browser/MCP contracts remain
  independent and server-authoritative.

## Verification plan

- Add unit coverage for encoded and decoded List route parsing plus the shared
  optimistic-before-persistence and rollback sequence.
- Storybook-test the Braindump header icon, inset focus treatment, Planner List
  control, and drag source ghost where the shared surface owns the state.
- Storybook-cover the Task Library's desktop floating navigation/result
  surfaces and its unchanged flat narrow layout.
- End-to-end test desktop Tasks with the Braindump rail, anchored New List
  editor geometry/focus, List navigation plus Back/Forward, task-details List
  copy, immediate label checkbox/count/card updates, and error rollback.
- End-to-end test the shared header toggle on Planner and Tasks, complete rail
  width removal, route-state continuity, panel-close focus transfer, visible
  30 px mark paint, Tasks theme canvas and sibling-surface alignment, and
  unchanged mobile identity/navigation.
- Update the two-task pointer test to drag below the second card, assert the
  source ghost and visible trailing gap, then confirm exact final order.
- Re-run Planner pointer/keyboard/touch movement, task details, Tasks list CRUD,
  mobile navigation at 375 px, desktop 1280 px layout, read-only/offline paths,
  accessibility, visual baselines, format, architecture, MCP parity, lint,
  typecheck, unit tests, Storybook, and the app build.

## 2026-08-06 compact no-List control correction

### User outcome and frequency

People scanning or editing a Planner card should recognize List assignment as
the same compact property action as priority, duration, due date, and labels.
This control appears on every writable Planner task and is used whenever a task
is assigned to or removed from a List.

### Existing journey and regression surface

The current card trigger renders the distinct **No list** option icon plus a
chevron when no List is assigned. That conflicts with the accepted product UI
guidance, which specifies the standard List glyph for an unset compact control
and an icon plus name only for an assigned List. The surrounding assignment
popover, optimistic update, rollback, placement, due date, Quick Add, and task
details journeys must remain unchanged.

### Current pattern evidence

The production Planner was rechecked on 2026-08-06 at desktop width. The unset
List action visibly differed from adjacent compact actions. The accepted Uredan
product UI guidance already covers this exact interaction: unset is icon-only,
assigned shows icon and name, and **No list** remains the explicit nullable
choice inside assignment menus. Because this is a correction to an accepted
Uredan pattern rather than a new workflow, additional competitor research would
not change the decision.

### Options and rejected alternatives

1. Keep the no-List icon and chevron. Rejected because it overstates an empty
   value and makes one task property trigger visually inconsistent.
2. Hide the List action until assignment. Rejected because it removes the
   point-of-use path for assigning an unlisted task.
3. Use the standard List glyph without a chevron on the card, while retaining
   the no-List icon only in explicit menu options. Chosen because it follows the
   accepted compact-action hierarchy without changing discoverability.

### Recommended integration and before/after steps

Assignment remains activate List action -> choose a List or **No list** -> see
the same card update. Step delta: 0. The unset card trigger shows only the
standard List glyph; an assigned trigger shows the selected List glyph and
name. Both omit the chevron. Full-width form triggers keep their standard field
chevron, but their selected **No list** value is text-only. Dropdown options may
retain the distinct no-List icon to clarify the removal action.

### State, responsive, accessibility, and data contract

- Desktop, mobile, pointer, and touch use the same compact card rendering.
- The trigger keeps the complete `List for <task>: No list` accessible name;
  assigned values keep the List name. Keyboard open, selection, Escape, and
  focus return remain provided by the existing Base UI Select.
- Loading, error, disabled, read-only, offline, rollback, destructive, and
  reduced-motion behavior do not change. No new animation is introduced.
- No data, schema, browser capability, or MCP contract changes. List assignment
  remains owner-scoped and server-authoritative.

### Verification plan

- Storybook-test the shared Select trigger with and without its chevron.
- Cover unset and assigned task-card List presentations, ensuring the distinct
  no-List glyph appears only inside the dropdown option.
- Extend Planner E2E coverage to assert the default List glyph, absent card
  chevron, menu contents, Escape focus return, and unchanged touch sizing.
- Re-run focused UI/App typechecks and tests, Storybook interactions and
  accessibility, Planner E2E at desktop and 375 px, and the app build.

## 2026-08-07 navigation and shared task-stack density follow-up

### User outcome and frequency

A person can reach Braindump first in the mobile action sequence, recognize its
desktop icon-only toggle as a peer of Planner and Tasks, and scan more tasks
without the different task projections drifting into different vertical
rhythms. Navigation is used throughout each session; task stacks are scanned
continuously in Planner, Braindump, Plan, and Tasks.

### Existing journey and regression surface

The current desktop header renders the 30 px identity plus a smaller boxed
Inbox glyph, then an ornamental vertical rule before the 32 px Planner and
Tasks items. Both compact bottom navigations use Planner, Braindump, Tasks.
`/planner` already initializes the Planner view unless the explicit
`?view=braindump` deep link is present. Task cards are currently stacked by
separate layout classes: Planner days use a 12 px outer gap, while Braindump,
Plan, and Tasks use independent 8 px grids whose drag insertion children can
make the apparent spacing larger.

Adjacent regressions are the time-adaptive identity and Alpha overlay,
Braindump expanded/collapsed persistence and focus, instant Planner/Tasks
navigation, the explicit mobile Braindump deep link, Planner default entry,
card selection and context menus, completed disclosures, drag insertion
geometry, empty/loading/error states, and narrow safe-area layout.

### Current pattern evidence

The supplied authenticated-header capture and the repository's Planner and
Tasks implementations were rechecked on 2026-08-07. Existing accepted Uredan
research already establishes the same three destinations, icon-labelled
compact navigation, the combined identity/Braindump toggle, shared canonical
task cards, and responsive projection behavior. This follow-up changes only
ordering and visual density inside those accepted patterns, so external product
research would not alter the integration decision.

### Options and rejected alternatives

1. Keep separate spacing classes and reduce each independently. Rejected
   because the same task-card anatomy would continue to drift as projections
   evolve.
2. Put spacing inside `TaskCard`. Rejected because a card cannot own the gap to
   its siblings, headings, composers, or drag placeholders.
3. Add a shared `TaskList` layout around task-card siblings, with composers and
   section chrome outside it. Chosen because it centralizes only the repeated
   relationship and preserves every card interaction.
4. Make Braindump the initial `/planner` mobile view when placing it first.
   Rejected because visual order does not change Planner's primary/default
   execution role and the request explicitly preserves that default.

### Recommended integration and before/after steps

- Desktop: activate the same combined identity/Braindump button -> the rail
  toggles and focus stays on the control. The visual rule is removed; the Inbox
  region becomes a 32 px peer with a 16 px glyph. Step delta: 0.
- Mobile: the first item is Braindump, followed by Planner and Tasks. Opening
  `/planner` still marks Planner current; activating Braindump switches in
  place, and the explicit Braindump link from Tasks remains available. Step
  delta: 0.
- Task lists: render canonical task-card siblings through `TaskList` at a 6 px
  compact gap. Composer-to-list and heading-to-list spacing remains separate.
  Drag placeholders expand at the same positions and collapse back to the
  shared rhythm. Step delta: 0.

### State, responsive, accessibility, and data contract

- **Desktop/pointer:** the combined toggle retains its visible 30 px mark,
  `aria-expanded`, tooltip, and expanded/collapsed persistence. Removing the
  separator does not change hit targets. Task-card hover, context menu,
  selection, and pointer drag remain card-owned.
- **Mobile/touch:** three equal safe-area-aware navigation cells remain at
  least 44 px high. Braindump is first, Planner remains current on ordinary
  entry, and `?view=braindump` remains an explicit deep link. Task-card touch
  targets do not shrink; only the space between cards changes.
- **Keyboard/focus:** DOM order matches the visual mobile order. Tab and screen
  reader traversal therefore use Braindump, Planner, Tasks. The desktop toggle
  retains focus after collapse/restore; card and drag keyboard behavior is
  unchanged.
- **Loading/empty/error/disabled/read-only:** these states stay outside or
  inside the same surrounding projection exactly as before. `TaskList` is a
  structural layout and adds no state, focus target, or disabled behavior.
- **Rollback/destructive/reduced motion:** there is no mutation, rollback,
  destructive action, or new animation. Existing reduced-motion behavior is
  unchanged.
- **Data/parity:** no schema, ownership, entitlement, browser capability, or
  MCP contract changes. Planner remains the default route and server authority
  is unaffected.

### Verification plan

- Storybook-test the normalized Braindump toggle geometry and a standalone
  `TaskList` at default and narrow widths.
- Extend Planner and Tasks E2E assertions for absent desktop separator,
  normalized Inbox geometry, Braindump/Planner/Tasks mobile DOM order, Planner
  default current state, and the explicit Braindump switch/deep link.
- Assert the shared `TaskList` is used by DayColumn, Braindump, Plan, and Tasks
  result projections and retains the compact gap around completed sections.
- Re-run Braindump collapse/restore and route persistence, Planner mobile
  switching, Tasks navigation, drag/drop insertion and reorder, Storybook
  interactions/accessibility, format, architecture, MCP parity, lint,
  typecheck, focused tests, and the app build.
