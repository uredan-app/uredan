# List-scoped labels UX impact

Status: implementation gate

Reviewed: 2026-08-12

Decision: [ADR 0026](../adr/0026-list-scoped-task-labels.md)

## User outcome and frequency

A user can keep a List-specific vocabulary out of unrelated task pickers, then
apply those labels to tasks in that List alongside global labels. Applying an
existing label may be frequent; creating or maintaining the vocabulary is
occasional. Entry remains the task's existing Labels picker and contextual List
management. Success keeps the task in the same List and planner context, makes
scope visible in text, and adds no top-level destination or recurring step.

## Existing journey and regression surface

Today, every label is owner-global. Planner and Tasks cards expose one compact
Labels action; task details expose the same searchable picker plus inline
creation; Lists are independently assigned through their existing field. The
standard existing-label path is two steps: open Labels, toggle a checkbox.
Escape or outside dismissal closes the anchored picker and returns focus to its
trigger. Creating and applying a label adds the existing inline form within the
open picker.

The affected code, shared stories, and Tasks end-to-end coverage were traced on
2026-08-09. The running mock product is the practical browser baseline because
local production authentication and owner data are intentionally unavailable.
Desktop 1280 px and mobile 375 px verification must cover the existing List
editor, task-card Labels trigger, details picker, keyboard focus return, and no
page overflow.

Adjacent regressions are global label lifecycle and filters, active and
archived Lists, Quick Add, task details, compact cards, task duplication,
recurrence templates, AI suggestions, batch assignment, offline rendering,
read-only state, version conflicts, move rollback, and task projections that
appear in Planner and Tasks simultaneously.

## Current pattern evidence

The accepted [Labels and saved views UX](./labels-saved-views-ux.md) establishes
flat many-to-many metadata, named color cues, an anchored searchable picker,
explicit assignment, and List-independent task placement. Those exact patterns
were revalidated on 2026-08-09.

