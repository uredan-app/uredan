# Action notifications UX impact

Status: implementation gate

Reviewed: 2026-07-29

Visual composition amended: 2026-08-01

## User outcome and frequency

When a planner or account action fails away from a field that needs correction,
the user sees a compact notification without losing their place or having the
planner reflow. The message identifies what failed, confirms rollback when
relevant, and leaves the original control available for another attempt.

Failed task completion, drag/reorder, checkout, billing-portal opening, and
sign-out are uncommon but can occur anywhere in the active journey. A
cross-list task move also exposes one persistent Undo action. Routine successful
creation, editing, completion, and reordering remain visually quiet because the
changed task or control already confirms the result.

## Existing journey and regression surface

The planner currently inserts a dismissible alert above the day picker for
action failures and a second in-flow status row for move Undo. Those rows shift
the task surface after an action. Settings similarly places checkout,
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
and reorder rollback, cross-list move Undo, billing and sign-out actions,
Storybook, all saved appearance modes, compact day swiping, screen-reader status
announcements, and keyboard focus. The current code, component stories, and
Playwright planner/settings journeys were inspected. A live authenticated
planner was not opened because this worktree has no disposable authenticated
Neon environment; mock journeys cover the interaction boundary.

## Current pattern evidence

### Linear

Linear keeps Undo available across operations and returns the user to the
relevant context. This supports one non-blocking, action-bearing notification
for a reversible move rather than inserting a permanent planner row.

- [Undo actions in Linear](https://linear.app/changelog/undo-actions)

### Todoist

Todoist uses a small Undo popup for a narrow task operation. Uredan adopts the
low-interruption placement but keeps Undo present until explicit dismissal
because Uredan has no separate command history in the MVP.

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
errors remain for eight seconds and can be dismissed. Repeated failures reuse a
stable operation ID instead of stacking. The task-move Undo notification has
one action, remains until Undo or explicit dismissal, and is replaced by a
newer move.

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

### Rejected: success notifications for routine task actions

The optimistic task state already confirms creation, editing, completion, and
reordering. Repeating that result adds noise to a high-frequency planner.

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
5. A successful cross-list move exposes persistent Undo in that same
   notification layer.

The standard-flow step delta is zero. Undo remains one optional recovery action.

## State, responsive, accessibility, and data contract

| State                          | Treatment                                                    |
| ------------------------------ | ------------------------------------------------------------ |
| Routine success                | No notification; changed UI is confirmation                  |
| Passive action failure         | Error notification for 8 seconds, closeable                  |
| Repeated same failure          | Replace by stable operation ID                               |
| Cross-list move                | Persistent neutral notification with one Undo action         |
| Undo pending                   | Dismiss Undo immediately; keep planner controls pending      |
| Undo failure                   | Error notification; authoritative/rolled-back task remains   |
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

- Storybook: passive error, persistent Undo, deduplicated error, dark theme,
  375 px width, keyboard access/focus restoration, and reduced motion.
- Planner E2E: completion/reorder failure rolls back and produces one
  notification; contextual create/date/delete/inspector failures remain inline
  without a duplicate toast.
- Planner E2E: cross-list move shows persistent Undo, Undo restores the exact
  list position, and compact notification gestures do not trigger day
  navigation.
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

## Narrow follow-up: compact shadcn action composition

The user-supplied shadcn notification reference was reviewed on 2026-08-01
against the existing Uredan Sonner implementation and Storybook coverage. The
current action toast reserves a wide close-button column, places a 44 px Undo
button beside wrapping copy, and wraps the action onto a second mobile row.
That makes a simple reversible move look heavier than the task card it
describes.

Action-bearing notifications now use one compact two-column composition:
title and optional description at the left, with one small high-contrast action
aligned at the right. The action remains persistent, deduplicated, and polite.
It does not steal focus. The permanent close-button column is removed from the
resting action-notification layout; its labelled close action appears on hover
or keyboard focus, touch keeps swipe dismissal, and route cleanup still removes
stale actions. Passive failures keep their always-visible labelled close button
and eight-second timeout.

Desktop action buttons use the compact shared-button height. At touch widths
their effective target remains 44 px. Long copy wraps only in the content
column, the action stays aligned, safe-area offsets remain unchanged, and
reduced motion removes the close-affordance transition. Storybook covers
keyboard entry, close and Undo focus, narrow layout, dark mode, and passive-error close behavior;
Planner end-to-end coverage verifies the persistent action and exact Undo.
