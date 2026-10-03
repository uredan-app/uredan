# Desktop task context menu and multi-selection UX impact

Reviewed: 2026-09-01

## 2026-10-03 restore existing task AI actions

### User outcome and frequency

The product owner requested restoration of all existing task AI features and
removal of their disabling flags. Occasional task handoffs return to the
single-task desktop context menu, mobile ellipsis, and details header.

### Existing journey and regression surface

The supplied production screenshots and live Planner show ordinary task copy
but omit both assistant actions. Live inspection of the duration popover on
2026-10-03 still exposes **Suggest time**: built-in suggestions are configured;
the missing menu/header actions come from the hard-coded handoff pause. Settings
also removed the existing device-local prefix/suffix form. Code, shared menu
stories, handoff helpers, and Planner/Tasks e2e tests confirm those gates.

### Current pattern evidence

The accepted handoff and details-header research in this document still matches
the exact interaction: one selected task, explicit local export, review in the
receiving client, no automatic submission. ADR 0033 now records the owner's
restoration decision. This restores an existing workflow, so new competitor
research would not change its insertion point. Brand, logo, paired Stone tokens,
Figtree, Base UI primitives, and existing menu/header hierarchy remain suitable.

### Options and rejected alternatives

Flipping the constant retains an unnecessary kill switch and misses the removed
Settings form. A new assistant destination or confirmation modal adds an
unrequested journey. Remove the runtime handoff gate, restore the original
Settings form, and make built-in suggestions depend only on their dedicated
server credential. Retain owner preference, entitlement, offline, validated
context, rate limits, provider route, and failure handling.

### Recommended integration and before/after steps

Ordinary creation and editing retain zero additional steps. Handoff becomes
open the existing menu/details -> choose Copy for assistant or Open in Codex ->
review and submit in the chosen client. Prefix/suffix settings remain optional
and device-local. Ordinary copy excludes them. No task mutation or client grant
is added; MCP protected-cohort access is independent.

### State, responsive, accessibility, and data contract

Use the existing labelled header icons at 375 px, full labels on desktop,
touch ellipsis, keyboard menus, focus return, and reduced-motion busy glyphs.
Preparing context disables only the initiating handoff action; clipboard or
context-load failure stays contextual and never reports success. Empty optional
messages are valid. Read-only exports remain available because they do not
mutate tasks. Offline context that cannot be loaded fails through the existing
manual-copy recovery. Multi-selection keeps both handoffs absent. Cancellation
is menu Escape or unsent client-composer dismissal. No destructive operation,
optimistic task mutation, schema change, or new rollback state is introduced.
Public disclosure explains exported visible task content, including possible
Google-derived text, and user review before external submission; no external
client training or retention setting is claimed to be enforced by Uredan.

### Verification plan

Verify single-task Planner/Tasks menus and details at desktop and 375 px,
keyboard focus and menu Escape, read-only export, multi-selection exclusions,
clipboard content, checklist/attachment preparation failures, prefix/suffix
save/reload and ordinary-copy isolation. Keep shared menu interaction/accessibility
stories. Test that legacy false suggestion flags cannot disable a configured
adapter, missing credentials still fail closed, and bounded provider failures
stay content-free. Run root format, architecture, environment, MCP, recovery,
lint, typecheck, unit tests, relevant builds, Storybook, and focused e2e checks.
Production verification must distinguish merge, exact-SHA release, and live UI.

## 2026-08-15 custom planned-date follow-up

### User outcome and frequency

A user can choose any valid planned date from the desktop context menu or the
mobile task-actions menu, instead of leaving that menu and finding the task
card's separate planning control. This is an occasional extension of the
existing Plan submenu for both one task and a selected group. Success means the
direct Today, Tomorrow, and Backlog choices remain one menu choice away, while
**Choose a date...** opens the same calendar-backed, date-only planning control
used by task cards.

### Existing journey and regression surface

The current custom-date journey is task card planning control -> calendar ->
date. The desktop context-menu and mobile task-actions journeys stop at Plan ->
one of the short listed destinations, so neither can represent an arbitrary
date. The extensions become right-click task -> Plan -> Choose a date... ->
date and task ellipsis -> Plan -> Choose a date... -> date. They add no step to
the standard shortcut flow and add no destination, modal, or new mutation. The
regression surface is Plan submenu pointer, keyboard, and touch navigation;
single- and multi-task placement; menu dismissal and focus return; the existing
task-card date picker; read-only and pending disabling; placement rollback;
narrow calendar collision handling; and reduced motion.

The authenticated product is not available in this worktree without a user
session. Current Planner and Tasks code, the shared TaskDayPicker and Calendar
stories, mock-mode browser journeys, and the accepted Uredan interaction
contract are the available evidence. The existing research above and product
UI guidelines already cover this exact anchored-menu and calendar pattern, so
another external product comparison would not change the insertion point.

### Current pattern evidence

- The task card's TaskDayPicker already combines short destinations with the
  shared shadcn/Base UI Calendar, immediate date-only commit, inline saving and
  error states, Escape dismissal, and focus return.
- The accepted product UI guidelines require the placement control to offer
  any valid calendar date through the shared Calendar instead of a native date
  input.
- The accepted context-menu research and ADR 0029 keep Plan as a nested
  property submenu for both single and multi-selection, reusing the same
  owner-scoped placement mutation.
- Base UI's controlled Popover supports a detached trigger and explicit anchor,
  allowing the menu row to close before the calendar opens without nesting an
  interactive calendar grid inside a menu role.

### Options and rejected alternatives

1. Add more fixed date rows to Plan. Rejected because no bounded shortcut list
   can represent an arbitrary date.
2. Put the Calendar grid directly inside the menu popup. Rejected because a
   grid of buttons is not a menu-item collection and would weaken roving menu
   keyboard semantics.
3. Open task details or a modal date dialog. Rejected because routine planning
   is direct, reversible, and already owned by an anchored picker.
4. Add **Choose a date...** to Plan and open the shared TaskDayPicker as a
   detached anchored popover after the menu closes. Chosen because it preserves
   menu semantics and reuses the existing calendar, validation, mutation, and
   recovery behavior.

