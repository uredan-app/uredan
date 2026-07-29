# Weekly backlog and task-move picker UX impact

Status: implementation gate

Reviewed: 2026-07-28

## User outcome and frequency

The user can hold work they intend to address in a particular calendar week
without pretending that it already belongs to a specific day. This is a
frequent weekly-planning action and a routine alternative to repeatedly moving
an overcommitted task between days.

Braindump remains the capture destination for loose, unplanned work. A weekly
backlog is a planning commitment with rough week-level intent. Success means a
task can be created in, moved to, ordered within, and moved out of the visible
week's backlog without opening task details or losing the current week.

## Existing journey and regression surface

The planner currently shows Monday through Sunday as ordered task lists, with
Braindump pinned as a separate desktop rail and exposed through mobile bottom
navigation. A task's calendar action opens an anchored popover containing
Today, Tomorrow, every visible day, Braindump, and a full calendar. The
descriptive quick-move rows make the popover taller than the available mobile
space, so reaching the calendar often scrolls the quick actions out of view.

The existing standard move takes two actions: open the calendar control, then
choose a destination. Custom-date selection also takes two actions. The
popover returns focus to its trigger on Escape, closes after a successful
selection, remains open with inline feedback on failure, and is disabled in
read-only or placement-pending states.

Adjacent regression surfaces are week navigation, Braindump capture, task
creation, date-only persistence, drag and keyboard movement, exact ordering,
Undo, rollover, inspector editing, range loading, read-only entitlements, and
375 px layout.

The current experience was inspected through the shared component and stories,
planner code, interaction and accessibility tests, and the Chromium desktop
and 375 px visual baselines. Live account access was not needed because the
repository's mock planner exercises the same rendered interaction and the
server contract is covered independently.

## Current pattern evidence

### Sunsama

