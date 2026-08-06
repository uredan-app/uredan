# Desktop task context menu and multi-selection UX impact

Reviewed: 2026-08-06

## User outcome and frequency

Desktop users can act on a task without first opening details and can collect a
contiguous or non-contiguous set of visible tasks for a shared action or copy.
The target user is a keyboard-and-pointer planner working repeatedly across the
Planner or Tasks surfaces. Success means right-click opens an anchored action
menu, platform modifier clicks create a predictable selection, and selected
tasks can be copied as a Markdown checklist without changing their data.

The insertion point is the existing task row. This is an enhancement to the
accepted task-card, mobile ellipsis, task-details, and explicit Tasks selection
patterns; it adds no destination, modal, recurring step, server capability, or
mobile-only gesture.

## Existing journey and regression surface

Before this change, a stationary task-title click opens task details, the
checkmark completes or reopens the task, inline controls edit properties, and
desktop drag or the mobile ellipsis changes execution placement. Tasks also has
an explicit **Select** mode with checkboxes, List assignment, and label actions.
Planner has no multi-selection. Standard task-detail entry is one click and
one focus transition into the dialog; closing returns focus to the invoking
row. The mobile ellipsis is one tap followed by one destination choice.

The adjacent regression surface is task-detail opening, pointer and keyboard
drag, completion, inline property controls, mobile day swipe, the mobile
ellipsis, Tasks explicit selection mode, dialog focus return, read-only rows,
and optimistic mutation rollback. Context menus must not start from buttons or
replace any visible or keyboard-accessible action. Normal unmodified click
continues to open details in one step.

The repository product could not be authenticated in a live user session
during research. Existing code, Storybook stories, mock-mode Playwright
journeys, and accepted Uredan interaction guidance are the available product
evidence. Whole-journey verification will therefore run those deterministic
surfaces at 1280 px and 375 px, including keyboard-only checks.

## Current pattern evidence

