# List hierarchy UX impact

Status: implementation gate

Reviewed: 2026-08-25

Decision: [ADR 0044](../adr/0044-list-hierarchy.md)

## User outcome and frequency

The owner can group related Lists under a parent List so the Tasks sidebar
matches how they already think about work (for example Work containing Clients
and Admin). Opening a parent List can show only that List's tasks or every
task in its sublists. Nesting and sibling order are occasional organization
work; filtering a parent is a frequent retrieval action once the tree exists.

Success means a List can become a child without a new destination or modal,
sibling order survives reload, and the current exact-match List view remains
one click with an explicit choice to include sublist tasks.

## Existing journey and regression surface

Tasks already has a local sidebar (desktop) and labelled view selector
(mobile) for smart views, saved views, Lists, and labels. Active Lists reorder
with HTML5 drag on desktop and **Move up** / **Move down** in the selected
List overflow. Create and Edit List are anchored popovers/forms for name,
icon, and color. List membership is still one `list_id` per task. Opening a
List (`/tasks/list:<id>`) and the Lists filter both match that exact List.

Current step counts:

- Open a List: one sidebar or selector action.
- Reorder Lists: drag onto another List, or overflow Move up/down. One action.
- Edit List identity: overflow **Edit List** → change name/icon/color → Save.
- Filter by List: Filters disclosure → More filters → check Lists.

The feature must not add a Tasks destination, a required confirmation, or a
second List-maintenance surface. Adjacent regressions are sidebar reorder for
labels, Move up/down, Edit List focus return, List archive/delete/Undo,
saved-view List filters, URL restore, 375 px selector, read-only/offline
create, and MCP list/query contracts that currently omit parent identity.

The current journey was traced in `packages/ui/src/components/task-library.tsx`,
`apps/app/src/components/tasks-client.tsx`, List v3 capabilities, Storybook
TaskLibrary interaction tests, and `apps/app/e2e/tasks.spec.ts`. Live Google
sign-in was not used; mock Tasks is the available product.

## Current pattern evidence

Reviewed 2026-08-25 from primary help material (live Uredan-authenticated
Todoist/Reminders accounts were not available in this environment).

