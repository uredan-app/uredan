# Action notifications UX impact

Status: implementation gate

Reviewed: 2026-07-29

Visual composition amended: 2026-08-01

Action placement amended: 2026-08-12

Auto-dismiss amended: 2026-08-13

Audible feedback amended: 2026-08-16

Placement-move feedback amended: 2026-08-02 by
[ADR 0019](../adr/0019-exclusive-braindump-placement.md)

## User outcome and frequency

When a planner or account action fails away from a field that needs correction,
the user sees a compact notification without losing their place or having the
planner reflow. The message identifies what failed, confirms rollback when
relevant, and leaves the original control available for another attempt.

Failed task completion, drag/reorder, checkout, billing-portal opening, and
sign-out are uncommon but can occur anywhere in the active journey. Routine
successful creation, editing, completion, placement, and reordering remain
visually quiet because the changed task or control already confirms the result.

## Existing journey and regression surface

Before the shared toaster, the planner inserted a dismissible alert above the
day picker for action failures and a second in-flow status row for move Undo.
Those rows shifted the task surface after an action. Settings similarly placed checkout,
billing-portal, sign-out, and session failures in one page-level alert above the
Profile section.

Existing contextual recovery is already more precise and remains unchanged:

- the task composer retains its draft and shows creation failure beside it;
- task date controls remain open and show placement failure in their popover;
- inspector validation and auto-save failures stay with the affected field;
- task and account deletion failures stay inside the open confirmation;
- timezone failures stay with the timezone field;
- failed day/list loads stay in the failed list;
- offline, delayed, conflict, rejection, entitlement, and unsafe-storage states
  remain persistent in the planner notice or recovery dialog defined by
  `docs/research/offline-sync-ux.md`.

The affected regression surface is the global app shell, optimistic completion
and reorder rollback, placement success announcements, billing and sign-out actions,
Storybook, all saved appearance modes, compact day swiping, screen-reader status
announcements, and keyboard focus. The current code, component stories, and
Playwright planner/settings journeys were inspected. A live authenticated
planner was not opened because this worktree has no disposable authenticated
Neon environment; mock journeys cover the interaction boundary.

## Current pattern evidence

### Linear

Linear keeps Undo available across operations and returns the user to the
relevant context. This established the non-blocking alternative to a permanent
planner row. Uredan's later mobile evidence favors no placement success surface
at all because the changed destination already confirms the reversible move.

