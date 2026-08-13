# Global Quick Add UX impact

Status: implementation gate

Reviewed: 2026-07-29

Decision: [ADR 0013](../adr/0013-personal-task-system-and-navigation.md)

Extended by:
[offline Quick Add UX](./offline-quick-add-ux.md) under
[ADR 0014](../adr/0014-advanced-personal-task-workflows.md)

## Planner entry and desktop anchoring addendum

Reviewed: 2026-08-13

### UX impact brief

The Planner header's **New task** button and the application-level `Q` shortcut
are two invokers for the same Quick Add command. Both open the existing
non-modal panel, focus Title, and return focus to the exact invoker on Escape.
The header button no longer redirects focus to the selected day's contextual
composer; that composer remains available in its day column for deliberate
in-context capture. This removes inconsistent behavior without adding a step.

On desktop, measure the visible New task trigger and place the panel one compact
space below it, aligned to its right edge and clamped inside the viewport.
Recalculate on resize and scroll. Mobile retains the accepted bottom-attached
surface and safe-area behavior. If a keyboard invocation has no measurable
trigger, use the header trigger as the return and anchoring reference.

The existing Todoist, Things, and Sunsama evidence above was revalidated for
this exact pattern: one title-first capture command with equivalent pointer and
keyboard entry. A second Planner-only command or a viewport-fixed panel lower
than its trigger would add ambiguity or visual separation and is rejected.

Loading, empty, pending, error, read-only, offline, destructive, focus,
keyboard, touch, narrow-viewport, and reduced-motion behavior remain owned by
the existing Quick Add surface. Verification must activate New task and `Q`
from Planner, assert the same panel and focused Title, verify its desktop anchor
against the trigger bounds, and re-run contextual day-composer capture so the
local workflow remains reachable.

## User outcome and frequency

The user can capture a thought from any authenticated Uredan route without first
navigating to Planner or deciding where the work belongs. This is a frequent,
time-sensitive action. It should preserve the page behind it, accept a title
immediately, and put the task in Braindump unless the user deliberately adds
more information.

Entry is the authenticated header's **New task** control, the app-level `Q`
shortcut on desktop, or one persistent mobile add action. Success means a
title-only task is durably created in two actions, repeated capture remains
available, and failure never loses the draft or creates a duplicate.

## Existing journey and regression surface

Uredan currently provides inline composers under day, weekly Backlog, and
Braindump headers. The header New task control and mobile add control focus the
composer for the selected planner destination. Enter creates and keeps capture
available; Command/Ctrl + Enter creates and opens the inspector; Escape clears
and leaves the composer.

That is efficient inside Planner but unavailable from Account or the planned
Tasks library. A page-dependent global control also makes its destination
unclear once one canonical task can appear in several projections.

The current title-only capture takes two actions: focus the visible composer,
then submit the title. Contextual capture, selected week/day, browser history,
inspector state, mobile bottom navigation, keyboard shortcuts, overlay focus,
read-only entitlement, offline behavior, duplicate submissions, and
optimistic failure are adjacent regression surfaces.

The current journey was inspected in the planner client, shared composer and
stories, focus helpers, mobile layout, and end-to-end capture, accessibility,
and failure tests. A live account and an operating-system global shortcut were
not tested. This design is intentionally app-global only; native background
capture remains out of scope.

## Current pattern evidence

### Todoist

