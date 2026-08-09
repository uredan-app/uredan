# Uredan competitor landscape

Status: reviewed for comparison-page publication

Last verified: 2026-07-28

## Uredan product-fact refresh

On 2026-08-09, Uredan-side comparison facts were refreshed to reflect the
shipped Timeline, Tasks library, recurrence, reminders, checklists, labels,
imports, and private attachments. The competitor sources, classifications, and
claims below were not re-reviewed; their verification date remains 2026-07-28.

## Scope and method

This landscape covers products that compete for the same personal-planning
decision as Uredan: where to capture work, how to decide what belongs today, and
how to react when the plan changes.

Classification describes workflow overlap, not company size or feature count:

- **Direct alternatives** make personal daily planning a core experience.
- **Adjacent alternatives** solve the job through a general task system,
  calendar time blocking, or automatic scheduling.
- **Indirect alternatives** let a person build daily execution inside a broader
  project or workspace product.

Every published comparison links to a first-party product or help page. Claims
should be rechecked before changing the review date. Do not add scraped ratings,
unverified user counts, or competitor pricing without a dated first-party
source.

## Published set

| Type             | Relationship | Competitor      | First-party source                                                                         | Primary comparison angle                                           |
| ---------------- | ------------ | --------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Daily planner    | Direct       | Sunsama         | [Daily planning](https://www.sunsama.com/daily-planning)                                   | Guided ritual and calendar timeboxing versus a lighter manual plan |
| Daily planner    | Direct       | Ellie           | [Product overview](https://ellieplanner.com/)                                              | Closest Braindump and daily-Kanban workflow                        |
| Daily planner    | Direct       | Structured      | [Product overview](https://structured.app/)                                                | Visual timeline versus ordered day columns                         |
| Daily planner    | Direct       | Amazing Marvin  | [Feature overview](https://amazingmarvin.com/)                                             | Deep customization and focus strategies versus a fixed workflow    |
| Daily planner    | Adjacent     | Llama Life      | [Features](https://llamalife.co/features)                                                  | Timed single-task execution versus multi-day planning              |
| Task manager     | Adjacent     | Todoist         | [Features](https://www.todoist.com/features)                                               | Flexible task database, recurrence, and collaboration              |
| Task manager     | Adjacent     | TickTick        | [Features](https://ticktick.com/features)                                                  | All-in-one tasks, calendar, habits, and focus tools                |
| Task manager     | Adjacent     | Things          | [Features](https://culturedcode.com/things/features/)                                      | Apple-native personal task management and project structure        |
| Task manager     | Adjacent     | Microsoft To Do | [Product overview](https://www.microsoft.com/en-us/microsoft-365/microsoft-to-do-list-app) | My Day and Outlook continuity versus rolling days                  |
| Task manager     | Adjacent     | Any.do          | [Daily planner](https://www.any.do/daily-planner/)                                         | My Day, calendar context, and shared planning                      |
| Task manager     | Adjacent     | Superlist       | [Product overview](https://www.superlist.com/)                                             | Tasks plus notes, collaboration, voice, and AI capture             |
| Calendar planner | Adjacent     | Akiflow         | [Product overview](https://akiflow.com/)                                                   | Universal inbox and calendar time blocking                         |
| Calendar planner | Adjacent     | Routine         | [Planner](https://routine.co/features/planner)                                             | Integrated tasks, calendars, notes, and meetings                   |
| Calendar planner | Adjacent     | Morgen          | [Product overview](https://www.morgen.so/)                                                 | AI-recommended plans across calendars and task sources             |
| Calendar planner | Adjacent     | Motion          | [Product overview](https://www.usemotion.com/)                                             | Automatic prioritization, scheduling, and replanning               |
| Calendar planner | Adjacent     | Reclaim         | [Feature guide](https://help.reclaim.ai/en/articles/6210740-features-in-reclaim)           | Flexible AI calendar protection for tasks and focus time           |
| Calendar planner | Adjacent     | SkedPal         | [Product overview](https://www.skedpal.com/)                                               | Constraint-based adaptive time blocking                            |
| Workspace        | Indirect     | Notion          | [Product overview](https://www.notion.com/product)                                         | Configurable docs and databases versus a ready-made planner        |
| Workspace        | Indirect     | Trello          | [Product overview](https://trello.com/)                                                    | Configurable boards and team flow versus date-defined columns      |
| Workspace        | Indirect     | Asana           | [Product overview](https://asana.com/product)                                              | Organizational work management versus personal execution           |

## Group-page rationale

The public taxonomy intentionally uses four understandable search and decision
intents:

1. `daily-planner-apps` — direct products where shaping the day is central.
2. `task-management-apps` — broader to-do systems that can power a daily list.
3. `calendar-and-auto-scheduling-apps` — tools that place work into available
   time manually or automatically.
4. `project-and-workspace-tools` — indirect alternatives where users construct
   a planning system inside a shared work platform.

The type and competitor records in `apps/web/src/content/comparisons` are the
source of truth for routes, metadata, internal links, structured data, and the
sitemap.

## Known exclusions

- Clockwise is excluded because its official site says the service ended on
  2026-03-27.
- BeforeSunset is excluded from the initial set because the current product is
  available under a legacy `/classic` path while the root brand has changed.
- Pricing is omitted from competitor claims because it changes more frequently
  than the planning model and can vary by region, platform, and billing term.
