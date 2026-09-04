# Task statuses UX impact

Reviewed: 2026-08-13

## User outcome and frequency

An individual Uredan owner can see and change where a task sits in a small
workflow without opening task details. Every task starts in **New**. The owner
can rename, recolor, add, remove, and reorder the global workflow in Settings,
and a List can either inherit that workflow or use one private workflow.
Success means a status change is immediate and reversible, while **Done**
remains the same lifecycle outcome as the existing Complete action.

Changing a task status is expected to be a frequent task-card action. Editing
the global or List workflow is occasional configuration. The feature extends
the existing compact property row, task-details fields, canonical Settings
sections, and owner-scoped List model. Capture, planning, List assignment,
completion, recurrence, Trash, and task-details entry must remain unchanged.

## Existing journey and regression surface

Before this change, a writable task card exposes Complete/Reopen, priority,
planned time, List, due date, and Labels in one wrapping property row. Task
details repeat the property controls in labelled fields. Completion is an
authoritative lifecycle transition: it controls completed projections,
remaining-time totals, recurring occurrence transitions, reminders, and the
near-transparent completed-card treatment. Lists are independent organization,
and Settings uses canonical section routes in the shared authenticated shell.

The ordinary capture and completion flows remain one action and gain zero
steps. Changing status takes two actions from a card or details: open the
anchored Status picker, then choose a visible named option. Configuration adds
one occasional **Statuses** Settings section. The regression surface includes
task creation defaults; compact-card wrapping; details focus and scrolling;
Complete/Reopen and recurring completion; completed projections and totals;
List moves; global/List catalog changes; offline and read-only presentation;
optimistic rollback; narrow layouts; keyboard and touch; browser/MCP parity;
and owner isolation.

The current app was inspected from the running mock-auth product at 1280 x 800
and an iPhone-sized viewport, plus the checked-in desktop/mobile task-details
screenshots. The compact card has room only for a bounded named status control
that can wrap with the existing property row. Task details already use a
two-column property grid on desktop and full-width fields on mobile. Settings
already has a responsive sidebar/select section switcher. The preferred
`agent-browser` verification executable was unavailable, so the repository's
Playwright runtime and screenshot harness supplied the browser evidence.

## Current pattern evidence

