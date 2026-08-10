# ADR 0031: Near-transparent completed card surfaces

- Status: Accepted
- Date: 2026-08-11
- Partially supersedes:
  [ADR 0030](./0030-completed-task-visual-treatment.md)

## Context

ADR 0030 made completed canonical task cards only 10% quieter than active
cards by applying 90% opacity to the complete card. The user supplied the
explicit product decision that completed cards should instead appear almost
transparent, like future planned-repeat projections.

The future projection already provides the exact accepted pattern: a 35%
muted semantic surface with legible foreground content. Applying low opacity
to the complete canonical card would also fade its title and controls and
could weaken contrast. The UX impact and regression plan are recorded in
[Compact task-card controls UX](../research/compact-task-card-controls-ux.md).

## Decision

A completed canonical task card uses the same near-transparent
`bg-muted/35` semantic surface as a future planned-repeat projection at rest.
Its title, metadata, and controls retain their normal foreground opacity.
Hover and `focus-within` restore the opaque `bg-card` surface, while selection
continues to use the stronger selection surface, border, and ring.

This treatment applies consistently to the shared task card in Planner,
Braindump, Plan, and Tasks, including read-only projections. Completed titles
remain unstruck, and completion remains explicit through the filled checkmark
Reopen control, its accessible name, the card's completed state, and the
surrounding Completed grouping where present.

Earlier-day active task cards and inline composers retain their separate 70%
reversible whole-card opacity treatment. A completed task uses the completed
surface even when it appears on an earlier day.

## Consequences

- Completed cards become substantially quieter without reducing foreground
  contrast or making their controls look disabled.
- Pointer, keyboard, selected, touch, read-only, and reduced-motion behavior
  remains available through the existing card and focus semantics.
- No control, focus stop, interaction step, persistence, schema, browser
  capability, or MCP behavior is introduced.
