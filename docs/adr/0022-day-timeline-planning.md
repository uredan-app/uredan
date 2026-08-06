# ADR 0022: Day timeline planning

- Status: Accepted
- Date: 2026-08-06
- Extends: [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0014](./0014-advanced-personal-task-workflows.md),
  [ADR 0016](./0016-continuous-desktop-planner.md), and
  [ADR 0017](./0017-expanded-completion-and-inline-task-properties.md)

## Context

Uredan already records the day a task is intended for, its estimated duration,
and an independent due date with an optional local due time. A day list answers
what belongs today but not when the user intends to work on each task. The user
has explicitly requested a Sunsama-like day timeline, direct movement along that
timeline, strict due times, and configurable working hours.

This expands the MVP planning contract. It must not turn planned estimates into
tracked time, make a due time into a flexible start time, introduce a calendar
integration, or replace the continuous list Planner.

## Decision

Accept one in-context **Timeline** mode for a selected planned day.

- A task on a planned day may have one nullable `planned_start_minutes` value,
  measured from local midnight in 15-minute increments. It is flexible planning
  metadata, not a deadline, reminder, event, timer, or completion record.
- The existing `planned_minutes` estimate determines the timeline block length.
  An unset estimate uses a 30-minute visual planning block without persisting a
  fabricated estimate.
- A task due on the selected day with `due_time` keeps that independent strict
  deadline. Timeline placement never edits due fields, and due edits never move
  the timeline block.
- Moving a task to Braindump or Weekly Backlog clears its timeline start. Moving
  it to another planned day keeps the wall-clock start so deliberate multi-day
  rescheduling stays concise; the user may clear or move it afterward.
- Owner preferences store one daily work window, defaulting to 09:00–17:00.
  Start and end are 15-minute values on the same local day with start before end.
  The window guides shading and keyboard bounds but does not prevent planning
  before or after work hours.
- The list Planner remains the default. Timeline is a mode inside Planner, not a
  top-level destination. Desktop keeps the selected day's task list beside the
  24-hour scale; mobile switches between Tasks and Timeline for that same day.
- Pointer and touch dragging snap to 15 minutes. A focusable task block supports
  Up/Down by 15 minutes and Shift+Up/Down by one hour. Removing a timeline
  start returns the task to the unscheduled list.

Timeline placement and working-hours preferences are owner-scoped and
server-authoritative. They ship through browser and MCP adapters with versioned
schemas. Timeline task writes use the existing owner lock, task version,
revision, change log, entitlement, and offline-replica contract.

Calendar integrations, availability calculation, automatic scheduling,
conflict resolution, multiple blocks per task, actual-time tracking, timers,
and per-weekday work schedules remain out of scope.

## Consequences

- The task schema and offline task record gain one nullable field; existing task
  capability schemas remain compatible and new timeline capabilities expose it.
- Working hours receive dedicated versioned read and update capabilities, so
  existing preference contracts remain unchanged.
- Dense or overlapping work remains visible rather than silently rescheduled.
  Overlaps use deterministic side-by-side lanes and an accessible conflict
  description.
- Rollback disables the Timeline mode while additive columns remain for a
  forward fix. No destructive migration is required.

The complete interaction and verification contract is recorded in
[`day-timeline-ux.md`](../research/day-timeline-ux.md).