- [Linear issue status](https://linear.app/docs/configuring-workflows), reviewed
  2026-08-13: workflows keep a fixed category order while teams rename,
  recolor, add, remove, and reorder statuses inside those categories. Linear
  retains at least one status per category. This preserves lifecycle semantics
  while permitting meaningful vocabulary.
- [Notion database properties](https://www.notion.com/help/database-properties)
  and [Notion's status-property guide](https://www.notion.com/en-gb/help/guides/status-property-gives-clarity-on-tasks),
  reviewed 2026-08-13: a Status property groups customized values under To-do,
  In progress, and Complete instead of treating every colored option as an
  unrelated tag.
- [ClickUp task statuses](https://help.clickup.com/hc/en-us/articles/6309452618647-Manage-task-statuses)
  and [status templates](https://help.clickup.com/hc/en-us/articles/6309533958935-Status-templates),
  reviewed 2026-08-13: Lists inherit a parent workflow until custom statuses
  are enabled, and changing workflows requires explicit conflict handling.

Only official help material was available; no signed-in competitor accounts
were used. The transferable patterns are fixed progress categories,
inheritance before customization, named color cues, and explicit fallback.
Their team permissions, boards, automation, templates, and hierarchy are not
part of Uredan's single-user workflow.

## Options and rejected alternatives

1. Model Status as another label. Rejected because a task has exactly one
   workflow state, List workflows override rather than add to the global
   vocabulary, and **Done** must agree with completion. Labels remain
   overlapping metadata.
2. Store a free-standing colored status while leaving Complete/Reopen
   independent. Rejected because an active task could visibly say **Done**, or
   a completed task could say **Doing**, creating two conflicting lifecycle
   truths.
3. Require every List to configure statuses. Rejected because it adds a setup
   step and makes ordinary List creation incomplete. Inheritance is the quiet
   default.
4. Add a board, status destination, or task-creation field. Rejected because
   the request needs a property and configuration, not another primary view or
   recurring capture decision.
5. Add a fixed-category Status property with inherited global values, optional
   List customization, and lifecycle synchronization. Selected because it
   keeps everyday changes at the task, keeps configuration occasional, and
   preserves one completion authority.

## Recommended integration and before/after steps

The default global workflow is:

| Status | Category    | Color |
| ------ | ----------- | ----- |
| New    | Not started | Blue  |
| To Do  | Not started | Stone |
| Doing  | In progress | Amber |
| Done   | Complete    | Green |

Every catalog retains exactly one default non-complete status and one default
complete status. Existing and newly created active tasks without an explicit
selection resolve to **New**; existing completed tasks resolve to **Done**.
The owner may change display names, the curated color, order, category, and
which value is the category default, but every catalog retains at least one
non-complete and one Complete value. Status names are unique without regard to
case within their catalog. Color is a recognition cue beside visible text and
never the only meaning.

A writable task card shows the current colored status dot and name in its
existing property row. Activating it opens an anchored picker grouped as
**Not started**, **In progress**, and **Complete**. Task details use the same
picker as a labelled **Status** field. Escape or outside dismissal makes no
change and returns focus according to the existing popover contract.

Choosing a Complete-category status performs the canonical completion
transition. Choosing a non-complete status reopens the task when necessary.
The existing Complete action chooses the effective catalog's default complete
status. Reopen restores the last non-complete selection in that catalog, then
falls back to its default non-complete status. Recurring completion continues
through the recurrence-aware completion path; a transport that cannot bypass
that transition returns a conflict rather than silently updating only Status.

Settings adds the canonical `/settings/statuses` section after Planning. The
first card edits global statuses. A second card selects one active List and
shows either **Use global statuses** or **Use custom statuses**. Enabling a
custom workflow starts from a copy of the current global workflow; later
global edits do not rewrite that List. Returning to global statuses is
reversible: the private catalog and its task selections remain dormant so
re-enabling restores them. Moving a task changes its effective catalog without
deleting prior per-catalog selections.

## State, responsive, accessibility, and data contract

- Desktop compact controls remain 32 px visual controls; mobile and coarse
  pointers retain at least 44 x 44 px effective targets. The visible status
  name may wrap with the property row but is bounded and never overlays other
  controls. Task details stack the field at 375 px.
- Keyboard focus enters one Status trigger. The picker uses the existing Base
  UI popover, arrow/Tab navigation, visible group labels, Escape dismissal, and
  trigger focus return. Status text and category remain available to assistive
  technology; color alone never communicates progress.
- Initial catalog/task reads use the existing route-shaped loading state. A
  picker load keeps the confirmed status visible. Empty catalogs are invalid;
  validation stays in the editor. A failed task change rolls back only Status
  and lifecycle effects from that command and keeps the picker open with an
  inline retry message. A late response cannot overwrite a newer task version.
- Read-only and offline projections keep the confirmed named status visible
  but do not expose a save action. Status catalog and assignment writes are
  online-only in this release; ordinary offline capture still resolves to the
  default non-complete status when synchronized.
- Removing a status that still has stored task selections is rejected until
  those tasks are reassigned. Default statuses cannot be removed until another
  status in the same lifecycle side is made default. Resetting a List to the
  global workflow is direct and reversible, not destructive.
- Defaults are materialized lazily through the authenticated application
  boundary, so the additive migration performs no production data backfill.
  Catalogs, definitions, and per-task/per-catalog selections are owner-scoped.
  Every query and mutation validates the owner, current List, catalog version,
  task version, entitlement, and idempotency key. No input accepts an owner ID.
- `statuses.*` browser routes and MCP tools call the same provider-neutral
  capabilities. Reads require `tasks:read`; catalog and assignment mutations
  require `tasks:write`. Existing task v1 schemas remain strict and unchanged.
- Reduced motion adds no special animation. Loading indicators use the existing
  reduced-motion-safe treatment. Status changes never trigger a second
  celebration or live announcement beyond the canonical completion/status
  update.

## Verification plan

- Application/database tests cover lazy defaults, owner isolation, catalog
  validation, inherited and custom List workflows, dormant selection restore,
  assigned-status removal conflicts, version conflicts, lifecycle mapping,
  and existing/created task defaults.
- Capability, browser-route, MCP registration/dispatch, strict-schema, and
  architecture tests cover every `statuses.*` operation and least-privilege
  scope.
- Shared Status picker stories cover defaults, customized names/colors,
  grouped options, compact/field triggers, disabled, loading, error, keyboard
  focus, reduced motion, and 375 px width.
- Planner and Tasks tests change a normal and recurring task status, complete
  and reopen through the existing control, move a task between inherited and
  custom Lists, and verify isolated rollback and projection updates.
- Settings tests edit global statuses, enable/edit/reset one List workflow,
  reject invalid or assigned removals, preserve focus and confirmed data on
  failure, and cover the desktop sidebar plus mobile section selector.
- Inspect rendered Planner, task details, and Settings at 375 x 812, 768 x
  1024, 1280 x 800, and 1440 x 900; verify 200% zoom, long status names,
  touch targets, keyboard-only use, read-only/offline display, dark mode, and
  no horizontal overflow.
- Run the required format, architecture, MCP, lint, type, database migration,
  unit, Storybook accessibility/interaction, product build, and focused
  Playwright gates before merge.

## 2026-08-20 Tasks Status sorting follow-up

### User outcome and frequency

An owner can group Tasks results into their configured workflow order when a
List or broader smart view is easier to scan by progress than by manual,
alphabetical, date, priority, completion-time, or creation order. Sorting is an
occasional view choice made from the existing **Sort tasks** selector. Success
means **Status** orders named values by lifecycle category and configured
position without changing any task, List, saved view, or Status.

### Existing journey and regression surface

The Tasks filter row already contains one anchored sort selector with Default,
Title, planned date, due date, Priority, Completion, and newest-created options.
Status already has one owner-configured order within the fixed **Not started**,
**In progress**, and **Complete** categories, and task rows already resolve the
effective global or List catalog. The standard flow remains open the existing
selector, then choose an option: the step-count delta is zero. Adjacent
regressions are URL and browser-history restoration, saved-view round trips,
server pagination and cursor stability, inherited and custom List workflows,
unset or disabled statuses, optimistic task updates, mock/offline results,
read-only Tasks, keyboard and touch selection, and narrow filter-row wrapping.

### Current pattern evidence

The accepted Tasks-library and saved-view research already selects one inline,
URL-addressable sort control, and the Status research above already establishes
category followed by configured position as the authoritative workflow order.
Both patterns were revalidated in the current query schemas, repository order,
Tasks selector, mock filtering, Status projections, and focused tests on
2026-08-20. This is an additional value in an existing selector, so further
competitor research would not change its insertion point or interaction model.

### Options and rejected alternatives

1. Add Status chips, a board, or a separate grouping control. Rejected because
   it duplicates an accepted sort surface and changes the information hierarchy.
2. Sort alphabetically by Status name. Rejected because owners explicitly
   configure workflow order and alphabetical order can separate lifecycle flow.
3. Sort by lifecycle category, then configured Status position, with tasks that
   have no effective Status last and deterministic task order as the final
   tie-breaker. Selected because it uses the existing Status mental model and
   remains stable across pages.

### Recommended integration and before/after steps

Add **Status** to the existing Tasks sort selector and its URL/saved-view query
contract. Choosing it immediately refreshes the current Tasks result in
**Not started**, **In progress**, then **Complete** category order; configured
Status position breaks ties within a category. Tasks whose effective catalog is
disabled or whose enabled catalog intentionally leaves them unassigned follow
named statuses. Equal-status tasks retain deterministic organization order and
then stable task identity. Clearing filters restores Default as it does today.

### State, responsive, accessibility, and data contract

- The same selector, focus return, keyboard navigation, 44 px coarse-pointer
  targets, narrow wrapping, and reduced-motion behavior apply; no new component,
  animation, focus transition, or Storybook primitive is introduced.
- Loading retains the confirmed results until the existing query completes;
  empty and error states preserve the selected Status sort. Read-only and
  offline/mock views may sort because the operation is non-mutating. There is
  no disabled, rollback, destructive, permission, or entitlement-specific path.
- Server order resolves the effective owner-scoped catalog, including inherited
  and custom List catalogs, enabled/default-assignment settings, lifecycle-safe
  stored selections, and configured positions. It accepts no owner input and
  changes no persistence.
- The provider-neutral `tasks.query` schema, browser URL adapter, MCP tool, and
  saved-view definition accept the same additive `status_asc` value. Existing
  values and saved definitions remain unchanged.

### Verification plan

- Schema and application tests accept and forward `status_asc`; URL, browser
  history, and saved-view definitions round-trip it without broadening queries.
- Database integration tests cover category/position ordering, inherited and
  custom List catalogs, default-assigned and intentionally unset statuses,
  completed lifecycle fallback, deterministic ties, owner isolation, and page
  cursors.
- Client tests cover selector labeling and mock/offline Status ordering while
  retaining every existing sort option.
- Exercise the Tasks selector with pointer and keyboard at desktop and 375 px,
  including loading, empty, error, read-only, and narrow wrapping; then run the
  relevant format, architecture, MCP, lint, type, unit, database, and app-build
  gates.

## 2026-08-13 task context-menu parity follow-up

### User outcome and frequency

A desktop user can set one task's Status from the same context-menu property
group that already carries List, Label, Priority, Plan, and Due date. This is a
frequent in-place extension of the accepted task menu. Success means
**right-click task -> Status -> named value** performs the same authoritative
lifecycle transition as the card and details pickers without opening details.

### Existing journey and regression surface

The card and details already expose Status, while the Planner and Tasks
single-task context menus omit it. Adding one nested property trigger changes
no standard click, capture, completion, details, or mobile flow. The context
menu path has the same two action steps as the anchored picker. Adjacent
regressions are menu scan order, category and current-value recognition,
keyboard submenu traversal and focus return, read-only/offline disabling,
completion and reopening, List-specific catalogs, optimistic rollback, and
the existing mobile ellipsis and visible Status controls.

### Current pattern evidence

The accepted
[desktop task context-menu research](./task-context-menu-multi-select-ux.md)
already chooses nested Base UI property submenus with pointer and keyboard
parity, while this document and ADR 0032 already choose grouped named Status
values and the canonical lifecycle mutation. These exact patterns were
revalidated in the current Planner, Tasks, shared context-menu primitive, Status
picker stories, and Playwright journeys on 2026-08-13. Additional competitor
research would not change the insertion point or interaction model.

### Options and rejected alternatives

1. Require opening task details. Rejected because Status is already a frequent
   direct task property and details adds an unnecessary transition.
2. Put every status value in the context-menu root. Rejected because custom
   catalogs would make the root harder to scan and discard the accepted
   category hierarchy.
3. Add Status as one nested, category-grouped submenu for a single task.
   Selected because it matches the other context properties and reuses the
   existing assignment path.
4. Add a multi-task Status command. Rejected in the original 2026-08-13
   correction because selected tasks can resolve to different inherited or
   List-specific catalogs, and no atomic owner-scoped bulk Status capability
   exists. Superseded by the 2026-09-04 multi-selection follow-up, which keeps
   per-task `statuses.assign` and intersects catalogs instead of adding a bulk
   capability.

### Recommended integration and before/after steps

On a desktop fine pointer, one task's **Properties** group adds **Status** after
Priority. Opening it shows **Not started**, **In progress**, and **Complete**
groups, each available named value with its recognition color, and a checkmark
on the confirmed current value. Choosing a different value closes the menu and
calls the same task Status assignment used by the visible picker. The existing
status announcement, conflict reconciliation, completion/reopening semantics,
and server authority remain unchanged.

### State, responsive, accessibility, and data contract

- Pointer and keyboard users open the submenu through the existing Base UI
  menu model; Left Arrow or Escape returns to the parent, and final dismissal
  returns focus to the task trigger.
- The submenu remains desktop fine-pointer behavior. Mobile and coarse-pointer
  journeys keep the visible card/details Status controls and gain no long-press
  dependency or extra step.
- Missing catalog data, read-only access, an in-flight mutation, or offline
  state leaves the Status trigger visible but disabled. Empty task/loading
  surfaces have no menu trigger.
- Names, category labels, the current-value checkmark, and color dots keep
  meaning independent of color. No new motion is introduced.
- Failure uses the existing field/task conflict reconciliation and confirmed
  projection; the menu does not invent a second optimistic state. Status is
  reversible and adds no destructive action.
- The composition reuses `statuses.assign`; no schema, owner input, browser
  route, MCP tool, capability manifest, or persistence change is introduced.

### Verification plan

- Add shared Storybook interaction coverage for grouped Status submenu
  keyboard entry, current-value indication, selection, and disabled state.
- Browser-test Planner and Tasks single-task context menus setting an
  in-progress status, then a Complete status, and verify the card projection
  and existing lifecycle result.
- Retain multi-selection property-menu (now including Status), read-only,
  keyboard focus-return, and 375 px mobile journeys to prove they do not
  regress.
- Run formatting, architecture, MCP, lint, typecheck, shared UI tests and
  Storybook, focused Planner/Tasks Playwright coverage, and the app build.

## List enablement, opt-in assignment, and editor refinement amendment

Reviewed: 2026-08-13

### User outcome and frequency

An owner can introduce Status only on the Lists where it adds value, decide
separately whether unassigned tasks receive a default, change a task Status
without waiting on the network, and maintain the workflow with a quiet
reorderable editor. Status changes are frequent; enablement, assignment, and
workflow ordering are occasional Settings actions.

### Existing journey and regression surface

The initial accepted implementation inherited Status onto every task, resolved
every missing selection to a default, waited for assignment before updating the
card, exposed Move up, Move down, and Delete as persistent row controls, and
used native selects. The amendment changes no capture or List-creation step.
It affects catalog reads, task projection, completion synchronization, List
moves, dormant selections, optimistic rollback, Settings responsiveness,
keyboard/touch reordering, browser/MCP schemas, and additive database defaults.

### Current pattern evidence

- [Linear workflow configuration](https://linear.app/docs/configuring-workflows),
  reviewed 2026-08-13, keeps reorder as direct manipulation while edit and
  removal live behind the trailing menu; defaults remain explicit workflow
  configuration.
- [Notion database properties](https://www.notion.com/help/database-properties),
  reviewed 2026-08-13, groups Status values under visible progress headings and
  supports direct option reordering.
- [ClickUp status management](https://help.clickup.com/hc/en-us/articles/6309452618647-Manage-task-statuses)
  and [status templates](https://help.clickup.com/hc/en-us/articles/6309533958935-Status-templates),
  reviewed 2026-08-13, make status behavior scoped and inherited at hierarchy
  boundaries instead of forcing one workflow everywhere.

The transferable choices are direct reordering, quiet secondary commands,
visible grouping, and scoped enablement. Team permissions, boards, templates,
and automation remain outside Uredan.

### Options and rejected alternatives

1. Keep global Status active everywhere and add only a hide control. Rejected
   because hidden tasks would still receive and synchronize invisible state.
2. Couple List enablement and automatic assignment. Rejected because an owner
   may want an available manual property without changing every task.
3. Delete dormant assignments when Status is disabled. Rejected because a
   reversible Settings choice must not destroy user intent.
4. Add per-task opt-out. Rejected because an unassigned task already expresses
   that state without another property.
5. Use per-List enablement plus separate opt-in assignment. Selected because it
   keeps ordinary Lists unchanged while preserving a concise manual workflow.

### Recommended integration and before/after steps

Global statuses are an editable vocabulary, not an all-task assignment scope.
Each List starts with **Enable statuses for this List** off. Turning it on
exposes the inherited global values; **Assign the default status automatically**
is a separate checkbox and remains off. With assignment off, eligible tasks
show **Add status** until the owner chooses one. Turning assignment on supplies
the lifecycle-compatible default without backfilling stored selections.

The Status-set Select renders **Global statuses**, then a labelled **Lists**
group whose options retain their List icons and colors. Catalog values reorder
by drag with keyboard support. The ellipsis menu contains Move up, Move down,
and Delete. A task choice closes immediately and updates all projections
optimistically; background success confirms it, while failure rolls back only
the affected Status/completion fields and exposes retry feedback.

Moving a task to a disabled List or Braindump removes Status from its active
projection without deleting dormant selections. Moving it back to an enabled
List restores that catalog's explicit selection when compatible. Complete and
Reopen do not create a Status for an unassigned task while automatic assignment
is off; once assigned, they continue using the catalog's lifecycle defaults.

### State, responsive, accessibility, and data contract

- Loading retains the last confirmed catalog and disables Settings writes;
  empty enabled catalogs remain invalid. Disablement is direct and reversible.
- Rich Select and drag controls use Base UI and dnd-kit keyboard semantics,
  visible labels, focus return, announcements, 44 px coarse-pointer targets,
  viewport-bounded content, and no color-only meaning.
- The List enablement checkbox remains usable offline only as read-only
  confirmed state; assignment and catalog writes are online-only. Automatic
  assignment is disabled while Status itself is disabled.
- The expand migration adds nullable `enabled` and `assign_by_default` columns;
  application reads treat null as false and new writes persist explicit booleans.
  No backfill, rename, or drop is required. Older builds ignore them; rollback
  deploys the older build and retains configuration for a forward fix.
- v2 provider-neutral capabilities carry enablement and nullable selection.
  Existing v1 schemas stay strict. Browser and MCP adapters share ownership,
  version, entitlement, lifecycle, and idempotency enforcement.

### Verification plan

- Database and application tests cover default-off settings, independent
  assignment opt-in, manual assignment, dormant restoration, completion while
  unassigned, owner isolation, and version conflicts.
- Registry, MCP, and route tests cover each v2 read/write and prove v1 schemas
  are unchanged.
- Settings interaction tests cover the grouped rich selector, List icon/color,
  drag and keyboard reorder, ellipsis commands, enablement, assignment, failure,
  narrow layout, and focus.
- Planner, Tasks, and details tests prove immediate optimistic projection,
  background confirmation, isolated rollback, late-response protection, and
  hidden Status on disabled/no-List tasks.
- Run the complete required repository gates and inspect desktop, mobile,
  dark, keyboard-only, touch, offline, read-only, and 200% zoom states.

## Global-task enablement amendment

Reviewed: 2026-08-14

### User outcome and frequency

An owner can make the same optional Status property available to Braindump and
other tasks without a List, with independent control over automatic default
assignment. This is occasional Settings configuration; assigning or changing a
global task's Status remains the existing frequent two-action picker flow.

### Existing journey and regression surface

The existing `/settings/statuses` global selection already owns the vocabulary,
while its enablement controls appear only after selecting a List. The narrow
extension keeps the same destination and standard task flow, adding zero steps
for owners who leave global-task statuses disabled. The regression surface is
global catalog editing, Braindump and planned unlisted task projection,
completion/reopening, moving between global and List scopes, read-only/offline
display, optimistic rollback, owner isolation, and browser/MCP compatibility.

### Current pattern evidence

The List enablement and assignment controls, task-card/details picker, desktop
context submenu, and global workflow editor accepted above were revalidated in
the current code and tests on 2026-08-14. This request applies the exact existing
scope pattern to the already-defined global catalog, so additional competitor
research would not change its insertion point, hierarchy, or interaction model.

### Options and rejected alternatives

1. Make global-task Status permanently active. Rejected because it removes the
   opt-in behavior and silently changes ordinary Braindump capture.
2. Require assigning a task to a List. Rejected because global tasks are an
   intentional organization state, not an incomplete task.
3. Add the existing enablement and default-assignment controls to the selected
   global status set. Selected because it preserves one Settings surface and
   the same reversible scope model without another destination or modal.

### Recommended integration and before/after steps

When **Global statuses** is selected, Settings shows **Enable statuses for
global tasks** and the existing **Assign the default status automatically**
checkbox. Both start off. Enabling the first makes the picker available on
tasks without a List; enabling the second resolves unassigned active/completed
tasks to the appropriate global default without backfilling stored selections.
The global vocabulary remains editable whether or not the property is enabled.

### State, responsive, accessibility, and data contract

- The controls reuse the existing responsive checkbox card, keyboard order,
  visible labels, 44 px touch behavior, loading/pending disablement, inline
  error, read-only state, and reduced-motion behavior. No destructive state or
  new focus transition is introduced.
- Disablement is direct and reversible: global selections remain dormant and
  return when re-enabled. Moving a task resolves the destination scope without
  deleting a selection in either catalog.
- The existing nullable database columns already support global settings, so no
  migration or backfill is required. Server reads and writes remain owner- and
  version-scoped, and automatic assignment remains server-authoritative.
- v3 `statuses.*` capabilities admit enabled global catalogs and unlisted task
  selections. v1 and v2 retain their prior strict behavior; browser routes and
  MCP tools move together to v3 with `tasks:read`/`tasks:write` scopes.

### Verification plan

- Contract tests prove v3 accepts global enablement while v2 continues to
  reject it; registry, browser-route, and MCP dispatch cover all v3 operations.
- Database tests cover default-off global tasks, manual assignment, automatic
  default resolution, owner isolation, disable/re-enable restoration, and
  transitions between global and List scopes.
- Settings interaction coverage exercises both global checkboxes, pending and
  read-only disabling, the unchanged List controls, desktop and 375 px layout,
  pointer, touch, and keyboard use.
- Planner/Tasks coverage verifies visible unassigned and assigned global-task
  Status, completion/reopening, rollback, and unchanged behavior when disabled.

## 2026-09-04 multi-selection Status follow-up

### User outcome and frequency

A desktop user can set Status for every selected task from the same context-menu
Properties group that already carries List, Label, Priority, Plan, and Due date.
This is an occasional batch extension of the accepted single-task Status menu.
Success means **right-click selection -> Status -> named value** applies the
same per-task lifecycle assignment as the card picker, without opening details
or adding a destination.

### Existing journey and regression surface

Single-task Planner and Tasks menus already expose Status. Multi-selection menus
previously omitted it, so the only batch completion path was Mark complete /
Reopen. Adding the existing nested Status submenu changes no click, capture,
details, or mobile flow. Adjacent regressions are property scan order, mixed
List catalogs, disabled/empty catalogs, keyboard submenu traversal, focus
return, read-only/offline disabling, completion sounds and announcements, and
the existing single-task Status path.

The authenticated product is available in mock auth. Current Planner and Tasks
menus, shared TaskStatusContextMenu stories, and the accepted Status and
multi-selection research are the evidence. Additional competitor comparison
would not change the insertion point.

### Current pattern evidence

- The accepted task context-menu research already keeps nested property submenus
  for both single and multi-selection, reusing each task's owner-scoped
  mutation.
- This document and ADR 0032 already choose grouped named Status values and the
  canonical `statuses.assign` lifecycle mutation.
- Bulk Priority, Plan, Due date, and Label already loop the same per-task
  application path from the multi-selection menu.

### Options and rejected alternatives

1. Keep Status single-task only. Rejected because the user expects the same
   property vocabulary on a multi-selection, and Mark complete cannot represent
   a named in-progress Status.
2. Add an atomic bulk Status capability and MCP tool. Rejected because no other
   multi-selection property introduced a new capability; each task already has
   `statuses.assign`.
3. Show the right-clicked task's catalog and skip tasks that cannot accept it.
   Rejected because silent partial application hides List-specific workflows.
4. Show the intersecting named Statuses and assign each task its matching
   catalog value, disabling the submenu when intersection is empty. Selected
   because it preserves List catalogs, remains reversible, and matches Label's
   shared-scope rule.

### Recommended integration and before/after steps

Keep Status after Priority in the Properties group for one task and for a
selection. Opening it shows the same category groups. Choosing a value closes
the menu and assigns the matching Status on each selected task. Planner keeps
the selection; Tasks clears it and announces the batch, matching Priority.
Escape, focus return, and mobile ellipsis behavior stay unchanged.

### State, responsive, accessibility, and data contract

- Desktop fine-pointer and keyboard users keep Base UI submenu traversal.
  Mobile and coarse-pointer journeys stay on visible pickers and the
  single-task ellipsis; no long-press menu is added.
- Missing catalogs, mixed catalogs with no shared named values, read-only
  access, in-flight mutation, or offline state leave Status visible but
  disabled. A mixed current Status shows no checkmark.
- Failure uses existing per-task rollback and conflict reconciliation. Complete
  statuses still use the canonical completion path. No schema, owner input,
  route, capability, or MCP contract changes.

### Verification plan

- Unit-test catalog intersection, cross-List name matching, mixed current
  values, and empty catalogs.
- Browser-test Planner and Tasks multi-selection menus setting Doing, and
  retain the single-task Status, copy, grouping, Priority, and 375 px journeys.
- Run formatting, architecture, MCP, lint, typecheck, focused unit tests, and
  the relevant Planner/Tasks Playwright coverage.
