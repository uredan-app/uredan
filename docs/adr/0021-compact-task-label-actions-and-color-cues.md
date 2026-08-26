# ADR 0021: Compact task-label actions and color cues

- Status: Accepted
- Date: 2026-08-03
- Partially supersedes:
  [ADR 0014](./0014-advanced-personal-task-workflows.md)
- Partially superseded by:
  [ADR 0026](./0026-list-scoped-task-labels.md),
  [ADR 0038](./0038-hover-revealed-task-card-action-names.md), and
  [ADR 0047](./0047-icon-only-task-card-actions.md)
- Extends: [ADR 0017](./0017-expanded-completion-and-inline-task-properties.md)

## Context

ADR 0014 kept label editing in task details and Quick Add so Planner rows would
not become a field dashboard. The current compact row nevertheless displays up
to two assigned label names as quiet metadata, but it uses one neutral tag icon
instead of each label's chosen recognition token. Changing those assignments
still requires opening task details. Tasks filter controls likewise render
label and priority choices as text only, and the selected label-color field in
creation forms consumes the same width as a named value even though its adjacent
label already supplies the field context.

The user supplied the explicit product decision to make card-level label
assignment consistent with the other compact task properties and to expose the
already accepted label and priority color cues in their selection controls. The
evidence, integration choice, states, and regression plan are recorded in
[Labels and saved views UX](../research/labels-saved-views-ux.md).

## Decision

Writable Planner, Braindump, and Tasks rows expose one compact Labels action in
the existing property region. The action opens an anchored searchable
multi-select, saves each discrete assignment immediately through the canonical
owner-scoped label-assignment capability, and returns focus to its trigger on
Escape or dismissal. It does not add label filtering, saved-view controls,
navigation, chips, or a new modal to Planner.

The compact trigger shows no-label state with a named tag icon. When labels are
assigned, it shows at most two visible names with each label's small colored
tag glyph on the left, followed by a count for additional labels. The full
selected set remains in the accessible name. Read-only, offline, selected, or
otherwise mutation-disabled rows retain the same named color metadata without
presenting an available save action.

Tasks label filter triggers show the selected value's colored tag glyph on the
left when exactly one value is selected. Priority filters retain the existing
priority-circle indicator. Their dropdown and multi-select options pair the
same indicator with visible text.
Any and multiple-selection summaries remain textual. Priority and label
meaning never depends on color alone.

Label creation and recoloring keep the eight-token allowlist. The selected
color trigger is a compact colored tag glyph placed immediately to the left of
the label name or related field; the dropdown retains the visible color names
and matching tag glyphs. No arbitrary color value, new semantic palette, or
general accent system is introduced.

Task-card assignment reuses the active label catalog already loaded for Planner
and Tasks. Browser adapters continue to call the same provider-neutral label
capabilities and use the server response as authority. Task query schemas,
ownership, entitlement, database storage, and MCP semantics do not change.

## Consequences

- A frequent label change no longer requires opening and dismissing task
  details, while the task remains in its current Planner or Tasks context.
- Assigned colors become useful recognition aids on task rows and filters
  without replacing visible names or accessible labels.
- The compact action consumes action-row width, so it remains bounded to two
  visible labels plus a count and must be checked at narrow and dense layouts.
- Label creation controls become visually smaller and align the token before
  the name, while dropdown names preserve learnability and non-color meaning.
- Failed assignment retains the prior server-authoritative selection and an
  inline error; it does not disturb priority, time, due date, placement, or
  newer task changes.
