# ADR 0056: Offline task attachments

- Status: Accepted
- Date: 2026-11-08 (proposed); accepted 2026-11-28
- Extends:
  [ADR 0024](./0024-task-attachments-and-private-files.md),
  [ADR 0025](./0025-unified-local-first-authenticated-shell.md), and
  [ADR 0055](./0055-multi-entity-offline-replica-and-outbox.md)
- Related: [ADR 0010](./0010-offline-first-task-sync.md) and
  [ADR 0012](./0012-mcp-first-application-access.md)
- Backlog items: LF-18, with LF-20 for the Files view
- UX brief: [Offline task attachments](../research/offline-task-attachments-ux.md)

This record is a proposal. ADR 0025 already accepts "locally visible attachment
descriptors while upload or removal reconciles". This ADR designs that promise
and records the choices it needs. The decisions that need acceptance are listed
at the end.

## Context

Attachments are online-only today:

- **Capture.** The shared `TaskComposer` blocks submit while offline when
  files are staged, and disables its attachment controls.
- **Upload after capture.** When a task is captured into the replica online,
  Planner and route Quick Add wait for the create acknowledgement, then upload
  each file and finalize it. The upload uses `@vercel/blob/client` with a token
  from `/api/task-attachments/upload`. The token is valid for ten minutes and
  bound to the owner, task, attachment ID, file name, and content type. The
  stored path gets a random suffix. Finalizing is
  `POST /api/task-attachments` (`attachments.add`), which already takes a
  caller-generated `attachmentId` and inserts the row idempotently.
- **Inspector.** Adding returns early while offline. Remove checks only
  read-only state, not connectivity, so offline it fails at the request.
- **Reads.** The inspector attachment list and the Tasks **Files** view are
  server reads only. The replica has an `attachmentThumbnails` cache, and each
  task carries one `attachmentPreview`.

The server stores metadata in `task_attachments`, which has no upload state.
Content lives in a private Blob store. Objects that never get a metadata row
are swept through `task_attachment_cleanup`.

## Decision

### Descriptors

Add an `attachment` entity kind under ADR 0055: `id`, `taskId`, `filename`,
`contentType`, `sizeBytes`, and `createdAt`. An `attachments` replica store
indexed by `[ownerId+taskId]` holds them. Every writer of `task_attachments`
records an entity change: add, remove, permanent task deletion, and account
cleanup. The inspector list and the **Files** view read descriptors from the
replica, so they work offline. Content that was already uploaded is not cached
for offline use in this decision. Offline, opening it shows the existing
"available when online" state; the thumbnail cache still shows previews it
already holds.

(Clarified on 2026-12-12 during the schema 7 review. Like every ADR 0055
entity store, `attachments` holds only rows the server sent: a history reset
marks them provisional, and a complete snapshot removes the ones it does not
contain. A file still waiting to upload therefore has no row there. Its
descriptor is its queued `attachment-add` record, which already carries every
descriptor field, and the inspector and **Files** view fold queued records over
the stored rows. A local row would be deleted by the next complete snapshot
and leave its blob orphaned. No decision below changes.)

A descriptor has one local state that the server never sees:

- `pending`: the file is stored on this device and not yet uploaded;
- `uploading`: an upload is in progress;
- `uploaded`: the object is in Blob storage and the finalize mutation is
  queued;
- `synced`: the server acknowledged the attachment, and the local copy is gone;
- `removing`: removal is queued;
- `needs-attention`: the server refused it; Review explains why.

### Local file storage

- **Store.** Files waiting to upload live in a new `attachmentBlobs` store,
  keyed `[ownerId+attachmentId]`, as `Blob` values with their size and
  SHA-256. They are never written to Cache Storage.
