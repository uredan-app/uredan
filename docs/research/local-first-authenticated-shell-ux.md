# Local-first authenticated shell UX impact

Status: implementation gate

Reviewed: 2026-08-09

## User outcome and frequency

Planner and Tasks are two views of one local task collection. After the first
validated bootstrap on a browser, opening either view and moving between them
shows the device-local projection immediately. The shared authenticated header,
primary navigation, Braindump disclosure state, and mobile navigation remain
mounted while the route-specific work area changes.

Ordinary task commands complete against IndexedDB before any network work:
capture, title and notes edits, priority, planned time, placement, due date and
time, List assignment, label assignment, completion, and Move to Trash. An
attachment add or removal changes the local descriptor immediately while bytes
transfer or deletion reconciliation continues in the background. Healthy
checking, uploads, queue depth, and recovery never add a spinner, disable the
whole task card, or announce routine progress.

This affects every normal app visit and most task interactions. It adds zero
steps to the existing journeys.

## Existing journey and evidence

The current implementation duplicates the authenticated header and bottom
navigation in `PlannerClient` and `TasksClient`. Each route also owns a
full-page loading shell, so a Planner-to-Tasks transition temporarily replaces
the stable navigation. Both server pages await a complete planner load before
rendering. Tasks then requests its task-system projection again.

The planner replica already makes core create, patch, completion, placement,
and delete commands durable in IndexedDB. Newer task-system fields instead
force an immediate replica synchronization and call their legacy route before
settling. Tasks performs several mutations network-first and marks the complete
task card pending. Shared composer and inspector components show generic
promise progress even when the promise represents a local transaction.

The code, unit tests, Storybook stories, and existing desktop/mobile Playwright
journeys were reviewed. A disposable authenticated Neon environment is not
available in this worktree, so the live signed-in product could not be used;
session, route, replica, and browser behavior use the repository's mock auth,
fake IndexedDB, and Playwright coverage.

This is a direct completion of the interaction accepted in
[offline sync UX](./offline-sync-ux.md): the browser database is the immediate
read/write surface, every task command completes locally, and healthy sync is
invisible. That research already compared Todoist, Linear, and Notion. The
present change revalidates the same automatic local-first pattern rather than
introducing a new workflow.

## Integration options

### Selected: one persistent authenticated shell and one shared replica

A shared authenticated route layout owns the stable navigation. Planner and
Tasks subscribe to the same owner-scoped IndexedDB task collection through the
existing replica protocol. Route loaders provide only server context that
cannot safely be derived locally, then request reconciliation without blocking
the current projection.

Add the newer scalar task fields and semantic organization, label, deadline,
Trash, and attachment-descriptor commands to the same versioned outbox. Do not
create a second browser cache or mutation queue. Local commits publish the
changed projection, restore focus, and return controls to their normal state;
server rejection rolls back only the rejected semantic command and exposes the
existing recovery treatment.

### Rejected: retain separate route clients and prefetch them

Prefetching may shorten a warm navigation but leaves duplicate navigation,
duplicate replica activation, and network-first task fields. It does not make a
cold or offline transition deterministic.

### Rejected: cache task-system HTTP responses

Response caching cannot atomically pair a local projection with a durable
mutation, cannot protect account switching, and creates a second source of
truth beside the accepted replica.

### Rejected: remove visual pending states without changing persistence

Hiding a spinner while still waiting for the server only disguises latency and
can lose a just-entered command on refresh. The interaction is instant only
after the local entity and outbox record commit atomically.

## Before and after

Before:

1. Navigate from Planner to Tasks and replace the complete page with a loading
   shell.
2. Await server tasks and metadata, mount a second navigation, then render.
3. Perform some task actions, disable the card or editor, and wait for the
   network response.

After:

1. Activate Tasks while the authenticated shell stays mounted.
2. Render the local task projection in the new route work area while secondary
   List, label, and saved-view catalogs refresh in the background.
3. Perform the same task action; one IndexedDB transaction updates the task and
   outbox, then background reconciliation begins without a healthy-state notice.

The standard-flow step delta is zero.

## State and interaction contract

- **Loading:** keep the shell and last safe local projection mounted. A first
  browser bootstrap may skeleton only the task work area while validating the
  session and downloading the initial replica.
- **Empty:** show an empty state only after local hydration establishes that the
  selected projection has no tasks. Background refresh never flashes empty.
- **Offline:** cached Planner and Tasks remain readable. Mutations stay enabled
  only while the validated local entitlement lease permits them.