### Recommended integration and before/after steps

Keep every current Plan choice in place, then add a separator and **Choose a
date...**. Pointer click, touch, or keyboard activation closes the invoking menu
and opens the calendar beside that row. Selecting a day commits immediately
through the existing Plan callback, closes the calendar, keeps the user in the
current view, and announces the changed destination through the existing
placement status. Escape closes the calendar and restores focus to the task
card or mobile ellipsis that opened the menu.

The ordinary Today/Tomorrow/Backlog flow remains right-click -> Plan -> choice.
The previously unavailable custom flow becomes right-click -> Plan -> Choose a
date... -> date. On mobile, the custom flow is ellipsis -> Plan -> Choose a
date... -> date. The task-card flow remains card planning control -> date.

### State, responsive, accessibility, and data contract

- Desktop pointer, keyboard, and focus use the existing Context Menu and
  TaskDayPicker contracts. The popover focuses its calendar, stays
  viewport-bounded, and returns focus to the invoking task projection.
- Mobile and coarse-pointer behavior uses the visible ellipsis instead of
  adding long-press. Its Plan submenu exposes the same detached calendar and
  keeps the existing 44 px touch targets.
- Read-only or pending placement disables Plan and therefore the custom-date
  entry. Loading and empty task states have no trigger. Reduced motion keeps
  the shared popup transition disabled.
- The picker keeps an in-flight selection open, shows its existing inline
  saving/error state, closes only after success, and uses the existing
  optimistic/server-authoritative rollback path. No destructive action is
  added.
- Dates remain local date-only `YYYY-MM-DD` values. Single and batch actions
  reuse the current owner-scoped placement callback; there is no schema,
  capability, browser-route, MCP, ownership, or entitlement change.

### Verification plan

- Add shared Storybook interaction coverage for the desktop context menu and
  mobile task-actions menu that opens Plan, activates **Choose a date...**,
  selects a calendar day, and observes the exact date-only callback; retain
  disabled/read-only coverage.
- Add Planner browser coverage for the keyboard context-menu path, arbitrary
  date selection, existing status announcement, source removal, Escape focus
  return, and unchanged direct Plan choices.
- Re-run focused shared UI tests, Planner context-menu and task-card planning
  journeys, the 375 px mobile planning path, formatting, architecture, MCP,
  lint, typecheck, Storybook accessibility/interactions, and the app build.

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
  border/ring, exposes `data-selected`, and never relies on color alone. Inline
  property controls remain disabled while the card is part of a
  multi-selection. ADR 0029 later accepts dragging the selected set as one
  ordered Planner payload; exact Timeline scheduling remains single-task-only.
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

## 2026-08-07 icon and adaptive shortcut-hint follow-up

### Outcome and insertion point

Context menus must remain quickly scannable while showing shortcuts in the
notation users expect from their current platform. This is a frequent,
in-place refinement of the existing task menu and does not add a destination,
modal, recurring step, mutation, or data contract. The insertion point is the
shared `@uredan/ui` context-menu item and shortcut primitive so Planner, Tasks,
Storybook, and future menus cannot drift.

### Current-pattern and standards evidence

- The existing Planner and Tasks menus already use Lucide icons for every
  action except **Open details**, while the shared primitive permits an
  icon-less actionable row. Making the icon a required item prop preserves the
  established composition and makes the rule reviewable by TypeScript.
- Existing shortcut copy renders `Command/Ctrl` together. Apple platforms use
  Command for the same commands for which Windows and other platforms use
  Ctrl, so the visual hint should choose one platform-native modifier while
  command handling and `aria-keyshortcuts` continue to support both.
- Media Queries Level 4 defines pointer and hover capabilities but explicitly
  does not use them to report keyboard or other non-pointing inputs. Keyboard
  Map exposes localized key labels, not reliable physical-keyboard attachment.
  There is therefore no cross-browser attached-keyboard detector. The least
  surprising policy is to hide hints only for a clearly touch-only mobile
  profile, keep them for desktop and unknown profiles, and reveal them after a
  real keyboard event.

### Options and decision

1. Keep platform and visibility checks in each menu. Rejected because copy and
   behavior will drift across Planner, Tasks, and future menus.
2. Hide shortcuts whenever the primary pointer is coarse. Rejected because a
   convertible or tablet may still have an attached keyboard and pointer media
   queries cannot answer that question.
3. Centralize platform notation and conservative hint visibility in one shared
   primitive, and require a leading icon in the shared context-menu item.
   Chosen because it changes no command semantics and makes both rules the
   default for every caller.

### State and input contract

- Desktop/keyboard: render Command on Apple platforms; render Ctrl on Windows,
  Linux, ChromeOS, and unknown platforms. Plain keys and Shift remain visible.
- Touch/mobile: suppress the visual hint only when the browser identifies a
  mobile device with coarse primary pointer and no hover. A reported Keyboard
  API or observed keydown restores the hint. Mobile keeps the existing visible
  task actions and does not gain a long-press menu.
- Accessibility: shortcut hints are decorative because the invoking task/menu
  already owns the accessible label and `aria-keyshortcuts`. Icon wrappers are
  decorative; the item text remains the accessible name.
- Focus/keyboard: Base UI roving focus, Escape, activation, and focus return are
  unchanged. The component does not intercept keys.
- Loading/empty/error/read-only: detection has a stable Ctrl-visible server and
  unknown-platform fallback, performs no request, and cannot block or disable
  an action. Read-only mutation disabling is unchanged.
- Reduced motion/destructive/rollback: no new animation, destructive action,
  mutation, optimistic state, or rollback path is introduced.
- Responsive/data/MCP: layout may contract when a hint is hidden, but action
  order and labels stay fixed. This presentation-only change requires no MCP
  capability update.

### Whole-journey verification

- Unit-test Apple, Windows, unknown, touch-only mobile, Keyboard API, and
  observed-keyboard resolution in the shared primitive.
- Storybook-test the public shortcut component and icon-required context-menu
  composition; unit-test hidden hints without removing menu labels.