- **Two-step write.** Writing a file is separate from the task command:
  1. One transaction writes the blob with state `staged`.
  2. One transaction writes the `attachment-add` outbox record, which carries
     the descriptor, and the task's preview fields.

  A quota failure in step 1 therefore affects only that file. It shows a
  field-scoped error, "Not enough space on this device to keep this file until
  it uploads". It does not set the replica-wide unsafe-storage state, because
  tasks and the outbox are still safe. A failure in step 2 uses the existing
  storage-failure mapping. A startup sweep deletes only `staged` blobs that no
  `attachment-add` record refers to, in either the outbox or `conflicts`. A
  rejected, conflicting, or set-aside add moves to `conflicts`, so its
  `stored` or `uploaded` blob stays for **Save file** and **Upload again**.

  (Clarified on 2026-12-13 while queueing files on the device: the sweep also
  deletes a `stored` or `uploaded` file that no `attachment-add` record refers
  to, in the outbox or `conflicts`. A file becomes `stored` in the same
  transaction as its add, so such a file can no longer be sent or reviewed.
  Acknowledgement, Undo of an unsynced capture, and Review's Discard delete the
  file in their own transaction; any other path that drops an add leaves its
  file to the sweep. Only a `staged` file waits, for a grace period, in case
  another tab is between its two steps. The sweep runs at the start of each
  transfer run, which includes the first sync after startup. Retry of a refused
  add (**Upload again**) uploads the file again even when an earlier upload
  succeeded, because the server may have queued that object for deletion. Step
  2 writes the task's preview fields once the commands that show pending files
  ship; until then a task's preview changes when the server's row arrives. No
  decision changes.)

- **Budget.** ADR 0024's bounds still apply: 25 MB per file and 20 attachments
  per task. Files waiting to upload may use at most 200 MB, or 20% of the quota
  that `navigator.storage.estimate()` reports, whichever is smaller. A file over
  the budget is refused before it is written, with the same field-scoped error.
  When `estimate()` is unavailable, the 200 MB cap alone applies.
- **Durability (LF-04).** Pending files count as unsynced work. The replica
  requests persistent storage while any are pending, as it does for a non-empty
  outbox. The oldest pending file also feeds the existing three-day durability
  warning. Under quota pressure the thumbnail cache is released first, as
  today. A blob is deleted as soon as its finalize mutation is acknowledged.
  Browser eviction removes blobs and the outbox together, because they share an
  origin.

  (Clarified on 2026-12-20 after measuring Chromium and Chrome: releasing the
  thumbnail cache does not make room for a file in the same session. Deleted
  IndexedDB data, even a whole deleted database, is reclaimed only once the
  page that wrote it has gone, and the estimated usage rises after a release.
  So a file the device has no room for is refused with the field-scoped error,
  and the cached thumbnails are kept. The cache is still released when a
  thumbnail's own write fails, as today. The measurements are in the
  2026-12-20 record of `docs/research/offline-task-attachments-ux.md`. WebKit
  and Firefox were not measured.)

  (Clarified again on 2026-12-21: the page going away is necessary but not
  enough. Deleted data came back only when the browser compacted the database,
  which happened in 1 of 10 measured releases, after a restart with the page
  closed for two minutes. Kept rows never came back. So releasing the cache
  still frees nothing in the same session, but it is the only way a later
  session gets the space. The decision above is unchanged; the measurements
  are in the 2026-12-21 record of the same research document.)

### Upload queue

- **Finalize through sync.** Finalizing becomes a task-addressed outbox
  mutation, `attachment-add`: `attachmentId`, `filename`, `contentType`,
  `sizeBytes`, `sha256`, and the uploaded `pathname`. It goes through
  `/api/sync`, so it gets a receipt, a revision, ordering behind the task's
  create, and the existing conflict review. The server calls `attachments.add`,
  which still verifies the object at the expected owner and task path.

  (Clarified on 2026-12-12 while registering the kinds: they are named
  `add-attachment` and `remove-attachment`, and this ADR's `attachment-add` and
  `attachment-remove` mean them. ADR 0055 names an entity mutation kind
  `<entity kind>-<operation>`, and `attachment` is an entity kind, so the
  original names would read as entity-addressed. Both kinds address the task.
  No decision changes.)

- **Gating.** An `attachment-add` record is held back until its blob has
  uploaded. Other mutations, including later ones for the same task, are not
  blocked by a waiting upload; only mutations that reference the attachment
  wait.
