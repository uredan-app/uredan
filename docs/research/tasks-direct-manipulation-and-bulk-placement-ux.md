# Tasks direct manipulation and bulk placement UX impact

Reviewed: 2026-08-10

Decision: [ADR 0029](../adr/0029-tasks-direct-manipulation-and-bulk-placement.md)

## User outcome and frequency

A person can keep the Tasks result header quiet, arrange Lists and labels in
the desktop sidebar by dragging them, use the same property actions from a
single-task context menu as from a multi-selection, and move a selected set of
Planner tasks as one ordered block. These are frequent scanning and occasional
organizing actions for the single Uredan owner. Success means the final header
controls are always Filters then More, active task rows no longer reserve a
destructive shortcut, sidebar order survives refresh, and a selected task set
keeps its relative order when moved within or across Planner destinations.

The change extends the existing Tasks header, task context menu, sidebar rows,
and Planner drag surface. It adds no destination, modal, recurring step, team
model, project hierarchy, or calendar behavior.

## Existing journey and regression surface

Before this change, the Tasks header renders its action cluster and then a
labelled outlined Filters control, so the overflow is not last. Every active
Tasks row also has a separate Trash button even though task details owns the
same recoverable action. Lists can move only through overflow commands and
labels have no persisted ordering. A single-task context menu exposes Plan but
not List, label, priority, or due-date submenus, while the multi-task menu has
all five. Planner disables drag whenever a card is selected, and the existing
multi-task Plan command moves tasks one at a time.

The standard single-task details flow remains **click task -> details** and the
standard filter flow remains **Filters -> criteria**; both have zero step
delta. Sidebar pointer reorder becomes **drag named row -> drop at position**,
while the existing named Move up/down commands remain the keyboard and recovery
path. A selected Planner group becomes **select tasks -> drag any selected card
-> drop the ordered block**. The adjacent regression surface includes Tasks
header wrapping, filter focus return, mobile view selection, List and label
lifecycle, task-card details, Trash/Undo, right-click and Shift+F10 menus,
single-card drag, Timeline drops, Planner list completeness, optimistic
rollback, read-only access, offline state, and safe-area layout.

The current repository UI, Storybook stories, mock-mode Playwright journeys,
and accepted Uredan research were inspected on 2026-08-10. No authenticated
production account or physical notched device was used for the baseline;
deterministic desktop, 375 px, and emulated safe-area browser coverage remains
the reproducible product surface.

## Current pattern evidence

