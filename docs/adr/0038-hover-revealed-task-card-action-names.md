# ADR 0038: Hover-revealed task-card action names

- Status: Superseded
- Date: 2026-08-20
- Superseded by:
  [ADR 0047](./0047-icon-only-task-card-actions.md)
- Partially supersedes:
  [ADR 0021](./0021-compact-task-label-actions-and-color-cues.md)
- Extends:
  [ADR 0017](./0017-expanded-completion-and-inline-task-properties.md) and
  [ADR 0020](./0020-card-surface-task-movement-and-translucent-planner-chrome.md)

## Context

The accepted value-aware task-card treatment keeps every assigned property name
visible at rest and collapses only unset controls. A dense Planner column or
task-library row therefore repeats **High priority**, a Status name, a due
label, **Repeating**, a reminder, checklist progress, **Google Calendar**, the
List name, and up to two Label names beside the title. Together those strings
consume most of the action row, wrap on 288 px columns, and compete with the
title people actually scan.

The user supplied the explicit product decision: task-card action rows are
icon-only, and only the two recognition properties that identify where a task
lives — its List and its Labels — spell out their assigned names, revealed with
the rest of the card's hover affordances. The evidence, integration choice,
states, and regression plan are recorded in the value-aware task-card actions
brief in [Product UI guidelines](../design/product-ui-guidelines.md).

## Decision

Every canonical task-card action is icon-only at rest. Completion, Status,
priority, planned duration, due date, recurrence, reminder, checklist progress,
work sessions, and read-only task origin never render visible action text on a
card; their values stay in accessible names, hover titles, task details, and
the task-library grouping already used to read them.

An assigned List and an assigned Labels action are the only actions that keep a
visible name. On desktop fine-pointer cards that name is hidden at rest and
revealed when the card is hovered, contains keyboard focus, or is selected,
using the same reveal the card already applies to unset controls. Where hover
does not exist — coarse pointers and viewports below the desktop breakpoint —
the assigned List and Labels names stay visible, so touch never depends on
hover. An unset List or Labels action never renders **No list** or **No
labels** copy.

Revealing a name does not change control order, focus order, activation count,
or the timing metadata above the title. Scheduled time and planned duration
remain visible above the title because they are execution metadata rather than
action labels. Passive planned-repeat previews keep their always-readable
metadata because they have no action row.

The Labels action keeps the bounded presentation accepted by ADR 0021 — each
label's colored tag glyph, at most two names, then a count — but the names and
the count are now part of the revealed text rather than resting metadata. Tag
and List glyphs, their recognition colors, and every accessible name are
unchanged, so no meaning depends on a revealed string or on color alone.

No task data, ownership, entitlement, persistence, browser route, application
capability, or MCP contract changes.

## Consequences

- The action row reads as one quiet icon strip, so the title and note preview
  dominate a dense Planner column, task-library row, and expanded checklist
  card.
- List and Labels remain scannable for the frequent "where does this task
  live" question without reintroducing a permanent field dashboard.
- Status, priority, due date, recurrence, reminder, checklist progress, and
  origin now require hovering an icon, opening task details, or reading the
  accessible name to recover their value. Their accessible names and hover
  titles must stay complete, because they are the only remaining textual
  affordance.
- Revealed names still expand their control, so long List and Label values must
  keep truncating inside the card at narrow and dense layouts.
- Coarse-pointer and desktop presentations diverge for List and Labels; both
  are covered by shared Storybook and end-to-end coverage.
