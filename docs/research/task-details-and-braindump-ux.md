# Task details and Braindump UX impact

Status: accepted implementation brief

Reviewed: 2026-08-03

Decision:
[ADR 0018](../adr/0018-task-details-dialog-and-braindump-disclosure.md)

## User outcome, frequency, and insertion point

A user can open one task in a calm, focused details surface without losing the
day they were viewing, keep active Braindump work fast to load, and reveal
completed captures only when needed. Task inspection and contextual capture
are frequent actions in Planner and Tasks. Braindump completion review and
panel collapse are occasional controls in the existing left rail; neither adds
a destination or a standard-flow step. When the desktop panel is collapsed,
only its compact restore action remains sticky near the top instead of an empty
rail extending through the available viewport height.

Success means desktop details are centered, mobile details are full-screen,
all pickers reuse the card interaction, the planner scroll anchor is unchanged,
and creating or scanning an ordinary active task does not fetch completed
Braindump history.

## Existing journey and regression surface

The current Planner replaces its left Braindump rail with a non-modal
inspector. `openInspectTask` then explicitly scrolls the shared day rail to
`left: 0`, producing the reported loss of context. Tasks uses a sticky details
surface at extra-large widths and a fixed full-screen surface below that.
Task details use a mix of shared date pickers, a numeric duration input, and a
generic priority select.

Braindump receives every unlisted task in the planner-range query, including
completed items, and renders them in one sequence. Its panel cannot collapse.
The supplied production screenshots and the August 1 composer reference were
inspected together with Planner, Tasks, TaskInspector, TaskCard, TaskComposer,
BraindumpPanel, shared stories, repository range pagination, browser history,
offline replica, keyboard drag, and end-to-end coverage. The composer reference
confirms a compact raised surface with a title-first draft and submit action.

The collapsed desktop state was rechecked on 2026-08-03 using the supplied
production Planner captures, `PlannerClient`, `DayColumn`, the existing desktop
collapse end-to-end test, and the accepted product UI guidance. Replacing the
viewport-height wrapper with a 48 px restore surface removed the empty rail and
preserved focus. The follow-up production capture shows that the remaining
`top: 5.75rem` sticky inset lowers that surface beside the composer and task
rows, while every Backlog and day column begins with a 48 px list header. The
restore action therefore looks detached even though it already occupies the
correct first grid column.

Adjacent regressions are same-document Back and Forward, focus return, dialog
dismissal, destructive task removal, inline save errors, picker focus, desktop
horizontal scroll, mobile safe areas, duplicate Planner/Braindump projections,
range pagination, offline snapshots, completed day visibility, composer draft
retention, read-only state, and 375 px action-row wrapping.

## Current-product comparison