1. [Todoist filters: projects and sub-projects](https://www.todoist.com/help/articles/introduction-to-filters-V98wIH)
   Nested projects remain task-bearing. `#Work` is that project only;
   `##Work` includes every nested sub-project. Drag in the project list
   reorders and indents. This matches Uredan's request: parent Lists keep
   their own tasks, and including descendants is an explicit filter choice
   rather than the default.
2. [Apple Reminders: organize lists](https://support.apple.com/en-ca/guide/iphone/iph82596cb20/ios)
   and related grouping help. Dragging a list onto another list creates a
   **Group** (a folder). Groups do not hold reminders of their own. That
   would change Uredan List identity: a parent would stop being a task
   organization value. Rejected.
3. Things Areas, already cited in
   [Task library UX](./task-library-ux.md), also treat the parent as a
   container rather than a project with its own to-dos. Revalidated: it would
   still split Uredan Lists into folders versus Lists.

The Todoist project-tree pattern is the least disruptive fit: keep one List
record, add an optional parent, persist sibling `sort_key`, and expose
this-List versus this-List-and-sublists at the existing filter/view controls.

## Options and rejected alternatives

1. **Apple-style Groups as empty folders.** Rejected because a parent List
   would no longer be a valid task `list_id`, assignment choices would split,
   and the request requires parent-list items as well as sublist items.
2. **Unlimited depth with no cap.** Rejected for a 15 rem sidebar: deep indent
   hides names. Cap depth at four (Todoist's practical nested-project depth)
   with a conflict error rather than silent flattening.
3. **Client-only indent with a flat `sort_key`.** Rejected: sublist order would
   not survive independently of root order, and MCP clients could not round-trip
   the tree.
4. **New Lists manager page or nesting modal.** Rejected: it adds a destination
   and duplicates Edit List / sidebar drag.
5. **Default parent views to all descendants.** Rejected: it would change the
   current exact List URL and hide a parent's own empty state. Default remains
   this List only; including sublists is one labelled control.

## Recommended integration and before/after steps

Keep the Tasks sidebar, Edit List form, overflow Move up/down, and Filters
disclosure. Add parent identity onto those surfaces.

- **Desktop sidebar:** drag onto another List (highlighted nest target) places
  the dragged List as its last child when the move is legal. Drag with the
  existing between-item indicator reorders among siblings. Indent shows depth.
  Keyboard: Move up/down stays sibling-only; **Nest under previous** and
  **Move out** live in the selected List overflow.
- **Edit List:** one **Parent List** select with **No parent** and every List
  that would not create a cycle or exceed depth. Mobile uses this path because
  the compact view selector does not drag.
- **List view and Lists filter:** labelled **List scope** select:
  **This List** (default) or **This List and sublists**. URL
  `includeDescendants=1` restores the broader scope. Saved views persist the
  same flag on the List filter.

Before: open List → see that List's tasks (one step). After: same. Including
sublists is one extra filter action only when the List has descendants.

Before: Edit List → name/icon/color → Save. After: optional Parent List in the
same form (zero extra steps unless changing parent).

## State, responsive, accessibility, and data contract

| State                | Behavior                                                                                                                                                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Entry                | Sidebar drag, overflow nest/move-out, or Edit List Parent List.                                                                                                                                                                                                          |
| Completion           | Server-authoritative List payload with `parentListId` and sibling `sort_key`. Focus stays on the moved sidebar item or returns to the overflow/Edit trigger.                                                                                                             |
| Cancellation         | Drag end without drop; Edit List Cancel; Escape.                                                                                                                                                                                                                         |
| Desktop              | Tree in the local sidebar; nest highlight versus reorder line.                                                                                                                                                                                                           |
| Mobile / 375 px      | Selector indents child names; Parent List in Edit List; List scope in Filters. No sidebar drag.                                                                                                                                                                          |
| Keyboard             | Move up/down among siblings; Nest under previous / Move out; Edit List Parent List.                                                                                                                                                                                      |
| Touch                | Edit List Parent List; sidebar drag remains desktop-pointer as today.                                                                                                                                                                                                    |
| Reduced motion       | Nest/reorder state is immediate; no tree animation.                                                                                                                                                                                                                      |
| Loading              | Existing List mutation disabled + Saving label.                                                                                                                                                                                                                          |
| Empty                | A parent with no tasks of its own still shows its empty List copy unless List scope includes sublists that have tasks.                                                                                                                                                   |
| Error / conflict     | Named conflict toast; optimistic tree rolls back. Illegal nest (cycle, self, depth) is not applied.                                                                                                                                                                      |
| Disabled / read-only | Drag, nest, parent select, and List scope mutation disabled; existing tree remains visible.                                                                                                                                                                              |
| Offline              | Mock/local Lists update in place. Live custom-icon rules unchanged. Hierarchy mutations follow the same online List write path as rename.                                                                                                                                |
| Destructive          | Delete promotes children to the removed List's parent (or root). Archive keeps `parentListId`; active children of an archived parent appear at the active root until the parent is restored.                                                                             |
| Data                 | Nullable `parent_list_id` on `task_lists`. Tasks still belong to exactly one List. v1–v3 List contracts omit parent identity. v4 list/create/update/archive/restore/reorder cover the tree. `includeDescendants` is additive on task query/List filters (default false). |

## Verification plan

- Create two Lists, nest via sidebar drop, reload, confirm indent and order.
- Reorder two children under the same parent; confirm sibling order persists
  while the parent stays put.
- Edit List parent select: set parent, clear to No parent, reject a cycle.
- Open parent List: default this List only; switch to this List and sublists;
  URL restores; saved view stores the flag.
- Move up/down only swaps siblings; Nest under previous / Move out match drag.
- Mobile 375 px: selector shows indented children; Parent List works; Filters
  List scope works without drag.
- Archive parent, confirm children leave active nested nav; restore nests them
  again. Delete parent, confirm children promote and keep their tasks.
- Labels section drag still reorders flatly. Existing List create/rename/icon
  path unchanged when parent is left as No parent.
- MCP `lists_list_v4` returns `parentListId`; `tasks_query` with
  `includeDescendants` expands membership; v3 List tools omit the new field.