- [Todoist: add or manage multiple tasks](https://www.todoist.com/help/articles/add-or-manage-multiple-tasks-in-todoist-PcPoskdUp)
  (reviewed 2026-08-06) documents Command+Shift on macOS or Ctrl+Shift on
  Windows for a range and presents a contextual multi-select action surface.
- [Todoist: introduction to tasks](https://www.todoist.com/help/articles/introduction-to-tasks-080OAXric)
  (reviewed 2026-08-06) documents Shift-click for a range and Command-click or
  Ctrl-click for non-adjacent tasks. This matches native desktop file/list
  selection expectations without changing ordinary click.
- [Linear: select issues](https://linear.app/docs/select-issues) (reviewed
  2026-08-06) keeps right-click actions attached to the current single or
  multi-selection, clears selection with Escape, and supports selecting all in
  the current list with Command/Ctrl+A.
- [Linear: exporting data](https://linear.app/docs/exporting-data) (reviewed
  2026-08-06) supports copying one or multiple selected issues as Markdown.
  Uredan needs only a compact checklist export, not Linear's issue metadata.
- [Base UI: Context Menu](https://base-ui.com/react/components/context-menu)
  (reviewed 2026-08-06) provides the repository-approved Base UI primitive and
  explicitly requires context menus to supplement visible actions. Its menu
  keyboard navigation, pointer anchoring, focus restoration, collision
  handling, and reduced-motion states fit the existing Uredan overlay model.

## Options and rejected alternatives

1. Keep the existing explicit Tasks selection mode and add no Planner support.
   Rejected because it does not provide the requested direct desktop behavior
   and makes the same task anatomy behave differently across core surfaces.
2. Add persistent task-row checkboxes or a permanent batch toolbar. Rejected
   because it adds visual weight and a recurring step to the primary Planner
   journey. The existing Tasks **Select** action remains the discoverable and
   touch/keyboard-safe fallback.
3. Add a custom modal action sheet. Rejected because actions are local,
   reversible, and better carried by a pointer-anchored menu.
4. Add platform-native modifier selection plus a Base UI context menu. Chosen
   because it is zero-step for the existing standard flow, works on the exact
   task surface, and reuses visible actions rather than relocating them.

## Recommended integration and before/after steps

An unmodified primary click still opens details: **click task -> details** (no
step delta). On a desktop fine pointer, **right-click task -> choose action**.
Right-clicking an unselected task replaces the selection with that task;
right-clicking an already selected task preserves the group.

Command-click on macOS or Ctrl-click elsewhere toggles a task without opening
details. Shift-click extends a contiguous range from the last selection anchor
in current visible DOM order. Command/Ctrl+A selects all currently rendered
task rows only after task selection is active, so normal browser Select All and
text editing are not intercepted. Escape clears the selection and returns the
rows to their normal interaction state. A normal click after selection clears
the group and opens that task's details.

The single-task menu offers details, complete/reopen, planning destinations,
and copy. A multi-task menu names the selection count and offers shared
complete/reopen, planning, **Copy as Markdown**, and **Copy as plain text**.
Markdown is a checklist (`- [ ]` or `- [x]`) in visible selection order;
plain text is one title per line. Copy is presentation-only and keeps the
selection. Existing Tasks batch List and label controls remain available when
modifier selection activates explicit selection mode.

## State, responsive, accessibility, and data contract

- Desktop pointer: enable the context menu only at 768 px and above when the
  primary input reports hover plus a fine pointer. Trackpads are included.
- Mobile/touch: do not enable long-press context menus or modifier selection;
  preserve the existing ellipsis, details, completion, and swipe behavior.
- Keyboard: visible controls and Tasks **Select** remain primary alternatives.
  Menu items use Base UI arrow navigation and Escape. Escape outside a menu
  clears selection. Command/Ctrl+A is ignored in inputs, textareas, selects,
  and editable content.
- Focus: closing a menu returns focus to its trigger. Opening details from the
  menu preserves the existing inspector focus boundary and close restoration.
- Selection: the selected card retains the accepted semantic surface plus
  border/ring, exposes `data-selected`, and never relies on color alone. Drag
  and inline property controls are disabled while the card is part of a
  multi-selection to prevent ambiguous mixed gestures.
- Loading/empty: there is no trigger without a rendered task. Loading and empty
  states are unchanged.
- Error/rollback: copy failure announces that nothing was copied. Shared task
  mutations continue through each existing optimistic/server-authoritative
  path, so individual failures use its existing rollback and error behavior.
- Disabled/read-only: copy and details remain available. Mutating menu items
  are disabled and no task mutation is attempted.
- Destructive: permanent delete is deliberately absent. The feature adds no
  confirmation or destructive batch action.
- Reduced motion: the shared menu removes popup transitions under the existing
  `motion-reduce` contract.
- Data/MCP: selection and clipboard formatting are presentation-only. Existing
  task mutations are reused without a new schema, capability, ownership input,
  or transport semantic.

## Verification plan

- Add Storybook coverage for the new public Base UI context-menu primitive,
  including open, disabled-item, keyboard focus, and reduced-motion states.
- Add unit coverage for Markdown/plain-text formatting and ordered range/toggle
  selection utilities.
- Add Planner desktop Playwright coverage for right-click, single action,
  Command/Ctrl toggle, Shift range, active-selection Command/Ctrl+A, Escape,
  clipboard output, and ordinary-click task details regression.
- Add Tasks desktop Playwright coverage that modifier selection activates the
  existing batch surface and that right-clicking a selected group copies it in
  visible order.
- Re-run mobile 375 px Planner and Tasks journeys to prove the ellipsis and
  single-tap details behavior are unchanged and no context-menu popup appears.
- Run formatting, architecture, MCP parity, lint, typecheck, focused tests,
  Storybook interaction/accessibility checks, and the relevant app build.