- [Todoist task view](https://www.todoist.com/help/articles/use-the-task-view-to-manage-tasks-in-todoist-eDeRDO0C)
  was revalidated on 2026-08-01. It opens one task view from a row, collects
  date, priority, labels, reminders, and richer details in that focused surface,
  and uses a dedicated mobile task view. Uredan adopts the focused, single-task
  hierarchy while retaining independent autosave and its own simpler field set.
- [Asana task fields](https://help.asana.com/s/article/task-fields) and
  [task actions](https://help.asana.com/s/article/task-actions) were revalidated
  on 2026-08-01. Asana opens task details from the row, keeps all task fields in
  one details surface, and offers a full-screen focus mode. Uredan uses a
  centered desktop dialog and automatic full-screen mobile layout instead of
  a second user-selected mode.
- The accepted [Sunsama workflow study](./sunsama-task-workflows.md) still
  governs direct card controls, progressive capture, and Braindump-to-day
  planning. Uredan keeps those frequent operations outside details even though
  the richer editor now uses a modal focus boundary.

## Options and decision

1. Keep the rail inspector and remove only the scroll reset. This fixes the bug
   but does not satisfy the explicit centered/full-screen product direction.
2. Navigate to a dedicated task route. This gives mobile a full page but loses
   same-document Planner and Tasks context and adds route loading states.
3. Use a centered desktop dialog that becomes full-screen below 768 px. Chosen.
   It preserves the background geometry, reuses the established Base UI dialog
   focus and dismissal contract, and gives mobile one stable safe-area surface.

For Braindump, loading all completed history initially was rejected because it
does work outside the active-planning path. Hiding it after loading was rejected
because it does not improve initial performance. The chosen split loads active
Braindump rows with the bounded planner range, retains completed rows required
by visible day and Backlog projections, and fetches the full completed
Braindump projection only when its disclosure opens.

For panel collapse, removing the rail without a persistent restore target was
rejected as undiscoverable. The chosen desktop state leaves a compact labelled
restore control in the same left-edge position. Retaining the expanded panel's
full-height bordered surface around that single control was rejected because it
creates empty visual weight and contradicts the compact restore state. The
restore action alone remains horizontally sticky and aligns with the planner's
list-header row. Retaining a separate vertical sticky inset was rejected because
it lowers the action beside list content and makes its position appear
arbitrary. Mobile has a dedicated Braindump destination, so panel collapse does
not apply there.

## Before and after flow

- Details: select task → rail replacement → horizontal jump becomes select task
  → centered/full-screen dialog, with no rail movement or scroll change.
- Planned time or priority in details: edit generic field → blur/select becomes
  activate the same card picker → choose/save.
- Braindump startup: fetch active and completed unlisted tasks → render all
  becomes fetch active unlisted plus visible planned work → render active.
- Completed review: scan mixed list becomes activate **Completed** → loading or
  retry → completed rows.
- Composer options: type title → submit becomes type title → optional property
  controls appear → submit. Ignoring the options adds no step.
- Braindump collapse: activate **Collapse Braindump** → compact restore action
  inset beside list content becomes activate **Collapse Braindump** → compact
  restore action aligned with the Backlog/day headers. Step delta: zero;
  horizontal planner scrolling keeps the action pinned, and activation restores
  the same panel and focus target.

## State, responsive, accessibility, and data contract

| Dimension          | Contract                                                                                                                                                                                                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop            | Dialog is centered, bounded, and scrolls internally. Planner and Tasks geometry remain unchanged beneath an inert backdrop. A collapsed Braindump leaves only its compact, horizontally pinned restore action aligned with the list-header row at the left edge. |
| Mobile/touch       | Dialog fills the viewport and safe areas. All writable card controls remain visible; Braindump panel collapse is not added.                                                                                                                                      |
| Keyboard           | Opening traps focus in details. Escape and the labelled Close action dismiss. Pickers return focus to their trigger. Composer Enter submits and Control/Command+Enter submits then opens details.                                                                |
| Focus              | Close, outside dismissal, and browser Back return to the originating task instance, then next row, previous row, or composer. Opening and closing never focus or scroll the day rail.                                                                            |
| Loading            | Completed Braindump keeps its disclosure and panel geometry, announces loading, and disables duplicate requests. Details preserve the task form while individual saves run.                                                                                      |
| Empty              | An opened completed section with no rows says `No completed thoughts yet.` Active Braindump retains its existing empty guidance.                                                                                                                                 |
| Error              | Completed loading shows an inline Retry action. Composer and picker failures retain every attempted value. Details field failures remain beside their form.                                                                                                      |
| Disabled/read-only | Details remain dismissible. Pickers render current values without mutation. Completed history can still be read. Collapse and expand remain presentation-only.                                                                                                   |
| Hover/focus        | Unset duration and due controls may hide visually only on hover-capable desktop. `focus-within` reveals them before keyboard use; set values and priority remain visible.                                                                                        |
| Reduced motion     | Dialog entry and disclosure changes use the shared reduced-motion treatment; rail collapse does not slide.                                                                                                                                                       |
| Rollback           | No presentation disclosure needs rollback. Task create and property mutations keep existing field-scoped optimistic rollback and server authority.                                                                                                               |
| Destructive        | Move to Trash remains the existing direct recoverable action. Its success closes details; permanent deletion is unchanged.                                                                                                                                       |
| Data/parity        | No task semantic changes. Existing owner-scoped create, completion, organization, placement, due, priority, and duration contracts and MCP tools remain authoritative.                                                                                           |

Completed-task lazy loading deduplicates by canonical task ID. A completed task
with a visible planned day stays in that day's completed disclosure and is not
loaded into Braindump. Reopening an unplanned completed task moves it to the
active Braindump sequence immediately.

## Whole-journey verification plan

- Storybook-test desktop centered and 375 px full-screen dialog composition,
  focus trap/return, Escape, reduced motion, long content, read-only, pending,
  and inline error states.
- Storybook-test blank and drafted composers, property selection, successful
  reset, retained failure, Braindump collapsed/restored states, and completed
  loading, empty, error, retry, expanded, and collapsed states.
- Unit and integration-test the planner range exclusion, owner predicate,
  completed query pagination, canonical deduplication, and active/completed
  projection transitions.
- End-to-end test Planner and Tasks details on desktop and mobile, browser
  Back/Forward, outside/Escape/Close dismissal, focus return, TaskInspector
  pickers, unchanged horizontal scroll, panel collapse/restore, compact
  collapsed-control geometry and list-header alignment, deferred completed
  loading, reopening, card hover/focus controls, and composer options.
- Re-run continuous-day loading and recycling, pointer/keyboard drag, duplicate
  projections, pagination guards, offline replica, read-only entitlement,
  accessibility, 200% zoom, touch targets, formatting, architecture, MCP
  parity, lint, typecheck, unit tests, Storybook tests/build, application build,
  and cross-browser planner/task-library E2E.
