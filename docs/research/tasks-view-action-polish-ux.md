# Tasks view action and List identity UX impact

Status: implementation gate

Reviewed: 2026-08-10

Decision: [ADR 0028](../adr/0028-task-library-action-and-list-identity-refinements.md)

## User outcome and frequency

A person can scan a quiet Tasks header, reach infrequent maintenance commands
without competing with daily task actions, hide predefined smart views they do
not use, and recognize Lists from a broader icon and bounded color choice.
Files, task selection, opening smart views, and using the desktop Braindump are
daily or repeated actions. Import, List or saved-view maintenance, smart-view
visibility, and List identity changes are occasional.

Success means **Files** and **Select** remain visible when applicable, one final
ellipsis owns infrequent actions, every hidden smart view can be restored,
Braindump task context menus behave like Tasks result menus, List reordering
saves without a validation error, long Quick Add titles remain readable, and a
future repeat preview stays identifiable without repeating visible text beside
its repeat icon.

## Existing journey and regression surface

The current Tasks result header renders Files, Import tasks, Select, and every
selected List, label, or saved-view maintenance action as peers. A selected
List can expose Edit, Move up, Move down, Archive, and Remove at once. The
predefined smart-view set is always present. The desktop Tasks Braindump renders
the shared `TaskCard` without the Base UI context-menu wrapper used by result
rows. List reorder sends `expectedVersions` as an array although the browser and
application boundary require an exact ID-to-version record, so the server
rejects the command. Quick Add still uses a one-line input even though
contextual capture already uses the accepted wrapping textarea. List identity
is limited to seven neutral icons. A future recurrence projection renders both
the repeat icon and visible **Planned repeat** text.

Before, Import is one visible header action and List maintenance is one visible
icon per command. After, open the final ellipsis and choose the command: one
extra action on intentionally infrequent maintenance, with no extra modal or
destination. Files and entering selection mode retain their current one-action
paths. Hiding the selected smart view is ellipsis -> Hide view; restoring it is
ellipsis -> Show _view_. List creation remains name -> optional icon/color ->
Create, with both identity fields optional.

Adjacent regression surfaces are desktop and 375 px Tasks headers, the compact
view selector, direct URLs and browser Back, filters, selected task state,
Braindump and result task projections, context-menu keyboard and pointer use,
List create/edit/archive/remove/Undo/reorder, saved-view reorder, focus return,
read-only and offline states, Quick Add Enter submission and draft recovery,
List rendering in every task picker/card/Timeline projection, recurrence
accessibility, and browser/MCP strict-schema compatibility.

The current code, shared components, Storybook stories, and mock Playwright
journeys were inspected on 2026-08-10. No authenticated production account or
physical touch device was used for the baseline; repository mock journeys
provide the reproducible responsive and interaction surface.

## Current pattern evidence

The accepted [Task library UX](./task-library-ux.md) already keeps Import and
management secondary, uses anchored actions for List lifecycle, and requires
URL restoration. [Desktop task context menu and multi-selection
UX](./task-context-menu-multi-select-ux.md) already requires Tasks Braindump
parity and visible alternatives. [Compact task-card controls
UX](./compact-task-card-controls-ux.md) already accepts a bounded wrapping
textarea for title-first capture. The label decision in
[ADR 0021](../adr/0021-compact-task-label-actions-and-color-cues.md) already
defines the eight named recognition colors, visible text, dark/light contrast,
and non-color meaning needed for an icon color picker.

These are exact current Uredan patterns rather than a materially new workflow,
so another external product comparison would not change the least-disruptive
integration. The earlier icon research in Task library UX remains applicable:
identity belongs in the existing anchored editor, is optional, uses a bounded
preset, and appears consistently rather than creating a List-settings
destination.

## Options and rejected alternatives

1. Keep every command visible. Rejected because occasional maintenance crowds
   Files, Select, and the title at narrow widths.
2. Move Files and Select into the menu too. Rejected because they are frequent
   view/task actions and selection needs visible state and cancellation.
3. Use separate overflow menus for global, List, and saved-view actions.
   Rejected because duplicated ellipses make scope and order unclear.
4. Keep Files and Select visible, then place Import and current-context
   maintenance in one final ellipsis. Chosen because it preserves frequent
   paths and makes the last control predictably hold secondary actions.
5. Persist hidden smart views as task data or add a Settings page. Rejected
   because visibility is reversible presentation preference, not canonical task
   state or an account-administration workflow.
6. Store a device-local hidden-view allowlist, expose **Hide this view** for the
   selected predefined view, and show explicit restore actions in the same
   overflow. Chosen because direct URLs remain valid and the preference has a
   nearby recovery path.