- Re-run Planner and Tasks right-click journeys to verify every actionable row
  has an icon, Chromium displays Ctrl only, menu activation still works, and
  accessible shortcuts retain both platform variants.
- Re-run narrow touch journeys to confirm no desktop context menu or shortcut
  hint is introduced.
- Run formatting, architecture, MCP, lint, typecheck, relevant tests,
  Storybook, and the app build.

## 2026-08-08 bulk property submenu follow-up

### User outcome and frequency

A desktop user with two or more selected tasks can assign their shared List,
add an existing label, set priority, plan them, or set a due date without
leaving the context menu. This is an occasional batch-planning extension at
the existing selected-task menu; it adds no destination, persistent toolbar,
modal, or step to ordinary single-task work.

### Existing journey and current-pattern evidence

The accepted menu already preserves a selected group and offers completion,
copy, grouping, and planning. Tasks also exposes visible batch List and label
controls after explicit **Select**. Planner and Tasks already own the
corresponding single-task List, label, priority, planned-date, and due-date
mutations. The current Base UI Context Menu nested-menu documentation was
revalidated on 2026-08-08; `SubmenuRoot` and `SubmenuTrigger` preserve the same
menu keyboard model and pointer anchoring. This is the exact accepted
context-menu pattern, so another competitor comparison would not change the
insertion point.

### Options and decision

1. Add every List, label, priority, and date choice to the root menu. Rejected
   because personal catalogs would make the frequent action list difficult to
   scan.
2. Open task details or a batch modal. Rejected because these properties are
   direct, reversible, and already use anchored controls.
3. Add one nested submenu per property. Chosen because the root stays compact,
   choices remain named, and browser mutations reuse existing authority.

The multi-selection flow becomes **right-click selected task -> property ->
choice**. This adds one submenu step compared with the existing expanded Plan
rows, while bringing every requested property into the same predictable
surface. Single-task menus and visible Tasks batch controls remain unchanged.

### State, responsive, accessibility, and data contract

- **Keyboard and focus:** Right Arrow or Enter opens the highlighted submenu;
  Left Arrow or Escape returns to the parent. Every trigger and choice starts
  with a Lucide icon and visible text.
- **Pointer and responsive:** nested menus remain desktop fine-pointer behavior.
  Mobile keeps task ellipsis and ordinary property pickers.
- **Catalog states:** List includes **No list**; priority includes **No
  priority**; planning and due date include their explicit clear choice. An
  empty label catalog leaves the Label submenu disabled.
- **Loading, disabled, read-only, and rollback:** catalog loading and any
  in-flight batch mutation disable the affected choices. Existing optimistic
  rollback, conflict refresh, and inline status messages remain authoritative.
- **Data and MCP:** no capability schema changes. List assignment and each
  task property update reuse current owner-scoped application/browser paths;
  no owner ID or task content is introduced into client-controlled authority.
- **Destructive and reduced motion:** no destructive action or new animation is
  added. Clear values are reversible property updates.

### Whole-journey verification

- Storybook-test nested Context Menu pointer and keyboard navigation, disabled
  triggers, icons, focus return, and reduced motion.
- Planner and Tasks desktop Playwright coverage selects multiple tasks and
  assigns List, label, priority, planned date, and due date through submenus,
  then confirms ordinary single-task details and copy behavior still work.
- Re-run the 375 px task-card journey to prove no context menu or batch submenu
  is introduced on touch layouts.
- Run format, architecture, MCP, lint, typecheck, focused unit/component tests,
  Storybook accessibility/interactions, the app build, and affected E2E.

## 2026-08-09 selection lifecycle, Braindump parity, and icon-label follow-up

### User outcome and frequency

A user can complete selected work without leaving an invisible prior selection,
use modifier multi-selection on the desktop Braindump inside Tasks exactly as
they can in Planner, and understand every icon-only action by hovering it. Task
completion and icon scanning happen throughout the day; modifier selection is
an occasional desktop shortcut. Success means a confirmed completion clears
the active selection, a failed completion preserves recoverable context,
Braindump rows participate in the Tasks selection scope, and icon-only controls
pair their accessible name with a matching hover label.

This is a narrow correction of the accepted selection and task-card patterns.
It adds no destination, persistent toolbar, modal, command, data mutation,
schema, or capability. The current Planner, Tasks, desktop Braindump, shared
button and picker primitives, mock Playwright journeys, and existing accepted
research above were revalidated on 2026-08-09. The exact pattern is already
covered, so another external product comparison would not change the decision.

### Existing journey and regression surface

Single-task completion currently updates the task but leaves its canonical ID
inside `selectedTaskIds`. If the completed row leaves the active group, the
selection becomes invisible; the next modifier click adds a new task to that
stale set. Batch completion already clears selection after its operation.

Tasks renders the same `TaskCard` in its desktop Braindump, but that projection
discards the activation event, omits the selection marker, and is absent from
the visible-selection task lookup. Modifier clicks therefore open details
instead of selecting, and batch actions cannot resolve the Braindump task.
Shared icon controls generally have complete accessible names, while many do
not expose those names to pointer hover. Adjacent regressions are completion
rollback, completed-group reopening, selection counts and anchors, Tasks batch
List/label actions, ordinary task-detail opening, card property controls,
disabled icon actions, 375 px touch behavior, focus return, and reduced motion.

### Options and rejected alternatives

1. Prune only task IDs that leave the current view. Rejected because completed
   rows can remain visibly selected in expanded completion groups.
2. Clear selection before sending completion. Rejected because a failed save
   would discard the user's action context before rollback completes.
3. Clear selection after confirmed single or batch completion and retain it on
   failure. Chosen because success ends the scoped action while failure remains
   recoverable.
4. Add a second Braindump-only selection state. Rejected because canonical task
   projections would drift and batch actions could disagree.
5. Put the Tasks Braindump rows into the existing selection scope and reuse the
   same activation, ordering, selected-state, and batch-resolution helpers.
   Chosen because Planner and Tasks retain one selection mental model.
