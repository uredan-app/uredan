# List-scoped labels UX impact

Status: implementation gate

Reviewed: 2026-08-09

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