7. Accept arbitrary icon names, emoji, uploads, or CSS colors. Rejected because
   strict clients, rendering safety, contrast, and consistent recognition need
   bounded values.
8. Expand the curated Lucide preset and reuse the existing Stone, blue, teal,
   green, amber, orange, rose, and violet tokens for the icon only. Chosen.
9. Remove recurrence identity from future previews. Rejected because the
   non-canonical state must remain understandable. Keep the repeat glyph and
   accessible **Planned repeat** name while removing only the adjacent visible
   words.

## Recommended integration and before/after steps

- Render Files, the active selection controls, and Select first. Render one
  labelled **More task view actions** dropdown last.
- Put Import tasks in every applicable overflow. Put selected saved-view
  Rename/Move/Archive and selected List Edit/Move/Archive/Delete after Import in
  that same menu. Preserve disabled boundary items for first/last ordering.
- For a predefined smart view, include **Hide _view_**. Save hidden IDs in a
  versioned device-local preference. Hiding the current view navigates to the
  first still-visible smart view, then a saved view or List when necessary.
  When any are hidden, list each **Show _view_** recovery action in the same
  menu. Direct navigation to a hidden view remains valid and its overflow can
  restore it.
- Wrap Tasks Braindump cards in the same fine-pointer Base UI context menu and
  reuse the same selection and action content as Tasks result cards. Mobile
  remains on the visible ellipsis and normal tap behavior.
- Encode List reorder versions as an exact `{ [listId]: version }` record.
- Make Quick Add Title the same one-row, auto-growing, bounded textarea used by
  contextual capture. Enter still submits; Shift+Enter does not create a
  second capture mode.
- Expand List icons with a curated, named Lucide preset. Add one optional List
  color token whose default is Stone. Use that color only on the List icon in
  navigation, assignment choices, details, Quick Add, cards, and Timeline;
  visible List names and accessible names remain authoritative.
- Replace visible **Planned repeat** text with an icon-only marker whose hover
  title and accessible name remain **Planned repeat**.

## State, responsive, accessibility, and data contract

- **Desktop and pointer:** the final overflow is anchored to its ellipsis and
  returns focus on Escape. Right-click works across result and Braindump rows;
  context menus supplement visible controls.
- **Mobile and touch:** the same result overflow fits without horizontal page
  overflow and keeps 44 px effective targets. No long-press task context menu
  is enabled. The compact Tasks selector contains only visible smart views.
- **Keyboard and focus:** the overflow follows Files/selection in DOM order,
  uses menu roving focus, exposes complete command names, and returns focus to
  its trigger. Hiding the current view focuses the next view context. Quick Add
  keeps Enter submission and Escape/popup focus behavior.
- **Loading, empty, disabled, read-only, and offline:** task-view visibility is
  immediately available from local preference. Maintenance actions preserve
  their existing disabled reasons. Import remains reachable while a task view
  is read-only. Empty smart, saved, or List sections do not invalidate the
  recovery route.
- **Error and rollback:** failed List/saved-view reorder leaves the prior order
  and reports the existing inline error. Invalid local preference data falls
  back to all smart views visible. Failed List create/update keeps name, icon,
  and color drafts in the existing editor.
- **Archive, removal, destructive behavior:** Archive stays direct with Undo.
  Empty List removal keeps Undo; non-empty removal keeps the named confirmation.
  Moving Delete into overflow does not change either boundary.
- **Reduced motion:** menus, preference changes, icon changes, wrapping, and
  repeat-marker refinement add no motion.
- **Data and parity:** `task_lists.color_token` is additive and nullable; null
  resolves to Stone. Values are limited to the accepted eight-token set.
  Versioned v3 List list/create/update/archive/restore/reorder capabilities and
  MCP tools expose icon and color while v1/v2 remain strict and compatible.
  Smart-view visibility, menu placement, wrapping, and preview wording use the
  presentation exemption and do not change task semantics.

## Verification plan

- Unit-test hidden-view parsing/toggling/fallback, exact List-version encoding,
  expanded icon and color validation, v1/v2 stripping, and v3 schemas.
- Storybook-test expanded colored icons, create/edit selections, long Quick Add
  wrapping and Enter submission, future-repeat icon-only identity, menu
  keyboard/focus/disabled states, narrow viewport, and reduced motion.
- Browser-test Tasks header action order and overflow on smart/List/saved views,
  hide/restore persistence, direct hidden-view URLs, List reorder request
  payload, Braindump right-click actions, Quick Add long text, 375 px fit, and
  the existing selection/details/filter journeys.
- Run migration-chain checks, architecture and MCP registry checks, format,
  lint, typecheck, unit/integration tests, Storybook tests/build, application
  build, and focused responsive Tasks/Planner Playwright coverage.