6. Wrap every icon control in a new portalled tooltip. Rejected because the app
   already owns complete accessible labels, and adding many overlay roots would
   alter focus and dismissal surfaces for no workflow benefit. Use the existing
   label as the native hover title at shared button/trigger boundaries, with
   explicit titles for non-shared raw controls.

### Recommended integration and before/after steps

- Completion remains **activate Complete -> task completes**. Step delta: zero.
  Confirmed completion also clears selection; failure retains selection and the
  existing error or rollback path.
- Tasks Braindump becomes **modifier-click task -> task selected**, matching
  Planner. Ordinary click still clears selection and opens details in one step.
- Hovering an icon-only control now exposes the same concise action already
  announced to assistive technology. Keyboard and touch paths gain no step.

### State, responsive, accessibility, and data contract

- **Desktop/pointer:** Command/Ctrl and Shift selection use the complete visible
  Tasks shell, including the Braindump rail. Canonical duplicate projections
  select together and count once. Hover titles do not affect geometry.
- **Mobile/touch:** modifier selection remains absent. Existing visible labels,
  44 px targets, ellipsis actions, and bottom navigation do not change; native
  hover titles are supplemental only.
- **Keyboard/focus:** Escape and ordinary task activation clear selection as
  before. Icon controls retain their existing accessible names and focus order;
  title text is not the accessible-name authority.
- **Loading/empty/disabled/read-only:** no task trigger exists while empty or
  loading. Disabled icon actions keep a hover explanation. Read-only selection
  and mutation suppression remain unchanged.
- **Error/rollback:** only confirmed completion clears selection. Failed
  completion preserves the selected state while the existing optimistic or
  server-authoritative rollback restores the task.
- **Reduced motion/destructive:** no motion or destructive behavior changes.
- **Data/MCP:** selection and hover labels are presentation-only. Completion,
  List, label, priority, planning, and due mutations reuse their existing
  owner-scoped browser/application capabilities and MCP contracts.

### Whole-journey verification

- Browser-test Planner and Tasks single-task completion followed by a new
  modifier selection, proving the count starts at one and failed completion
  does not clear early.
- Browser-test modifier and range selection across the Tasks desktop
  Braindump, selected styling, visible-order resolution, ordinary-click detail
  opening, Escape, and existing batch actions.
- Unit/Storybook-test that shared icon buttons derive hover titles from string
  accessible names; browser-check representative Planner, Tasks, task-card,
  details, disabled, and raw timeline icon controls.
- Re-run 375 px task journeys, selection/context menus, completion rollback,
  details/focus, accessibility, format, architecture, MCP, lint, typecheck,
  unit, Storybook, app build, and focused Playwright coverage.

## 2026-08-10 filtered selection, inline List, and stable-order follow-up

### User outcome, frequency, and insertion point

A user organizing a filtered Tasks result can select the whole result set even
when pagination has not rendered every row, assign a List from an existing
desktop Braindump card, and trust that unaffected cards will not jump when a
task is created, updated, removed, or reconciled after loading. Filtered batch
selection is occasional; Braindump triage and stable scanning happen throughout
the day. The insertion points are the active selection toolbar and the existing
TaskCard property row. Standard creation, details, filtering, and pagination
gain no recurring step.

The 1280 px mock Tasks selection journey was run on 2026-08-10 before this
follow-up and passed. Code tracing also confirmed that the server query already
uses deterministic view-specific order plus an ID tie-breaker. The defect is in
client reconciliation: an acknowledged existing record can be removed and
appended, and a replica snapshot can replace the visible ordered array during a
background request.

### Current-pattern evidence and options

The accepted Todoist and Linear evidence above was revalidated for this exact
selection pattern. Todoist keeps batch selection scoped to the current filtered
list; Linear separates visible-row modifier selection from an explicit select-
all command. Uredan already has cursor-safe query pagination, bounded cursor
reads, a compact TaskCard List slot, and an explicit selection mode, so another
product comparison would not change the integration point.

1. Select only rendered rows and relabel the action. Rejected because it does
   not satisfy selecting every filtered task and makes selection depend on how
   often **Load more** was used.
2. Send only filters to each batch mutation. Rejected because existing browser
   and MCP mutations deliberately use exact task IDs and versions; silently
   changing that authority would broaden capability contracts.
3. Resolve every cursor page for the exact current query, keep the rows mounted,
   then select the returned IDs in query order. Chosen because it reuses the
   read capability, exact-version mutation contracts, and bounded batch limit.
4. Add a Braindump-only List button or open details. Rejected because TaskCard
   already owns a reusable List slot and details adds an unnecessary step.
5. Re-sort the complete client collection after every mutation. Rejected
   because partial task payloads cannot reproduce every server timestamp sort
   and would still make loading state visible as movement.
6. Merge acknowledged records in place, reconcile replica snapshots against
   the current query order, prepend only genuinely new matching records, and
   remove only missing records. Chosen because surviving IDs remain stable
   while server replacements remain the canonical query order.

### Step delta and state contract

- **Filtered selection:** **Select -> Select all filtered tasks** adds one
  explicit action. The current selection remains visible while pages resolve;
  the button reads **Selecting...** and disables duplicate requests. Success
  selects the full exact result and announces its count. A request error keeps
  the prior selection, restores the command, and reports that no additional
  tasks were selected. An empty result has no selection entry point. Results
  above 10,000 are rejected before mutation.
- **Keyboard and focus:** the command is a normal focusable toolbar button.
  Command/Ctrl+A continues selecting currently rendered rows only after
  selection is active, preserving the accepted browser/text-editing boundary.
  Focus stays on the command after success or error; Escape and Cancel clear
  selection. Batch actions use resolved query order rather than DOM presence.
- **Pointer, touch, and responsive:** desktop Braindump reveals an unset List
  control on card hover or focus. The existing labelled Select control and
  44 px effective touch targets remain available on coarse pointers; no hover-
  only mobile dependency or new long-press behavior is introduced.
- **Loading, disabled, read-only, and offline:** selection resolution does not
  replace content with a spinner. The command and property mutation disable
  while their operation is pending. Read-only views do not enter selection or
  mutate List membership. Mock mode selects its complete local filtered result;
  live selection needs the existing query endpoint. Offline task property
  changes keep the durable replica path.