- **Healthy sync:** no checking notice, pending count, spinner, `aria-busy`, or
  card-wide disabled state.
- **Local storage failure:** retain the user's input and show the existing
  unsafe-storage recovery alert; do not claim the command is saved.
- **Server rejection or conflict:** restore/rebase only the affected semantic
  field, retain recoverable values, and keep unrelated task controls active.
- **Read-only:** preserve visibility and explain why mutation controls are
  unavailable. Local-first behavior never grants entitlement.
- **Destructive:** Move to Trash is an immediate recoverable local command with
  Undo. Permanent deletion retains its named confirmation and may show progress
  because the server-authoritative irreversible result cannot be represented as
  a recoverable local command.
- **Attachments:** show a local pending descriptor immediately. Upload failure
  affects only that descriptor and offers retry/remove without disabling the
  task.
- **Focus and input:** pointer, touch, and keyboard use the same local command.
  Route navigation preserves focus in persistent navigation; task mutation
  keeps focus in the initiating projection or uses the documented row fallback.
- **Responsive:** the desktop header and mobile bottom navigation remain
  structurally stable at 375, 768, 1280, and 1440 px. Planner-only week controls
  occupy a route-owned slot and disappear without remounting the shared shell.
- **Reduced motion:** local projection changes are immediate and do not add a
  progress animation.

## Regression surface and verification plan

- Unit-test protocol compatibility, atomic task-plus-outbox writes, new semantic
  commands, rejection rollback, and late acknowledgement protection.
- Component-test composers and inspector controls to prove a locally completed
  command does not expose a routine loading state or lock the card.
- Route-test that Planner and Tasks consume the shared local projection without
  awaiting duplicate task loads.
- In Playwright, move Planner to Tasks and back at desktop and 375 px mobile,
  assert the authenticated navigation node remains mounted, and assert cached
  tasks render while reconciliation is delayed.
- Exercise Braindump capture, priority, label, due date, List, completion, and
  Move to Trash with delayed/offline transport; reload and verify the local
  projection survives, then reconnect and verify convergence.
- Re-run keyboard, touch, focus fallback, duplicate projection, read-only,
  storage failure, conflict, account switching, sign-out, dark/light selection,
  reduced-motion, and accessibility coverage.

## Amendment: local-first command gaps (2026-11-07)

Reviewed: 2026-11-07

A code audit on 2026-11-07 found commands that still wait on the network or
block unrelated task work, contrary to the contract above. This amendment
restores the accepted behavior using only the replica operations that already
exist (`create`, `patch`, `setCompletion`, `correctCompletedTimeline`, `place`,
`assignList`, `setLabels`, `delete`). It adds no step, modal, destination, or
duplicate control. Backlog IDs refer to the local-first improvement backlog.

### User outcome and frequency

Bulk List and label changes, same-day reordering, Duplicate, global Quick Add,
calendar-event capture, opening task details, and the daily planning ritual
finish as soon as the local transaction commits. One pending save no longer
locks every other card. A brief network failure while verifying the session
recovers by itself. These are daily, high-frequency interactions.

### Existing journey and regression surface

| Item  | Before                                                                                                                                                                            | After                                                                                                                                    |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| LF-09 | Tasks bulk List assignment, bulk Add label, and same-day reorder waited on a PUT. Reorder was disabled offline.                                                                   | They commit through replica `assignList`, `setLabels`, and `place`. Checklist children use the canonical route.                          |
| LF-10 | Duplicate was disabled offline and waited on 3-5 requests.                                                                                                                        | The copy is created locally with its List and global labels. The checklist and List-scoped labels follow online.                         |
| LF-11 | Global Quick Add POSTed whenever online. Offline it kept only the title.                                                                                                          | It always writes the replica first with the same fields as Planner Quick Add.                                                            |
| LF-12 | Creating a task from a calendar event awaited a full sync before focus moved.                                                                                                     | Focus and the announcement follow the server create. The sync runs in the background.                                                    |
| LF-21 | A Lists refetch made List views read-only until it resolved. Offline it never resolved.                                                                                           | A cached catalog counts as resolved, so the view stays writable.                                                                         |
| LF-22 | A List save or bulk action silently ignored completing or trashing any task.                                                                                                      | Only the tasks in the bulk action wait. A blocked attempt is announced.                                                                  |
| LF-23 | Opening task details, a checklist, or a repeat popover ran a sync queued under the task's key, delaying local edits.                                                              | Opening syncs only for a task whose create is still uploading, outside the task queue. Writes sync just before the canonical call.       |
| LF-24 | Move to tomorrow waited on two preference reads. Braindump sort waited on the completed-task fetch. One placement locked all cards. The ritual's busy flag blocked replica edits. | Cached preferences and replica rows are used. Placement locks only the moving tasks. The ritual blocks controls only while a step saves. |
| LF-25 | "This task is still being saved" ended a server-backed property change on a just-created task.                                                                                    | The change waits for the create acknowledgement, with bounded retries, then continues.                                                   |
| LF-26 | "Lists/Labels could not be loaded" appeared offline although the cached catalog was in use.                                                                                       | The notice appears only when no cached catalog exists.                                                                                   |
| LF-28 | One failed `/api/sync/session` request left Planner read-only until manual Retry and disabled the cold offline shell.                                                             | Activation retries with backoff and on reconnect. A transient failure no longer marks the activation as failed.                          |

