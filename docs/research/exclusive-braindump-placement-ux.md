# Exclusive Braindump placement UX impact

Status: implementation gate

Reviewed: 2026-08-02

Decision: [ADR 0019](../adr/0019-exclusive-braindump-placement.md)

## User outcome and frequency

A user can capture work in Braindump, then visibly move it into a weekly
Backlog or planned day. Planned work no longer remains in the capture queue.
The inverse drag returns work to Braindump without an error. Planning and
replanning are frequent primary Planner actions; success means every task has
one clear execution destination and every move remains reversible.

## Existing journey and regression surface

The supplied production Planner and repository browser coverage were inspected
on 2026-08-01. The current client projects an unlisted planned task into both
Braindump and its day or Backlog. Braindump-to-planner drag is accepted, but the
implementation deliberately reinserts the task into Braindump. A planned-task
drag in the opposite direction is rejected by Braindump's organization-only
drop contract or reaches the wrong reorder dimension.

Before, capture -> drag to day leaves two visible task views, while day ->
Braindump cannot reliably complete. After, the same drag has no extra step and
transfers the single Planner view between destinations. Adjacent regressions
are Braindump order, day/Backlog order, empty destinations, List membership,
completed tasks, mobile placement, keyboard announcements, focus fallback,
offline optimism, failed persistence, quiet success feedback, range pagination,
and duplicate task records.

## Current pattern evidence

The accepted weekly Backlog, continuous-day, and Sunsama workflow research was
revalidated. It already establishes direct movement among capture, rough-week,
and day destinations, an anchored picker as the non-drag alternative, quiet
insertion gaps, and server-authoritative rollback. The user supplied the
explicit product decision that these Planner destinations are exclusive, so
additional competitor research would not change the integration choice.

The mobile surface was rechecked at 375 x 812 px on 2026-08-02. The selected
planner day is a transparent, borderless outer list, while Braindump placed the
same composer and task-card anatomy inside an additional bordered, rounded
panel. This is an inconsistency within the accepted Uredan pattern rather than
a new workflow, so additional external product research would not change the
decision.

## Options and rejected alternatives

1. Keep the duplicate Braindump projection. Rejected because it leaves planned
   work in the capture queue and makes a move look like a copy.
2. Clear List membership when planning. Rejected because Lists organize work
   independently and no organization change was requested.
3. Make Braindump, weekly Backlog, and day exclusive Planner destinations while
   preserving Lists. Chosen because it matches the existing placement model,
   uses the same canonical move, and requires no migration or new capability.
4. Implement planner-to-Braindump as two sequential mutations. Rejected because
   it could partially save and is unnecessary when placement `none` already
   represents Braindump.

For the mobile surface, keeping the enclosing panel was rejected because it
nests the task cards inside a second ornamental card. The chosen option removes
only that outer border, radius, and background below 768 px. Removing task-card
elevation or changing the desktop rail was rejected because both already match
the accepted hierarchy.

## Recommended integration and before/after steps

- Braindump -> day/Backlog: pick up -> choose insertion -> drop. The task leaves
  Braindump and appears once in the destination. Step delta: zero.
- Day/Backlog -> Braindump: pick up -> choose insertion -> drop. Placement is
  cleared and the task appears once in Braindump. This repairs the previously
  failed path without adding a step.
- Day <-> Backlog/day: unchanged direct placement reorder.
- Non-drag: the existing placement picker chooses Today, Tomorrow, a weekly
  Backlog, another date, or Remove from plan. Remove from plan returns the task
  to Braindump while retaining any List.
- Successful placement moves show no toast. The changed destination and polite
  status announcement confirm completion; reversing uses the same picker or
  drag command. Focus uses the next, previous, or composer fallback when the
  source task view disappears.
- Mobile presentation: opening Braindump keeps the existing navigation step,
  heading, composer, task rows, and completed disclosure, but renders them on
  the same flat outer list surface as the selected planner day. Step delta:
  zero. The desktop Braindump remains a bounded left rail.