[Todoist's current labels guide](https://www.todoist.com/help/articles/introduction-to-labels-dSo2eE)
still creates and applies labels in the task context, keeps visible names and
colors, and separates personal and shared label catalogs.
[Things' current tags guide](https://culturedcode.com/things/support/articles/2803581/)
still presents tags at the to-do or List context and supports filtering a List
by its applicable tags. Uredan uses the contextual-catalog cue but rejects
Things-style inherited List tags: a List label is an explicit task assignment,
not an automatic mutation or hidden inherited value.

## Options and rejected alternatives

1. Keep all labels global and prefix List-specific names. Rejected because it
   leaks local vocabulary into every picker and relies on naming discipline.
2. Auto-apply labels when assigning a List. Rejected because List assignment
   would gain a hidden second mutation and removing or moving the List would
   have ambiguous destructive behavior.
3. Add statuses or custom fields to Lists. Rejected because that introduces a
   second workflow model beyond the requested flat labels.
4. Add a separate List-label screen. Rejected because it creates another
   destination for an occasional contextual action.
5. Group global and current-List labels in the existing picker, with explicit
   per-task checkboxes and contextual creation. Selected because it preserves
   task context, manual control, keyboard semantics, and the normal label path.

## Recommended integration and before/after steps

- Apply a global or current-List label: Labels action -> checkbox, unchanged at
  two steps.
- Create and apply from task details: Create -> name/color/scope -> Create and
  apply. Scope adds one field inside the existing form, not another screen.
- Cancel: Escape unwinds the create form or picker and returns focus to the
  exact Labels trigger.
- Assign a List: choose the List once, unchanged. The picker then exposes that
  List's group; nothing is auto-applied.
- Move to another List: choose the destination once, unchanged. Prior List
  labels become dormant and reappear if the task returns, avoiding silent data
  loss.

| Journey                         | Before | After | Delta |
| ------------------------------- | -----: | ----: | ----: |
| Apply an existing global label  |      2 |     2 |     0 |
| Apply an existing List label    |    N/A |     2 |   new |
| Assign or change a task's List  |      1 |     1 |     0 |
| Standard title-only capture     |      2 |     2 |     0 |
| Create and apply a scoped label |    N/A |     2 |   new |

## State, responsive, accessibility, and data contract

| Concern            | Required behavior                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading            | Keep the task and global catalog stable; show the current List group as loading without blanking the picker.                                                                          |
| Empty              | Omit an empty List group or state that the List has no custom labels; global creation remains available.                                                                              |
| Error              | Keep the prior authoritative assignments and open picker; identify whether catalog, creation, or assignment failed and allow retry.                                                   |
| Disabled/read-only | Keep applicable global and List label names visible; hide or disable creation and assignment with the existing reason.                                                                |
| Rollback           | Restore only the failed scope assignment and retain newer List, global-label, task, and placement changes.                                                                            |
| Desktop            | Reuse the anchored picker and contextual List editor; do not shift the task result pane.                                                                                              |
| Mobile/touch       | Keep 44 px rows, safe-area clearance, wrapping group headings, and no horizontal overflow at 375 px.                                                                                  |
| Keyboard/focus     | Group labels with named headings and checkbox semantics; Escape and dismissal return focus to the exact trigger.                                                                      |
| Reduced motion     | Group and assignment changes update immediately with existing reduced-motion behavior.                                                                                                |
| Offline            | Cached applicable labels may render. Global-label changes retain the existing replica path; List-label creation and assignment stay disabled until the canonical server is reachable. |
| Destructive        | Moving Lists hides but does not delete prior scoped assignments. Permanent label/List deletion retains the existing named confirmation and owner-scoped cascade.                      |

The server derives owner identity and current List membership. A List label has
one owner, one List ID, a stable label ID, normalized name, allowlisted color,
archive state, and version. Existing global label contracts remain global-only;
versioned `list_labels.*` browser and MCP adapters share List-scoped reads,
creation/lifecycle, assignment, and deletion. Assignment never changes the
task's List or any other task field.

## Verification plan

- Unit-test scoped-name validation, global/List catalog separation, foreign
  owner and wrong-List rejection, dormant assignment restoration, archive and
  permanent deletion, exact versions, and idempotent replay.
- Integration-test the additive migration, owner-scoped foreign keys, current
  List assignment authority, task-version advancement, query visibility, List
  removal, recurrence copy behavior, and global assignment preservation.
- Add Storybook interaction and accessibility coverage for grouped global/List
  choices, no-List, empty, loading, long names, read-only, failure, keyboard,
  reduced motion, and narrow width.
- End-to-end test desktop and 375 px List creation, task List assignment,
  scoped-label creation/application/removal, moving away and back, exact focus
  return, and unchanged global-label filtering.
- Re-run global label lifecycle, Quick Add, task details, compact cards, batch
  assignment, Planner movement, offline/read-only state, accessibility, MCP
  registry checks, and repository migration gates.

## Contextual List-label management extension

### User outcome and frequency

A user can create and maintain a List's private label vocabulary from that
List's Tasks view, including before the List contains a task. This is
occasional List maintenance. Entry is **Labels** in the selected List's existing
**More task view actions** menu; success keeps the selected List and task
results in place and makes the updated catalog immediately available to that
List's task pickers.

### Existing journey and regression surface

The production Tasks view and current `main` were revalidated on 2026-08-12.
The selected-List overflow currently contains Edit List, Move up, Move down,
Archive List, Delete List, and Import tasks. A List label can be created only
from the details picker of a task already assigned to the List, so an empty
List has no creation path and the accepted contextual lifecycle-management
entry is missing. The existing task-details creation path remains useful and
must not gain a step.

The extension touches the selected-List overflow, its existing fixed
non-modal management editor, active and archived List-label catalogs, exact
label versions, and destructive confirmation. Adjacent regression surfaces
are List rename/order/archive/delete, Import placement, global-label
management, task label assignment, offline and read-only Tasks, task results,
mobile view selection, and focus return from portalled menus and dialogs.

### Current pattern evidence

ADR 0026 already chooses contextual List management and rejects a separate
List-label destination. The current Tasks overflow is the accepted home for
occasional selected-List maintenance under ADRs 0028 and 0029. Global label
management already establishes named color rows, direct reversible archive and
restore, and typed confirmation for permanent deletion. These exact Uredan
patterns remain applicable, so another competitor workflow comparison would
not change the information hierarchy or interaction choice.

### Options and rejected alternatives

1. Keep task-details creation as the only path. Rejected because empty Lists
   cannot establish their vocabulary and maintenance is undiscoverable.
2. Add List labels to the global Labels sidebar. Rejected because it leaks
   scoped vocabulary into global navigation and conflicts with ADR 0026.
3. Add another route or modal. Rejected because occasional maintenance does
   not need a destination or blocking surface.
4. Add **Labels** to the selected-List overflow and open the existing
   responsive non-modal management editor. Selected because it preserves List
   and result context, reuses accepted lifecycle behavior, and adds no
   recurring step.

### Recommended integration and before/after steps

- Open management: More task view actions -> Labels. The new path is two
  occasional steps and does not alter ordinary task work.
- Create: enter name and curated color -> Create label. Creation does not
  assign the label to a task.
- Maintain: each active named row exposes Rename, Change color, and Archive;
  archived rows expose Restore and Delete permanently.
- Cancel: Close or Escape dismisses the manager and returns focus to the exact
  More trigger. Cancelling permanent deletion returns to its invoking row.
- Existing create-and-apply path: task details -> Labels -> Create remains
  unchanged.

### State, responsive, accessibility, and data contract

- Loading keeps the manager and selected List visible while identifying the
  catalog load; failure keeps prior rows, shows an inline error, and offers
  Retry.
- Empty shows one sentence and the creation fields as the next action.
- Offline and read-only states preserve visible cached labels, disable every
  mutation, and explain why. The Labels menu entry remains available for
  inspection.
- Rename and recolor keep the attempted draft after failure. Archive and
  restore are direct and reversible. Permanent deletion remains available only
  for archived labels and requires the full label name.
- The fixed editor uses the existing 24 rem desktop width and safe-area-aware
  mobile placement, scrolls internally, retains 44 px touch rows, wraps long
  names, and introduces no page-level horizontal overflow at 375 px.
- Keyboard users can traverse named rows and row menus; Escape unwinds a row
  editor before the manager, and final dismissal returns focus to More.
  Reduced motion removes the existing editor transform animation.
- Browser actions continue through `list_labels.list`, `list_labels.apply`,
  and `list_labels.remove`. The server derives owner and List authority and
  validates exact versions, entitlement, active/archive state, and idempotency.
  No capability, schema, database, or MCP change is required.

### Verification plan

- Extend Tasks end-to-end coverage at desktop 1280 px and mobile 375 px for an
  empty List: open Labels, create, rename, recolor, archive, restore, and
  permanently delete with confirmation.
- Assert the manager remains in the selected List, create does not assign a
  task, task-details creation/application still works, and global labels do
  not enter the scoped manager.
- Verify Escape and Close focus return, row-menu keyboard operation, loading,
  empty, error, offline, read-only, destructive cancellation, long names, and
  no narrow-layout overflow.
- Re-run selected-List overflow ordering and maintenance, global label
  lifecycle, task picker, architecture and MCP checks, formatting, lint,
  typecheck, focused tests, app build, and browser accessibility coverage.

## Task context-menu assignment parity extension

### Outcome, journey, and accepted pattern evidence

The production Tasks view and current `main` were revalidated on 2026-08-12.
Right-clicking a task exposes the accepted Properties -> Label submenu, but
that submenu currently lists only global labels even when the task belongs to
a List with active List-scoped labels. The same task's inline and details
pickers already group Global labels before the current List's labels under ADR
0026 and the product UI guide. This is a frequent point-of-use assignment
action, so the outcome is to make the existing submenu complete without adding
a destination, modal, recurring step, or mobile gesture.

ADR 0029 already requires the single-task context menu and multi-selection
controls to reuse the existing owner-scoped property mutations. The exact
grouped-picker pattern is already accepted and implemented in Uredan, so
another competitor comparison would not alter the insertion point or
information hierarchy. Adjacent regression surfaces are global-label
assignment, List changes, selection scope, read-only and offline behavior,
keyboard submenu navigation, and the inline and details label pickers.

### Options and decision

1. Keep the context submenu global-only. Rejected because the same task has a
   different label vocabulary depending on which accepted control is opened.
2. Flatten global and List labels into one unlabelled submenu. Rejected because
   duplicate names become ambiguous and List scope is no longer visible.
3. Add another context-menu command or manager. Rejected because assignment
   already has one accepted point-of-use command.
4. Group Global labels first and the current List's active labels second inside
   the existing Label submenu. Selected because it matches task pickers,
   communicates scope before mutation, and adds no standard-flow step.

For one task, the List group is derived from that task's current List. For a
multi-selection, List-scoped labels appear only when every selected task has
the same current List; mixed-List and no-List selections remain global-only.
This prevents a menu choice from becoming a partial or hidden assignment.
Choosing an unassigned label adds it to the selection through the existing
scope-aware mutation; choosing an assigned label removes it. Current
assignment is exposed with the same checked-menu state for both scopes.
For a multi-selection, no assignment is unchecked, partial assignment is
indeterminate, and complete assignment is checked. Activating an unchecked or
indeterminate choice applies the label to every selected task; activating the
resulting checked choice removes it from every selected task. The menu remains
open so that authoritative state and the reversible next action are visible
without reopening the submenu.

### State, responsive, accessibility, and data contract

- Active labels only are actionable. An empty List-label catalog omits that
  group; an entirely empty applicable catalog disables the Label trigger.
- Global labels remain available under the existing offline capability. Cached
  List labels remain visible but disabled while offline because List-scoped
  assignment is online-only. Read-only and pending tasks disable both scopes.
- Global-catalog loading disables the Label trigger rather than exposing an
  unstable global vocabulary. The List group appears when its active catalog
  is available; catalog failure leaves the global group usable and omits
  unavailable List labels. The inline/details picker remains the existing
  retry surface.
- The existing Base UI nested submenu provides keyboard traversal, focus,
  Escape unwinding, viewport collision handling, and checked or indeterminate
  checkbox semantics. Long group and label names truncate inside the existing
  menu width. Pointer and keyboard activation use the same none or mixed -> all
  -> none transition; touch remains on the existing inline and details pickers.
- Context menus remain desktop fine-pointer affordances. Mobile keeps the
  existing inline and details pickers and gains no long-press behavior. Touch,
  reduced-motion, loading skeleton, destructive confirmation, and rollback UI
  otherwise do not change.
- Browser mutations continue through the existing global-label assignment and
  `list_labels.assign` application capability. The server derives the owner
  and validates the task's current List, exact task and label versions,
  entitlement, and active state. No schema, capability, manifest, or MCP
  contract change is required.

### Whole-journey verification plan

- In Tasks desktop coverage, open one listed task's Label submenu and assert
  Global labels appear first, only that List's labels appear second, and both
  scopes reflect and toggle assignment.
- Select two tasks that share a List and assert a label assigned to one is
  indeterminate, the first activation applies it to both, and the next
  activation removes it from both without closing the submenu.
- Assert a no-List task and a mixed-List selection expose global labels only;
  assert a same-List selection can toggle the shared List-scoped label for
  every selected task.
- Verify the List mutation request carries exact task and label versions,
  owner/List validation errors do not leave optimistic state behind, and
  offline List choices are disabled while global choices remain available.
- Re-run the existing inline/details picker, selection, List movement,
  read-only, keyboard, narrow-layout, architecture and MCP checks, formatting,
  lint, typecheck, focused tests, app build, and browser accessibility coverage.

## New-task picker refresh after List selection

### Outcome, journey, and evidence

A user composing a task can choose a List and immediately apply that List's
labels without submitting, reopening the task, or losing the draft. This
corrects the existing contextual composer and Quick Add implementations, which
pass only Global labels even though their shared picker already filters and
groups a complete Global plus current-List catalog. The accepted ADR 0026
picker pattern is exact, so additional competitor research would not change
the control or hierarchy.

The journey remains **type title -> optionally choose List -> optionally open
Labels -> submit**. The step delta is zero. Global labels are always available;
the selected List's group appears immediately after the List value changes.
No List shows Global labels only.

### State and verification contract

- Loading keeps Global choices stable and adds the List group when its catalog
  resolves. An unavailable List catalog never exposes another List's labels.
- Changing Lists hides the previous List group and preserves only valid draft
  selections for submission; server authority still rejects an inapplicable
  scoped assignment.
- Offline, read-only, keyboard, focus, touch targets, 375 px wrapping, error
  retention, reduced motion, and draft persistence keep the existing shared
  picker behavior.
- This reuses existing label catalogs and assignment capabilities; no schema,
  ownership input, database, or MCP contract changes.
- Storybook and browser coverage selects a List after opening a new-task
  composer, then verifies Global/current-List grouping, assignment, List
  switching, no-List fallback, narrow layout, and the unchanged title-only
  capture path.