Adjacent journeys that must not regress: Planner and Tasks drag and drop,
keyboard moves, inspector editing, Trash with Undo, the conflict review,
read-only entitlement, sign-out fencing, and offline capture review.

### Current pattern evidence

This is the interaction already accepted in
[offline sync UX](./offline-sync-ux.md), whose Todoist, Linear, and Notion
evidence was revalidated on 2026-08-27. All three treat ordinary edits as
local and reconcile in the background. The amendment closes gaps between
Uredan's code and that accepted pattern and introduces no new workflow, so
further external research would not change the decision.

### Options and rejected alternatives

- **Selected:** route existing commands through existing replica operations,
  scope disabled states to the affected tasks, and run server-only follow-ups
  after the local commit.
- **Rejected: keep network-first and add optimistic placeholders.** A refresh
  would lose the command, and the controls would still wait.
- **Rejected: add mutation kinds now (List order, checklist, List-scoped
  labels).** These are additive protocol changes owned by a later wave. Reorder
  inside a List stays online and unchanged here.
- **LF-25, rejected: fail fast with a better message.** It is still a dead
  end. **Rejected: a durable queue of canonical operations.** It would duplicate
  the outbox. **Selected:** trigger a fresh sync and wait, bounded, for the
  create acknowledgement. The control already shows its normal progress. A
  rejected or conflicted create, or a timeout, fails with the existing error
  treatment. Offline, the existing "unavailable while offline" message applies.

### Recommended integration and before/after steps

The standard-flow step delta is zero for every item. Duplicate offline moves
from "unavailable" to one step, and its follow-up notice is non-modal.

### State, responsive, accessibility, and data contract

- **Offline:** bulk List, bulk global label, same-day reorder, Duplicate,
  Quick Add, ritual task edits, and Braindump sort work locally. Duplicate
  shows a non-modal warning when the source has a checklist or List-scoped
  labels that cannot be copied until the device is online.
- **Loading:** a Lists refetch never replaces a cached catalog with a
  read-only state. First load without a cache keeps the existing behavior.
- **Error:** a replica write failure rolls back only that command's projection
  and uses the existing error notice. A follow-up failure after Duplicate
  shows the existing "Task duplicated with fewer details" warning.
- **Disabled:** saving a List or bulk action disables only the affected task
  controls. A blocked action is announced through the existing live region.
- **Read-only:** entitlement read-only is unchanged. Activation retry never
  grants write access before the server verifies the session.
- **Keyboard, touch, focus:** the same commands serve pointer, touch, and
  keyboard. Focus behavior is unchanged. Calendar-event capture moves focus
  once the server create returns, without waiting for the sync.
- **Narrow viewport and reduced motion:** no layout change. No new progress
  animation.
- **Data:** the server stays authoritative. Replica rejections roll back
  through the existing conflict path. Tasks the replica does not hold
  (checklist children) fall back to the canonical route.

### Verification plan

- Unit tests: create-acknowledgement waiting, the queue settle helper,
  replica-backed duplication, activation retry classification and backoff,
  same-day placement index derivation, and catalog-resolved read-only logic.
- Component test: Tasks completes a task while a bulk save is pending.
- Playwright (one worker): offline Duplicate and offline bulk List assignment
  in Tasks.
- Re-run Planner and Tasks unit suites, and the e2e smoke suite for Braindump,
  drag and drop, properties, and sync.

## Amendment: replica cost, one sync leader, and atomic commands (2026-11-28)

Reviewed: 2026-11-28

