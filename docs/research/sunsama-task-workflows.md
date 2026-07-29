# Sunsama task workflow study

Status: implemented MVP reference

Reviewed: 2026-07-27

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

| Sunsama behavior                    | Uredan MVP decision                                            |
| ----------------------------------- | -------------------------------------------------------------- |
| Ordered daily columns               | Monday–Sunday calendar week with relative current-day labels   |
| Backlog panel                       | Separate **Braindump** capture and week-scoped planner backlog |
| Drag between backlog and days       | Drag among weekly Backlog, Braindump, and visible days         |
| Date picker as a drag alternative   | Compact quick moves cover days, weekly Backlog, and Braindump  |
| Mobile backlog navigation           | Planner, Braindump, and Settings bottom navigation             |
| Planned-time workload               | Each day header sums remaining planned minutes                 |
| Unfinished-task review              | Incomplete past tasks roll to the local current day            |
| Rollover awareness                  | Task rows show a neutral rollover count                        |
| Task ordering                       | Pointer, touch-hold, and keyboard reordering                   |
| Overload reduction                  | Weekly Backlog holds rough intent; Braindump removes intent    |
| Guided daily ritual                 | Deferred; the open planner itself is the MVP planning surface  |
| Calendar and tool imports           | Deferred                                                       |
| Channels, contexts, objectives      | Deferred                                                       |
| Timers, actual time, and timeboxing | Deferred                                                       |
| AI/voice Braindump                  | Deferred                                                       |

## Interaction rules carried into implementation

- The day is the primary unit. Projects and taxonomies do not compete with the
  daily plan in the MVP.
- Weekly Backlog records intent for the visible week without inventing a day;
  Braindump remains genuinely unplanned capture.
- Braindump is visible beside the week on desktop and immediately reachable on
  mobile.
- A task can move without opening its details, but opening details remains
  easy.
- Contextual capture stays inline; the global and mobile add controls focus the
  selected list's composer.
- Routine properties use direct controls or anchored popovers. Richer details
  use a non-modal inspector.
- Dragging has an explicit handle, touch activation delay, keyboard operation,
  and a menu/editor alternative.
- Optimistic changes roll back when persistence fails.
- Completed work remains legible but visually quieter.
- Rollover is automatic and nonjudgmental.
- Duration totals describe planned commitment; they are not productivity
  scores.

## Primary references

- [Sunsama: Tasks—the basics](https://help.sunsama.com/docs/getting-started/basics/task-basics/)
- [Sunsama: Backlog](https://help.sunsama.com/docs/usage-guides/backlog/)
- [Sunsama: Daily Planning—the basics](https://help.sunsama.com/docs/getting-started/basics/daily-planning-the-basics/)
- [Sunsama: Daily Planning](https://help.sunsama.com/docs/usage-guides/daily-planning/)
- [Sunsama: Creating and importing tasks](https://help.sunsama.com/docs/getting-started/basics/importing-and-creating-tasks/)
- [Sunsama: Task Priority](https://help.sunsama.com/docs/usage-guides/tasks/task-priority/)
