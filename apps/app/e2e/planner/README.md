# Planner end-to-end journeys

Planner browser coverage is split by user journey without changing test titles,
selectors, fixtures, project guards, or assertions. Playwright discovers every
`*.spec.ts` file below this directory through the existing `e2e` test root.

Run one journey file on one reference project:

```sh
pnpm --filter @uredan/app exec playwright test e2e/planner/plan-and-timeline.spec.ts --project=chromium-desktop-1280
```

Run the focused Planner lane on the reviewed Chromium reference projects:

```sh
pnpm --filter @uredan/app exec playwright test e2e/planner --project=chromium-mobile-375 --project=chromium-desktop-1280
```

Run the full manual Planner matrix across Chromium and WebKit at 375, 768,
1280, and 1440 pixels:

```sh
pnpm --filter @uredan/app exec playwright test e2e/planner
```

## Migration matrix

Every row below maps one test from the former `e2e/planner.spec.ts` file to its
new responsibility-based spec. The original test title remains unchanged.

### `review-and-shell.spec.ts` (7)

1. reviews the previous week once before opening Monday Planner
2. updates an explicit saved timezone from the nonblocking device mismatch prompt
3. celebrates confirmed completion from the activated control
4. persists device opt-outs for confetti and sound feedback
5. supports the account menu by keyboard and discloses the read-only contract
6. keeps New task and the account menu mounted across product routes
7. keeps checkout failure visible above the open pricing dialog

### `menus-selection-and-details.spec.ts` (22)

1. uses native desktop selection and copies the task context as Markdown
2. sets task status from the desktop Planner context menu
3. opens the complete single-task menu from the mobile ellipsis
4. clears a confirmed completion from desktop task selection
5. opens task details from non-interactive task-card space
6. offers Remove from plan in task details only after a task is planned
7. consumes the first outside press when dismissing a task property popover
8. duplicates one task from its desktop context menu
9. uses the same reversible label state in the Planner task menu
10. runs frequent actions and opens the full task menu from a focused card
11. exposes next week's Backlog in the menu and moves a focused task with B
12. chooses a custom planned date from the task context menu calendar
13. uses Apple shortcut notation and icons throughout the Planner task menu
14. keeps the rollover count visible inside the final task-card action
15. edits task details inline by keyboard and restores focus on close
16. completes and reopens a task without closing task details
17. keeps task details open when completion fails
18. task URL navigation makes Back close details before leaving the planner
19. opening task details preserves the desktop horizontal day position
20. presents clear repeat defaults and explicit boundaries
21. manages checklist, labels, recurrence, and reminder from task details
22. contains planner navigation while details are open and restores task focus on close

### `plan-and-timeline.spec.ts` (14)

1. plans a day from its contextual header with full-height cards, movement, resize, and reset
2. reorders full Plan task cards and drops one onto a snapped scheduled start
3. creates a scheduled task by dragging empty Timeline space
4. keeps scheduled task cards in chronological order
5. toggles the selected-day timeline beside the desktop planner and preserves focus
6. removes desktop side-panel entrance motion when reduced motion is requested
7. keeps the timeline inspector desktop-only while retaining zoom in mobile Plan
8. keeps mobile Sort and Plan beside Add only for a selected day
9. reveals the desktop Sort and Plan actions on header hover and keyboard focus
10. sorts and persists only the flexible order for one day
11. rolls back a failed day sort as one reorder
12. keeps the desktop Plan action visible when hover is unavailable
13. configures planning time and automatic duration
14. keeps assigned duration and scheduled time in one leading row

### `rail-and-mobile-navigation.spec.ts` (18)

1. configures, filters, dismisses, and restores desktop Planner quick links
2. enters the recycled desktop rail at its leading visible day without repagination
3. keeps the week Backlog first in the continuous dated rail
4. mounts Planner columns only as they approach the visible rail
5. uses task presence to anchor explicit desktop week navigation
6. returns to Today first when the current Backlog has only completed tasks
7. keeps an empty following-week Backlog compact until it has a task
8. keeps Backlog before Monday when Today is late in the week
9. pans the continuous desktop rail by dragging empty board space
10. swipes empty mobile day space across days and week boundaries
11. keeps mobile Today visible while Backlog stays outside weekday scrolling
12. reveals each day's task progress from the selected mobile date
13. connects the sticky mobile planning strip directly to the app header
14. keeps the scrolled desktop Planner day in the URL through refresh and one Back step
15. keeps the selected mobile Planner day in the URL and returns to Today with one Back step
16. keeps an arbitrary date-only task across navigation and reload
17. keeps each weekly backlog isolated while preserving it across navigation
18. provides one-day mobile navigation below the desktop breakpoint

### `braindump-and-quick-add.spec.ts` (9)

1. persists a Braindump capture in the isolated mock planner
2. restores unfinished contextual and Quick Add values after refresh
3. keeps completed Braindump thoughts collapsed and reopens them in place
4. collapses and restores the desktop Braindump without changing the planner scroll anchor
5. keeps planner and global Quick Add captures durable through reconnect and reload
6. opens the same anchored Quick Add from New task and Q without stealing editable keystrokes
7. focuses contextual capture and opens created task details in a responsive dialog
8. renders Markdown task text and applies selected smart capture directives
9. inserts contextual day and Braindump captures directly below their composers

### `properties-completion-trash-and-readonly.spec.ts` (15)

1. keeps the focused composer outline inside the day and exposes List assignment
2. uses the compact default List action for an unassigned task
3. keeps canonical and planned-repeat cards on the same composer spacing rhythm
4. moves a task from its date popover without a success notification
5. does not publish a late planner failure after navigation
6. rolls back a failed date change and explains it at the originating surface
7. edits compact task properties without badges or task details
8. keeps a failed compact property edit open and rolls back its value
9. shows completed planner tasks by default and still allows local collapse
10. keeps the Completed disclosure below the final task in a dense day
11. uses a near-transparent completed surface and de-emphasizes past cards
12. rolls back a failed completion and reports it as one notification
13. moves a task to Trash directly and offers Undo
14. restores a failed move to Trash without losing newer work
15. disables every planner mutation in the read-only fixture

### `drag-and-drop.spec.ts` (15)

1. announces keyboard drag activation and cancellation
2. reorders a day with the keyboard and announces the final position
3. rolls back a failed reorder and reports it as one notification
4. does not start a pointer drag from task-card controls
5. keeps dense-list pointer dragging free of catastrophic main-thread stalls
6. reorders the first task to the end from empty space through a card-height insertion gap
7. opens the preceding insertion gap over the upper half of a task card
8. opens the following insertion gap over the lower half of a task card
9. moves a task across days with a pointer drag
10. moves selected tasks across days as one ordered pointer-drag block
11. plans a Braindump task into a day with a pointer drag
12. plans a Braindump task into a day with the keyboard
13. moves a planned task back to Braindump without a success notification
14. moves a planned task back to Braindump with the keyboard
15. activates touch dragging only after the card hold delay

The matrix accounts for all 98 former tests exactly once: 7 + 22 + 13 + 17 +
9 + 15 + 15 = 98.