- [Undo actions in Linear](https://linear.app/changelog/undo-actions)

### Todoist

Todoist uses a small Undo popup for a narrow task operation. Uredan uses that
low-interruption placement for actions whose result otherwise disappears from
active context, such as Trash. Placement moves stay quiet because their new
destination remains visible and directly reversible.

- [Introduction to tasks in Todoist](https://www.todoist.com/help/articles/introduction-to-tasks-080OAXric)

### Notification and accessibility guidance

Carbon distinguishes transient system/action feedback from inline messages
that belong to one input or list, and keeps actionable notifications
persistent. Atlassian uses an eight-second auto-dismiss interval for passive
flags. WAI guidance warns that assertive live regions interrupt speech and that
timed content must not make recovery unavailable.

Sonner provides a polite live region, keyboard access, focus restoration,
pause-on-interaction, swipe dismissal, reduced-motion behavior, deduplication
through stable IDs, and action buttons without moving focus on appearance.

- [Carbon notification usage](https://carbondesignsystem.com/components/notification/usage/)
- [Atlassian auto-dismiss flag](https://atlassian.design/components/flag/auto-dismiss-flag)
- [WAI alert pattern](https://www.w3.org/WAI/ARIA/apg/patterns/alert/)
- [WCAG timing adjustable](https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html)
- [Sonner implementation](https://github.com/emilkowalski/sonner/blob/main/src/index.tsx)
- [Building a toast component](https://emilkowal.ski/ui/building-a-toast-component)

Research used current first-party product and implementation documentation.
Authenticated Linear and Todoist accounts were not exercised, so their
undocumented screen-reader and narrow-viewport details were not independently
verified.

## Options and rejected alternatives

### Selected: one shared Sonner notification system

Mount one theme-token-driven toaster in the authenticated app shell. Use it for
transient action feedback that is not tied to a corrective field. Passive
errors and notifications with a bounded recovery action remain for five seconds
and can be dismissed. Repeated failures reuse a stable operation ID instead of
stacking. A caller may explicitly keep an unresolved sync, storage, or conflict
state present until recovery or dismissal.

When a modal dialog originates a notification and remains open, mount a scoped
instance of the same toaster inside that dialog and route only that
notification to it. Base UI otherwise hides outside content from assistive
technology and contains keyboard focus in the modal. The scoped instance keeps
the message visually above the dialog while preserving its polite live region,
hotkey access, and focus restoration inside the modal boundary.

This adds no destination, modal, or step. It removes the planner's in-flow alert
and Undo rows, so the day surface no longer shifts after an action.

### Rejected: convert every inline error to a toast

Validation, retained drafts, open popovers, failed destructive confirmations,
and list-load failures need a durable message beside the control or content
that can resolve them. A toast would separate cause from recovery and could
disappear before correction.

### Rejected: keep page-level alert rows

The current rows interrupt planner flow, relocate tasks, and make unrelated
actions share one alert location. They also conflict with the requested
notification treatment.

### Selected: keep successful placement moves visually quiet

The optimistic task state already confirms creation, editing, completion,
placement, and reordering. Repeating a placement move in a persistent toast
obscures task details on mobile long after the destination has visibly changed.
Successful placement moves therefore publish only the existing polite status
announcement. The same picker or drag command can reverse a move; Trash keeps
its distinct immediate Undo because it removes the task from active views.

## Recommended integration and before/after steps

Before:

1. The user activates a task or account action.
2. The interface applies a pending or optimistic state.
3. A failure rolls back the affected state.
4. A page-level row appears and shifts following content, or an Undo row is
   inserted into the planner.

After:

1. The user activates the same action.
2. The interface applies the same pending or optimistic state.
3. A failure rolls back only that action while preserving newer work and focus.
4. One polite notification identifies the failed action and recovery; the
   original control remains available.
5. A successful placement move stays visually quiet; its changed destination
   and polite status announcement confirm completion.

The standard-flow step delta is zero. Reversing a placement uses the same move
control and adds no permanent UI.

## State, responsive, accessibility, and data contract

| State                          | Treatment                                                    |
| ------------------------------ | ------------------------------------------------------------ |
| Routine success                | No notification; changed UI is confirmation                  |
| Passive action failure         | Error notification for 5 seconds, closeable                  |
| Repeated same failure          | Replace by stable operation ID                               |
| Successful placement move      | Changed destination plus one polite status announcement      |
| Destructive action with Undo   | Neutral notification with one Undo action for 5 seconds      |
| Undo pending                   | Dismiss Undo immediately; keep originating controls pending  |
| Undo failure                   | Error notification; authoritative restored state remains     |
| Field or validation error      | Inline at the affected control                               |
| Failed list/page load          | Persistent inside that list/page, with retry where available |
| Offline/conflict/storage state | Existing persistent planner recovery surface                 |
| Read-only entitlement          | Existing pricing/context surface; no duplicate notification  |

Notifications use semantic card, foreground, border, error, and focus tokens;
ambient gradients never encode status. They sit above task elevation and
application overlays. Checkout feedback that originates in the open pricing
dialog uses the dialog-scoped toaster so it remains inside the modal
accessibility and focus boundary; dialog-specific validation still remains
beside its recovery control. The pricing-dialog toaster uses the top-right
corner on desktop and the top center with 16 px side margins and safe-area
offset below 600 px. Global notifications use the bottom-right corner on
desktop and sit above bottom navigation with 16 px side margins on compact
layouts. This keeps persistent feedback clear of the planner's day picker and
account navigation. A toast consumes its own pointer/touch gesture so it cannot
navigate days.

The toaster does not take focus when a notification appears. Sonner's polite
live region is the sole announcement for the same message; Uredan must not repeat
it in the planner's separate action live region. The notification can be
reached with Sonner's keyboard shortcut, its action and close controls have at
least a 44 px effective target, and focus returns to the previously focused
control. Text states what failed and what was restored; color and icons are
supplemental.

Loading and empty states do not apply to the toaster itself. Notifications are
disabled only through the state of their originating action. Read-only and
destructive recovery stay in their existing contextual surfaces. Sonner's
reduced-motion behavior is preserved; custom styling adds no movement.

No server, database, ownership, entitlement, or MCP contract changes. The
notification reflects the existing authoritative response and optimistic
rollback; it never grants access or changes mutation semantics.

## Whole-journey verification plan

- Storybook: passive error, timed Undo, deduplicated error, dark theme,
  375 px width, keyboard access/focus restoration, and reduced motion.
- Planner E2E: completion/reorder failure rolls back and produces one
  notification; contextual create/date/delete/inspector failures remain inline
  without a duplicate toast.
- Planner E2E: picker, pointer, touch, and keyboard placement moves update the
  exact destination without a success notification; failures still roll back
  and notify once. Trash continues to offer Undo.
- Planner E2E: a pricing-dialog checkout failure remains inside the modal
  accessibility tree and keyboard focus boundary; notifications from in-flight
  planner actions cannot appear after navigation leaves the planner.
- Settings E2E: a failed appearance save stays inline and focused; action-level
  failures use the global notification layer.
- Accessibility: one polite announcement per event, no assertive duplicate,
  keyboard-reachable action/close controls, no focus theft, semantic contrast,
  and axe coverage.
- Regression gates: format, architecture, lint, typecheck, UI/app tests,
  Storybook build/tests, app build, and relevant Playwright projects.

## Narrow follow-up: bottom-aligned action composition

Reviewed: 2026-08-12

### User outcome and frequency

The user-supplied Calendar dismissal capture shows Undo centered beside a
multi-line message. Recovery notifications are occasional, but their reading
order should always be message first and action second. Success means the
action sits in a footer row at the bottom of the notification instead of
interrupting the text at its vertical midpoint.

### Existing journey and regression surface

The journey remains action, notification, optional Undo, and focus return. The
standard-flow step delta is zero. The shared Sonner primitive serves Calendar
dismissal, Trash recovery, Planner sync recovery, and dialog-scoped actions, so
the regression surface includes every action-bearing notification, long and
short copy, stacked notifications, keyboard order, touch targets, swipe and
Close dismissal, mobile safe-area placement, dark mode, and reduced motion.

### Current pattern evidence

The supplied production capture, shared component, and Storybook narrow story
were rechecked. The current two-column grid vertically centers the action beside
the content, which makes it appear in the middle whenever title and description
wrap. The accepted research above still covers placement, persistence,
deduplication, focus, and dismissal. This is a narrow hierarchy correction to
that exact pattern, so additional external product research would not change
the workflow decision.

### Options and rejected alternatives

1. Keep the action centered beside the copy. Rejected because it produces the
   reported midpoint placement and competes with reading the message.
2. Stretch the action across the full notification width. Rejected because a
   single short recovery action would become visually dominant and bulky.
3. Place the action in its own bottom row and align it to the trailing edge.
   Selected because it follows reading order, preserves a compact button, and
   works consistently for one-line and wrapping content.

### Recommended integration and before/after steps

Before, title and description occupy the left grid column while the action is
centered in a right column. After, title and description occupy the first row
and one compact action occupies a trailing-aligned footer row. The action
remains timed, deduplicated, polite, and focus-neutral. The labelled close
action still appears on hover or keyboard focus, touch keeps swipe dismissal,
and route cleanup still removes stale actions. Passive failures retain their
always-visible close action and five-second timeout.

### State, responsive, accessibility, and data contract

Desktop action buttons use the compact shared-button height. At touch widths
their effective target remains 44 px. Long copy wraps only in the content
row, the action stays at the bottom trailing edge, and the notification remains
within the viewport. Loading, empty, error, disabled, read-only, rollback, and
destructive semantics do not change. Keyboard order remains notification,
Close, then action; the action does not steal focus. Safe-area offsets, swipe,
status text, semantic colors, reduced motion, ownership, persistence, and
browser/MCP contracts are unchanged.

### Verification plan

Storybook asserts the content and action occupy separate grid rows, the action
is trailing-aligned, desktop and 375 px touch sizing remain correct, long copy
does not overflow, and keyboard Close/Undo focus and dismissal still work.
Dark-mode, passive-error, reduced-motion, scoped-toaster, Planner Trash, and
Calendar dismissal behavior retain their existing coverage. Inspect a rendered
desktop and 375 px action notification before release.

## Narrow follow-up: stable status-icon placement

Reviewed: 2026-08-16

### User outcome and frequency

When a persistent sync failure offers Retry, the status icon, message, and
action form one compact recovery surface instead of an icon appearing alone in
an accidental third row. Action notifications are uncommon, but every error,
information, warning, and success variant using the shared layout must remain
immediately scannable. Success means the icon leads the title and description,
while the action remains the trailing next step below that message.

### Existing journey and regression surface

The supplied sync-failure capture and the shared notification CSS were
rechecked. The accepted journey remains failure notification, optional Retry
or Review, and focus return, with a standard-flow step delta of zero. The
current two-row grid places content and action explicitly but leaves Sonner's
status icon to grid auto-placement, which creates an implicit third row after
the footer action. The regression surface is every action-bearing semantic
notification, one-line and wrapping copy, desktop and 375 px layouts, keyboard
order, touch targets, Close and swipe dismissal, dark mode, scoped toasters,
stacking, and reduced motion.

### Current pattern evidence

The accepted action-notification research and the 2026-08-12 bottom-aligned
composition above still define this exact shared surface. The user-provided
capture supplies current rendered evidence of the misplaced icon, while the
existing Storybook interaction already verifies content-first/action-second
row placement but does not assert icon geometry. This is a narrow layout
correction to that accepted pattern, so additional external workflow research
would not change the interaction or information hierarchy.

### Options and rejected alternatives

1. Hide semantic icons on notifications with actions. Rejected because status
   must remain recognizable through icon, title, and text in addition to color.
2. Put the icon in the footer beside Retry. Rejected because it would separate
   status from the message and compete with the recovery action.
3. Give the icon an explicit leading cell beside the first-row content and
   keep the compact action trailing under the content. Selected because it
   preserves reading order, the existing footer action, and semantic status.

### Recommended integration and before/after steps

Before, the title and description occupy row one, Retry occupies row two, and
the unplaced icon falls into an implicit row three. After, the icon occupies a
small leading column in row one, title and description occupy the flexible
content column, and the action remains trailing-aligned in row two beneath the
content. No producer, copy, duration, notification position, or recovery step
changes.

### State, responsive, accessibility, and data contract

The leading icon never shrinks the flexible copy below its available width;
long title and description text wrap without horizontal overflow. At touch
widths the action remains at least 44 px high, while desktop keeps its compact
height. Keyboard order remains notification, Close, then action; appearance
does not move focus. Passive notifications without an action keep their
existing flex layout. Loading, empty, disabled, read-only, rollback,
destructive, safe-area, semantic color, reduced-motion, ownership,
persistence, server-authority, browser, and MCP behavior do not change.

### Verification plan

- Add an error-with-Retry shared story that reproduces the supplied sync copy.
- Assert at desktop and 375 px that icon and content share the first row, the
  action remains in the second row beneath the content, all bounds stay inside
  the notification, and the action keeps its desktop/mobile target size.
- Retain keyboard Close/action focus and dismissal, passive-error, dark-mode,
  reduced-motion, scoped-toaster, deduplication, and auto-dismiss coverage.
- Inspect the rendered shared story, then run formatting, architecture, MCP,
  lint, typecheck, shared UI tests, Storybook tests/build, and the app build.

## Narrow follow-up: quiet successful placement moves

Reviewed: 2026-08-02

The user-provided 375 px task-details capture and the planner placement paths
were rechecked. A successful day, Backlog, or Braindump move leaves a persistent
action notification over the lower task-details fields even though the Plan for
control and task destination already show the result. Placement is frequent;
success should not obscure the next edit. The standard move remains open picker
or drag, choose destination, save: no step or focus transition is added.

Keeping the persistent Undo toast was rejected because it is the reported
obstruction. Giving it a short timeout was rejected because a timed Undo becomes
unreliable for keyboard and assistive-technology users while still duplicating
the changed UI. Removing only its description was rejected because the action
surface would remain. The chosen option omits the successful placement
notification entirely, retains one polite status announcement, and uses the
same placement picker or drag command as the reversal path. Trash keeps its
distinct five-second Undo notification because moving to Trash removes the task
from active context.

Picker, pointer, touch-hold, and keyboard moves share this feedback contract on
desktop and mobile. Success never takes focus; the initiating view uses its
existing fallback when it disappears. Loading, pending, read-only, offline,
conflict, failure rollback, and contextual picker errors are unchanged. Failed
moves still notify once. Reduced motion is not applicable because no success
surface animates. Placement remains reversible and non-destructive, with no
schema, ownership, entitlement, or browser/MCP capability change.

Verification covers each move input mode, the polite destination announcement,
absence of a success notification inside and outside task details, failure
rollback, route cleanup, Trash Undo, accessibility, and mobile visual baselines.

## Narrow follow-up: stable Planner recovery overlays

Reviewed: 2026-08-06

The supplied desktop captures show the replica failure count and a raw sync
validation error inserted as rows between the application header and Planner.
Their brief appearance relocates every day column. The existing global Sonner
surface already provides safe-area placement, deduplication, keyboard access,
and route cleanup, so adding a second reserved status strip was rejected.

Planner sync, storage, offline-capture, generic action, and device-local Undo
feedback now use stable notification IDs outside document flow. Passive messages
retain the standard timeout. Pending offline work, conflicts, and storage
failures remain persistent; Retry, Review, or Undo stays available when the state
has a recovery action. Returning to idle dismisses the matching notification.
Structured validation payloads are replaced by concise recovery copy instead of
exposing schema internals. Billing state and field/list validation remain inline
because they describe persistent page context or a control that must be fixed.

The standard task and sync flows gain no step, focus move, or data mutation.
Notification actions remain keyboard reachable, the Planner rail keeps identical
geometry before and after feedback, and mobile offsets keep messages above bottom
navigation. Existing authoritative rollback, ownership, entitlement, and MCP
contracts are unchanged. Verification covers stable layout bounds, one sanitized
notification per ID, persistent recovery actions, idle cleanup, route cleanup,
and narrow viewport accessibility.

## Narrow follow-up: opaque notification surfaces

Reviewed: 2026-08-09

### User outcome and frequency

Whenever transient or persistent action feedback appears, its title,
description, Close control, and optional recovery action stay legible over every
authenticated canvas theme. Notifications are uncommon compared with routine
task work, but failure and recovery messages must be immediately readable.

### Existing journey and regression surface

The shared Sonner layer, semantic brand tokens, dark/light stories, safe-area
placement, keyboard path, and reduced-motion coverage were rechecked. Neutral
notifications already use an opaque raised surface. Dark semantic error, info,
warning, and success surfaces use translucent page-level status tokens, which
allows the ambient app canvas to show through a floating notification. The
regression surface is semantic contrast, dark and light themes, scoped dialog
toasters, action layout, focus visibility, swipe dismissal, and narrow wrapping.

### Current pattern evidence

The existing action-notification research remains exact: floating recovery
feedback uses one raised semantic surface above the changing app canvas. This
follow-up corrects the surface opacity without changing that workflow, so
additional external product research would not change the decision.

### Options and rejected alternatives

1. Add backdrop blur behind translucent notifications. Rejected because text
   contrast would still depend on the canvas and blur is not opacity.
2. Make every status notification neutral. Rejected because it removes useful
   semantic recognition already supplied by text, icon, border, and color.
3. Mix each opaque semantic foreground into the opaque raised surface. Chosen
   because it retains a restrained status tint while guaranteeing a fully
   opaque result in every appearance mode.

### Recommended integration and before/after steps

Notification entry, reading, keyboard access, action, swipe/Close dismissal,
and focus restoration are unchanged. The standard-flow step delta is zero; only
the rendered background changes from potentially translucent to opaque.

### State, responsive, accessibility, and data contract

Passive, persistent, deduplicated, action, modal-scoped, narrow, and dark-mode
notifications use the same opaque contract. Loading, empty, disabled,
read-only, rollback, destructive recovery, touch, keyboard, focus, reduced
motion, ownership, and server authority are unchanged. The status tint remains
supplemental to text and icons, and no capability or MCP contract changes.

### Verification plan

- Assert a semantic dark notification resolves to alpha 1 in Storybook while
  retaining its title, description, focus, and dismissal behavior.
- Re-run passive, action, narrow, scoped-dialog, keyboard, and reduced-motion
  notification coverage plus formatting, lint, typecheck, and builds.

## Narrow follow-up: non-reflowing Tasks lifecycle feedback

Reviewed: 2026-08-12

### User outcome and frequency

When a Tasks lifecycle action removes an item from its current context, the
user receives the same compact recovery notification as Planner without the
task library shifting vertically. When an archived or deleted List or label
remains in the current query, one passive notification explains that the
criterion is still active and results were not broadened. Archive, Trash, and
device-local deletion are occasional; opening a URL or saved query with a
stale criterion may happen after any later lifecycle change.

### Existing journey and regression surface

The current Tasks implementation inserts Undo rows for task Trash,
device-local capture deletion, empty-List removal, and List, label, and saved-
view archive. It also inserts a warning row for an unavailable label filter.
These rows move the local navigation and result surface even though the shared
authenticated toaster already owns equivalent Planner feedback. The standard
flow remains activate lifecycle action, optionally Undo: the step-count delta
is zero. The regression surface is each Tasks lifecycle action, stale List and
label URL criteria, saved-view queries, route cleanup, focus restoration,
desktop and 375 px layout, keyboard notification access, read-only/offline
state, and contextual errors that must remain inline.

### Current pattern evidence

The shared notification decision above and its Planner implementation were
revalidated on 2026-08-12. Planner already presents task Trash and device-local
delete Undo through stable timed notification IDs, presents storage
recovery as a stable notification, and dismisses route-owned feedback on
cleanup. The labels and saved-views research already requires unavailable
stable IDs to remain visible without broadening their query. This is a narrow
application of those exact accepted Uredan patterns, so additional external
product research would not change the integration choice.

### Options and rejected alternatives

1. Keep the in-flow rows and restyle them. Rejected because any in-flow
   treatment still relocates the Tasks surfaces after an action.
2. Clear unavailable List or label criteria automatically. Rejected because it
   silently broadens the query and violates the stable-filter contract.
3. Use the shared notification layer for global lifecycle recovery and stale-
   criterion explanation while retaining field, editor, list-load, archived-
   List read-only, and destructive-confirmation feedback in context. Selected
   because it aligns Tasks with Planner without changing data or steps.

### Recommended integration and before/after steps

Before, the user archives, removes, or trashes an item; Tasks inserts a full-
width row above the library and may insert another warning row for a retained
filter. After, the same action leaves the Tasks geometry unchanged and opens
one timed notification with Undo. A retained unavailable List or label
criterion opens one deduplicated passive information notification and remains
visible in the filter controls. Undo restores through the existing owner-
scoped command and dismisses its notification. Leaving Tasks dismisses all
route-owned notifications.

### State, responsive, accessibility, and data contract

- Desktop and 375 px use the existing bottom notification position, safe-area
  offsets, opaque semantic surfaces, wrapping, and touch targets. No Tasks
  surface gains height when feedback appears.
- Notifications do not take focus. The Sonner polite region announces each
  message once; Alt+T exposes Close and Undo in the established keyboard order,
  and successful Undo returns focus through the existing task/List lifecycle
  path where applicable.
- Repeated lifecycle feedback replaces the matching stable ID. An unavailable
  List and label share one passive notification whose copy reflects the active
  criterion count. Clearing or restoring the final criterion dismisses it.
- Loading delays stale-criterion feedback until metadata resolves. Empty,
  read-only, offline, rollback, destructive confirmation, and reduced-motion
  behavior otherwise retain their existing contract. Archived-List read-only
  explanation, failed list/page loads, management validation, and confirmation
  errors remain contextual.
- No task, List, label, saved-view, owner, entitlement, persistence, browser,
  application-capability, schema, or MCP contract changes.

### Verification plan

- End-to-end test task Trash, device-local delete, empty-List removal, and List,
  label, and saved-view archive as timed action notifications with Undo.
- Archive a label selected in the URL and assert the task library does not gain
  an in-flow status row, the filter remains active, the action notification
  explains that results were not broadened, and Undo restores the label.
- Exercise an unavailable List filter, multiple stale criteria, clearing,
  restoration, route cleanup, repeated actions, keyboard notification access,
  exact focus recovery, 1280 px desktop, and 375 px mobile.
- Re-run contextual management/list-load/archived-List states to confirm they
  remain inline, then run format, architecture, MCP, lint, typecheck, focused
  app tests, the relevant browser matrix, and the app build.

## Narrow follow-up: five-second notification auto-dismiss

Reviewed: 2026-08-13

### User outcome and frequency

Transient feedback clears itself after it has been readable, so notifications
do not remain over the next task action. Action failures and recoverable
lifecycle changes are occasional; success means passive and Undo notifications
default to five seconds while retaining manual Close, swipe dismissal, and
interaction pause.

### Existing journey and regression surface

Passive notifications currently default to eight seconds and action
notifications remain indefinitely. The shared Sonner layer already owns timing,
hover/focus pause, keyboard access, swipe, Close, route cleanup, and stable IDs.
Changing its default preserves every producer and adds no destination, modal,
control, focus transition, or standard-flow step. The regression surface is
passive failures, Trash and archive Undo, scoped dialog notifications,
deduplication, hover/focus pause, narrow safe-area placement, reduced motion,
and explicit persistent sync/storage recovery.

### Current pattern evidence

The current first-party Sonner implementation and the Carbon, Atlassian, WAI,
and WCAG sources recorded above remain applicable. They support bounded passive
feedback, pausing during interaction, manual dismissal, and keeping only truly
ongoing recovery states persistent. This is a timing correction to that exact
accepted layer, so additional product research would not change the shared
integration choice.

### Options and rejected alternatives

1. Keep action notifications indefinitely. Rejected because they obscure later
   work until manually dismissed.
2. Shorten only passive failures. Rejected because the reported lingering
   behavior comes from action notifications with recovery controls.
3. Default every transient notification to five seconds and preserve explicit
   infinite duration for unresolved system recovery. Selected because it gives
   predictable cleanup without making a temporary signal represent ongoing
   state.

### Recommended integration and before/after steps

The shared notification helper and toaster use one 5,000 ms default for message,
info, error, and action notifications. Producers may still supply an explicit
duration. The notification appears without taking focus, pauses while hovered
or keyboard-focused, and then dismisses. The standard action and optional Undo
steps do not change.

### State, responsive, accessibility, and data contract

- Desktop, 375 px, touch, keyboard, scoped-dialog, focus restoration, Close,
  swipe, deduplication, and reduced-motion behavior are unchanged.
- Hovering or focusing pauses the timeout so the Close or Undo action remains
  operable. An elapsed Undo removes only its presentation; it does not execute
  or reverse a mutation.
- Passive errors and bounded recovery actions use five seconds. Offline,
  conflict, unsafe-storage, or other unresolved state may remain persistent only
  through an explicit infinite duration and still has manual dismissal or
  recovery where appropriate.
- Loading, empty, read-only, rollback, destructive authority, ownership,
  entitlement, persistence, browser, application, and MCP contracts do not
  change.

### Verification plan

- Unit-test that message, info, error, action, and toaster defaults use 5,000 ms
  while an explicit duration is preserved.
- Storybook-test passive and Undo auto-dismiss, hover/focus pause, manual Close,
  scoped and narrow placement, and reduced motion.
- Re-run Planner and Tasks lifecycle notification coverage plus formatting,
  architecture, MCP, lint, typecheck, UI/app tests, Storybook, browser smoke,
  and production builds.

## Narrow follow-up: severity-aware audible feedback

Reviewed: 2026-08-16

### User outcome and frequency

When an in-app notification appears away from the user's current control, one
short tone makes its severity recognizable without adding a prompt, focus move,
or acknowledgement step. Errors use the supplied `error-wmrpf` tone, warnings
use `warning-c5yv5`, and neutral, information, success, and action notifications
use `notification-r4pbj`. Notifications remain occasional and the standard-flow
step delta stays zero.

### Existing journey and regression surface

Every app notification already enters through the shared `notifications`
helper and renders through a global Sonner toaster or the pricing dialog's
scoped toaster. Task completion already uses one lazily reused Sonaut Web Audio
player and one checked-by-default device preference. The regression surface is
notification severity, stable-ID deduplication, global and scoped toasters,
task-completion sound, pointer/touch/keyboard activation, background sync,
Settings, unavailable or blocked Web Audio, and local-storage failure.

The accepted notification research above and the device-local Sonaut decision
in `planner-feedback-and-duplication-ux.md` were revalidated. This is a narrow
extension of those exact patterns, so another external product comparison would
not change the integration choice.

### Options and rejected alternatives

1. Play sound independently in every notification producer. Rejected because
   Planner, Tasks, Settings, and future producers would drift or play twice.
2. Play when each toaster renders. Rejected because the global and modal-scoped
   toasters may coexist and one notification could become audible twice.
3. Publish one typed feedback event from the shared notification helper and let
   the global app toaster use the existing Sonaut player. Selected because the
   helper owns severity and stable IDs, while the app owns Web Audio and the
   device preference.

### Recommended integration and before/after steps

The existing sequence remains **action or system state -> notification**. After
the helper publishes the notification, the one global app listener plays the
matching tone when **Sound feedback on this device** is enabled. A repeated
stable notification ID within the five-second default window updates visually
without repeating its tone. The modal-scoped toaster renders the same event but
does not register another sound listener.

The existing task-completion sound preference is generalized to **Sound
feedback on this device** rather than adding another toggle. It controls
confirmed task-completion and in-app notification tones together, remains on by
default, and is immediately reversible. Browser or operating-system push
notifications remain outside this Web Audio behavior.

### State, responsive, accessibility, and data contract

- Error, warning, standard, scoped-dialog, persistent, and actionable
  notifications keep their existing visual, timing, live-region, focus,
  dismissal, and recovery behavior; only the nonverbal tone differs.
- Pointer, touch, and keyboard gestures prime the one shared AudioContext. A
  later asynchronous notification attempts playback without delaying its
  visual publication. Programmatic notifications remain valid when autoplay is
  blocked.
- Turning sound feedback off, unavailable Web Audio, a rejected context resume,
  or unavailable local storage never blocks, delays, replaces, or converts a
  notification into an error.
- Reduced motion continues to govern animation only. Sound has its own explicit
  preference and introduces no speech, score, streak, repeated alarm, or
  color-only status.
- Loading, empty, read-only, rollback, destructive authority, ownership,
  entitlement, server, database, browser-route, application, and MCP contracts
  do not change. Background push delivery does not use these sounds.

### Verification plan

- Unit-test the three recipes exactly, severity mapping, one shared player,
  disabled and failed playback, storage failure, and stable-ID sound
  deduplication.
- Shared UI tests cover message, info, success, warning, error, and action event
  publication while dismiss remains silent. Storybook retains all notification
  variants and adds warning/success coverage.
- App tests cover one global subscription despite a scoped toaster and the
  renamed default-on device preference.
- Production browser checks cover error, warning, and standard notification
  sounds in Chromium and WebKit, plus opt-out persistence at desktop and 375 px
  without focus or layout changes.

## Narrow follow-up: Storybook sound-palette audition

Reviewed: 2026-08-16

### User outcome and frequency

A designer or developer can hear the standard notification, warning, error,
and confirmed-completion tones individually or as one paced sequence in a
single Storybook page. This is an occasional design-system review surface, not
an application destination. Success means the page always plays the same
recipes as production so their pitch, length, spacing, and relative intensity
can be judged together.

### Existing journey and regression surface

The four accepted recipes and one dependency-free Sonaut player currently live
inside the authenticated app, while Storybook intentionally scans only the
shared brand and UI packages. Existing notification and completion journeys do
not change. The regression surface is the shared recipe source, package
boundaries, individual and sequenced playback, keyboard and touch controls,
Storybook desktop and 375 px layouts, unavailable Web Audio, sequence cleanup,
and the production app imports.

The accepted audible-feedback and completion research above remains exact.
This adds a review surface for those decisions and no new product workflow, so
additional external product research would not change the insertion point or
interaction.

### Options and rejected alternatives

1. Copy the recipes and player into a Storybook-only file. Rejected because the
   audition could drift from production while appearing authoritative.
2. Make the Storybook application import source from `apps/app`. Rejected
   because applications must not reach into another application's source.
3. Move the presentation-only player and four recipes to `@uredan/ui`, keep
   production preference and event semantics in the app, and build one
   colocated Storybook story from those exports. Selected because Storybook and
   production then exercise one source without changing runtime ownership.

### Recommended integration and before/after steps

Add **Brand / Sound feedback** to the existing Storybook navigation. The
page leads with **Play all sounds**, followed by one labelled card and direct
play button for standard notification, warning, error, and task completed. The
sequence plays those four sounds in that order with a short pause between them,
shows which sound is active, disables overlapping playback controls, and offers
**Stop sequence**. Individual playback remains one activation. The app's
ordinary action, notification, completion, and Settings step counts remain
unchanged.

### State, responsive, accessibility, and data contract

- Desktop uses a restrained two-column comparison grid; 375 px stacks the same
  cards without horizontal overflow. Buttons retain the shared 44 px touch
  target and visible focus treatment.
- Pointer, touch, Enter, and Space activate the same controls. Visible polite
  status text identifies individual playback, sequence progress, completion,
  stop, and unavailable-audio states; sound is never the only feedback.
- While a sequence runs, Play controls are disabled and Stop remains enabled.
  Starting another sequence is impossible, and unmounting cancels every pending
  timer so a left Storybook page cannot keep emitting sounds.
- Loading, empty, read-only, rollback, destructive, ownership, entitlement,
  persistence, browser-route, application-capability, and MCP states do not
  apply. Web Audio failure leaves the page usable and displays a concise error.
- Reduced motion changes nothing because the page adds no animation. It never
  reads or changes the production device preference and stores no data.

### Verification plan

- Unit-test the shared exact recipes plus sine, reverb, and delay player paths
  after the package move; retain production severity, deduplication, preference,
  and failure tests.
- Storybook interaction coverage exercises every direct Play control, the
  paced sequence, disabled state, Stop cleanup, focus, and unavailable-audio
  feedback.
- Inspect the rendered story at desktop and 375 px, including keyboard-only
  playback and horizontal overflow, then run format, architecture, MCP, lint,
  typecheck, UI/app tests, Storybook build/tests, and product builds.

## 2026-10-05 deferred dismissal and repeated recovery

### User outcome, frequency and existing journey

A user can Undo an archive and immediately archive again, or move between
online and offline state, without the prior notification's dismissal removing
the new recovery message. These occasional rapid retries use the current
non-blocking toast and introduce zero flow steps. Production browser traces
reproduce disappearing List archive/filter and offline status messages. The
installed Sonner implementation defers dismiss to a frame and unmount to a timer;
reusing the same presentation ID during that interval targets the new toast.

### Current pattern evidence and options

The accepted Undo, deduplication, timing, focus and audible-feedback research
above remains the exact pattern. Inspecting the running production-build
Planner/List journeys, existing notification stories and the installed Sonner
source revalidates it; no new external workflow is introduced. Waiting in every
caller would delay messages and still race asynchronous state. Dropping stable
logical IDs would lose active-message deduplication and scoped cleanup. Keep
logical IDs, but give a newly published message a new presentation identity
after dismissal. Updating a still-active message retains its presentation ID.

### State, design and authority contract

Confirm existing brand/UI guides, logo and tokens: no font, color, radius,
markup, placement or animation changes. Desktop, 375 px, keyboard, touch,
reduced-motion, live region, focus return, five-second passive timing and
persistent error/Undo behavior remain unchanged. A dismissal stays silent;
feedback events and the returned ID retain the caller's logical identity.
Unkeyed notifications keep Sonner's generated identity. Internal identities
contain no task data. This presentation-only repair changes no owner,
entitlement, browser/MCP capability, permission, mutation, rollback or
destructive authority. Loading, empty and read-only journeys retain their
existing messages and controls.

### Verification

Before implementation, add shared stories for dismiss-and-republish and
dismiss-before-first-publication. The repeated-lifetime story fails on the
current primitive after observing the prior toast's actual unmount; both pass
with distinct lifetime identities.
Assert active deduplication, new IDs only after dismissal, keyed/global cleanup,
logical feedback IDs and unkeyed behavior in unit tests. Run shared Storybook
interaction/accessibility coverage, then original List archive/Undo/filter and
offline capture/reconnect/reload cases on Chromium/WebKit, desktop and mobile
where applicable. Keep sound, persistence, focus and rollback assertions and
run root gates, builds and the complete release matrix.

Validation receipt: seven shared unit tests and all 518 Storybook interaction
and accessibility cases pass. The original List journey passes three times in
each of the four reference profiles, including its exact unavailable-filter
warning and tone assertions. The original offline journey passes four of six
desktop repetitions, with two WebKit misses of its initial status message.
That independent status issue and the full browser release gate remain open.

### Cold-start delivery refinement

A bounded phase probe confirms that the missing offline case receives the
native offline event, stores an initialized offline replica and publishes its
notification; the message can still be absent in the DOM. The installed Sonner
toaster subscribes after mounting with an empty local list and does not replay
messages emitted before that subscription. Selective application hydration can
make the planner ready before its global toaster. Revalidate this with an
explicit publish-before-mount shared story before changing the primitive.

Keep the existing global/scoped toaster placement. On mounting, replay only
still-active messages addressed to that toaster using Sonner's own public
store; preserve each presentation ID, contents, duration and actions, and
avoid a second feedback event or sound. Dismissed messages must stay absent.
This introduces no waiting step, new surface, ownership change, permission or
MCP capability. Cover cold start at desktop/375 px, scoped isolation, dismissed
messages, one feedback event, existing timing, keyboard recovery and the
original offline capture/reconnect/reload journey.

The publish-before-mount story fails before replay and passes afterwards at
desktop and 375 px, with one feedback event. The scoped story also verifies
that global and already-dismissed messages stay absent. Global cleanup now
marks every stored message dismissed explicitly: Sonner's dismiss-all only
notifies currently mounted subscribers, so it otherwise leaves messages eligible
for replay. All 518 shared interaction/accessibility cases, root checks,
Storybook and production builds pass; the remaining offline case is retained.
