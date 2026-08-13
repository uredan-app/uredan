# Offline Quick Add UX impact

Status: implementation gate

Reviewed: 2026-07-29

Decision: [ADR 0014](../adr/0014-advanced-personal-task-workflows.md)

## User outcome and frequency

The user can capture a short task title during a temporary connection loss and
see exactly whether it exists only on this browser, is syncing, needs
attention, or has become a server task. Offline capture is an occasional
fallback for the otherwise frequent global Quick Add flow.

Entry remains the authenticated shell's New task control, app-level `Q`
shortcut, or persistent mobile add action. Success means title-only capture
still takes two actions, the local item cannot be mistaken for a synced task,
reconnect creates it exactly once in Braindump, and an auth or entitlement
conflict never deletes the title.

## Existing journey and regression surface

The accepted online Quick Add defaults to Braindump, submits one
server-authoritative create with an idempotency key, and preserves a failed
draft. Uredan now has the durable, owner-and-session-bound IndexedDB replica,
semantic outbox, sync status, and conflict recovery accepted in
[ADR 0010](../adr/0010-offline-first-task-sync.md). The integration question is
therefore how global title capture joins that system without creating a
second replay path.

The two-action online and offline title flow must match. Optional List,
placement, due, priority, duration, recurrence, reminder, labels, and checklist
fields stay unavailable offline. Adjacent regressions include PWA install and
updates, browser storage, sign-in/sign-out, account switching, trial expiry,
duplicate retry, tab concurrency, background sync availability, offline page
accessibility, and privacy.

The current service-worker, PWA, Quick Add, entitlement, and offline-read-only
guidance supplied the Uredan baseline. Physical intermittent-network and storage
eviction were not exercised during research; implementation requires
deterministic browser automation plus real supported-device checks.

## Current pattern evidence