Backlog items LF-29, LF-30, and LF-37, plus the Wave 2 atomic multi-mutation write. The
implementation contract is in
[Offline Planner replica modules](../offline-planner-replica.md#incremental-projection-one-replica-per-tab-and-the-sync-leader).
It adds no control, step, modal, destination, or copy, and the storage and protocol are unchanged.

### User outcome and frequency

Every local command (completing, editing, moving, capturing) commits and renders in about a
millisecond instead of tens, with thousands of tasks and completed history, because the replica
no longer rereads and rebuilds every task. Several open tabs send one sync request per change
instead of one per tab. Canonical results such as a status change survive a reload before the
next pull. These are the most frequent interactions in the product.

### Existing journey and regression surface

| Item     | Before                                                                                                                                                          | After                                                                                                                                      |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| LF-29    | Every command and sync reread, resorted, and replaced every task, so every card re-rendered.                                                                    | Only changed rows are read, written, and replaced. Unchanged days keep their objects.                                                      |
| LF-30    | Planner opened two replicas, and Tasks and global Quick Add one each. Every tab polled and synced after every peer's change.                                    | One replica per tab and one sync leader per owner and session. Other tabs ask it to sync. The healthy glyph and sync details show in each. |
| LF-37    | Canonical online results lived only in Planner memory until the next pull and were merged back on every snapshot.                                               | They are written into the replica as server state; the Planner reads only the replica.                                                     |
| Wave 2   | Quick Add and Duplicate committed the task, its List, and its labels as three transactions. A later failure left the task without them, with a Retry follow-up. | They commit as one transaction. A storage failure saves nothing and uses the existing creation error; nothing is half-created.             |
| Multiple | Planner's multi-task move and Tasks' bulk List and label changes committed one transaction per task.                                                            | One transaction each.                                                                                                                      |

Adjacent journeys that must not regress: Planner and Tasks drag and drop, keyboard moves,
inspector editing, Quick Add (Planner, Tasks, and global), Duplicate, Trash with Undo, the
conflict and queue review, the sync activity glyph and inspector, the recovery notice,
read-only entitlement, sign-out fencing, account switching, offline shells, and offline capture
review.

### Current pattern evidence

The accepted [offline sync UX](./offline-sync-ux.md) (Todoist, Linear, and Notion evidence,
revalidated on 2026-08-27) and the
[sync freshness brief](./sync-freshness-and-background-drain-ux.md) for ADR 0057's leader tab
already govern these interactions. Nothing here is a new workflow, so further external research
would not change the decision.

### Options and rejected alternatives

- **Selected:** an in-memory projection maintained from the rows each write commits, a Web Lock
  leader per owner and session, and atomic multi-record writes.
- **Rejected: memoizing the existing full rebuild.** It still rereads every row and would still
  replace every task on each change.
- **Rejected: a leader that only polls while other tabs keep uploading.** Every tab would still
  sync after every change, which is the cost LF-30 removes.
- **Rejected: keeping per-step Quick Add details with a Retry.** A half-created task is a worse
  outcome than an all-or-nothing save; the Retry now appears only for a List whose version this
  device does not know.

### Recommended integration and before/after steps

The standard-flow step delta is zero for every item.

### State, responsive, accessibility, and data contract

- **Healthy:** the transient sync glyph animates in every open tab while the leader syncs, and
  each tab's sync details list the leader's syncs, as each tab used to list its own.
- **Offline:** unchanged. Offline shells never lead or forward.
- **Error:** a failed sync shows the existing recovery notice in every tab. A follower whose
  leader does not answer within 1.5 seconds syncs itself. A storage failure in Quick Add or
  Duplicate saves nothing and shows the existing creation error.
- **Loading:** a tab that reuses the open replica, such as after moving from Planner to Tasks,
  shows its tasks without reopening storage.
- **Keyboard, touch, focus, narrow viewport, reduced motion, read-only, destructive:** no control
  or focus path changes. Read-only entitlement still blocks every replica write.

### Verification

- **Unit:** projection equivalence and identity, keyed peer reloads and the legacy full reload,
  rebase writing only changed rows, both atomic-write shapes, canonical write-through and its
  version guard, leader election, forwarding, failover, `versionchange`, the acknowledgement
  fallback, interval coalescing, relayed sync details, and the tab registry.
- **Playwright, Chromium:** `sync-leader-tabs.spec.ts` (three live-mode tabs, one request per
  change, failover) and the Planner, Tasks, instant-navigation, and layout suites with one worker.
- **Benchmark:** the opt-in 5,000-task replica benchmark, with before and after numbers in the
  module documentation.
