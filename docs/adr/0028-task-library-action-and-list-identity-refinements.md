# ADR 0028: Task-library actions and List identity refinements

- Status: Accepted
- Date: 2026-08-10
- Partially superseded by:
  [ADR 0029](./0029-tasks-direct-manipulation-and-bulk-placement.md)
- Partially supersedes:
  [ADR 0013](./0013-personal-task-system-and-navigation.md),
  [ADR 0014](./0014-advanced-personal-task-workflows.md), and
  [ADR 0019](./0019-exclusive-braindump-placement.md)

## Context

The Tasks result header currently presents frequent Files and selection actions
beside occasional Import, List, label, and saved-view maintenance. A selected
List can fill the header with five icon controls. Every predefined smart view
is permanently shown even when a person does not use it. User Lists have only
seven neutral icon choices even though the product already owns a bounded,
contrast-reviewed recognition palette for named labels.

The user supplied the explicit product decision to move Import and List
maintenance to the final ellipsis, allow predefined smart views to be hidden,
offer substantially more List icons, and add icon colors. This relocates
existing capabilities and changes the accepted neutral-only List-icon rule, so
the product boundary must be recorded before implementation. The associated
bugs and narrow presentation corrections are documented with the same journey
in [Tasks view action and List identity UX](../research/tasks-view-action-polish-ux.md).

## Decision

Keep **Files** and task selection visible in the Tasks result header. Render one
final, labelled overflow menu after them. **Import tasks** and the selected
List or saved-view Rename/Edit, Move up, Move down, Archive, and Delete/Remove
actions live in that menu. Existing archive, Undo, confirmation, read-only,
offline, focus, and optimistic-concurrency behavior remains authoritative.

Every predefined smart view may be hidden from Tasks navigation with a
reversible, versioned device-local presentation preference. The selected smart
view exposes a named Hide action in the result overflow; hidden views expose
named Show actions there. Hiding changes no task query, saved view, URL, MCP
result, or server data. Direct URLs to hidden smart views remain valid, and a
person can restore the current hidden view from its overflow.

Expand the user-List icon preset with bounded, named Lucide glyphs that cover
common personal organization without accepting arbitrary icon names, emoji,
uploads, or provider marks. A List also stores one optional icon color from the
existing Stone, blue, teal, green, amber, orange, rose, and violet recognition
tokens. Null means Stone. Color applies only to the List glyph and remains
subordinate to the visible List name and structural selected state. It never
communicates lifecycle, priority, due state, placement, ownership, or
entitlement by itself.

Add nullable `color_token` to `task_lists` through an expand-only migration.
Existing rows remain neutral without backfill. Preserve the strict v1 List
contracts without icon or color and strict v2 contracts with icon only. Add v3
List list/create/update/archive/restore/reorder capabilities and MCP tools for
the icon-plus-color contract. Browser routes use v3 while earlier clients keep
their exact schemas.

The same change corrects the existing Tasks journey without expanding product
scope: desktop Braindump cards reuse the accepted Tasks context menu; List
reorder sends the required exact version record; global Quick Add reuses the
accepted wrapping title behavior; and a non-canonical future recurrence
preview keeps its repeat glyph and accessible **Planned repeat** identity while
omitting the adjacent visible words.

## Consequences

- Frequent Files and Select actions remain one step. Occasional Import and
  maintenance gain one predictable menu step and no modal or destination.
- Smart-view visibility can be personalized and recovered without creating
  canonical user data or an MCP-only presentation setting.
- List recognition becomes more expressive while staying bounded,
  privacy-safe, accessible, and compatible with the existing brand palette.
- Application, browser, database, and MCP code must support the additive v3
  contract while proving v1/v2 outputs do not acquire new fields.
- Every List icon rendering surface must use the same color token; a visible
  List name remains required wherever meaning or selection is communicated.
