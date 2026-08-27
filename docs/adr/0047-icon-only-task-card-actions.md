# ADR 0047: Icon-only task-card actions with persistent checklist progress

- Status: Accepted
- Date: 2026-08-26
- Supersedes:
  [ADR 0038](./0038-hover-revealed-task-card-action-names.md)
- Extends:
  [ADR 0017](./0017-expanded-completion-and-inline-task-properties.md) and
  [ADR 0034](./0034-canonical-checklist-tasks-and-expandable-cards.md)

## Context

[ADR 0038](./0038-hover-revealed-task-card-action-names.md) made every
task-card action icon-only at rest but kept two exceptions: an assigned List
and an assigned Labels action spelled out their names, revealed on desktop
hover, `focus-within`, or selection, and always visible on coarse pointers and
below the desktop breakpoint.

In use, that exception undoes the quiet icon strip exactly when a person is
pointing at a card. Hovering a Planner column expands the hovered card's row
with a List name plus up to two Label names and a `+n` count, so controls widen
and the row can wrap under the pointer while the neighbouring cards stay
compact. The recognition value is also the weakest of the reveal: the List and
Label glyphs already carry their chosen recognition colors and icons, and the
same names are one click away in task details and in task-library grouping.

The same blanket rule removed something that was not an action name at all.
Checklist progress renders as `completed/total` beside the checklist glyph, and
ADR 0038 hid it with the rest of the action text. A checklist glyph alone
cannot say whether a task is 0/5 or 4/5, so people lost the at-a-glance
progress that the expandable checklist card was built to show.

The user supplied the explicit product decision for both corrections. The
evidence, integration choice, states, and regression plan are recorded in the
icon-only task-card actions brief in
[Product UI guidelines](../design/product-ui-guidelines.md).

## Decision

Every canonical task-card action is icon-only in every state and at every
pointer type and viewport. An assigned List and an assigned Labels action no
longer reveal their names on hover, `focus-within`, or selection, and no longer
render those names at rest on coarse pointers or below the desktop breakpoint.
Their glyphs, recognition colors, accessible names, and hover titles are
unchanged, and no card renders **No list**, **No labels**, or any other empty
value copy.

Checklist progress is not action text. A card that has a checklist renders its
`completed/total` count beside the checklist glyph at all times — at rest,
hovered, focused, selected, on touch, and at 375 px — whether the count is a
passive indicator, a popover trigger, or the expandable checklist card's
disclosure button. The count stays `aria-hidden` because the surrounding
control already carries the complete accessible name.

Unset controls keep the collapse-and-reveal treatment accepted for compact task
cards: a truly unset Status, priority, duration, List, due-date, or Labels
control stays collapsed at desktop fine-pointer rest and reveals only its icon
on hover, `focus-within`, or selection.

Revealing nothing changes control order, focus order, activation count, or the
timing metadata above the title. Scheduled time, planned duration, and the
checklist duration total remain visible above the title because they are
execution metadata rather than action labels. Passive planned-repeat previews
keep their always-readable metadata because they have no action row.

No task data, ownership, entitlement, persistence, browser route, application
capability, or MCP contract changes.

## Consequences

- The action row reads as one stable icon strip that does not change width or
  wrap when a card is hovered, focused, or selected, so a dense Planner column
  stays visually still under the pointer.
- Desktop and coarse-pointer cards now present the same action row, so one
  presentation is specified, storied, and regression-tested instead of two.
- Checklist progress is readable again without hovering, opening the card, or
  reading the accessible name.
- List and Label values now require the glyph's recognition color, the
  accessible name, the hover title, task details, or task-library grouping.
  Those accessible names and hover titles must stay complete, because they are
  the only remaining textual affordance for every action except checklist
  progress.
- The bounded Labels presentation accepted by ADR 0021 keeps its colored tag
  glyphs and its at-most-two bound; the names and the `+n` count it described
  are no longer rendered on a card.
