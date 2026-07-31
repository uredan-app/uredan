# Continuous planner days UX

Status: accepted implementation brief

Date: 2026-07-31

Decision: [ADR 0016](../adr/0016-continuous-desktop-planner.md)

## User outcome and insertion point

The user can scan and place work across upcoming dates without stopping at a
Sunday boundary. On desktop, Today starts at the left edge of the visible day
rail, dates remain identifiable below relative day names, and a drag shows the
exact insertion space without pretending the move has already completed.

This is a high-frequency change to the primary Planner journey. It replaces
week-at-a-time desktop paging with continuous horizontal day discovery. It
does not add a destination, modal, confirmation, persisted field, server
mutation, or MCP tool. Mobile retains its selected-day path.

## Current journey and evidence

The running alpha and repository implementation were inspected on July 31, 2026. The desktop layout has a left Braindump rail followed by Weekly Backlog
and seven Monday-Sunday columns inside one page-width scroller. Previous and
next buttons replace that week. Task dragging updates rendered groups on every
hover, so the source card appears inside the destination before drop and the
entire target receives a two-pixel ring. Task rows use an unlabelled checkbox,
and desktop day headers omit their month and day.

The authenticated running product was available for visual inspection. Local
code, shared stories, range pagination tests, keyboard drag instructions, and
the date-only application contract were also inspected. No production data or
identity behavior is changed by this work.

## Current-product comparison

- [Sunsama's Kanban guide](https://help.sunsama.com/docs/getting-started/basics/kanban-task-view/)
  uses one column per day, lets people move forward or backward through dates,
  and supports direct reordering within and between day lists. Its
  [calendar integration guide](https://help.sunsama.com/docs/integrations/calendar/)
  describes horizontal scrolling as changing the left-justified day. Uredan
  adopts the continuous, left-anchored day model without adding Sunsama's
  calendar panel or focus mode.
- [Google Calendar's navigation guide](https://support.google.com/calendar/answer/6110849?co=GENIE.Platform%3DDesktop&hl=en)
  keeps an explicit Today recovery action alongside previous and next date
  navigation. Its
  [keyboard guide](https://support.google.com/calendar/answer/6101541?hl=en)
  documents Today and adjacent-date keyboard commands. Uredan keeps its
  existing centered Today control and labelled week jumps as equivalents.
- [Trello's card movement guide](https://support.atlassian.com/trello/docs/moving-cards-or-lists/)
  and [Jira's ranking guide](https://support.atlassian.com/jira-software-cloud/docs/rank-an-issue/)
  treat dragging as relative placement within a destination list. Uredan uses
  a gap at that relative position, then persists only on drop.

## Options considered

### Keep fixed Monday-Sunday weeks

This has the smallest implementation delta but preserves the navigation step
that prompted the request and prevents direct cross-boundary scanning.

### Append every visited day forever

This feels continuous initially but makes DOM size, drag collision work,
network range size, and accessibility traversal grow without a bound.

### Recycle a bounded rolling range

Chosen. A 28-day range gives enough runway for normal desktop scrolling. The
rail adds dates in seven-day increments and recycles a week at the far edge,
preserving scroll position. Existing date-only range reads, weekly Backlog,
seven-day jump controls, and one-day mobile selection remain intact.

## UX impact brief

| Dimension          | Contract                                                                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Responsive         | Continuous multi-column rail is desktop-only. Under 768 px, keep one selected day, the weekly strip, Backlog toggle, swipe gesture, and bottom navigation.                |
| Pointer            | Horizontal page scrolling reveals later dates. Dragging keeps the source under the pointer while the sortable list opens a positional gap.                                |
| Keyboard           | Previous/next buttons jump seven days; Today returns and aligns Today. The existing Space/Enter drag contract and arrow-key position changes remain.                      |
| Touch              | Long-press drag and mobile day swipe remain unchanged. Continuous multi-column scrolling is not introduced into the one-day mobile view.                                  |
| Focus              | Loading or recycling days never moves focus. Today alignment follows an explicit Today action or initial mount. Focus rings remain distinct from the quiet drop boundary. |
| Loading            | Mounted but unloaded dates show the existing per-day loading state. Range requests remain bounded and reuse the existing pagination guard.                                |
| Empty              | Empty day and Backlog guidance remain in their owning column. Appending empty dates does not create a global empty state.                                                 |
| Error              | A failed range preserves current tasks and labels the affected dates. Retry remains navigation or revalidation; no blocking dialog is added.                              |
| Disabled/read-only | Range navigation and scrolling remain available. Task completion, date movement, drag, and creation use the existing server-authoritative disabled contract.              |
| Offline            | The device replica can materialize empty date groups locally. Sync and entitlement behavior do not change.                                                                |
| Reduced motion     | Programmatic alignment is instant and drag/list transitions use existing motion-reduce fallbacks.                                                                         |
| Rollback           | Drag does not mutate application state during hover. A failed dropped reorder removes only its optimistic mutation and restores the authoritative ordering.               |
| Destructive        | Not applicable: no delete, overwrite, billing, or irreversible action is added.                                                                                           |

## Whole-journey verification plan

- Unit-test rolling date generation, range boundaries, Today labels, and
  date-only behavior.
- Storybook-test the month-and-day header, Complete/Reopen labels, disabled
  state, focusability, long titles, and narrow layout.
- Exercise pointer and keyboard drag within and across day columns; verify the
  hover state uses an insertion gap, the target boundary stays quiet, exact
  order persists only on drop, Escape cancels, and a failed save rolls back.
- Verify initial desktop load and the Today control align Today to the left,
  then scroll far enough to extend and recycle the range without a visible
  jump or lost focus.
- Recheck mobile day selection, week-boundary swipe, Backlog, Braindump,
  inspector, Quick Add, read-only, loading, pagination, offline replica, and
  reduced-motion states.
- Run formatting, architecture, MCP parity, lint, typecheck, relevant unit and
  Storybook tests, Storybook build, application build, and planner E2E checks.