[Todoist's offline guide](https://www.todoist.com/help/articles/use-todoist-while-offline-4rbaZw)
was reviewed on 2026-07-29. It automatically stores offline changes and syncs
on reconnect, but requires the user to have logged in and launched the web app
before going offline.
[Todoist's browser-storage guide](https://www.todoist.com/help/articles/troubleshoot-browser-storage-issues-in-todoist-TIOWbHDBy)
documents that browser storage is required and unsynced data can be lost when
storage is unavailable or cleared.

[Things Cloud's sync guide](https://culturedcode.com/things/support/articles/2803586/)
was reviewed on 2026-07-29. It keeps local data usable offline and syncs when
connectivity returns.

[Linear's app and offline guide](https://linear.app/docs/get-the-app)
was reviewed on 2026-07-29. It visibly counts pending changes, retries after
restart, and warns that offline edits may overwrite remote work. Uredan avoids
that edit-conflict class by limiting offline mutation to creation with stable
idempotency.

Uredan adopts prior-authentication gating, explicit pending state, durable retry,
and honest browser-storage limitations. It does not claim full offline mode,
general mutation sync, native background guarantees, or invisible conflict
resolution.

## Options and rejected alternatives

1. **Keep all offline surfaces read-only.** Rejected for Quick Add because
   short capture is the one high-value action that has no existing-record merge
   conflict and can be made idempotent.
2. **Add another title-only database and replay worker.** Rejected because it
   would split pending work, account fencing, sign-out, retry, and server
   receipts across two outboxes.
3. **Show queued items as normal optimistic tasks.** Rejected because users
   could reasonably assume the server or another device contains them.
4. **Append title-only Quick Add to the active planner replica.** Selected. It
   reuses the existing atomic projection-plus-outbox transaction,
   owner-and-session activation marker, cross-tab lock, retry, conflict
   recovery, and sign-out fence while preserving capture speed.

## Recommended integration and before/after steps

When the authenticated shell loses connectivity, the same Quick Add Title and
Submit remain available. Add details is disabled with `Available when back
online`. Submission writes a local queue item and announces **Saved on this
device — waiting to sync**. Quick Add resets for another title.

A quiet shell status shows `Offline · n waiting`. Activating it opens an
anchored queue list with title, local creation time, Waiting/Syncing/Needs
attention state, Copy title, Retry, and Delete local capture. It is not a new
route or top-level destination.

Reconnect validates the active replica session and write entitlement, then
uploads its immutable semantic mutations in sequence through the versioned
sync protocol and shared task-creation policy. Success acknowledges the local
mutation and leaves one canonical Braindump task in every qualifying
projection. Network failure leaves it Waiting. Auth, entitlement, or field
rejection changes it to Needs attention and never discards the title.

Step counts:

| Journey                             | Online before | Offline after | Delta |
| ----------------------------------- | ------------: | ------------: | ----: |
| Open Quick Add and submit title     |             2 |             2 |     0 |
| Add optional task field             |            +2 |      disabled |   N/A |
| Inspect pending local captures      |           N/A |             1 |   new |
| Retry a Needs attention capture     |           N/A |             1 |   new |
| Copy title before clearing/sign-out |           N/A |             1 |   new |
| Delete one local capture            |           N/A |             2 |   new |

Delete uses item actions then Delete and offers immediate Undo while the shell
is open. Sign-out, site-data clearing, or uninstall with pending items presents
one explicit warning and Copy all titles action; it does not claim it can
prevent browser-managed eviction.

## State, responsive, accessibility, and data contract

| Concern             | Required behavior                                                                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial/offline     | Offline Quick Add is available only after a successful authenticated online shell load on this browser. Cold unauthenticated offline launch is read-only. |
| Empty               | Zero pending items shows no queue badge. Quick Add still states `Saves on this device until online`.                                                      |
| Waiting             | Show local-only label, pending count, creation time, and no server-task link.                                                                             |
| Syncing             | Disable duplicate manual retry for that item; keep title visible and announce progress without blocking new capture.                                      |
| Error               | Distinguish network retry from storage failure, auth expired, entitlement rejected, validation failure, and server error.                                 |
| Storage unavailable | Do not accept the title as saved. Keep it in the field, show Copy title, and explain that browser storage is unavailable.                                 |
| Disabled/read-only  | Last-confirmed writable users may queue while offline, subject to later server validation. Known read-only entitlement disables queue submission.         |
| Rollback/conflict   | Creation has no field merge. Same-title items stay distinct; retry reuses one idempotency key; rejected items remain local.                               |
| Destructive         | Delete local capture uses direct action plus Undo. Sign-out or local-data clearing with pending items requires an explicit data-loss warning.             |
| Desktop             | Status sits in the authenticated shell; queue is anchored and constrained without covering the full planner.                                              |
| Mobile/touch        | Queue opens above safe-area navigation, uses 44 px actions, works with the software keyboard, and does not cause horizontal overflow.                     |
| Keyboard/focus      | `Q` guard is unchanged. Submit returns Title focus; queue has labelled status rows; delete focuses next, previous, then close trigger.                    |
| Reduced motion      | Status changes use text and live-region announcements; no syncing spinner is required under reduced motion.                                               |

Store the title-only task projection and immutable create mutation in the
existing planner IndexedDB transaction. Do not add a Quick Add database or
copy an owner or bearer token into each row. The replica partition is selected
only after the same-origin session endpoint verifies the opaque HMAC binding
for the current owner and session. Different signed-in accounts cannot open,
enumerate, or submit another partition.

The service worker may cache the data-free shell assets needed to render the
offline planner, but it never fabricates an auth session or server response and
does not intercept or replay task requests. Foreground startup, focus,
reconnect, periodic visible sync, and manual Retry drain the semantic outbox;
Background Sync remains optional.

Each network retry keeps the original mutation ID. The server revalidates
session, owner, entitlement, title, and the mutation receipt. A timeout after
commit returns the existing canonical task on retry. Two tabs use the replica's
shared synchronization lock while server receipts remain the correctness
boundary. Account changes quarantine the old partition. Sign-out and account
deletion atomically check pending work, clear product rows, write the
session-ending fence, and remove the active marker so late tabs cannot recreate
or upload old work.

Provider-neutral `tasks_create` owns idempotent creation. Local persistence,
connectivity, outbox presentation, and session activation are browser adapter
behavior; no MCP client is promised an offline transport.

## Verification plan

- Unit-test replica normalization, atomic task-plus-outbox creation, session
  activation, mutation-ID reuse, cross-tab locking, state transitions,
  copy/delete/Undo, and optional-field guards.
- Integration-test server owner/entitlement revalidation, timeout-after-commit,
  duplicate tab retry, invalid title, expired session, and stable
  canonical response. Include a two-account race where the first account's
  request is in flight while the session and mounted shell change.
- Add Storybook interaction and accessibility coverage for offline empty,
  waiting, syncing, network error, auth/entitlement attention, storage
  unavailable, limit, deletion Undo, narrow mobile, keyboard, and reduced
  motion.
- End-to-end test installed and browser modes at desktop and 375 px: prior
  online bootstrap, offline title capture, reload persistence, reconnect,
  duplicate prevention, two tabs, account switch, expiry, site-data warning,
  storage denial, service-worker update, and focus.
- On supported physical mobile browsers, verify software-keyboard and
  reconnect behavior; report Background Sync/storage limitations explicitly.
- Re-run online Quick Add, all inline composers, optional details, PWA offline
  page, auth, Account, read-only entitlement, Planner/Tasks navigation, and
  task projection updates.

## Narrow follow-up: outside-pointer dismissal

Reviewed: 2026-08-09

### User outcome and frequency

A user can leave the frequent global Quick Add surface with one pointer press
outside it, just as they can with other anchored controls. A partially entered
draft remains available when Quick Add is opened again.

### Existing journey and regression surface

Planner, Tasks, Account, Import, the `Q` shortcut, the mobile add action, close
button, Escape path, retained drafts, offline queue, and nested portalled List,
date, label, duration, and attachment controls were inspected. Today an outside
press has no effect. A document-level click listener would misclassify those
portalled controls as outside. The adjacent regression surface is exact
invoker focus, nested Escape order, underlying task/navigation activation,
online and offline drafts, submit pending state, errors, narrow layout, touch,
and keyboard use.

### Current pattern evidence

The accepted Uredan interaction rule already makes the first outside press
dismiss an anchored surface without also activating the control underneath.
The existing Base UI popup stack already coordinates nested portalled layers.
This is a narrow extension of that exact pattern, so further competitor
research would not change the decision.

### Options and rejected alternatives

1. Add a document click listener in each application route. Rejected because it
   duplicates behavior and closes Quick Add when a portalled child is used.
2. Convert Quick Add to a blocking modal. Rejected because capture is reversible
   and the accepted shell is non-modal.
3. Reuse one shared non-modal Base UI dialog shell with a transparent dismissal
   backdrop. Chosen because it understands nested layers and consumes only the
   first true outside press.

### Recommended integration and before/after steps

Before, cancellation requires Close or Escape. After, one true outside press
also dismisses the shell, preserves the draft, and does not activate the
underlying control. Close and Escape still return focus to the exact invoker;
an outside pointer dismissal does not redirect pointer focus. Nested pickers
close before Quick Add. Standard creation remains open -> enter -> submit, with
zero step delta.

### State, responsive, accessibility, and data contract

Desktop, 375 px, touch, keyboard, reduced motion, loading metadata, empty
metadata, error, disabled/read-only, submit pending, offline, retained-draft,
rollback, and device-local destructive recovery keep their current behavior.
The popup remains labelled `Quick Add`, is not a focus-trapping modal, and
retains the complete draft on dismissal. No task, ownership, entitlement,
server, persistence, capability, or MCP contract changes.

### Verification plan

- Add a shared Storybook interaction covering outside dismissal, no underlying
  activation, retained children, Close/Escape focus return, and a nested
  portalled control.
- End-to-end test Planner and route-owned Quick Add dismissal, retained drafts,
  nested controls, no underlying activation, exact focus return, desktop and
  compact layouts.
- Re-run online/offline capture, errors, read-only, keyboard shortcut, imports,
  formatting, architecture, MCP parity, lint, typecheck, and builds.

## Narrow follow-up: development Strict Mode lifecycle

Reviewed: 2026-08-13

### User outcome and frequency

An authenticated user opening Planner or Tasks in local development remains in
the ordinary online state while the browser and application server are
reachable. React's development checks must not permanently close the
device-local capture store or planner replica. This affects every development
page load; success means healthy synchronization stays invisible and online-only
task properties remain available without a false recovery notification.

### Existing journey and regression surface

The live desktop Planner, the accepted 375 px Planner reference, the Quick Add
hook, replica ownership effects, IndexedDB adapter tests, and browser journeys
were inspected. Edge reported `navigator.onLine === true`, no network
throttling, an active HMR connection, and a successful `/api/sync` request while
the mounted store reported offline and displayed `This offline capture session
is no longer active.` The standard Planner and Tasks journeys should remain
load -> interact, with zero added steps, controls, focus transitions, or
notices.

The regression surface is Planner, Tasks, and route-owned Quick Add mounting;
real unmount and replica replacement; online/offline events; focus-triggered
drain; pending device-local work; sign-out fencing; development Fast Refresh;
and production cleanup. Layout, keyboard, touch, reduced-motion, loading,
empty, read-only, rollback, conflict, and destructive behavior do not change.

### Current pattern evidence

The automatic, invisible healthy-sync pattern and its Todoist, Things, and
Linear evidence remain applicable exactly as recorded above and in
[offline sync UX](./offline-sync-ux.md). This repair introduces no new workflow
or surface, so additional competitor research would not change the decision.
React development Strict Mode deliberately replays an Effect setup and cleanup;
the product resource lifetime must tolerate that replay while retaining real
unmount cleanup.

### Options and rejected alternatives

1. Disable Strict Mode in development. Rejected because it hides unsafe Effect
   ownership and removes an accepted development check from the whole app.
2. Stop closing stores and replicas. Rejected because real unmounts and resource
   replacements would retain IndexedDB, broadcast-channel, and subscription
   resources.
3. Defer owned-resource cleanup through a shared hook and cancel only the same
   resource's pending cleanup when the Effect is immediately re-established.
   Selected because replay preserves the resource, replacement still closes the
   old resource, and a true unmount still closes exactly once.

### Recommended integration and before/after steps

Before, development Effect replay runs setup -> permanent cleanup -> setup on
the same memoized resource, leaving the visible planner falsely offline. After,
the same replay cancels the pending cleanup for that resource; dependency
replacement cleans up the superseded resource, and actual unmount cleans up the
current resource. User steps remain unchanged at zero delta.

### State, responsive, accessibility, and data contract

Desktop and 375 px layouts, pointer, touch, keyboard, focus, and reduced motion
are unchanged because no rendered element changes. Healthy online state keeps
Checklist, Repeat, Reminder, attachments, Status, and other online-only
properties at their existing availability. Genuine offline, storage failure,
read-only, pending, conflict, rollback, and destructive recovery retain their
existing copy and controls. No task data, owner/session binding, entitlement,
sync protocol, database, browser route, capability, or MCP contract changes.

### Verification plan

- Mount the real Quick Add hook under React Strict Mode and assert replay does
  not dispose it or report offline; then unmount and assert one cleanup.
- Unit-test the shared cleanup lifetime for replay, resource replacement, and
  true unmount.
- Remove the browser-test workaround that dismissed the stale-session error and
  assert that error is absent in development-mode Planner.
- Re-run focused unit coverage plus development Playwright at desktop and
  375 px, followed by formatting, architecture, MCP parity, lint, typecheck,
  relevant tests, and the app build.
