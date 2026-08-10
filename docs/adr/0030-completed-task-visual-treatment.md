# ADR 0030: Completed task visual treatment

- Status: Accepted
- Date: 2026-08-10
- Partially supersedes:
  [ADR 0017](./0017-expanded-completion-and-inline-task-properties.md) and
  [ADR 0020](./0020-card-surface-task-movement-and-translucent-planner-chrome.md)
- Partially superseded by:
  [ADR 0031](./0031-near-transparent-completed-card-surfaces.md)

## Context

Completed task cards currently combine a filled semantic-success Reopen
control, placement inside a labelled Completed group, a struck title, and 70%
card opacity. The strike makes finished titles harder to scan, while the
strong dimming unnecessarily reduces the legibility of task details and
secondary metadata.

The user supplied the explicit product decision to remove the strike and
reduce completed-card opacity by only 10%. This is a narrow revision of the
accepted completed-task treatment rather than a new workflow. The UX impact
and regression plan are recorded in
[Compact task-card controls UX](../research/compact-task-card-controls-ux.md).

## Decision

Completed task titles use the same typography and text decoration as active
titles. A completed canonical task card renders at 90% opacity at rest and
restores full opacity on hover, `focus-within`, or selection. This treatment
applies consistently to the shared task card in Planner, Braindump, Plan, and
Tasks, including read-only projections.

Completion remains visually and semantically explicit through the filled
checkmark Reopen control, its **Reopen: _task title_** accessible name, the
card's completed state, and the surrounding Completed grouping where present.
The card surface, task data, completion action, optimistic rollback, focus,
touch targets, reduced-motion behavior, ownership, capability, and MCP
contracts do not change.

Earlier-day active task cards and inline composers retain their separately
accepted 70% reversible de-emphasis. A completed task uses the 90% completed
treatment even when it appears on an earlier day.

## Consequences

- Completed titles remain fully readable without a strike.
- Completed cards are quieter than active cards by exactly 10% at rest and
  remain fully legible during pointer, keyboard, or selected interaction.
- Completion still does not depend on color alone because the filled checked
  control and completed grouping/state remain structural cues.
- No new control, focus stop, interaction step, persistence, schema, browser
  capability, or MCP behavior is introduced.