The rendered drag adapter keeps keyboard targeting but disables dnd-kit's
imperative optimistic sorting. React changes column ownership only after drop;
hover opens the non-sortable insertion gap instead of reparenting or snapping
the task card. The sticky Braindump rail uses its live on-screen rectangle for
collision targeting so the pointer and keyboard destination match what is
visible after horizontal scrolling.

## State, responsive, accessibility, and data contract

- **Desktop and touch:** simultaneous columns accept both drag directions.
  Hover keeps the source moving and opens only the destination insertion gap.
- **Mobile:** separate Planner and Braindump views keep the existing ellipsis
  and task-details placement picker; no hidden cross-view drag is added. The
  Braindump outer list is transparent, borderless, and square while its task
  cards and composer retain their existing elevation and touch targets.
- **Keyboard and focus:** the card-level Move control retains Space/Enter
  pickup/drop, arrow-key navigation, Escape cancellation, live-region
  destination announcement, and source fallback. No modal or confirmation is
  introduced.
- **Loading, pending, disabled, and read-only:** incomplete ranges keep moves
  disabled. Only the active placement move is pending; read-only handles remain
  disabled.
- **Empty and completed:** empty Braindump, Backlog, and day surfaces remain
  valid destinations. Completion is preserved and the destination's existing
  completed disclosure owns the moved task.
- **Success, error, rollback, and offline:** success changes the destination and
  emits one polite status announcement without a notification. A failed drop
  removes only its optimistic layer, reports one non-blocking error, and
  preserves newer edits. Offline placement continues through the canonical
  replica/outbox.
- **Data and parity:** only `planned_date`, `backlog_week_start`, and placement
  order change. Lists, due fields, task identity, ownership, entitlement, and
  the existing provider-neutral placement capability are unchanged.
- **Reduced motion and destructive:** no new animation is added; placement is
  reversible and non-destructive.

## Verification plan

- Unit-test exclusive grouping for unlisted and listed tasks, optimistic moves
  in both directions, exact order, failure isolation, and range merging.
- End-to-end test pointer Braindump -> day and day -> Braindump, keyboard moves
  in both directions, source removal, destination insertion, quiet success
  feedback, and error rollback.
- Re-run Backlog/day reordering, mobile placement, read-only, pagination,
  offline replica, focus, accessibility, layout, and visual baselines.
- Assert the mobile Braindump outer list has no border, radius, or opaque
  background; inspect the 375 px result and confirm the desktop rail retains
  its bordered panel.
- Run format, lint, typecheck, unit, architecture, MCP parity, Storybook, app
  and web builds, and responsive Chromium/WebKit coverage.

## Narrow follow-up: terminal placement and capture order

Reviewed: 2026-08-07

### User outcome and frequency

A user who releases a dragged task in the natural empty space below a Planner
list places it last, while a task submitted through the composer at the top of
that list appears immediately below the composer. Both are frequent direct
manipulation and capture actions; success is visible without a second reorder.

### Existing journey and regression surface

The authenticated Planner capture supplied on 2026-08-07 and the current
Planner client, replica, repository, shared DayColumn, and pointer end-to-end
coverage were inspected. The list-wide drop target has no explicit insertion
index, so a same-list release far below the last card can be interpreted as the
first position. The terminal insertion gap also expands to only 12 px, which is
too small to preview a card landing. Creation currently appends in the
optimistic client, offline replica, and authoritative repository even though
the composer stays above the list.

Adjacent regressions are exact day, Backlog, and Braindump order; completed
disclosures; empty and dense destinations; pointer and keyboard drag; mock,
live, and offline creation; focus retention; optimistic rollback; position-key
sync; task capability parity; and repeated rapid capture.

### Current pattern evidence

The accepted direct-manipulation research above remains exact and applicable:
it already requires the trailing target to accept a release in natural empty
space without reserving idle layout height, an insertion gap instead of an
optimistically landed card, a keyboard-equivalent move, and server-authoritative
rollback. The existing composer contract also keeps capture at the top and
restores focus after submit. This follow-up corrects those established patterns
rather than adding a new workflow, so additional competitor research would not
change the decision.

### Options and rejected alternatives

1. Reserve one task-card height below every list. Rejected because it adds
   permanent empty layout and contradicts the accepted trailing-target rule.