- **Transfer.** The sync engine runs the uploads, under the same Web Lock as
  sync, at most two at a time, and only while online. An upload starts only
  after the task's create is acknowledged, because the token route checks that
  the task exists. Each transfer requests a fresh token and uploads the local
  blob, then records the returned `pathname` on the blob record in one
  transaction. The descriptor moves to `uploaded`.
- **Retry.** Network failures, 5xx, and 429 retry with the ADR 0010 backoff,
  and honour `Retry-After`. A transfer interrupted by a reload restarts from the
  beginning, because the blob is still local. A retry after a lost response
  uploads a second object; the server's add records only one, and the cleanup
  sweep removes the other. A 4xx from the token route is permanent and moves
  the descriptor to `needs-attention`. That covers a deleted task, a refused
  content type, a full task, and read-only access.

  (Clarified on 2026-12-12 while building the transfer: 401, 408, 425, and 429
  are the exceptions to "permanent" and retry with the same backoff. A 401 is a
  session the next sync renews, and 408, 425, and 429 ask the client to try
  again. A failed upload to Blob storage also retries, honouring the wait Blob
  storage asks for. No decision changes.)

  (Clarified on 2026-12-12 while finalizing through sync: there is no cleanup
  sweep, here or in Context. Nothing lists stored objects, so the earlier object
  of a retried upload stays in storage, unreferenced. Sync queues an object in
  `task_attachment_cleanup` only when its add refuses it: an object that does
  not match its upload, a task already at 20 files, a reused attachment ID, or a
  task deleted forever. The queue row commits with the rejection, and a queued
  object is never finalized again. Removing the unreferenced object of a retried
  upload needs a sweep, which is not built yet. No decision changes.)

  (Clarified on 2026-12-13 while building the sweep: the token route counts
  each token it issues in `task_attachment_uploads`, per owner, task, and
  attachment, before returning it. The daily cleanup cron then waits an hour
  after a prefix's last token, longer than a token lives, and deletes every
  object under `task-attachments/{owner}/{task}/{attachment}/` but the one the
  attachment records. If a listing lacks the recorded pathname, it deletes
  nothing under that prefix. A prefix issued one token before its attachment was
  recorded needs no listing. After account deletion the sweep deletes the whole
  prefix, so the ledger, like the cleanup queue, outlives the owner. A prefix
  whose add is not recorded yet waits, because a device that is still offline
  may send it; objects whose add never arrives are not swept. In the same
  transaction that marks a refused file, its add moves to Review, as sync files
  a refusal: `not-found`, `read-only`, or `invalid`. No decision changes.)

  (Clarified on 2026-12-13 while hardening the sweep: right before each delete,
  the sweep reads the prefix's token count and recorded object again. If either
  changed since the listing, it deletes nothing more under that prefix and
  leaves it for the next run. A prefix whose attachment was recorded and then
  removed, directly or with its task, is deleted whole and forgotten, because
  no attachment refers to anything under it. The attachment's `delete` entity
  change marks the removal. Objects whose add never arrives are still not
  swept. No decision changes.)

- **Background Sync** is not used for uploads. ADR 0057 limits the background
  drain to small mutations.

### Removal

- **Never uploaded.** Removing an attachment that never uploaded cancels it
  locally. The blob, descriptor, and any queued records go in one transaction,
  and nothing is sent.
- **Already uploaded.** Removal is queued as `attachment-remove`
  (`attachments.remove`, scope `tasks:delete`). The descriptor is hidden at
  once and becomes `removing`. The inspector's Undo, while the record is unsent,
  cancels it locally. Once sent, removal is permanent, as ADR 0024 defines.
  See decision A2.
- **Task in Trash.** The attachments stay, as ADR 0024 decides. Adding to a
  trashed task is allowed, and permanent task deletion removes them.

### Conflicts and recovery

| Server outcome                                         | Result                                                                                                      |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Task deleted forever before the add                    | `rejected/not-found`. Review keeps the local file and offers **Save file** and **Discard**.                 |
| Task already has 20 attachments after a concurrent add | `rejected/invalid`. The same Review actions.                                                                |
| Read-only entitlement                                  | `rejected/read-only`. The file is retained and reviewable; client time never grants access.                 |
| Object missing or at an unexpected path                | `rejected/invalid`. The blob is still local, so Review offers **Upload again**, which repeats the transfer. |
| Removal of an attachment already removed elsewhere     | Applied as a no-op.                                                                                         |

