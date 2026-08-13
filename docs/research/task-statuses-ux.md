# Task statuses UX impact

Reviewed: 2026-08-13

## User outcome and frequency

An individual Uredan owner can see and change where a task sits in a small
workflow without opening task details. Every task starts in **New**. The owner
can rename, recolor, add, remove, and reorder the global workflow in Settings,
and a List can either inherit that workflow or use one private workflow.
Success means a status change is immediate and reversible, while **Done**
remains the same lifecycle outcome as the existing Complete action.

Changing a task status is expected to be a frequent task-card action. Editing
the global or List workflow is occasional configuration. The feature extends
the existing compact property row, task-details fields, canonical Settings
sections, and owner-scoped List model. Capture, planning, List assignment,
completion, recurrence, Trash, and task-details entry must remain unchanged.

## Existing journey and regression surface

Before this change, a writable task card exposes Complete/Reopen, priority,
planned time, List, due date, and Labels in one wrapping property row. Task
details repeat the property controls in labelled fields. Completion is an
authoritative lifecycle transition: it controls completed projections,
remaining-time totals, recurring occurrence transitions, reminders, and the
near-transparent completed-card treatment. Lists are independent organization,
and Settings uses canonical section routes in the shared authenticated shell.

The ordinary capture and completion flows remain one action and gain zero
steps. Changing status takes two actions from a card or details: open the
anchored Status picker, then choose a visible named option. Configuration adds
one occasional **Statuses** Settings section. The regression surface includes
task creation defaults; compact-card wrapping; details focus and scrolling;
Complete/Reopen and recurring completion; completed projections and totals;
List moves; global/List catalog changes; offline and read-only presentation;
optimistic rollback; narrow layouts; keyboard and touch; browser/MCP parity;
and owner isolation.

The current app was inspected from the running mock-auth product at 1280 x 800
and an iPhone-sized viewport, plus the checked-in desktop/mobile task-details
screenshots. The compact card has room only for a bounded named status control
that can wrap with the existing property row. Task details already use a
two-column property grid on desktop and full-width fields on mobile. Settings
already has a responsive sidebar/select section switcher. The preferred
`agent-browser` verification executable was unavailable, so the repository's
Playwright runtime and screenshot harness supplied the browser evidence.

## Current pattern evidence