2. Let the broad list target use the drag library's implicit same-list
   placement. Rejected because empty space then has an ambiguous start/end
   meaning.
3. Give each broad list target its terminal index and mirror that target in the
   terminal insertion slot. Chosen because the natural empty area reliably
   means "last" while idle layout stays unchanged.
4. Prepend only in React and let persistence append. Rejected because the task
   would jump after acknowledgement or refresh and offline behavior would
   diverge.

### Recommended integration and before/after steps

- Reorder to end remains pick up -> move below the last task -> drop. The broad
  destination and terminal slot resolve to the same terminal index. Step delta:
  zero.
- The insertion slot stays compact at rest and expands to at least the compact
  task-card height only while targeted. No interactive control or focus stop is
  added.
- Contextual day, Backlog, and Braindump capture remains type -> Enter/click.
  The new task appears first, directly under the composer. Step delta: zero.
- Global browser and MCP creation use the same prepend default; the offline
  replica assigns a matching leading position key so synchronization preserves
  the local order.

### State, responsive, accessibility, and data contract

- **Pointer and touch:** natural empty space maps to the terminal index on every
  writable Planner destination. Touch activation and scrolling are unchanged.
- **Keyboard:** the existing Move control keeps exact insertion announcements;
  the terminal target is the same last position and no new focus stop appears.
- **Responsive and reduced motion:** the targeted gap uses the existing semantic
  surface at compact and desktop widths; height changes are immediate under
  reduced motion.
- **Empty, completed, loading, read-only, and destructive:** empty writable
  destinations still accept a drop at index zero; completed disclosure order
  is unchanged; disabled/loading/read-only targets remain inert; neither action
  is destructive.
- **Success, error, rollback, and offline:** successful order is stable through
  acknowledgement and refresh. Failed create or reorder removes only its
  optimistic layer and preserves the draft or prior order. Offline prepend uses
  the canonical replica/outbox rather than a presentation-only queue.
- **Data and parity:** creation changes the default position within the selected
  placement and optional List; ownership, placement, due data, and lifecycle do
  not change. Browser and MCP adapters continue through the same application
  and repository contract.

### Verification plan

- Unit-test authoritative and replica creation before existing destination
  tasks, including Braindump organization order and position-key sync.
- End-to-end test day and Braindump composers inserting first, plus a pointer
  released well below the final card showing a card-height terminal gap and
  persisting last position.
- Re-run keyboard reorder, cross-destination drag, completed disclosure,
  read-only, failure rollback, offline capture, responsive Planner, MCP parity,
  architecture, formatting, lint, typecheck, and relevant builds/tests.

## Narrow follow-up: separate desktop identity and Braindump control

Reviewed: 2026-08-09

### User outcome and frequency

On desktop, the persistent Uredan identity reads as navigation while the
frequently available Braindump visibility action reads as its own Inbox
control. Toggling the rail remains one action and the logo no longer implies
that clicking the product identity hides work.

### Existing journey and regression surface

The accepted header guidance, ADR 0019, Alpha identity/flag overlay, Planner and
Tasks headers, panel Close focus recovery, persisted collapse state, primary
navigation, and 375 px mobile navigation were rechecked. The current single
button contains both the logo and Inbox glyph and exposes the combined name
`Uredan Hide Braindump`. The regression surface is desktop spacing, Alpha flag
placement, logo destination, toggle expanded state and focus, rail geometry,
cross-route persistence, keyboard order, and mobile exclusion.

### Current pattern evidence

The brand guide already requires the app mark to remain unmodified and the
authenticated header to stay visually light. The user's explicit product
decision separates the mixed navigation/action control while retaining the
same mark, Inbox glyph, left rail, and primary destinations. This is an exact
clarification of the accepted Uredan pattern; external product research would
not change it.

### Options and rejected alternatives

1. Keep one combined logo/Inbox button. Rejected because it is the ambiguity
   identified by the product decision.
2. Move Braindump into primary navigation or a menu. Rejected because it hides
   a frequent visibility control and changes the accepted rail workflow.
3. Keep the logo as a Planner link with the Alpha flag, followed immediately by
   an icon-only Inbox toggle. Chosen because each control has one purpose while
   preserving the compact header and rail state.