- [Linear Select issues](https://linear.app/docs/select-issues), reviewed
  2026-08-10, keeps one selection across list and board views, offers the same
  property actions for one or many items, and documents keyboard movement for
  selected issues.
- [Linear Issue selection](https://linear.app/changelog/issue-selection),
  revalidated 2026-08-10, explicitly supports dragging multiple selected issues
  in both list and board views. Uredan adopts the ordered-payload behavior but
  keeps its own Planner placement and owner-scoped transaction rules.
- [Linear Display options](https://linear.app/docs/display-options), reviewed
  2026-08-10, limits drag ordering to views with a canonical manual order.
  Uredan likewise enables sidebar drag only for owner-managed Lists and labels,
  not computed Smart Views or lifecycle sections.
- [WebKit viewport-fit guidance](https://webkit.org/blog/7929/designing-websites-for-iphone-x/),
  revalidated 2026-08-10, distinguishes edge-to-edge backgrounds from
  safe-area-protected controls. Apple's
  [supported meta tags](https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariHTMLRef/Articles/MetaTags.html)
  documents `black-translucent` for full-screen installed content.

The accepted
[desktop task context-menu research](./task-context-menu-multi-select-ux.md)
already defines selection, nested property menus, pointer/keyboard parity, and
rollback. [ADR 0013](../adr/0013-personal-task-system-and-navigation.md)
already accepts pointer, touch, and keyboard movement for Lists and owner-managed
labels; this brief supplies the missing persistent label-order contract and
the selected-task drag semantics.

## Options and rejected alternatives

1. Keep Filters as a text button and move More with CSS ordering. Rejected
   because the semantic DOM order and keyboard order would still differ from
   the visual order, and action composition would remain fragile.
2. Give the shared Tasks header separate primary actions and a final overflow
   slot, render borderless icon-only Filters immediately before overflow, and
   preserve a complete accessible name, active-count announcement, tooltip,
   focus ring, and active surface. Chosen.
3. Add permanent drag handles to every sidebar row. Rejected because the named
   row already has a large direct target and a grip would add repetitive chrome.
4. Enable row-surface drag only on desktop, show an insertion state, and retain
   Move up/down in the selected view overflow. Chosen. Mobile keeps the
   selector and named commands.
5. Store label order only in local storage. Rejected because labels are
   canonical owner data and their order should follow the same account across
   devices as List order.
6. Expose label `sortKey` in the existing strict label schema. Rejected because
   older clients do not need storage coordinates. Add a dedicated reorder
   capability whose ordered output keeps the existing strict label shape.
7. Leave selected cards non-draggable and add a batch movement modal. Rejected
   because direct manipulation is already the primary Planner movement model
   and a modal would add a recurring interruption.
8. Treat the selected IDs as one ordered drag payload and persist every affected
   source and destination list in the existing atomic reorder. Chosen. A
   timeline-time target remains single-task-only because scheduling several
   tasks at the same exact instant would be ambiguous.
9. Keep a persistent Trash icon beside every active Tasks row. Rejected because
   it gives disproportionate weight to an infrequent destructive action.
   Recoverable Trash remains in details; Trash restore and permanent deletion
   controls are unchanged.

## Recommended integration and before/after steps

- Header order is direct view/selection actions, icon-only **Filters**, then
  icon-only **More task view actions**. Filters and More use the ghost treatment;
  Filters uses the selected semantic surface while expanded and retains its
  active-criteria count in the accessible name.
- The final overflow continues to own Import and view maintenance. For the
  selected List or label it also retains Move up/down as the keyboard and
  no-drag alternative.
- Desktop List and global-label sidebar rows are direct draggable items. Drop
  commits only after a valid target is reached, preserves the selected route,
  announces the new one-based position, and rolls back only that reorder on
  failure. Smart, saved, Manage, mobile selector, and archived rows do not
  become drag targets.
- A single-task context menu exposes the same List, Label, Priority, Plan, and
  Due date submenus as a multi-selection. Single-only Open details and Duplicate
  and multi-only Group as checklist remain scoped.
- Any selected Planner card can initiate a group drag. The chosen card is the
  drag anchor, while every selected canonical task moves as one contiguous
  ordered block. Relative visible order is retained; placement changes do not
  change List, due, label, priority, or completion data. The existing keyboard
  Move control drives the same group payload with Space/Enter, arrows, and
  Escape.
- The app keeps `viewport-fit=cover`, makes installed iOS chrome translucent,
  paints the canvas to every edge, and continues to keep headers, navigation,
  dialogs, and controls inside safe-area insets.

## State, responsive, accessibility, and data contract

- **Desktop/pointer:** sidebar and selected-task drag require the desktop
  interaction surface. A valid target shows the existing quiet insertion cue;
  no permanent grip is added. Filters and More keep 32 px visual geometry.
- **Mobile/touch:** sidebar drag is absent because the sidebar is absent.
  Mobile selectors, 44 px targets, task ellipsis, date picker, and bottom
  navigation remain available. The edge-to-edge canvas extends under chrome
  while interactive content stays inset.
- **Keyboard/focus:** DOM order matches visual order. Filters and More retain
  shared focus rings and concise hover titles. List and label Move up/down
  commands remain in overflow. Planner's card-sized Move control applies to the
  selected set and announces pickup, destination range, drop, and cancellation.
- **Loading/empty:** unavailable metadata disables reorder. Empty List/label
  sections expose no drag target. Empty Planner destinations remain valid drop
  targets for selected tasks.
- **Disabled/read-only/offline:** read-only disables every mutation but leaves
  navigation, menus, details, copy, and filters available. Sidebar reorder is
  online-only when canonical persistence is unavailable. Planner placement
  continues through the existing durable replica only when the complete range
  is loaded; otherwise the established explanation remains.
- **Error/rollback:** List and label reorder restore the prior exact order and
  keep the selected view. Selected-task drag uses one existing full affected-list
  transaction, so a conflict keeps every task in its prior position instead of
  partially moving the selection. Late results cannot overwrite newer state.
- **Destructive:** active task rows lose only the shortcut Trash icon. Details
  retains recoverable Move to Trash and Undo; Trash retains Restore and named
  permanent-delete confirmation.
- **Reduced motion:** dragged items follow direct manipulation; all other
  transitions use existing reduced-motion behavior.
- **Data/parity:** add nullable `sort_key` to global task labels without
  backfill. Null uses the existing normalized-name and ID fallback. The new
  `labels.reorder` capability accepts the exact active global-label ID set plus
  exact versions and returns existing strict label objects in canonical order.
  Browser and MCP adapters share it. Task group drag reuses the existing
  versioned planner reorder capability; header, context-menu composition,
  Trash-button placement, and safe-area rendering are presentation concerns.

## Verification plan

- Unit-test label-order fallback, exact-ID/version validation, transactional
  reorder, group-drag order/index normalization, and affected-list generation.
- Storybook-test TaskLibrary action order, icon-only expanded Filters, final
  borderless More, draggable List/label rows, disabled state, keyboard focus,
  and narrow layout.
- Browser-test desktop List and label drag with refresh persistence plus
  overflow Move up/down; prove mobile has no drag-only requirement.
- Browser-test single-task context menu property parity in Tasks and Planner,
  and prove active Tasks cards have no row-level Trash button while details and
  Trash lifecycle remain intact.
- Browser-test a non-contiguous selected Planner set moving as one block within
  a day, to Braindump, and to another day using pointer and keyboard; cover
  cancellation, read-only/blocked range, and conflict rollback.
- Emulate top/right/bottom/left safe-area insets and assert the app canvas
  reaches the visual viewport while header and bottom controls remain reachable;
  verify the translucent installed-status metadata.
- Run format, architecture, MCP registry, migration-chain, lint, typecheck,
  unit/integration tests, Storybook accessibility/interactions/build,
  application build, and focused desktop/mobile Playwright coverage.