Rejected work is never silently dropped. **Save file** downloads the local blob
through an object URL that is revoked afterwards.

(Clarified on 2026-12-13 while building Review's file step: Review offers
**Upload again** only when it can help. The device must keep the file, the
task must be on this device, and the owner must be able to write. It is not
offered for a task deleted forever, a task whose server rows already show 20
files, or another file under the same identity. **Save file** retypes the copy
as `application/octet-stream` behind a `download` link, so the browser never
renders it in the app's origin, and revokes the object URL after 40 seconds. No
decision changes.)

### Remote image URLs

Pasting an HTTPS image URL keeps today's online server ingestion. Offline the
composer keeps the URL as ordinary text and shows the existing hint that images
from links are added when online. It does not queue a server fetch, because
the fetch's safety and content checks need to report at paste time.

### Privacy and the session fence

- **Sign-out.** The pending-work check before sign-out counts pending files with
  queued changes, for example "3 changes and 2 files are not synced yet". The
  existing discard-or-cancel decision covers both.
- **Purge.** The session-ending fence clears `attachmentBlobs`, descriptors, and
  thumbnails in the same IndexedDB transaction as tasks and the outbox. Account
  switching quarantines them with the partition.
- **Object URLs** for local previews are revoked on unmount and when the fence
  is written.
- **Logs.** Logs, diagnostics, receipts, and telemetry contain no file names,
  content types beyond the existing sanitized operational fields, or paths.

### Parity

`attachments.add` already accepts a caller-generated ID and verifies the
uploaded object, and `attachments.remove` is idempotent, so no new capability
version is needed. MCP keeps its existing attachment tools. The sync adapter
calls the same application methods. Client upload mechanics stay browser
presentation logic under ADR 0024.

### Rollout and rollback

This depends on ADR 0055. Descriptor replication ships first, which makes the
Files view and inspector list readable offline. `attachment-add` and
`attachment-remove` then ship behind ADR 0055's feature advertisement.

While they are not advertised, the composer and inspector keep today's online
behavior. Turning them off leaves pending blobs and queued records on the
device until they return. No schema change is needed. Production does not
reverse anything; defects ship as forward fixes.

## Consequences

- Files can be attached during capture or in task details without a
  connection, and they survive reload.
- The device holds up to 200 MB of pending files, which the quota budget, the
  durability warning, and the sign-out check make visible.
- Uploads add a second queue beside the outbox. It is ordered by the same
  rules and recovered through the same Review.
- Already-uploaded content is not available offline. That needs a separate
  decision about storage cost and privacy.

## Rejected alternatives

- **Upload inside Background Sync or the service worker.** Large transfers
  outlive the event's time limit, and token requests need the session check.
- **Keep files in memory until online.** A reload loses them, the failure that
  ClickUp users report for offline voice notes.
- **Put blobs in the outbox record.** Every outbox read and sync would carry
  megabytes, and a quota failure would block task commands.
- **Cache all attachment content offline.** It uses quota and keeps private
  files on the device without the owner asking.

## Accepted decisions

The owner accepted every recommended option on 2026-11-28. Each alternative
below is recorded as rejected.

- **A1 Pending-file budget.** Accepted: 200 MB or 20% of the reported quota,
  whichever is smaller, refused per file with a field-scoped error. Rejected
  alternative: no budget beyond ADR 0024's bounds, relying on the unsafe-storage
  state.
- **A2 Removing an uploaded attachment offline.** Accepted: queue it with Undo
  while unsent, as ADR 0025 promised. Rejected alternative: keep removal of an
  uploaded attachment online, because the deletion is permanent.
- **A3 Remote image URLs offline.** Accepted: stay online, with the URL kept as
  text. Rejected alternative: queue the server fetch and report a failure in
  Review.
- **A4 Offline content of uploaded files.** Accepted: not cached in this
  decision. Rejected alternative: cache content the owner opened, within the
  budget.