[Sunsama's current Backlog documentation](https://help.sunsama.com/docs/usage-guides/backlog/)
was reviewed on 2026-07-28. It keeps undated work adjacent to the daily plan,
lets the calendar control move a task into a rough time bucket, and supports
dragging tasks back to a specific day. Its current backlog is global and uses
coarse buckets such as the next week or two; Uredan should borrow the rough
planning commitment, not Sunsama's folders, global destination, shortcuts, or
branding.

### Todoist

[Todoist's current calendar-layout documentation](https://www.todoist.com/help/articles/use-the-calendar-layout-in-todoist-lPHRQTu0o)
was reviewed on 2026-07-28. Its desktop calendar opens a nearby "No date"
sidebar and lets users drag undated tasks into the week; mobile exposes the
same tasks before asking for a date. This supports keeping an undated reservoir
inside the planning context instead of forcing a date or opening task details.
Todoist's project-wide no-date list is not week-scoped and would duplicate
Braindump if copied directly.

Both products keep rough work next to the calendar and make a date picker or
direct manipulation the exit path. Neither pattern justifies a new Uredan
top-level destination or blocking planning flow.

## Options and rejected alternatives

1. **Reuse Braindump and add a week filter.** Rejected because capture and
   weekly intent would remain indistinguishable, and changing weeks could make
   apparently unplanned work disappear from its only home.
2. **Add a second pinned rail or mobile bottom-navigation destination.**
   Rejected because it displaces Braindump, adds permanent navigation, and
   separates the backlog from the week it qualifies.
3. **Add the visible week's backlog as the first planner column and as an
   inline choice in the mobile week strip.** Selected because it preserves the
   planner context, reuses the existing list, composer, drag, keyboard, and
   loading patterns, and adds no modal or top-level destination.

The date picker remains the existing anchored popover. Its quick-move section
becomes a short, single-line list for Today, Tomorrow, one week from today,
the visible week's backlog, and Braindump. The current destination is omitted
from that action list. A divider and the shared shadcn Calendar follow under
the label "Choose a date." Descriptive duplicate date lines and one row for
every visible day are removed.

## Recommended integration and before/after steps

Desktop shows **Backlog** immediately before Monday inside the horizontally
scrollable weekly planner. It has its own inline composer, planned-minute
total, ordering, and drop zone. Braindump stays in the right
rail. Mobile adds **Backlog** before the weekday buttons in the existing
horizontal week strip and shows one planner column at a time.

- Quick move before: open calendar action → choose a quick day or Braindump.
- Quick move after: open calendar action → choose a quick day, weekly backlog,
  or Braindump. Step delta: 0.
- Custom date before and after: open calendar action → choose a calendar date.
  Step delta: 0.
- Weekly backlog creation on desktop: focus its inline composer → enter title.
- Weekly backlog creation on mobile: select Backlog in the week strip → enter
  title. This mirrors selecting a day and does not add a persistent
  navigation step.

Escape closes the picker and restores its trigger. Successful moves close it
and retain the current week. Failed moves keep it open with inline error
feedback. Moving a task offers the existing Undo path and restores its exact
source position.

## State, responsive, accessibility, and data contract

- **Desktop:** Backlog is the first 288–320 px planner column. It scrolls with
  the week instead of competing with the pinned Braindump rail.
- **Mobile:** Backlog is part of the labelled week chooser, not bottom
  navigation. Only its selected column is rendered visibly, like a day.
- **Keyboard and touch:** Backlog participates in the existing dedicated drag
  handle, keyboard ordering, drop announcements, 250 ms touch hold, calendar
  keyboard navigation, and 44 px effective targets.
- **Focus:** Moving, cancelling, deleting, or rolling back restores the task,
  source-list fallback, or composer using the same rules as day and Braindump
  lists.
- **Loading:** The week query loads its backlog with the seven dates. An
  unavailable live week keeps current content and exposes the existing retry
  path through week navigation.
- **Empty:** "Nothing waiting this week" plus the inline composer explains the
  next action without hiding the column.
- **Error and rollback:** Server responses remain authoritative. Failed create,
  move, reorder, or delete operations remove only their optimistic layer and
  preserve newer work.
- **Disabled and read-only:** Every backlog mutation path is disabled under the
  existing entitlement and placement locks while tasks remain readable.
- **Reduced motion:** No new movement is introduced; existing reduced-motion
  drag and popover behavior applies.
- **Destructive behavior:** Backlog adds no destructive action. Existing named
  deletion confirmation remains unchanged.

Tasks gain nullable `backlog_week_start`, stored as a date-only Monday. Exactly
one placement may be set: `planned_date` for a day, `backlog_week_start` for a
weekly backlog, or neither for Braindump. Existing rows remain Braindump or
dated tasks without backfill. Every query and mutation remains owner-scoped.
Moving between placements updates both fields transactionally and assigns a
server-authoritative destination sort key.

### Migration rollout and forward fix

The migration adds only the nullable `backlog_week_start` column. It needs no
backfill, so the previous application continues to read and write existing
dated and Braindump tasks while the migration is applied before application
promotion. The automatic migration policy does not allow adding an index or
constraint to an existing table; Monday and mutually exclusive placement
rules therefore remain enforced by strict request validation and
server-owned repository writes in this release.

An application rollback can leave the nullable column and any weekly backlog
values in place without deleting data. Do not drop or rewrite the column in a
rollback. If a forward fix is needed, hide or disable weekly backlog mutation
entry points while continuing to return and preserve the stored placement,
then repair the application and re-enable the same server contract.

### Provider-neutral tool parity

Weekly backlog placement is not a browser-only state. The shared task schemas,
serialized task shape, and owner-scoped repository all expose
`backlogWeekStart`, so the planned provider-neutral `tasks_list`,
`tasks_create`, `tasks_update`, `tasks_move`, and `tasks_reorder` tools can use
the same mutually exclusive placement contract. The repository does not yet
contain an MCP transport or application adapter, so this change cannot expose
a live MCP tool; it preserves parity at the reusable server boundary and must
be included when that accepted MCP architecture is implemented.

## Verification plan

- Unit-test placement validation, grouping, range merging, optimistic layering,
  exact-list reorder validation, and week labels.
- Integration-test owner-scoped create, move, reorder, range loading, and
  unaffected rollover behavior with weekly backlog tasks.
- Add Storybook coverage for the backlog DayColumn variant and the simplified
  picker's success, pending, error, read-only, narrow, and keyboard paths.
- Exercise desktop and 375 px creation, picker moves among day/backlog/
  Braindump, week isolation, drag and keyboard movement, Undo, read-only state,
  and failure rollback.
- Re-run the existing planner, inspector, Braindump, accessibility, layout,
  reduced-motion, and cross-browser visual journeys.
