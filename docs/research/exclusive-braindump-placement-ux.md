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
