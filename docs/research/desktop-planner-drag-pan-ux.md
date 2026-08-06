# Desktop Planner drag-pan UX

Status: accepted implementation brief

Date: 2026-08-06

Extends: [Continuous planner days UX](./continuous-planner-days-ux.md)

Decision: [ADR 0016](../adr/0016-continuous-desktop-planner.md)

## User outcome and insertion point

A desktop user can press and drag empty Planner board space left or right to
move through the existing continuous day rail. The content stays attached to
the pointer, matching the direct spatial navigation already available through
mobile day swipes while preserving desktop's multi-day view.

This is a frequent shortcut in the primary Planner journey. It adds no
destination, mode, confirmation, persisted preference, server mutation, or MCP
tool. The existing horizontal scrollbar, wheel or trackpad scrolling,
seven-day navigation buttons, and Today recovery control remain available.

## Current journey and evidence

The authenticated Planner screenshot supplied on August 6, 2026 and the
current repository implementation were inspected. Desktop already renders one
page-level horizontal scroller containing the pinned Braindump rail, Weekly
Backlog, and a bounded continuous date range. The rail can be moved with its
native scrollbar, a trackpad, or coarse week controls, but a mouse user cannot
grab empty board space to pan it. Mobile already recognizes a clearly
horizontal touch gesture on empty day space and rejects task rows, composers,
controls, and vertical gestures.

Task cards separately support direct pointer drag after a five-pixel movement
threshold. Card controls are excluded, the source stays under the pointer, and
drop is the only point that mutates task placement. Dense day columns own
their vertical overflow. Those gesture owners, native text selection, and
native scrollbars are the adjacent regression surface.

## Current-product comparison

- The user identified Trello's desktop board as the target interaction. Trello
  uses a horizontally arranged board and reserves card or list dragging for
  moving those objects. Its current
  [card movement guidance](https://support.atlassian.com/trello/docs/moving-cards-or-lists/)
  confirms direct card and list drag behavior, so Uredan must not reinterpret
  a task-card drag as board navigation.
- [Miro's mouse and trackpad guidance](https://help.miro.com/hc/en-us/articles/360017731053-Using-Miro-with-a-mouse-trackpad-or-touchscreen)
  separates board panning from object selection and movement, and supports
  pointer-type-specific navigation without changing touch behavior. Uredan
  adopts the same gesture-ownership principle without adding Miro's hand tool,
  right-button gesture, zoom, or freeform canvas modes.
- [FigJam's navigation guidance](https://help.figma.com/hc/en-us/articles/15300412458647-Explore-FigJam-files)
  keeps mouse drag panning spatially direct while trackpads use their native
  two-finger gesture. Uredan keeps that direct mapping—drag left reveals later
  days and drag right reveals earlier days—but can use empty rail space as the
  disambiguation because the Planner moves on one axis and already excludes
  interactive task content.

## Options considered

### Keep native scrollbar, trackpad, and week buttons only

This changes nothing but preserves a higher-effort mouse path for a spatial,
continuous rail.

### Add a hand tool or require Space/right-button drag

This disambiguates every canvas action, but adds a mode or hidden modifier to
a planner whose empty board space has no competing primary action. It also
departs from the requested Trello-like interaction.

### Drag any Planner content to pan

This maximizes the hit area but conflicts with task reordering, buttons,
composers, text selection, the pinned Braindump, and native scrollbars.

### Drag only non-interactive desktop board space

Chosen. A primary-button mouse drag that starts on the Weekly Backlog or day
board background pans the one existing scroller after a small horizontal
movement threshold. Task cards, controls, editable or selectable task content,
the Braindump rail, and native scrollbar gutters do not start panning. The rail
moves one-for-one with the pointer and stops on release without inertia or
snapping.

## UX impact brief

| Dimension          | Contract                                                                                                                                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Responsive         | Drag panning is enabled only at 768 px and above with a fine, hovering pointer. The mobile one-day view and empty-space swipe remain unchanged.                                                                                                        |
| Pointer            | Primary-button horizontal drag on non-interactive Backlog/day space pans the existing rail. A grab cursor communicates the surface; grabbing appears only after activation. Right click, task-card drag, controls, and scrollbars retain their owners. |
| Keyboard           | Not applicable to the gesture. Previous/next week and Today remain the complete keyboard-accessible navigation path; task Space/Enter movement is unchanged.                                                                                           |
| Touch              | No desktop pan recognizer starts for touch or coarse pointers. Existing empty-space day swipe, vertical scroll, and touch-hold task movement remain unchanged.                                                                                         |
| Focus              | Panning never moves focus, selects a day, or announces a synthetic navigation state. Stationary clicks do not alter the scroll position.                                                                                                               |
| Text selection     | Task text and editable content are excluded. Once an eligible background drag crosses the threshold, selection is suppressed until release.                                                                                                            |
| Loading            | Loaded and per-day loading backgrounds may be panned. The existing bounded range loader and anchor preservation continue to own edge recycling.                                                                                                        |
| Empty              | Empty day space is the largest intended target. Existing empty-state content remains readable and its non-interactive surrounding space can pan.                                                                                                       |
| Error              | Failed-date content remains in place and can be panned past. The gesture performs no request and adds no error state.                                                                                                                                  |
| Disabled/read-only | Navigation remains available because panning changes presentation only. Task mutation controls continue to use their existing disabled and read-only rules.                                                                                            |
| Scrollbars         | The page-level horizontal scrollbar and each dense column's vertical scrollbar keep native pointer behavior. Trackpad and wheel behavior do not change.                                                                                                |
| Reduced motion     | No animation, inertia, or snap is added, so reduced-motion behavior is inherently unchanged.                                                                                                                                                           |
| Rollback           | Not applicable: the gesture changes only `scrollLeft`; range recycling uses its existing preserved-anchor path.                                                                                                                                        |
| Destructive        | Not applicable: no task or account data changes.                                                                                                                                                                                                       |

## Capability and component impact

This is presentation-only navigation over an existing browser projection. It
does not add or change an authenticated task capability, schema, ownership
rule, or MCP contract. The behavior belongs in the app's Planner composition;
it is not a second production use of a reusable `@uredan/ui` primitive and
therefore adds no shared export or Storybook requirement.

## Whole-journey verification plan

- On the 1280 px fine-pointer reference, drag empty future-day space left and
  right; assert direct `scrollLeft` movement, active grab feedback, and no
  focus change.
- Assert a stationary background press does not move the rail and a task-card
  pointer drag still activates the existing task move path without activating
  rail panning.
- Assert controls and the native horizontal scrollbar retain their existing
  click or drag behavior. Re-run exact-order pointer and keyboard task moves.
- Re-run desktop initial Today alignment, bounded edge recycling, Braindump
  collapse/restore scroll preservation, task-details scroll preservation, and
  dense-column overflow coverage.
- Re-run the 375 px mobile empty-space swipe across a week boundary, task and
  composer swipe exclusion, vertical gesture rejection, safe areas, and no
  horizontal document overflow.
- Run formatting, architecture, MCP parity, lint, typecheck, the app unit
  suite, focused Planner Playwright coverage, and the relevant app build.