### Recommended integration and before/after steps

Before and after, toggling Braindump is one button activation and the rail's
Close action returns to that button. After, the mark separately opens Planner
and the toggle is named only `Hide Braindump` or `Show Braindump`. No recurring
step, destination, modal, or task-flow step is added.

### State, responsive, accessibility, and data contract

The split applies at desktop widths on Planner and Tasks. Mobile identity and
the dedicated Braindump destination remain unchanged. The Inbox toggle keeps
its visible selected surface, title, `aria-controls`, `aria-expanded`, focus
ring, and effective target. Empty, loading, error, disabled, read-only,
rollback, destructive, touch, and reduced-motion states are unaffected. The
change is presentation-only and does not alter tasks, ownership, entitlement,
collapse persistence, browser capabilities, or MCP parity.

### Verification plan

- Update the shared BraindumpToggle story for the independent accessible name,
  expanded state, click behavior, and focus.
- Assert desktop Planner and Tasks expose separate logo links and Inbox toggles,
  keep the Alpha flag attached to the logo, preserve compact spacing, focus
  recovery, collapse persistence, rail geometry, and mobile navigation.
- Re-run layout, accessibility, format, architecture, MCP parity, lint,
  typecheck, Storybook, app build, and focused browser coverage.

## Narrow follow-up: conditional Remove from plan action

Reviewed: 2026-08-15

### User outcome and frequency

A user opening task details can tell whether a task is already planned before
choosing a placement action. Planning and replanning are frequent; success means
an unplanned task offers valid day and Backlog destinations without presenting
**Remove from plan** as its current state or as an action that cannot change it.

### Existing journey and regression surface

The accepted task-details placement field, shared anchored day picker, exclusive
Braindump projection, and Planner and Tasks detail entry points were rechecked.
The shared option list always contains the nullable **Remove from plan** choice,
so the picker resolves an unplanned task's null value to that action label even
though the task has no placement to remove. The standard journey remains open
details -> open **Plan for** -> choose a day or Backlog. The regression surface
is planned-day and Backlog reversal, unplanned field copy, immediate picker
refresh after a move, read-only and disabled states, focus return, desktop and
375 px details, and the existing owner-scoped placement mutation.

### Current pattern evidence

The accepted exclusive-placement research already defines **Remove from plan**
as the reversible action that clears an existing day or Backlog placement. The
shared picker already omits the current value from its action list. This is an
exact correction of that accepted pattern, so external product research would
not change the interaction choice.

### Options and rejected alternatives

1. Keep **Remove from plan** for an unplanned task. Rejected because it describes
   the null state as an available action and selecting it cannot change the task.
2. Rename the null option globally. Rejected because planned tasks still need
   the explicit accepted reversal action on task cards and in details.
3. In task details, include the null option only while the task has a planned
   day or Backlog. Chosen because it preserves the shared picker and mutation
   while making every offered action effective.

### Recommended integration and before/after steps

An unplanned task's **Plan for** field shows its neutral planning prompt and
offers Today, Tomorrow, Backlog, and a calendar date. A planned day or Backlog
shows the current destination and offers **Remove from plan** alongside the
other destinations. Selecting it still clears placement and returns the task to
Braindump. The standard flow and reversal remain one picker selection; step
delta: zero.

### State, responsive, accessibility, and data contract

The conditional option applies in the existing centered desktop and full-screen
mobile details dialog. Pointer, touch, keyboard, Escape, focus return, loading,
disabled, read-only, optimistic rollback, failure, offline, and reduced-motion
behavior stays owned by the shared picker. An in-dialog placement change updates
the available options immediately. No destructive state, persistence, schema,
ownership, entitlement, browser capability, or MCP contract changes.

### Verification plan

- Unit-test task-details composition with unplanned, planned-day, and Backlog
  values: only the latter two receive **Remove from plan**.
- Re-run the existing task-details scheduled-time and placement regression
  coverage, plus focused Planner details behavior at desktop and 375 px.
- Run format, architecture, MCP parity, lint, typecheck, and the relevant app
  unit and build gates.