[Todoist's official keyboard-shortcut guide](https://www.todoist.com/help/articles/use-keyboard-shortcuts-in-todoist-Wyovn2)
and
[task guide](https://www.todoist.com/help/articles/introduction-to-tasks-080OAXric)
were reviewed on 2026-07-29. They expose a keyboard Quick Add path, keep the
title primary, and allow optional task properties before submission. Uredan
should borrow discoverable fast capture and progressive fields, not natural
language parsing, recurrence, or project-heavy defaults. Uredan's later accepted
flat-label model may reuse the progressive details region for optional
assignment, but labels never enter the title-first default.

### Things

[Things' official Quick Entry guide](https://culturedcode.com/things/support/articles/2249437/)
was reviewed on 2026-07-29. It demonstrates the value of opening capture
without leaving current work and restoring the prior context after entry.
Things can invoke a native window outside the application; a browser product
cannot honestly offer that capability, so Uredan limits the shortcut to its
focused authenticated shell.

### Sunsama

[Sunsama's official task-creation guide](https://help.sunsama.com/docs/usage-guides/tasks/creating-tasks/)
was reviewed on 2026-07-29. It supports rapid title-first entry plus optional
planning details. Uredan keeps its existing inline contextual composers and
uses one lighter non-modal global surface instead of adopting a blocking
capture dialog.

Official documentation was used instead of live paid accounts. Shortcut
availability is treated as pattern evidence, not proof that browser, native,
and operating-system command scopes are equivalent.

## Options and rejected alternatives

1. **Keep focusing the selected destination's inline composer.** Rejected as
   the global contract because it does not work from Tasks or Account and can
   silently change destination with page context. It remains correct for
   contextual inline capture.
2. **Navigate every global add request to Braindump.** Rejected because it
   destroys the user's current view, adds a return step, and makes rapid
   capture feel like organization work.
3. **Open a centered multi-field dialog.** Rejected because a blocking form
   adds interruption and makes optional decisions look required.
4. **Use one non-modal Quick Add surface owned by the authenticated shell.**
   Selected. It preserves context, gives desktop and mobile one behavior, and
   defaults safely while progressively exposing optional fields.

## Recommended integration and before/after steps

The authenticated shell owns a single Quick Add instance. On desktop it opens
as an anchored, non-modal panel from **New task**; `Q` opens the same panel and
focuses Title. On mobile the persistent add action reveals the same composer
in a bottom-attached region above navigation and the safe-area inset. It does
not navigate or obscure the complete viewport.

The first view contains Title and a quiet **Add details** disclosure. Enter
creates the task and resets Title for another capture. Command/Ctrl + Enter
creates and opens the new task's inspector while preserving a return path to
the originating route. Escape closes the innermost picker first, then closes
Quick Add and returns focus to the invoking control. A non-empty unsaved draft
is retained when the panel closes, while navigating among authenticated routes,
and across a same-session reload. The owner-and-session-bound recovery contract
is defined in
[Task draft and startup continuity UX](./task-draft-and-startup-continuity-ux.md).
Successful creation, **Clear draft**, sign-out, and account deletion discard it
without adding a confirmation dialog.

Quick Add always starts with:

- List: Braindump (`list_id = null`);
- execution placement: none;
- due date/time: none;
- priority and duration: unset.

Add details progressively exposes List, Plan, Due, Priority, Duration, and
existing Labels.
Choosing a planned day or weekly Backlog moves the new task out of the
Braindump no-placement view while preserving the selected List. Inline day,
Backlog, List, and Braindump composers continue to inherit their visible
destination; they are not reimplemented inside Quick Add.

Step counts:

| Journey                                     | Before | After |    Delta |
| ------------------------------------------- | -----: | ----: | -------: |
| Contextual inline capture                   |      2 |     2 |        0 |
| Header capture while Planner is visible     |      2 |     2 |        0 |
| Capture from Tasks or Account               |    N/A |     2 |      new |
| Keyboard capture from a non-editing surface |    N/A |     2 |      new |
| Add one optional field before submit        |    N/A |    +2 | optional |
| Apply an existing label before submit       |    N/A |    +2 | optional |

The two actions are invoke/focus Quick Add, then submit the title. Clicking New
task and pressing `Q` are alternate entries to the same command, not duplicate
destinations or separate forms.

`Q` fires only when the authenticated document owns focus and no input,
textarea, select, contenteditable, dialog, popover, menu, drag operation, or
modified shortcut owns the event. It is shown in the New task accessible
description and desktop tooltip. Mobile does not display an inapplicable
keyboard hint.

## State, responsive, accessibility, and data contract

| Concern            | Required behavior                                                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading            | The shell and page behind Quick Add stay rendered. Optional List and label data has a local skeleton; Title remains available for default capture.                        |
| Empty              | Title is blank, focused, and labelled. Add details remains optional; no destination decision is demanded.                                                                 |
| Validation         | Empty or whitespace-only titles do not submit. Associate concise field feedback and keep focus at the first invalid control.                                              |
| Pending            | Disable duplicate submit for that draft, retain every value, and expose a quiet saving state without blocking the page behind it.                                         |
| Error              | Keep the complete draft and Title focus, announce that the task was not added, and provide Retry. Do not close the surface or add an optimistic row.                      |
| Read-only          | New task and `Q` are disabled with one entitlement explanation. Existing tasks and navigation remain readable.                                                            |
| Offline            | After prior online authentication, title-only capture enters the active planner replica and semantic outbox defined by ADRs 0010 and 0014. Optional fields stay disabled. |
| Success            | Announce the saved task and Braindump or chosen List. Reset the form; update every qualifying visible projection from the authoritative response.                         |
| Cancellation       | Escape returns focus to the exact invoker. Closing and same-session reload retain the draft; Clear draft requires no confirmation.                                        |
| Destructive        | Quick Add has no destructive action and no confirmation modal.                                                                                                            |
| Desktop            | Anchor to New task, constrain height, keep the background operable, and avoid covering the active task or inspector when space allows.                                    |
| Mobile and touch   | Keep 44 px targets, the software keyboard, bottom navigation, and safe-area inset from overlapping Title or Submit.                                                       |
| Keyboard and focus | Focus Title on entry; preserve logical Tab order; Escape unwinds nested surfaces; never steal keystrokes from editing or another overlay.                                 |
| Reduced motion     | Reveal and close immediately without translation; success uses text announcement rather than animation.                                                                   |

Each submit carries client-generated idempotency keys bound to the normalized
draft. Retrying the same failed submission reuses the task-create key and, when
labels are selected, the label-assignment key; editing the draft creates new
keys. Online Quick Add creates the canonical task first, then applies its label
IDs through the canonical versioned label-assignment capability. If task
creation succeeds but assignment does not, the successful task draft clears
and a separate **Retry labels** action retains the original task ID, task
version, label set, and assignment key. Editing a new draft cannot replay or
duplicate that task. Replaying either committed step returns the authoritative
current task or assignment. The server validates every optional field, derives
the owner from the authenticated session, applies an explicit owner predicate,
and returns the one canonical task.

For online submission, the client does not clear the draft until the
authoritative success response. Offline title-only submission clears Title
only after the device-local queue write succeeds and remains visibly pending
until server reconciliation. If one optional field is invalid, no partial task
is created. On server success, a Braindump instance appears because List is
null; planned, Backlog, due, or smart-view instances also appear when selected
properties qualify. Focus remains in Quick Add for repeated capture unless
Command/Ctrl + Enter requested the inspector.

Provider-neutral task creation accepts the same fields and idempotency
contract. `Q`, anchoring, and focus behavior are browser-shell concerns; the
default Braindump organization and validation are application behavior.

## Verification plan

- Unit-test shortcut guards, initial defaults, draft retention and clearing,
  nested Escape behavior, field validation, idempotency-key reuse and
  rotation, projection updates, and isolated optimistic state.
- Integration-test authenticated ownership, entitlement rejection, duplicate
  retries, timeout-after-commit, invalid optional fields, List/placement
  independence, and server-authoritative task responses.
- Add Storybook interaction and accessibility coverage for default,
  details-expanded, pending, validation error, server error, read-only,
  retained draft, narrow mobile, software-keyboard-safe layout, and reduced
  motion.
- End-to-end test New task and `Q` from Planner, Tasks, Braindump, and Account;
  title-only capture; all optional fields; repeated entry; Escape and focus
  return; shortcut conflicts; offline/read-only behavior; retry without
  duplicates; and simultaneous projection updates at desktop and 375 px.
- Re-run every contextual composer, selected week/day behavior, inspector
  opening, mobile navigation, browser Back, task ordering, entitlement,
  accessibility, layout, reduced-motion, and failure-rollback journey with no
  added standard-flow step.