- **Error, rollback, and destructive behavior:** failed selection adds no IDs;
  failed List assignment uses the existing conflict reconciliation and leaves
  the task in its prior position. Selection and List assignment are reversible;
  no destructive action is added. Removing a task closes its gap without
  changing the order of survivors.
- **Accessibility and reduced motion:** the List trigger names the task and
  current List, and the select-all button and live status announce progress and
  result counts. Hover is supplemental to focus. No animation is added, so
  reduced-motion behavior is unchanged.
- **Data, security, and MCP:** select-all is presentation orchestration over the
  existing owner-scoped Tasks query. List assignment reuses the existing
  provider-neutral application capability and MCP contract. No owner ID, task
  schema, mutation input, or capability registry entry changes.

### Whole-journey verification plan

- Unit-test cursor aggregation, duplicate-page rejection, the 10,000-task
  ceiling, metadata-preserving in-place replacement, new-record insertion, and
  survivor ordering after removal.
- Browser-test selection with a filtered result count larger than the first
  page, pending and failure preservation, exact count, batch action follow-up,
  Cancel/Escape, and the unchanged visible-row Command/Ctrl+A behavior.
- Browser-test a desktop Braindump card with no List at rest, hover/focus
  reveal, List assignment, persistent row position after acknowledgement, and
  details opening. Re-run the 375 px Tasks journey for reachable List access.
- Re-run task creation/removal and loaded-window refresh journeys to assert the
  relative order of surviving IDs throughout loading and rollback.
- Run format, architecture, MCP, lint, typecheck, focused unit/component tests,
  Storybook accessibility/interactions, app build, and affected Playwright
  projects.

## 2026-08-13 Markdown notes and label-scope parity follow-up

### User outcome, journey, and accepted evidence

Copying a task as Markdown should retain the notes that explain the work, and
every task context menu should expose the same applicable label vocabulary as
the inline and details pickers. These are frequent in-place actions on the
existing task menu. The standard path remains **right-click -> Copy as
Markdown** or **right-click -> Properties -> Label**, with a step delta of
zero. The existing Uredan context-menu and List-scoped-label research already
establishes clipboard-only export plus Global/current-List grouping, so another
external workflow comparison would not change either insertion point.

The regression surface is multi-task visible order, completed checklist state,
plain-text copy, multiline notes, clipboard failure, no-List and mixed-List
selection, keyboard submenu navigation, offline List-label disabling, and
read-only copy access.

### Options and decision

1. Keep title-only Markdown and rely on opening details for context. Rejected
   because copied work loses the exact information the export is meant to carry.
2. Flatten notes into the checklist title. Rejected because it destroys line
   breaks and can make the title misleading.
3. Emit each title as the existing checklist row and indent its trimmed notes
   as Markdown continuation content. Selected because it preserves notes,
   links, and nested Markdown while keeping task order and checkbox state.
4. Keep every Planner context-menu label ungrouped. Rejected because a no-List
   task then sees another List's vocabulary and scope becomes ambiguous.
5. Group active Global labels first and only the shared current List's active
   labels second, matching Tasks. Selected because it applies the accepted
   scope rule consistently without another command or surface.

### State, responsive, accessibility, and data contract

- Empty or whitespace-only notes add no blank continuation block. Multiline
  notes normalize line endings and remain underneath their task. Plain-text
  copy remains one title per line.
- Copy is available in read-only mode and mutates no task. Clipboard failure
  retains the existing polite failure announcement and selection.
- A single no-List task and a no-List or mixed-List selection show Global labels
  only. A single listed task or same-List selection groups that List's labels
  after Global labels. Empty groups are omitted.
- Cached List choices stay visible but disabled offline; Global choices retain
  their existing behavior. Loading disables the unstable label submenu.
- Desktop pointer and keyboard menu traversal, focus return, reduced motion,
  and mobile's existing visible controls do not change.
- Notes formatting and grouping are presentation-only. Existing owner-scoped
  label mutations, task schemas, browser capabilities, and MCP tools remain
  authoritative.

### Verification plan

- Unit-test Markdown output for notes, multiline notes, nested Markdown,
  whitespace-only notes, multiple tasks, and unchanged plain text.
- Browser-test single and multi-task clipboard output including notes.
- Browser-test Global-only no-List menus and Global/current-List grouping for a
  listed task and same-List selection; retain mixed-List and offline coverage.
- Re-run context-menu keyboard, read-only, mobile, formatting, architecture,
  MCP, lint, typecheck, focused tests, Storybook, and the app build.

## 2026-08-14 shared task interaction composition follow-up

### User outcome and frequency

Planner and Tasks should present the same task action, property, details-dialog,
selection, suggestion, and conflict behavior wherever the underlying capability
is the same. These interactions occur throughout daily planning. Success means
the two surfaces share one UI composition and one behavioral helper for each
common outcome while retaining Planner-only drag/timeline behavior and
Tasks-only filtering, saved-view, and catalog-management behavior.

### Existing journey and regression surface

The standard desktop path remains **right-click task -> action or property ->
choice** and the ordinary path remains **open task -> edit in details -> close
back to the originating task**. The step-count delta is zero. The affected
regression surface is single and multi-selection, duplicate, completion, copy,
List, Label, Priority, Status, Plan, Due date, dialog focus/history, AI
suggestions, conflict refresh, read-only/offline disabling, optimistic rollback,
and the existing mobile visible-control path.

### Current pattern evidence

The accepted research above already requires Planner and Tasks to expose the
same applicable Global/current-List label vocabulary, mixed assignment state,
nested property order, and owner-scoped mutations. The current Tasks menu has
the accepted reversible checkbox behavior while Planner still exposes add-only
items. The shared Base UI context-menu, task-details dialog, and picker patterns
were revalidated in code, stories, and the focused Planner/Tasks browser tests
on 2026-08-14. This is an implementation-alignment pass over an accepted exact
pattern, so additional competitor research would not change the decision.

