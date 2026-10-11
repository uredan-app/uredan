# Planner keyboard accessibility UX impact

## 2026-10-11 drag feedback scheduling correction

The final single-worker browser matrix and repeated isolated Chromium runs
reproduce a stalled destination announcement during keyboard reorder and a
stalled cancellation announcement during dense pointer drag. Instrumentation
of the running production build confirms the drag provider receives both
destination and cancelled end events. Its React adapter invokes these callbacks
inside `startTransition`; the Planner retains its pickup announcement. A
temporary browser probe that delivers the same callbacks in a microtask passes
the unchanged destination, cancellation and dense-list performance assertions.
That probe is diagnostic evidence, not final implementation validation.

Keep the accepted Space -> arrow -> Space and pointer -> Escape journeys,
including their existing focus, insertion geometry and zero added steps.
Deliver Planner drag-over and drag-end application updates in a microtask after
the library's transition callback. Event order is retained before the next
browser input; React can batch the application updates as ordinary interactive
work. [React's transition contract](https://react.dev/reference/react/startTransition)
confirms synchronous callback updates receive transition priority. Reject
arbitrary sleeps, repeated arrows and relaxed assertions. Also reject forcing
every collision render with `flushSync`: its
[documented performance and lifecycle limits](https://react.dev/reference/react-dom/flushSync)
are unnecessary when ordinary scheduling fixes the observed case.

This is a repair of the existing interaction covered below and by the 2026-10-05
geometry follow-up, rather than a new workflow. Current local product traces,
controller coverage and the accepted task-insertion research revalidate that
pattern. Brand, tokens, Figtree, icons, surfaces and shared primitives remain
applicable. No navigation, modal, permission, storage or capability is added.

Keyboard and pointer destination feedback, Escape cancellation, focus retention,
optimistic persistence and failed-save rollback must remain complete. Mobile
touch activation, empty destinations, Braindump and cross-day placement,
read-only/loading guards, reduced motion and dense-list responsiveness retain
their contracts. There is no destructive action. Verify the original keyboard
activation/cancellation and reorder tests on the reference browser/form-factor
matrix, repeated failed-save rollback and dense pointer performance on desktop,
and adjacent pointer/touch insertion and quick-link journeys. Remove all browser
instrumentation before collecting final evidence; provider OAuth certification
remains a separate final phase.

The full runtime rerun also exposes a touch-fixture intermediate-state race:
after the hold delay and initial touch move, live feedback may already report
the hovered insertion position rather than pickup/position one. Check the
source's actual dragging state and its title announcement at activation. Retain
the pre-delay empty announcement, then the exact position-two announcement
after the deliberate destination move and the authoritative saved order. This
strengthens activation evidence without changing timing, geometry or product
behavior.

## 2026-10-05 keyboard drag geometry follow-up

The #34 full browser gate and an isolated production-build probe reproduce
failed same-day keyboard reordering in mobile and desktop WebKit even after
observing drag activation. The task wrapper currently collapses to zero height
for every drag. That pointer insertion treatment also moves adjacent cards into
the source's former geometry before the keyboard plugin chooses its next
directional target. Preserve the source wrapper's height during keyboard drag;
retain the established collapsing insertion gap for pointer drag.

This repairs the exact accepted Space -> arrow -> Space journey below. Standard
step delta is zero, with no new control, destination, capability or storage
contract. The existing brand guide, Figtree, paired Stone surfaces, tokens,
icons, radii and identity remain applicable. No shared primitive changes.

The accepted keyboard, continuous-day and task-insertion research is revalidated
against current code and synthetic local Chromium/WebKit product runs. Fresh
external-product research would not change this existing directional movement
contract. Reject sleeps between keystrokes, repeated arrow presses, altered
keyboard offsets and skipping WebKit: they would hide rather than repair the
geometry boundary. Verify the before/after cause with the failing browser case.

The same run traces a separate desktop entry failure to the existing **Dismiss
quick links** button. In WebKit's native tab mode, the composed draggable and
Base UI buttons with explicit `tabindex="0"` are visited, while this plain
footer button is skipped. The boundary handler predicts it as the next stop,
so WebKit enters the partially hidden preceding day's Plan button. An isolated
probe that adds only `tabindex="0"` reaches Dismiss and then the leading day's
composer without changing `scrollLeft`. Give this existing Planner footer
button that explicit index, matching the adjacent controls. Retain ordinary
order, the disabled state and the current Shift+Tab exit behavior; do not change
shared Sidebar defaults or add an entry sentinel, focus repair or navigation
step. The unchanged recycled-rail browser test remains the regression gate.

Keyboard focus and announcements, drop persistence, Escape cancellation, failed
save rollback, cross-day/Braindump placement and reduced motion keep their
existing behavior. Touch/pointer insertion remains unchanged, including dense
list performance. Read-only and loading states still cannot begin a mutation;
empty targets retain ordinary placement. No new destructive or error state is
introduced. Verify all four mobile/desktop browser references, activation and
cancellation, same-day reorder, rollback, pointer insertion, and the complete
browser gate. Host OAuth acceptance remains separate.

Reviewed: 2026-08-07

## User outcome and frequency

Keyboard users can enter the desktop Planner at the first day that is actually
in view, then perform frequent task actions without opening a pointer-only
surface. The target user plans with Tab and task-focused shortcuts repeatedly
throughout the day. Success means entering or leaving the virtualized 28-day
rail never focuses a recycled day hidden to the left, never moves the visual
scroll anchor, and never loads an adjacent date range as a side effect of focus.
Focused tasks expose complete/reopen, move to Tomorrow, duplicate, copy, and the
full action menu from the keyboard.

The insertion points are the existing Planner tab sequence, task-card details
control, and Base UI context menu. This extends the accepted continuous-day,
task-card, drag, context-menu, and duplication patterns. It adds no destination,
modal, recurring step, server capability, or mobile-only control.

## Existing journey and regression surface

The desktop rail renders 28 chronological days in DOM order and recycles seven
days at either horizontal edge. Visual entry aligns Today, or the user's current
scroll position, without changing that DOM order. After the last header or
notice control, native Tab therefore chooses the first rendered Backlog/day
composer even when it is thousands of pixels off-screen to the left. The
browser scrolls that target into view, reaches the recycle threshold, and loads
older days. In a 1280 px mock-product audit after forward pagination, one Tab
moved `scrollLeft` from 5,338 to 2,100 and focused the off-screen Backlog rather
than the leading visible day.

Task rows already expose visible Details and Complete controls. Pointer users
can right-click for Details, Duplicate, completion, copy, and planning actions.
The standard keyboard Context Menu command, Shift+F10, did not open the Base UI
menu in Chromium during the audit, leaving those secondary actions without an
equivalent keyboard path. Quick Add already uses `Q`; task movement already
uses Space/Enter, arrow keys, and Escape from its dedicated Move control.

The authenticated production account was not used for writes. The current
journey was inspected in code and in the deterministic mock product at 1280 px;
existing Playwright, unit, Storybook, and accessibility coverage provide the
repeatable verification surface. The adjacent regression surface is header and
notice tab order, expanded Braindump entry, forward and reverse Tab, horizontal
scroll anchoring and seven-day recycling, task details, completion, planning,
duplication, multi-selection, clipboard access, keyboard drag, overlays,
read-only access, and the 375 px touch layout.

## Current pattern evidence

- [Todoist keyboard shortcuts](https://www.todoist.com/help/articles/use-keyboard-shortcuts-in-todoist-Wyovn2)
  (reviewed 2026-08-07) uses task focus as the action scope, `E` to complete,
  `T` for date actions, `.` for more task actions, Escape to cancel, and
  J/K or arrows for task navigation. It suppresses task shortcuts while text is
  being edited.
- [Asana keyboard shortcuts](https://help.asana.com/s/article/keyboard-shortcuts)
  (reviewed 2026-08-07) uses platform-native Command/Ctrl+C to copy selected
  tasks and Command/Ctrl+Enter to complete selected tasks. Its task shortcuts
  are contextual to the current selection rather than global mutations.
- [Asana task actions](https://help.asana.com/s/article/task-actions)
  (reviewed 2026-08-07) retains visible/contextual task actions and supports
  native Shift-click plus Command/Ctrl-click multi-selection. Shortcuts
  supplement rather than remove the pointer and visible-control paths.
- The accepted Uredan
  [task context menu research](./task-context-menu-multi-select-ux.md),
  [duplication research](./planner-feedback-and-duplication-ux.md), and
  [continuous-day research](./continuous-planner-days-ux.md) already define
  Base UI menu behavior, duplicate semantics, 28-day recycling, focus
  preservation, and mobile exclusions. Those decisions remain applicable.

## Options and rejected alternatives

1. Reorder the DOM so the visible day comes first. Rejected because it breaks
   chronological drag order, range recycling, and the continuous visual rail.
2. Make every off-screen day inert. Rejected because horizontal scrolling
   would repeatedly remove meaningful content from the accessibility tree and
   require stateful DOM churn during scroll.
3. Let focus land off-screen, then repair the scroll. Rejected because it still
   causes a disorienting focus/scroll flash and can race the recycle boundary.
4. At the Tab boundary only, detect that the browser's next target belongs to a
   recycled group hidden left of the visible rail, then focus the first
   interactive control in the leading visible day with `preventScroll`.
   Chosen because ordinary Tab order inside every visible day is unchanged,
   expanded Braindump remains first when visible, and focus never activates
   pagination. Reverse Tab skips hidden-left groups back to the preceding
   visible page control.
5. Add a permanent shortcut toolbar or help modal. Rejected because context
   menu shortcut labels and `aria-keyshortcuts` make the small set discoverable
   without a new surface or standard-flow step.
6. Use Command/Ctrl+D for Duplicate. Rejected because it conflicts with the
   browser bookmark command. Use contextual Shift+D instead; duplication has
   no stable cross-product standard. Keep `E` for complete/reopen, `T` for the
   direct Tomorrow action, Command/Ctrl+C for Markdown copy, and both `.` and
   Shift+F10 for the full action menu.

## Recommended integration and before/after steps

The standard header-to-planner journey remains **Tab through page controls ->
first control in the leading visible day** (zero step delta). When expanded,
the pinned Braindump keeps its existing earlier visual and tab position. When
focus leaves that rail and the next DOM candidate is hidden to the left, it
continues directly into the leading visible day. Shift+Tab from that day's first
control returns to the preceding visible page control instead of visiting
recycled days.

With focus anywhere on a task card and no editor or overlay active:

- `.` or Shift+F10 opens the existing task action menu at the focused card;
- `E` completes an active task or reopens a completed task;
- `T` moves the task, or the active task selection, to Tomorrow;
- Shift+D duplicates one focused task using the accepted reset semantics;
- Command/Ctrl+C copies the focused task or active selection as Markdown.

Existing Enter, Space, arrow, Escape, Quick Add `Q`, modifier selection, and
pointer/touch behavior do not change. The action menu shows the new shortcuts
beside the matching items and remains the route to all less frequent actions.

## State, responsive, accessibility, and data contract

- **Focus and announcements:** focus moves with `preventScroll`, and the
  leading day remains fully visible. Action success or failure uses the existing
  polite status/notification paths. Context-menu Escape returns focus to the
  invoking task. `aria-keyshortcuts` exposes the contextual commands without
  lengthening every task's accessible name.
- **Keyboard conflicts:** shortcuts are ignored in inputs, textareas, selects,
  contenteditable regions, dialogs, menus, listboxes, and while drag or an
  existing handler has consumed the event. Letter shortcuts require no
  Command/Ctrl/Alt modifier except the explicit copy chord. Repeated keydown is
  ignored.
- **Selection:** complete, Tomorrow, and copy apply to the active selection
  when the focused card is selected. Duplicate remains single-task, matching
  the existing menu. Escape and Command/Ctrl+A retain their accepted selection
  meanings.
- **Desktop and mobile:** the rail boundary repair applies only to the desktop
  horizontal planner. Focused-task commands are hardware-keyboard compatible,
  while the 375 px touch journey retains its visible details, completion, and
  ellipsis controls with no long-press menu.
- **Loading and empty:** an empty leading day focuses its composer when
  writable or its labelled day region as a fallback. Loading dates do not
  become writable. Range requests continue to be triggered by deliberate
  navigation or scrolling, never focus.
- **Disabled/read-only/offline:** copy, details, and the action menu remain
  available. Mutation shortcuts do not run when the corresponding existing
  action is disabled; the current status channel announces that changes are
  unavailable. Duplicate remains disabled offline under its accepted contract.
- **Error/rollback:** every shortcut calls the existing optimistic and
  server-authoritative operation. Existing rollback, conflict, notification,
  and partial-duplication behavior remains authoritative.
- **Reduced motion:** focus repair does not animate or scroll. The existing
  menu already removes transitions under reduced motion.
- **Destructive behavior:** no delete shortcut is added. Moving and completion
  retain their existing recovery behavior; duplication and copy do not alter
  the source.
- **Data and MCP:** the tab boundary, key recognition, clipboard formatting,
  and menu opening are presentation-only. Task mutations reuse the same
  registered browser/application capabilities and schemas; no capability or
  ownership input changes.

## Verification plan

- Add pure unit coverage for shortcut recognition and exclusion rules.
- Add shared TaskCard Storybook coverage for exposed `aria-keyshortcuts`; keep
  existing focus, disabled, narrow, and reduced-motion stories green.
- Add desktop Planner Playwright coverage that forward pagination followed by
  Tab focuses the leading visible day without changing `scrollLeft`, loading
  previous dates, or moving the visible anchor. Cover reverse Tab and expanded
  Braindump entry.
- Add desktop task coverage for `.`, Shift+F10, menu focus return, `E`, `T`,
  Shift+D, Command/Ctrl+C, active multi-selection, read-only suppression, and
  text-editor exclusion.
- Re-run existing details, completion, duplication, context selection,
  keyboard drag, Quick Add, mobile ellipsis/swipe, axe, formatting,
  architecture, MCP, lint, typecheck, unit, Storybook, app build, and focused
  Chromium/WebKit gates.

## Narrow follow-up: next-week backlog command

Reviewed: 2026-08-07

### Outcome, evidence, and decision

The task action menu should move focused or selected work directly to next
week's Backlog without assigning an arbitrary day. This is a frequent planning
action in the existing menu and adds no destination or standard-flow step. The
current **In one week** command is lower value because it invents a specific
date, while the accepted [weekly Backlog research](./weekly-backlog-ux.md)
already defines week-level intent. The deterministic Planner and current code
show the insertion point; the accepted Uredan context-menu and keyboard
research above remains the exact interaction pattern, so no new external
workflow research is required.

Keeping **In one week** and adding another row was rejected because it
preserves the low-value command and lengthens the menu. Replacing it without a
shortcut was rejected because the requested frequent path would remain
pointer-menu-only. The chosen option keeps the visible week's Backlog,
replaces **In one week** with **Next week's backlog**, assigns the unused
contextual `B` key, and uses a calendar-minus icon for **Remove from plan** so
the row communicates removal rather than another calendar destination. When
the visible week is already next week, the one matching Backlog row is reused
instead of rendering duplicate destinations.

The pointer path remains **open task actions -> choose a Backlog**. The keyboard
path is **focus a task -> press B**. Both apply to the active multi-selection
under the existing selection rules. The visible menu exposes the shortcut and
`aria-keyshortcuts` publishes it on the task card.

### States and regression plan

- Keyboard handling is suppressed in editors, dialogs, menus, listboxes,
  consumed events, modifier chords, and repeated keydown. Read-only or
  placement-pending states retain the existing disabled feedback.
- Desktop fine-pointer users see the context menu hint. Mobile and touch users
  retain the existing task-day picker and do not gain a hardware-keyboard hint
  in the layout. Focus return, Escape, loading, empty groups, and reduced
  motion are unchanged.
- The command uses the current optimistic, owner-scoped placement mutation.
  Existing loading, error rollback, conflict, offline-replica, and success
  announcement behavior remains authoritative. Removing a plan is reversible
  placement, not deletion, and gains no destructive shortcut.
- No schema, capability, MCP contract, List membership, due date, or recurring
  behavior changes.

Verification covers pure shortcut recognition and exclusions, context-menu
labels/icons/hints, `aria-keyshortcuts`, moving a focused task to next week's
Backlog, duplicate-destination prevention, and the existing Planner menu,
selection, date picker, read-only, mobile, Storybook, architecture, MCP,
typecheck, lint, build, and focused browser journeys.
