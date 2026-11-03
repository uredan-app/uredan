# Sunsama task workflow study

Status: implemented planning reference

Reviewed: 2026-08-24

## Why this exists

Uredan borrows the useful interaction model of planning a finite day from a
larger backlog. It does not reproduce Sunsama’s branding, copy, or ornamental
details. This study records the behavior we intentionally adopted and the
scope we intentionally left out.

## Observed model

Sunsama’s primary workspace treats each day as an ordered task list. Tasks can
be created directly in a day, reordered into the intended work sequence, and
deferred to another day. Planned-time estimates roll up into a workload view
so the user can notice overcommitment before starting work.

Sunsama still uses a compact Add Task modal for global capture. Its more useful
lesson for Uredan is progressive disclosure after capture: a card calendar action,
drag and drop, start-date menu, and focused-task shortcuts handle routine
planning without opening full task details. Planned time is likewise available
from the task card. Uredan intentionally takes the standard flow one step less
modal by keeping contextual capture inline.

Its backlog is a separate home for work without a committed date. On desktop,
tasks move from backlog to a daily column by drag and drop or a date picker. On
mobile, the backlog is a first-class bottom-navigation destination. Sunsama
also recommends returning repeatedly rolled tasks to backlog to preserve daily
focus.

The guided planning ritual follows a useful sequence:

1. Review unfinished work.
2. Pull a small number of tasks into the day.
3. Add rough duration estimates.
4. Defer work until the planned load is realistic.
5. Put the remaining tasks in work order.

Task cards expose a title, notes, completion, planned time, priority, and
rollover behavior. Richer Sunsama concepts—channels, objectives, integrations,
subtasks, actual-time tracking, and calendar timeboxing—support that workflow,
but are not necessary to test Uredan’s core promise.

## Uredan translation

| Sunsama behavior                    | Uredan decision                                                         |
| ----------------------------------- | ----------------------------------------------------------------------- |
| Ordered daily columns               | Monday–Sunday calendar week with relative current-day labels            |
| Backlog panel                       | Week-scoped execution Backlog plus an exclusive no-placement Braindump  |
| Drag between backlog and days       | Drag among weekly Backlog, visible days, and no execution placement     |
| Date picker as a drag alternative   | Compact quick moves cover days, weekly Backlog, and Remove from plan    |
| Mobile backlog navigation           | Backlog stays in the planner strip; it is not a primary destination     |
| Planned-time workload               | Each day header sums remaining planned minutes                          |
| Unfinished-task review              | Incomplete past tasks roll to the local current day                     |
| Rollover awareness                  | Task rows show a neutral rollover count                                 |
| Repeated-rollover backlog advice    | One optional Today notice offers keep, reschedule, complete, Braindump  |
| Task ordering                       | Pointer, touch-hold, and keyboard reordering                            |
| Overload reduction                  | Weekly Backlog holds rough intent; no placement removes intent          |
| Projects or channels                | One-level Lists live in Tasks and do not compete with daily planning    |
| Global task capture                 | App-global Quick Add defaults to Braindump; inline capture stays local  |
| Guided daily ritual                 | Optional Today flow accepted by ADR 0041; Planner entry stays direct    |
| Guided weekly review                | Summary-only first step accepted by ADR 0021; planning remains deferred |
| Calendar and live tool integrations | Deferred                                                                |
| Uredan/Todoist file import          | Previewed secondary Tasks flow under ADR 0014                           |
| Timers, actual time, and timeboxing | Deferred                                                                |
| AI/voice Braindump                  | Deferred                                                                |

## Interaction rules carried into implementation

- The day is the primary unit. Projects and taxonomies do not compete with the
  daily plan.
- Weekly Backlog records intent for the visible week without inventing a day;
  no execution placement removes that intent.
- Lists remain independent organization. Planner placement is exclusive: a
  task appears in Braindump with no placement, in weekly Backlog, or on one
  planned day. A List task can use those same execution placements.
- Braindump is visible beside the week on desktop and immediately reachable on
  mobile.
- A task can move without opening its details, but opening details remains
  easy.
- Contextual capture stays inline. The global and mobile add controls open one
  non-modal Quick Add surface that defaults to Braindump from any authenticated
  route.
- Routine properties use direct controls or anchored popovers. Richer details
  use a non-modal inspector.
- Dragging has an explicit handle, touch activation delay, keyboard operation,
  and a menu/editor alternative.
- Optimistic changes roll back when persistence fails.
- Completed work remains legible but visually quieter.
- Rollover is automatic and nonjudgmental.
- Duration totals describe planned commitment; they are not productivity
  scores.
- Planner, Braindump, Lists, and smart views are projections of one task.
  Mutations update all visible appearances while focus remains in the
  initiating view instance.

Lists, smart views, search, due dates, Trash, and global Quick Add are governed
by [ADR 0013](../adr/0013-personal-task-system-and-navigation.md) and their
focused UX impact briefs. They extend Uredan's personal task system without
turning Sunsama's larger workspace taxonomy into planner chrome.

The bounded recurrence, reminder, checklist, label, saved-view, file-import,
and offline Quick Add additions are governed by
[ADR 0014](../adr/0014-advanced-personal-task-workflows.md). Calendar and live
tool integrations remain deferred.

The bounded start-of-week recap is governed by
[ADR 0021](../adr/0021-start-of-week-review-step.md) and
[Weekly review step one UX](./weekly-review-ux.md). It does not accept a guided
daily ritual or the later weekly Backlog-planning step. The separately invoked
Today ritual and owner-scoped daily capacity are accepted by
[ADR 0041](../adr/0041-daily-capacity-and-guided-planning.md) and
[Daily capacity and guided planning UX](./daily-capacity-planning-ritual-ux.md);
they do not add an automatic Planner entry step.

## Primary references

- [Sunsama: Tasks—the basics](https://help.sunsama.com/docs/getting-started/basics/task-basics/)
- [Sunsama: Backlog](https://help.sunsama.com/docs/usage-guides/backlog/)
- [Sunsama: Daily Planning—the basics](https://help.sunsama.com/docs/getting-started/basics/daily-planning-the-basics/)
- [Sunsama: Daily Planning](https://help.sunsama.com/docs/usage-guides/daily-planning/)
- [Sunsama: Creating and importing tasks](https://help.sunsama.com/docs/getting-started/basics/importing-and-creating-tasks/)
- [Sunsama: Task Priority](https://help.sunsama.com/docs/usage-guides/tasks/task-priority/)
- [Sunsama: Weekly Planning](https://help.sunsama.com/docs/usage-guides/weekly-objectives/weekly-planning/)
- [Akiflow: Rituals](https://product.akiflow.com/articles/0805246-rituals)