### Options and rejected alternatives

1. Keep copying the complete menu and dialog into each client. Rejected because
   command order, accessibility labels, disabled rules, and focus behavior can
   drift independently.
2. Build one universal task-card component with Planner/Tasks mode flags.
   Rejected because drag geometry, query rows, Trash actions, and inline
   controls have genuinely different owners.
3. Share small cohesive compositions for core actions and individual property
   submenus, with children for the label catalog rows, plus focused hooks and
   request helpers for selection, history, suggestions, notifications, and
   conflict reconciliation. Selected because each abstraction has one outcome
   and the surface adapters retain their distinct persistence concerns.

### Recommended integration and before/after steps

Both desktop context menus use the same core action composition and the same
List, Label, Priority, Plan, and Due date submenu components. Both single-task
menus retain Open details and Duplicate; multi-selection retains Group as
checklist. Planner adopts the Tasks checkbox/mixed-state Label behavior, using
the existing reversible label mutation. Both details surfaces use one responsive
dialog shell and one focus/history helper. No new destination, modal, toolbar,
confirmation, or standard-flow step is added.

### State, responsive, accessibility, and data contract

- Desktop fine-pointer and keyboard users retain Base UI submenu traversal,
  visible names/icons, shortcuts, Escape, and focus return. Mobile and touch
  keep visible card/details controls without a long-press dependency.
- Loading, empty catalog, read-only, offline, and in-flight states disable the
  same property triggers without hiding their meaning. Label rows expose
  `none`, `mixed`, and `all` assignment through menuitem-checkbox semantics.
- Duplicate keeps task content, List, labels, deadline, and incomplete
  checklist titles while clearing lifecycle, fixed timeline, recurrence, and
  reminder state. Partial metadata failure remains non-destructive and visible.
- The shared advanced-properties editor always calls an injected label adapter,
  including in mock/local mode, so the task and its surface-level label catalog
  cannot diverge after creating or applying a label.
- Mutations continue through existing owner-scoped browser/application paths;
  optimistic failure restores the prior projection and conflicts refresh the
  authoritative task. No schema, owner input, route, capability, MCP, billing,
  or entitlement contract changes.
- No new animation is introduced; shared Base UI reduced-motion behavior and
  viewport-bounded menu/dialog behavior remain authoritative.

### Verification plan

- Storybook-test the shared single/multi-task actions, property submenu order,
  mixed Labels, disabled state, keyboard traversal, responsive details dialog,
  focus return, and reduced motion.
- Unit-test shared suggestion, duplication, selection, and conflict helpers,
  including partial metadata failure and authoritative conflict refresh.
- Browser-test Planner and Tasks single-task Duplicate and reversible Label
  choices, multi-selection property actions, details history/focus, read-only
  suppression, and the unchanged 375 px visible-control journey.
- Run format, architecture, MCP, lint, typecheck, app/UI tests, Storybook
  accessibility/interactions/build, the app build, and focused Planner/Tasks
  Playwright coverage.

## 2026-08-14 Open in Codex follow-up

### User outcome and frequency

A desktop user can hand one task to the local Codex app directly from the
task's existing context menu. This is an occasional, explicit continuation of
task work: success means Codex opens a new local chat with the task title and
notes prefilled for review, without submitting the prompt or changing the task.

The insertion point remains the shared single-task context menu used by Planner
and Tasks. The standard flow remains **right-click task -> Open in Codex ->
review and send in Codex**. Ordinary task opening, completion, copying, and
property changes gain no step.

### Existing journey and current-pattern evidence

The accepted menu already groups non-destructive task actions before the
Properties separator and excludes single-task actions from a multi-selection.
Its shared Base UI composition owns desktop fine-pointer anchoring, keyboard
navigation, focus return, reduced motion, and consistent Planner/Tasks
behavior. This is a narrow extension of that exact accepted pattern, so another
competitor comparison would not change the insertion point.