- [Linear issue status](https://linear.app/docs/configuring-workflows), reviewed
  2026-08-13: workflows keep a fixed category order while teams rename,
  recolor, add, remove, and reorder statuses inside those categories. Linear
  retains at least one status per category. This preserves lifecycle semantics
  while permitting meaningful vocabulary.
- [Notion database properties](https://www.notion.com/help/database-properties)
  and [Notion's status-property guide](https://www.notion.com/en-gb/help/guides/status-property-gives-clarity-on-tasks),
  reviewed 2026-08-13: a Status property groups customized values under To-do,
  In progress, and Complete instead of treating every colored option as an
  unrelated tag.
- [ClickUp task statuses](https://help.clickup.com/hc/en-us/articles/6309452618647-Manage-task-statuses)
  and [status templates](https://help.clickup.com/hc/en-us/articles/6309533958935-Status-templates),
  reviewed 2026-08-13: Lists inherit a parent workflow until custom statuses
  are enabled, and changing workflows requires explicit conflict handling.

Only official help material was available; no signed-in competitor accounts
were used. The transferable patterns are fixed progress categories,
inheritance before customization, named color cues, and explicit fallback.
Their team permissions, boards, automation, templates, and hierarchy are not
part of Uredan's single-user workflow.

## Options and rejected alternatives

1. Model Status as another label. Rejected because a task has exactly one
   workflow state, List workflows override rather than add to the global
   vocabulary, and **Done** must agree with completion. Labels remain
   overlapping metadata.
2. Store a free-standing colored status while leaving Complete/Reopen
   independent. Rejected because an active task could visibly say **Done**, or
   a completed task could say **Doing**, creating two conflicting lifecycle
   truths.
3. Require every List to configure statuses. Rejected because it adds a setup
   step and makes ordinary List creation incomplete. Inheritance is the quiet
   default.
4. Add a board, status destination, or task-creation field. Rejected because
   the request needs a property and configuration, not another primary view or
   recurring capture decision.
5. Add a fixed-category Status property with inherited global values, optional
   List customization, and lifecycle synchronization. Selected because it
   keeps everyday changes at the task, keeps configuration occasional, and
   preserves one completion authority.

## Recommended integration and before/after steps

The default global workflow is:

| Status | Category    | Color |
| ------ | ----------- | ----- |
| New    | Not started | Blue  |
| To Do  | Not started | Stone |
| Doing  | In progress | Amber |
| Done   | Complete    | Green |

Every catalog retains exactly one default non-complete status and one default
complete status. Existing and newly created active tasks without an explicit
selection resolve to **New**; existing completed tasks resolve to **Done**.
The owner may change display names, the curated color, order, category, and
which value is the category default, but every catalog retains at least one
non-complete and one Complete value. Status names are unique without regard to
case within their catalog. Color is a recognition cue beside visible text and
never the only meaning.

A writable task card shows the current colored status dot and name in its
existing property row. Activating it opens an anchored picker grouped as
**Not started**, **In progress**, and **Complete**. Task details use the same
picker as a labelled **Status** field. Escape or outside dismissal makes no
change and returns focus according to the existing popover contract.

Choosing a Complete-category status performs the canonical completion
transition. Choosing a non-complete status reopens the task when necessary.
The existing Complete action chooses the effective catalog's default complete
status. Reopen restores the last non-complete selection in that catalog, then
falls back to its default non-complete status. Recurring completion continues
through the recurrence-aware completion path; a transport that cannot bypass
that transition returns a conflict rather than silently updating only Status.

Settings adds the canonical `/settings/statuses` section after Planning. The
first card edits global statuses. A second card selects one active List and
shows either **Use global statuses** or **Use custom statuses**. Enabling a
custom workflow starts from a copy of the current global workflow; later
global edits do not rewrite that List. Returning to global statuses is
reversible: the private catalog and its task selections remain dormant so
re-enabling restores them. Moving a task changes its effective catalog without
deleting prior per-catalog selections.

## State, responsive, accessibility, and data contract

- Desktop compact controls remain 32 px visual controls; mobile and coarse
  pointers retain at least 44 x 44 px effective targets. The visible status
  name may wrap with the property row but is bounded and never overlays other
  controls. Task details stack the field at 375 px.
- Keyboard focus enters one Status trigger. The picker uses the existing Base
  UI popover, arrow/Tab navigation, visible group labels, Escape dismissal, and
  trigger focus return. Status text and category remain available to assistive
  technology; color alone never communicates progress.
- Initial catalog/task reads use the existing route-shaped loading state. A
  picker load keeps the confirmed status visible. Empty catalogs are invalid;
  validation stays in the editor. A failed task change rolls back only Status
  and lifecycle effects from that command and keeps the picker open with an
  inline retry message. A late response cannot overwrite a newer task version.
- Read-only and offline projections keep the confirmed named status visible
  but do not expose a save action. Status catalog and assignment writes are
  online-only in this release; ordinary offline capture still resolves to the
  default non-complete status when synchronized.
- Removing a status that still has stored task selections is rejected until
  those tasks are reassigned. Default statuses cannot be removed until another
  status in the same lifecycle side is made default. Resetting a List to the
  global workflow is direct and reversible, not destructive.
- Defaults are materialized lazily through the authenticated application
  boundary, so the additive migration performs no production data backfill.
  Catalogs, definitions, and per-task/per-catalog selections are owner-scoped.
  Every query and mutation validates the owner, current List, catalog version,
  task version, entitlement, and idempotency key. No input accepts an owner ID.
- `statuses.*` browser routes and MCP tools call the same provider-neutral
  capabilities. Reads require `tasks:read`; catalog and assignment mutations
  require `tasks:write`. Existing task v1 schemas remain strict and unchanged.
- Reduced motion adds no special animation. Loading indicators use the existing
  reduced-motion-safe treatment. Status changes never trigger a second
  celebration or live announcement beyond the canonical completion/status
  update.

## Verification plan

- Application/database tests cover lazy defaults, owner isolation, catalog
  validation, inherited and custom List workflows, dormant selection restore,
  assigned-status removal conflicts, version conflicts, lifecycle mapping,
  and existing/created task defaults.
- Capability, browser-route, MCP registration/dispatch, strict-schema, and
  architecture tests cover every `statuses.*` operation and least-privilege
  scope.
- Shared Status picker stories cover defaults, customized names/colors,
  grouped options, compact/field triggers, disabled, loading, error, keyboard
  focus, reduced motion, and 375 px width.
- Planner and Tasks tests change a normal and recurring task status, complete
  and reopen through the existing control, move a task between inherited and
  custom Lists, and verify isolated rollback and projection updates.
- Settings tests edit global statuses, enable/edit/reset one List workflow,
  reject invalid or assigned removals, preserve focus and confirmed data on
  failure, and cover the desktop sidebar plus mobile section selector.
- Inspect rendered Planner, task details, and Settings at 375 x 812, 768 x
  1024, 1280 x 800, and 1440 x 900; verify 200% zoom, long status names,
  touch targets, keyboard-only use, read-only/offline display, dark mode, and
  no horizontal overflow.
- Run the required format, architecture, MCP, lint, type, database migration,
  unit, Storybook accessibility/interaction, product build, and focused
  Playwright gates before merge.