[Official OpenAI deep-link documentation](https://learn.chatgpt.com/docs/reference/commands#deep-links)
was reviewed on 2026-08-14. It documents `codex://new` with encoded `prompt`,
`path`, and `originUrl` query values; `path` must be an absolute local
directory, while `originUrl` matches an existing local workspace by Git remote.
The prompt is placed in the composer and is not sent automatically.

### Options and rejected alternatives

1. Add a permanent Codex control to every task card. Rejected because this is
   an occasional external handoff and would compete with daily task controls.
2. Ask for or hard-code an absolute repository path. Rejected because the
   hosted Uredan browser cannot discover a user's local checkout, and exposing
   one machine's path would be brittle and privacy-sensitive.
3. Add a repository-path setting or task field. Rejected because the requested
   simple handoff does not justify a new configuration journey or data model.
4. Add **Open in Codex** to the existing single-task context menu and use the
   canonical Uredan Git remote through `originUrl`. Selected because it is
   portable across local checkout paths, explicit, and zero-state on Uredan's
   server.

### Recommended integration and before/after steps

The shared single-task menu shows **Open in Codex** with a Lucide external-app
icon after Duplicate task and before completion/copy actions. It is an ordinary
menu item backed by a `codex://new` link. The encoded prompt contains a short
handoff instruction, the current task title, and trimmed notes when present.
The link also includes the canonical `https://github.com/uredan-app/uredan.git`
remote as `originUrl`, allowing Codex to match an already-open local checkout
without Uredan knowing its absolute path.

The item is absent for multi-selection because the request is task-scoped and
the menu already has copy/group actions for a selected set. Codex remains the
place where the user reviews and submits the prompt; Uredan neither sends it
nor claims that work started.

### State, responsive, accessibility, privacy, and data contract

- Desktop pointer and keyboard users reach the item through the existing Base
  UI menu. Its visible name remains the accessible name; Escape and dismissal
  retain the menu's existing focus-return behavior.
- Mobile and touch retain visible card/details controls and gain no long-press
  context menu or duplicate Codex entry point. The custom URL has no layout or
  reduced-motion effect.
- Loading, empty, offline, read-only, and mutation-pending task states do not
  disable the item because it performs no Uredan request or mutation. No task
  means no menu trigger. There is no rollback or destructive state.
- The explicit activation places title and notes in a local Codex composer.
  Nothing is submitted automatically. Uredan logs no prompt or deep link and
  stores no local path, thread ID, token, or Codex state.
- This is a presentation-only external handoff. It adds no schema, owner input,
  entitlement rule, route, application capability, or MCP tool. ADR 0033
  records the bounded provider-specific product exception.

### Verification plan

- Unit-test exact prompt composition, whitespace handling, query encoding, and
  canonical `originUrl` output without launching an external application.
- Storybook-test that the shared single-task menu exposes an icon-labelled
  `codex://new` item and the multi-task/read-only menu omits it.
- Browser-test Planner and Tasks desktop menus for the encoded link and confirm
  multi-selection exclusion, ordinary details entry, copy, and property actions
  remain unchanged. Retain existing 375 px coverage proving no context menu is
  introduced on touch layouts.
- Run format, architecture, MCP, lint, typecheck, focused app/UI tests,
  Storybook interaction/accessibility coverage, the app build, and focused
  Planner/Tasks Playwright coverage.

## 2026-08-14 task-details Markdown handoff amendment

### User outcome and frequency

A user already reviewing one task can continue it in Codex without closing
details and finding the task's desktop context menu. The handoff remains an
occasional explicit action. Success means the task-details header opens a new
local Codex composer containing the Uredan task ID and the exact task Markdown
that **Copy as Markdown** would produce, including notes and checklist state.

### Existing journey and regression surface

The current task-details header contains **Task details** plus Close on desktop
or Back on mobile. Reaching the accepted Codex handoff from details therefore
requires closing the dialog, finding the originating card, right-clicking, and
choosing **Open in Codex**. The amended path is **open details -> Open in Codex
-> review and send in Codex**, removing the close, refind, and context-menu
steps. Ordinary details editing, Close/Back, context-menu handoff, Markdown
copy, and every task mutation keep their current step count.

The regression surface is header wrapping at 375 px and 200% zoom, Close/Back
order and focus, checklist loading and failure, read-only/offline inspection,
completed checklist state, Markdown notes and line endings, custom-protocol
navigation, modal history, desktop context-menu parity, and accidental prompt
submission. The mock product was inspected at 1280 x 800 and 375 x 812 before
implementation. The centered desktop and full-screen mobile dialogs rendered
without horizontal overflow; the header exposed only its title and Close/Back.

### Current pattern evidence

The accepted context-menu handoff above and the task-details dialog in ADR 0018
already establish the external action, Markdown export, modal focus, and
responsive header patterns. Official OpenAI documentation was revalidated on
2026-08-14: `codex://new` accepts encoded `prompt` and `originUrl` values,
places the prompt in a new local composer, and does not send it automatically.
This amendment reuses those exact patterns, so another competitor comparison
would not change the insertion point.

### Options and rejected alternatives

1. Keep the context-menu action only. Rejected because it makes a user leave the
   focused task and refind its card before continuing the same work.
2. Add **Open in Codex** to every task card. Rejected because the occasional
   external handoff would compete with daily task controls.
3. Put the action in a new task-details overflow menu. Rejected because the
   explicit handoff would become less discoverable and adds an unnecessary
   menu step.
4. Add the action to the existing details-header action group, immediately
   before Close/Back. Selected because it preserves context, adds no surface,
   and remains available on desktop and mobile without a long-press gesture.

### Recommended integration and before/after steps

The header groups a quiet **Open in Codex** action before Close/Back. It shows
the visible text where space permits and uses the same labelled external-link
icon as a compact 44 px control at narrow widths. Activation prepares the task
through the shared Markdown export loader, so projected checklist items are
loaded before the deep link is built. The prompt contains a short handoff
instruction, `Uredan task ID: <id>`, and the serializer's complete Markdown
task block. The existing desktop single-task context menu uses the same
preparation path; multi-selection retains Markdown copy without gaining Codex.

### State, responsive, accessibility, and data contract

- Desktop and mobile keep the same header hierarchy and safe-area behavior.
  At 375 px and 200% zoom, the compact icon form prevents horizontal overflow.
- Keyboard order is Open in Codex then Close/Back. The action exposes the full
  accessible name and hover explanation, retains focus while preparing, and
  reports `aria-busy` without making the dialog itself busy.
- Loading applies only when checklist content must be resolved. An empty or
  already loaded checklist opens without an extra UI state. Failure opens no
  partial prompt, keeps details open, and shows one inline retryable error.
- Read-only remains available because the handoff mutates no Uredan data.
  Offline tasks without unresolved checklist content still work; unavailable
  checklist context fails truthfully instead of silently omitting items.
- Close/Back, browser history, focus return, reduced motion, destructive task
  behavior, task rollback, and every server-authoritative mutation are
  unchanged.
- The explicit action transfers task ID, title, notes, completion, and checklist
  text only to the local Codex composer. Uredan stores or logs no prompt, local
  path, Codex thread, token, owner ID, attachment content, or calendar URL.
  This remains a presentation exemption with no schema, route, capability, MCP,
  ownership, entitlement, billing, or audit change.

### Verification plan

- Unit-test one shared task Markdown source for notes, completed state, loaded
  and projected checklists, task ID, line-ending normalization, and encoded
  `originUrl` output.
- Static/Storybook-test task-details header action order, compact mobile label,
  pending/error/read-only states, focus semantics, and unchanged Close/Back.
- Browser-test Planner and Tasks details at 1280 px and 375 px for the header
  action, no overflow, complete decoded prompt, and focus/history regression;
  retain context-menu and multi-selection coverage.
- Run format, architecture, MCP, lint, typecheck, focused app/UI tests,
  Storybook interaction/accessibility coverage, app build, and affected
  Planner/Tasks Playwright tests.

## 2026-08-15 mobile task-actions parity amendment

### User outcome and frequency

A mobile user can open the visible task-card ellipsis and reach the same
applicable single-task actions as the desktop context menu. This is a frequent
planning entry point and an occasional details, duplicate, completion, copy,
Codex, List, Label, Priority, Status, or Due date entry point. Success means a
375 px user no longer has to open task details to find actions already grouped
on desktop, while ordinary card taps and completion controls keep their current
meaning.

### Existing journey and regression surface

Before this amendment, the mobile ellipsis opened only the planned-date picker:
**ellipsis -> destination**. Desktop right-click opened the complete
single-task menu, while mobile users reached other properties through visible
card controls or task details. After this amendment, the path is **ellipsis ->
action** and planned-date movement becomes **ellipsis -> Plan -> destination**.
The requested parity therefore adds one tap to the existing mobile placement
shortcut; the explicit product direction accepts that recurring step in order
to make the ellipsis one predictable task-actions entry point.
The desktop menu's bounded relative and Backlog destinations remain in Plan;
an arbitrary calendar date remains available through Open details -> Plan for,
the same complete labelled field used on desktop.

The regression surface is Planner, Braindump, and Tasks task cards at 375 px;
the existing desktop fine-pointer menu; normal card tap-to-details; completion;
nested property catalogs; read-only and offline disabling; optimistic rollback;
checklist Markdown loading; focus return; touch target size; viewport collision
handling; long titles; reduced motion; and horizontal overflow. Trash rows,
multi-selection, Timeline blocks, and future-repeat projections keep their
existing action contracts.

### Current pattern evidence

The shared desktop single-task menu already defines action order, icons,
property submenus, mutation disabling, and Planner/Tasks parity. The visible
mobile ellipsis already occupies the final task-card action slot with a 44 px
effective target. The current Base UI Menu primitive already supplies anchored
button activation, keyboard roving focus, nested submenus, Escape dismissal,
collision handling, and focus return. This is a narrow extension of those exact
accepted Uredan patterns, so another competitor comparison would not change the
entry point or information hierarchy.

### Options and rejected alternatives

1. Keep the ellipsis placement-only and require task details for other actions.
   Rejected because it leaves the requested desktop/mobile capability gap.
2. Add a second permanent task-card action beside the placement ellipsis.
   Rejected because it duplicates overflow ownership and crowds every mobile
   card.
3. Enable long-press context menus on touch. Rejected because the gesture is
   hidden, conflicts with scrolling and held-touch movement, and would not be
   the requested visible ellipsis path.
4. Replace the placement-only popover with one anchored Base UI menu that
   mirrors the desktop single-task action composition. Selected because it
   reuses the existing control and vocabulary without adding a destination,
   modal, or task capability.

### Recommended integration and before/after steps

The ellipsis opens a shared mobile dropdown labelled **Actions for _task_**.
Its root order matches the desktop single-task menu: Open details, Duplicate
task, Open in Codex, Mark complete/Reopen, copy actions, then the Properties
group containing List, Label, Priority, applicable Status, Plan, and Due date.
Property choices use nested submenus backed by the same options and callbacks
as desktop. Mobile remains single-task only; it gains neither modifier
multi-selection nor Group as checklist through this control.

The button remains visible only below 768 px and replaces the old planning
popover in the same final card slot. Desktop keeps right-click, focused-card
shortcuts, and its existing menu unchanged. No long-press behavior is enabled.

### State, responsive, accessibility, and data contract

- The ellipsis keeps a complete accessible name and at least a 44 x 44 px touch
  target. The menu and nested submenus are viewport-bounded, vertically
  scrollable when needed, and use 44 px mobile rows. Long names truncate without
  hiding their accessible text.
- Touch activates the menu by ordinary tap. Keyboard Enter/Space opens it,
  arrows traverse it, Right/Left enter and leave submenus, and Escape returns
  focus to the exact ellipsis trigger. Reduced motion removes popup movement.
- Open details, copy, and Open in Codex remain available in read-only state.
  Mutating root items and property submenus use the same pending, entitlement,
  offline, and catalog-specific disabled rules as desktop. Missing labels or
  Status options disable or omit only that submenu.
- Empty/loading task collections have no task trigger. Selecting an async
  action closes the menu and relies on the existing local-first confirmation,
  field error, notification, conflict refresh, and rollback path. No new busy
  surface or global spinner is introduced.
- The menu contains no Trash or permanent-delete action. Duplicate retains its
  active-copy semantics; completion and every property mutation remain
  server-authoritative and owner-scoped. Copy and Codex remain explicit
  presentation actions.
- No schema, route, application capability, MCP tool, scope, entitlement,
  ownership, persistence, or audit contract changes.

### Verification plan

- Storybook-test the shared mobile menu at a narrow viewport for root action
  parity, nested property navigation, 44 px targets, disabled/read-only state,
  Escape focus return, and reduced motion.
- Browser-test Planner and Tasks at 375 px for the ellipsis menu, root and
  property action parity, touch activation, focus return, no horizontal
  overflow, and unchanged ordinary card tap. Exercise one mutation and one copy
  action through the mobile entry point.
- Retain desktop Planner and Tasks right-click, multi-selection, shortcuts,
  property submenu, duplicate, copy, and Codex coverage. Re-run read-only and
  offline regression checks.
- Run format, architecture, MCP, lint, typecheck, focused app/UI tests,
  Storybook interaction/accessibility coverage and build, app build, and the
  affected Planner/Tasks Playwright projects.

## 2026-10-03 complete responsive handoff verification

The restored assistant-copy journey now runs at all four Chromium reference
sizes: 375, 768, 1280, and 1440 px. Each exercises prefix/suffix persistence,
keyboard activation, exact clipboard text, unsent Codex-action availability,
ordinary Markdown isolation through the task keyboard shortcut, planner return,
and document overflow. This is test coverage of the accepted restored journey,
with no product behavior or step change. Additional local tablet/wide inspection
confirmed dark and reduced-motion layouts, visible header actions, and Escape
dismissal.

The first restoration PR's production attempt correctly stopped because another
main merge advanced the base after its successful CI run. The follow-up is based
on that restoration merge and validates the combined current tree through the
normal PR CI and protected release pipeline; no exact-merge or migration guard
is relaxed. Merge, release, and live acceptance remain separate checks.
