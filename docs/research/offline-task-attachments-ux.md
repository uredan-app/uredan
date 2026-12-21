# Offline task attachments UX impact

Status: design gate for
[ADR 0056](../adr/0056-offline-task-attachments.md)

Reviewed: 2026-11-08

Backlog items: LF-18, and LF-20 for the Files view.

## User outcome and frequency

Offline, an owner can attach a pasted or chosen file or image while capturing a
task, or in task details. The file is kept on the device and uploads by itself
when the connection returns. Offline the owner can also:

- remove an attachment;
- see the attachment list in task details;
- browse the Files view.

Attaching is occasional, and most often happens on mobile capture.

Success has three parts:

- capture never refuses a staged file only because the device is offline;
- no file is lost across reload;
- a file the server refuses stays recoverable.

## Existing journey and regression surface

Traced in code on 2026-11-08. The app was not run for this design; mock auth
does not exercise `/api/sync` (LF-40).

- **Composer.** The shared `TaskComposer` stages clipboard files, images,
  native selections, and an exact pasted HTTPS image URL (ADR 0024). Offline it
  blocks submit while files are staged and disables its attachment controls.
- **Upload.** After a replica create, Planner and route Quick Add wait for the
  create acknowledgement, then upload and finalize each file.
- **Task details.** Adding returns early offline. Remove is not gated on
  connectivity and fails at the request.
- **Files view.** It lists metadata from the server, so offline it is empty or
  shows an error.
- **Previews.** Card thumbnails come from the existing thumbnail cache.

Adjacent journeys that must not regress:

- text-only capture, with the same step count;
- staged-file removal before submit;
- the partial-outcome warning when an upload fails after the task exists;
- the 20-file and 25 MB limits;
- authenticated content delivery;
- Trash keeping its attachments;
- sign-out with pending work.

## Current pattern evidence

The interaction is the accepted one in
[Task attachments and Files UX](./task-attachments-and-files-ux.md). The
offline treatment is the accepted pattern in
[offline sync UX](./offline-sync-ux.md). Reviewed on 2026-11-08 from public
documentation:

- [UpNote's attachment help](https://help.getupnote.com/write-and-edit/add-content-to-your-notes/attachments)
  downloads attachments on demand to save storage and bandwidth. A file
  opened before stays available offline; a file never opened needs a
  connection. This supports not caching uploaded content by default.
- A public
  [ClickUp feedback request](https://feedback.clickup.com/new-mobile-app/p/make-voice-notes-save-and-upload-if-offline-and-quit-clickup-and-re-open-it)
  reports offline voice notes that fail to upload or are deleted when the app
  quits, and asks for them to be saved locally until they upload. This is the
  failure durable local storage must prevent.
- Linear and Todoist document local queues retried after reconnection and
  across restarts (see
  [offline catalog and Trash UX](./offline-catalog-and-trash-ux.md#current-pattern-evidence)),
  without documenting attachment behavior.

Live product UIs were not inspected.

## Options and rejected alternatives

- **Selected:** files are stored durably on the device. Uploads are queued
  behind the task's create, and finalize goes through sync with receipts.
  Descriptors are replicated.
- **Rejected: keep the staged file in memory.** A reload loses it, the ClickUp
  failure.
- **Rejected: upload from Background Sync.** Large transfers outlive the event,
  and ADR 0057 keeps background work small.
- **Rejected: cache every attachment's content offline.** It uses quota and
  keeps private files on the device without the owner asking. ADR 0056 decision
  A4 records the alternative.
- **Rejected: queue remote image URL ingestion offline.** The server's safety
  and type checks must answer at paste time. ADR 0056 decision A3 records the
  alternative.

## Recommended integration and before/after steps

| Journey                       | Before (offline)     | After                                              | Step delta              |
| ----------------------------- | -------------------- | -------------------------------------------------- | ----------------------- |
| Capture with a pasted image   | Submit blocked       | Paste, Enter; uploads later                        | from blocked to 0 extra |
| Add a file in task details    | Disabled             | Attach, choose file                                | from unavailable to 2   |
| Remove an attachment          | Fails at the request | Remove; Undo while unsent                          | from failing to 1       |
| Open the Files view           | Error or empty       | Lists every descriptor; pending files open locally | from unavailable to 1   |
| Open an uploaded file offline | Fails                | "Available when online"                            | 0                       |

Online step counts are unchanged. The online upload no longer waits in the
foreground for the create acknowledgement.

## State, responsive, accessibility, and data contract

- **Healthy online.** Uploads stay silent, as ADR 0025 requires: no progress
  bar or toast.
- **Offline, or waiting.** A pending file's chip in task details and in the
  Files view carries the secondary text "Uploads when online". It is text, not
  colour alone. The existing offline notice counts pending files with changes,
  for example "Offline · 3 changes and 2 files saved on this device".
- **Storage.** A file over the pending-file budget, or one the device has no
  room for, is refused before capture completes with the field-scoped message
  "Not enough space on this device to keep this file until it uploads". The
  task text is kept, and the replica-wide unsafe-storage state is not shown.
  The one exception is a user who has already started the next task: that
  task stays, and an alert names the one that was not added (2026-12-14
  record below).
  The existing three-day durability warning includes pending files.
- **Conflict and rejection.** Review lists a refused file with its task title
  and reason, offering **Save file**, **Discard**, and, where it applies,
  **Upload again**. Server state is not changed by the device.
- **Error.** A failed local write rolls back that file only. A failed transfer
  retries with backoff and never duplicates the attachment.
- **Read-only entitlement.** The attach controls are disabled, as today.
  Already-captured pending files are retained and reviewable.
- **Destructive.** Removing an uploaded file is permanent once sent, as today.
  Undo works while the removal is unsent. Discarding a pending file is
  immediate.
- **Sign-out.** The pending-work question counts files, for example "3 changes
  and 2 files are not synced yet". Discard clears them with the rest of the
  replica.
- **Keyboard, touch, focus.** The existing attach button, file picker, paste
  handling, chip remove buttons, and their accessible names are unchanged.
  Focus after removal moves to the next chip, or to the attach button when none
  is left, as today.
- **Narrow viewport and reduced motion.** Chips keep their 375 px wrapping. No
  new animation.
- **Data.** Blobs stay in IndexedDB, never in Cache Storage. They are deleted
  after acknowledgement, and are cleared by the session-ending fence. Logs
  carry no file names.

## Verification plan

- **Unit:**
  - the two-step blob and outbox write, and quota failure isolation;
  - the budget arithmetic with and without `estimate()`;
  - the orphan sweep;
  - upload gating behind the create;
  - local cancel of never-uploaded files and Undo of a queued removal;
  - purging at the session fence.
- **Server integration:** `add-attachment` and `remove-attachment` receipts and
  duplicates; a deleted task; the 20-file overflow; read-only; a missing
  object; orphan cleanup after a retried upload.
- **Playwright, one worker, live mode:** offline, capture a task with a pasted
  image and add a file in details; reload offline and confirm both remain;
  reconnect and confirm upload, thumbnail, and server metadata. Repeat at
  375 px touch and in WebKit. Also run a quota-limited browser context.
- **Regression:** composer Storybook interactions, Files view, task details
  attachments, sign-out with pending work, and the existing attachment suites.

## Implementation record

### Composer and Quick Add attachment states (2026-12-07)

The shared `TaskComposer` and `QuickAddPanel` gain one opt-in prop each,
`attachmentsSavedOnDevice`, with the same meaning in both: the feature is
enabled. Each component applies it only through its explicit offline input
(`attachmentsOffline` on `TaskComposer`, `offline` on `QuickAddPanel`), so
online behavior is unchanged, including image-URL chips (ADR 0024). The app
sets the prop only once `add-attachment` is advertised (ADR 0055 feature
advertisement). Until then both keep today's behavior: files are blocked
offline with the existing "Reconnect to upload or remove attachments" message.

- **Pattern evidence.** These states render the accepted interaction above;
  they add no workflow, step, or surface. The cited evidence (UpNote downloads
  on demand; ClickUp's lost offline voice notes) is what the states express:
  files are kept durably on the device and uploaded content is not cached.
  New external research would not change a presentation of an accepted
  decision. Mock auth still cannot exercise `/api/sync` (LF-40); the running
  mock product was inspected on 2026-12-07, and its Files view stays empty in
  mock mode.
- **Staged files.** Paste, drop, and the file picker stay enabled. Each staged
  chip carries the secondary text "Uploads when online", so the state is text,
  not colour alone. Step count is unchanged: paste, then Enter.
- **Image URLs.** An exact HTTPS URL is not staged offline. It is pasted or
  dropped as ordinary title text, and a muted hint, "Images from links are
  added when online.", appears below the composer and is announced through the
  existing polite status region. The hint lasts only while a link remains in
  the title. Quick Add appends the same sentence to its offline notice, which
  now reads "Task details and files are saved on this device and synchronized
  when you reconnect."
- **Image URL staged before going offline.** It is never queued for a later
  server fetch (ADR 0056 A3). Its chip reads "Needs a connection", and submit
  stops with "Reconnect to add this image, or remove it" on that chip,
  announced, while the title and other files stay. Removing the chip lets the
  task be added; back online the error clears and the image is added as
  usual.
- **Field-scoped refusal.** When the app cannot keep a file (over the pending
  budget or out of quota), it rejects the submit with `TaskAttachmentDraftError`
  naming the refused draft IDs. The composer restores the title and every
  staged file (unless the user has already started the next task; see the
  2026-12-14 record), shows "Not enough space on this device to keep this file until
  it uploads" on each refused chip (error surface and border plus text), and
  announces it. No generic submit error is shown, focus stays in the title
  field, and removing the chip clears its message. Any other failure keeps the
  existing submit-error path. The message wraps in full, with no truncation or
  hover-only tooltip, and is the chip's Remove-button description. A repeated
  identical refusal is announced again, because the live region empties
  first. Removing a chip by keyboard moves focus to the next chip, then to
  Attach files (the title field when attaching is unavailable). Chips follow
  the list's width, not the viewport: one per row below 24rem, two above, so
  a narrow planner day column keeps both lines readable.
- **Shared state label.** `TaskAttachmentState` renders the four pre-server
  states that task details and the Files view will show: "Uploads when online"
  (`pending`), "Uploading" (`uploading`, a spinner stopped under
  `prefers-reduced-motion`), "Finishing upload" (`uploaded`, adding it to the
  task is queued), and "Needs review" (`needs-attention`, warning text). Saved
  attachments show none, so healthy online uploads stay quiet.
- **Tokens.** Only existing tokens are used (`error-surface`, `error-border`,
  `error-foreground`, `warning-foreground`, `muted-foreground`). The brand
  guide, UI guide, logo assets, and design tokens need no change.
- **Coverage.** Storybook interaction stories cover staged files offline, an
  image URL kept as text and its hint clearing, an online image URL with the
  feature enabled, an image URL staged online that waits offline and is added
  back online, the device-storage refusal at 375 px and in a 288 px day column
  (asserting the text is not clipped), its Remove-button description, a
  repeated refusal re-announced, keyboard removal focus, dark-mode chips under
  the axe contrast check, the four state labels with a stylesheet check of the
  reduced-motion rule, and the existing online and read-only stories
  unchanged. Unit tests cover not staging image URLs, finding a link in the
  title, refusing only image-URL drafts offline, scoping a draft error to
  still-staged files, and recognizing the error.

### Planner day column and Braindump forward the state (2026-12-12)

`DayColumn` and `BraindumpPanel` gain `composerAttachmentsSavedOnDevice` and pass it to
their composer as `attachmentsSavedOnDevice`, beside the existing
`composerAttachmentsOffline`. No app code passes it yet: the Planner and Tasks clients set it
with the `add-attachment` command, once that kind is advertised. Until then both surfaces keep
today's offline block. Nothing is added to the journey: the composer is the same, in the same
place.

- **Coverage.** Each component gains two interaction stories:
  - `OfflineAttachmentsBlocked`: Attach files is disabled and the task is still added with no
    files.
  - `OfflineFilesSavedOnDevice`: a pasted file shows "Uploads when online", and the task is
    added with it. Without the forwarding, this story fails.

### Files queued on the device (2026-12-13)

This step builds the replica side of the upload queue (ADR 0056, "Local file storage" and
"Upload queue"). It has no caller yet: the composer and task details queue files in the next
step, once `add-attachment` is advertised. Until then nothing writes a file to the device, and
both kinds stay off on the server. This step adds no surface, control, or copy.

- **Journey traced.** Reviewed in code on 2026-12-13. The journeys a queued file reaches are:
  - the pending count and offline notice;
  - the three-day durability warning;
  - sign-out with pending work;
  - Undo of a capture;
  - Review's Retry and Discard, and Queue review.

  The running mock product cannot exercise them, because mock auth does not reach `/api/sync`
  (LF-40).

- **Pattern evidence.** Unchanged from the accepted brief above. The step implements its decisions
  and adds no interaction, so new external research would not change it.
- **Step delta.** None, online or offline.
- **Pending work.** A file waiting to upload keeps its queued `add-attachment` record. That record
  counts as one pending change, so the offline notice, the durability warning, and the sign-out
  check already include waiting files. The "and 2 files" wording comes with the commands step.
- **Storage refusal.** The first write of a file refuses one over the pending budget, or one the
  device has no room for. It refuses with the field-scoped error "Not enough space on this device
  to keep this file until it uploads". The replica-wide unsafe-storage state is never set. The
  composer already shows this refusal on the file's chip (2026-12-07 record above).
- **Undo.** Undoing a capture that never synced deletes its files with its queued changes.
- **Review.**
  - **Retry on a refused or conflicting add** uploads the file again from the device and queues
    the add. This is ADR 0056's **Upload again**. If the task or the file is no longer on this
    device, Retry keeps the item in Review, where Discard still works. If the server already has
    the attachment, Retry resolves with nothing sent.
  - **Retry on a refused removal** queues it again, or resolves with nothing sent when the
    attachment is already gone.
  - **Discard** of a refused add deletes the device copy at once.
  - Review's wording for these kinds, and **Save file**, come with the Review step.
- **States.**
  - **Read-only.** Queueing is refused, as for every replica write.
  - **Offline.** Files wait, and their adds are held.
  - **Errors.** A failed upload retries with backoff, and a refused upload waits for Review. A
    record waiting for its upload never blocks the task's other changes.
  - **Keyboard, touch, focus, narrow viewport, reduced motion.** Nothing changes, because no UI
    changes.
- **Rollback.** Both kinds stay off. Turning them off later leaves files and queued records on
  the device until they return (ADR 0056, "Rollout and rollback").
- **Verification.**
  - **Unit tests** cover:
    - the two-step write and its quota isolation;
    - the budget, with and without `estimate()`;
    - holding the add and every later record of the same file, but not the task's other changes;
    - the release in the upload's own transaction;
    - deleting the file when its add is acknowledged, when an unsynced capture is undone, and
      when Review discards the refused add;
    - the sweep, including its grace period and files in Review;
    - both Retry rebuilders;
    - the Background Sync drain skipping a held add.
  - **Live check.** The Playwright journey in this brief's verification plan runs with the
    commands step, which gives it a caller.

### Capture saves files on the device (2026-12-13)

This step gives the device queue its first caller: capture. It applies only while the server
advertises `add-attachment`, and the server advertises it only once its turn-on change lists it.
Until then every surface keeps today's behaviour. Task details, the Files view, and the "N files"
wording come in the next step; Review's wording and **Save file** in the Review step.

- **Journeys traced.** Reviewed in code on 2026-12-13. Every surface that captures a task with
  files reaches one of three entry points, and each of them commits the task to the replica first:
  - Planner, through `createQuickTask`: its Quick Add panel, the day column composers, and
    Braindump;
  - Tasks, through `createQuickTask`: its Quick Add panel, the Braindump panel, and the composer
    under a task view;
  - route Quick Add, through `createReplicaQuickTask`.

  Today, once the replica has the task, each of them waits for the server to acknowledge the
  create and then uploads and finalizes each file online. Offline, the composer blocks submit
  while files are attached (`attachmentsSavedOnDevice` unset). The running mock product cannot
  exercise the queued path, because mock auth does not reach `/api/sync` (LF-40).

- **Pattern evidence.** Unchanged: this is the accepted brief's capture row ("Paste, Enter;
  uploads later"). No new interaction is added, so new external research would not change it.
- **What changes when the kind is advertised.**
  - **Offline**, the composer accepts files and each chip says "Uploads when online", as the
    2026-12-07 record above designed. This is the first change that sets
    `attachmentsSavedOnDevice`, on all eight composers above. A surface that does not create the
    task in the replica (mock mode, or a page without a replica) keeps today's block.
  - **On submit**, online or offline, each file is first saved on the device. A file over the
    pending budget, or one the device has no room for, is refused on its chip with "Not enough
    space on this device to keep this file until it uploads". The task is then not created, and
    its text and every file stay in the composer, unless the user has already started the next
    task (2026-12-14 record below). So the refusal is field-scoped and comes before
    capture completes, as the brief requires.
  - **After the task is created**, its files are queued behind its create, in one write, and
    upload by themselves when the device is online. Online, capture no longer waits in the
    foreground for the create to be acknowledged.
  - **A pasted image link** keeps today's online ingestion after the create. Offline it stays
    text, as before.
  - **A failure after the task exists**, such as a storage failure while queueing, shows today's
    partial-outcome message for that surface, unchanged.
- **Saving at submit, not when a file is picked.** A file is written to the device only when the
  task is submitted. A composer left open for a long time therefore never loses a file to the
  sweep's ten-minute grace period for unqueued files. If a file is still gone when its add is
  queued, it is saved again from the composer's copy, once.
- **Step delta.** None. Offline capture with a file moves from blocked to the same steps as
  online.
- **Regression surface.**
  - Text-only capture keeps its write and its step count.
  - Removing a staged file before submit is unchanged.
  - The 20-file and 25 MB limits stay in the composer.
  - The GitHub-sourced Quick Add and every server-only create keep their online upload.
  - With the kind unadvertised, every path is today's: no file is written, and nothing about the
    upload changes.
- **States.**
  - **Read-only.** Unchanged: the attach controls are disabled.
  - **Loading.** Saving files at submit takes the composer's existing submitting state; there is
    no new progress indicator, because uploads stay silent (ADR 0025).
  - **Empty, error, and destructive.** No new state. A queued file that the server refuses waits
    for Review, which the Review step completes. The kinds therefore stay off until it lands
    (deployment readiness).
  - **Keyboard, touch, focus, narrow viewport, reduced motion.** Unchanged, because the composer
    UI is the one the 2026-12-07 record shipped and tested.
- **Review races.** Review's Discard of a refused add now keeps the file when a Retry in another
  tab has already queued it again. Discard and that check run in one transaction, so a Retry and
  a Discard in two tabs never leave a queued add without its file.
- **Rollback.** Unchanged: the kinds stay off. Turning them off later leaves the files and their
  queued adds on the device until they return, and the upload stops while they are off.
- **Verification.**
  - **Unit tests:**
    - saving at submit and its refusal, which keeps the task uncreated;
    - queueing after the create, and saving a missing file again once;
    - a refused file in a batch, which leaves the batch's other files unsaved;
    - the image-link split;
    - the unadvertised path;
    - registering the upload only while the kind is advertised;
    - the Retry and Discard race.
  - **Characterization tests** show each of the three entry points staying unchanged while the
    kind is not advertised.
  - **A route Quick Add test** with the kind advertised covers three things: the panel keeps
    files offline; an offline capture queues its file behind the create without an online upload;
    and a refused file creates no task and raises no page alert.
  - **Live check.** The Playwright journey needs `/api/sync`, which mock auth does not reach
    (LF-40). It runs with the turn-on change, against a real account.

### Task details add, remove, and Undo (2026-12-13)

This section is the gate for the details half of the commands step. The Files view, the stored
descriptors read offline, and the "N files" wording follow in the next change, because the same
reader serves the Files view and task details.

- **Journeys traced** in code and in the inspector's existing tests. Both task details sites are
  traced: Planner's inspector and Tasks' inspector.
  - **Adding.** **Add files**, paste into the title or notes, and dropping a file each call
    `addAttachments`.
  - **Removing.** A saved chip's remove button calls `removeAttachment`.
  - **Offline today.** Every add path returns early, and the controls are disabled. Remove fails
    at the request.
  - The list is the server's, loaded online, plus the chips this view is uploading.
- **Pattern evidence.** This is the accepted brief's "Add a file in task details" and "Remove an
  attachment" rows, and ADR 0056's "Removal" section with decision A2. No new interaction. The
  public sources cited above, revalidated on 2026-12-13, still describe on-demand downloads and
  local queues, and none documents an attachment Undo that differs.
- **Options compared.**
  - **Selected.** While `add-attachment` is advertised, details queues files and removals through
    the replica.
    - A file never uploaded is cancelled locally.
    - A saved file's removal is queued and hidden, with an inline Undo while it is unsent.
  - **Rejected: keep details online and queue only capture.** Offline, details would stay
    disabled. That is the "from unavailable" row the brief removes.
  - **Rejected: a confirmation dialog before removing.** It adds a step to every removal. Undo
    while unsent is ADR 0056's accepted answer.
- **What changes while the kind is advertised.**
  - **Adding.** **Add files**, paste, and drop work offline. Files are saved on the device and
    queued in one write.
    - A file the device cannot keep is refused with the field message, and nothing is added.
    - More files than the task's 20 is refused before anything is saved, counting the files this
      view knows: the server's, the queued ones, and the ones uploading.
    - Image links keep the online path, and offline they stay text.
  - **A queued file's chip** shows its local preview for images, its name, and "Uploads when
    online" while offline. Online it shows the existing "Uploading". There is no download link,
    because the server does not have the file yet.
  - **Removing a queued file** cancels it. Its file and its queued records go in one transaction,
    and nothing is sent.
    - If the add may already have reached the server, a removal is queued after it instead.
    - The same applies while a sync holds the sync lock, because the add cannot be shown to be
      unsent.
  - **Removing a saved file** queues the removal, and the chip disappears at once. An inline
    status line shows "Removed {name}." with an **Undo** button while the removal is unsent.
    - Undo cancels the removal locally and the chip returns.
    - If the removal has already left the device, Undo answers "The removal already synced, so
      it can't be undone", as ADR 0024 makes a sent removal permanent. The chip stays hidden, and
      the server's list loads again, because the removal may have synced while Undo waited.
  - **After a queued file or removal leaves the queue**, sent or refused, the inspector loads the
    server's list again when online, and shows the change as it was until the list arrives, so
    nothing flashes in or out. A refused file then appears in Review, which the Review step
    completes; the kinds stay off until it does.
  - **The card's preview image** still follows the server's list. It changes when the server's
    rows arrive, as the 2026-12-12 clarification records, and a queued change never writes it.
- **Step delta.**
  - Adding offline goes from unavailable to the 2 online steps.
  - Removing offline goes from failing to 1 step.
  - Online, adding and removing keep their step counts. Undo is an optional extra step.
- **Regression surface:**
  - online adding and removing while the kind is off, including task-version adoption;
  - pasting an image link;
  - drop and paste into the title and notes;
  - read-only;
  - mock mode;
  - the inspector's other sections.
- **States.**
  - **Read-only.** The controls stay disabled. Queued chips show without a remove button.
  - **Loading.** Unchanged: "Loading attachments…" is shown only online, before the server list
    arrives. Queued chips show at once.
  - **Empty.** "No attachments yet." shows only when there is no server file and no queued file.
  - **Offline.** The note becomes "Files you add upload when you're online", in place of
    "Attachments are available when online". The server's files are listed only online until the
    next change reads the stored descriptors.
  - **Error.** A refused add or a failed queue write shows in the existing inline error. A
    failed cancel restores the chip and says so.
  - **Destructive.** A queued removal is reversible until it is sent; a sent removal is
    permanent.
  - **Keyboard, touch, and focus.** The Undo button is a native button in the status line, which
    is a polite live region. After a removal, focus moves to it. When the line leaves with focus
    on Undo (Undo used, or the removal synced), focus moves to **Add files**, or to the
    section's heading while Add files is disabled, rather than falling to the page.
  - **Narrow viewport.** The status line wraps under the chips.
  - **Reduced motion.** No new animation.
- **Rollback.** Turning the kind off restores the online inspector. Queued files and removals
  stay on the device until it returns, and while it is off details does not list them.
- **Verification plan.**
  - **Unit tests** over a real replica cover:
    - queueing a details add;
    - the 20-file and device refusals;
    - cancelling a queued file, with its file deleted in the same transaction;
    - a sent add, and a held sync lock, falling back to a queued removal;
    - queueing and undoing a removal, and a sent removal's Undo answer.
  - **Inspector tests** with the kind advertised cover:
    - offline controls and chips;
    - the Undo status and where its focus goes;
    - the list reload after a queued change leaves the queue, recording every commit to show the
      file never returns, even for a frame that is never painted;
    - a removal that syncs while Undo waits;
    - read-only;
    - the unadvertised path unchanged.
  - **Existing suites:** the inspector suite and the Planner and Tasks characterization suites.
  - **Live check.** It runs with the turn-on change, for the reason given above (LF-40).

### The Files view, stored files offline, and "N files" (2026-12-13)

This section is the gate for the rest of the commands step. While the server serves the
`attachment` entity kind, task details and the Files view list the files the device stores when
offline. While `add-attachment` is advertised, the Files view also lists this device's queued
files, and the offline notice and the sign-out question count them. Unadvertised, every surface
renders exactly as before.

- **Journeys traced** in code and in the existing tests:
  - **The Files view** (Tasks → Files, LF-20). It loads the server's list a page at a time, by
    category (Photos or Files) and search. Offline the request fails, and the view shows "Connect
    to load this view."
  - **Task details.** Offline it lists nothing from the server. The 20-file check counts only the
    files details knows, so offline it misses the server's.
  - **The offline notice** reads "Offline · N changes saved on this device". A queued file is one
    of the N.
  - **Sign-out** with unsynced work asks "N planner changes have not reached the server", in
    Planner and in Tasks. A queued file is one of the N.
  - The running mock product cannot sync (LF-40), so these were traced in code.
- **Pattern evidence.** This is the accepted brief's "Open the Files view" and "Open an uploaded
  file offline" rows, the "Offline, or waiting" and "Sign-out" states, and ADR 0056's
  "Descriptors" section. No new interaction. The public sources cited above, revalidated on
  2026-12-13, still list stored items offline and download their content on demand.
- **Options compared.**
  - **Selected: the device's list offline, the server's list online.** Offline, while the kind is
    served, both surfaces read the stored rows and the queue in one transaction, so a file being
    acknowledged is never missing or listed twice. Online they keep the server's list, which can
    name a task in Trash even while the `trashed-task` kind is off.
  - **Rejected: the device's list always.** Online it would lose the title of a file's task in
    Trash, because the device holds no Trash until `trashed-task` is on.
  - **Rejected: the server's list offline from a cache.** It would add a second copy of the rows
    the `attachment` kind already keeps current.
- **What changes while the `attachment` kind is served.**
  - **The Files view offline** lists every stored file and, while `add-attachment` is advertised,
    every queued file, newest first. Category, search, and Load more work on the device, with the
    server's rules: a photo is an `image/` type, the search matches the file name or the task
    title, and a page holds 50.
    - A stored file shows its name, its task's link and status, and "Available when online".
      Photos show a placeholder in place of the image. A file's Download stays focusable,
      described by that text, and does nothing.
    - A queued file shows its local preview for images and "Uploads when online".
    - A stored file whose task this device does not hold belongs to a task in Trash, because
      the device holds every other task. Its link reads "A task in Trash" and opens Trash.
  - **The Files view online**, while `add-attachment` is advertised, lists this device's queued
    files above the server's with "Uploading", and leaves out a file whose removal is queued.
    When a queued change leaves the queue, the view loads the server's list again and keeps
    showing the change as it was until a list requested after it arrives, so nothing flashes. A
    list requested before it is ignored, whichever arrives first.
  - **Task details offline** lists the stored files with "Available when online", a described
    Download, and Remove.
    - Remove queues the removal, with Undo, while `remove-attachment` is advertised. Otherwise it
      stays focusable, described by the section's note, and does nothing.
    - **Add files** stays focusable and described while `add-attachment` is not advertised.
    - The note says what works: "Files you add upload when you're online.", with "Removing a file
      needs a connection." when only adding is queued, or "Adding or removing files needs a
      connection." when neither is.
    - The 20-file check counts the stored files.
  - Online, task details keeps the server's list.
- **"N files".** While `add-attachment` is advertised, the counts come from the queue.
  - The offline notice reads "Offline · 3 changes and 2 files saved on this device", or "Offline ·
    2 files saved on this device" when only files wait.
  - Sign-out, in Planner and in Tasks, reads "3 planner changes and 2 files have not reached the
    server", counting refused files waiting in Review too.
  - **Clarification.** The accepted brief's example "3 changes and 2 files are not synced yet" is
    worded in each surface's existing sentence. Settings' sign-out warning counts unsynced
    captures only and is unchanged; counting files there is a follow-up.
- **Clarification: opening a queued file.** The step table's "pending files open locally" is
  deferred to Review's **Save file**, which downloads the device's copy. Navigating to the
  device's blob would render an SVG or HTML file in the app's own origin. Until then a queued
  file has no open action.
- **Step delta.**
  - Opening the Files view offline goes from an error to 1 step.
  - Finding a stored file offline in details goes from absent to 0 extra steps.
  - Online step counts are unchanged.
- **Regression surface:**
  - the online Files view: categories, search, paging, refresh, and its loading and error states;
  - task details online, including add, remove, Undo, and the reload after a queued change;
  - mock mode;
  - read-only;
  - the offline notice's other messages and the sign-out flow.
- **States.**
  - **Loading.** Offline, the view shows its loading state until the device's first read. Online
    it is unchanged.
  - **Empty.** The existing empty and no-match text, counted from the device offline.
  - **Error.** Offline the view shows no error while the device lists files. A device read that
    fails leaves the view's existing error.
  - **Read-only.** Download and Remove stay disabled as today. The queue is not written.
  - **Keyboard, touch, and focus.** Offline-disabled controls use `focusableWhenDisabled` and
    `aria-describedby` (the pattern from #846), so they stay in the tab order and say why.
  - **Narrow viewport.** Rows wrap as the server's rows do. **Reduced motion.** No new animation.
  - **Destructive.** Unchanged from the details section above.
- **Rollback.** Turning `attachment` off restores the server-only Files view and details. The
  counts follow `add-attachment`.
- **Verification plan.**
  - **Reader tests** over a real replica: unserved, stored rows with their tasks and order, a
    task in Trash with and without `trashed-task`, a task trashed on this device, the queue fold
    and its gate, and the counts.
  - **Files view tests:** the offline list, its filter and paging, the described Download, the
    unserved view, and the online fold. They also cover the reload after a queued file is sent,
    recording every commit so the file never leaves the list, with an older load answering first
    or last, and a refused file leaving once the list arrives.
  - **Hook tests:** no read and no re-render while unadvertised.
  - **Task details tests:** the offline list, the described Download, Remove queued with Undo,
    Remove and Add files described when their kinds are off, the 20-file count with stored
    files, the online list, and the unserved inspector.
  - **Wording tests** for the notice and the sign-out question.
  - **Existing suites:** the Files view and inspector suites, and the Planner, Tasks, and route
    Quick Add characterization suites.
  - **Live check.** It runs with the turn-on change (LF-40).

### Review's file step and the retried-upload sweep (2026-12-13)

This section is the gate for the last commands step. A file the server will not keep appears in
Review with its reason, **Save file**, and, where it can help, **Upload again**. Settings'
sign-out warning names files. The Files search matches `%` and `_` literally. A daily sweep
deletes the extra objects that retried uploads leave in storage. Unadvertised, no surface
changes: no refused file reaches Review, and every count stays at zero.

- **Journeys traced** in code and in the existing tests:
  - **A refused upload.** The token route answers 404, 403 `read_only`, or another 4xx. Until
    now the transfer marked the file and left its add queued, so it showed only as "Waiting to
    sync", forever.
  - **A refused add.** Sync files it in Review as `rejected` or `conflict`. Review showed the
    general wording, "Attach “receipt.pdf”", and Discard. Retry was offered only for
    `read-only`, as "Try my change again".
  - **Settings → Sign out** warns when captures have not synced: "Signing out anyway discards
    these captures and any other unsynced planner changes on this device."
  - **The Files search online** sends the text to the server, where `%` matched every file.
  - The running mock product cannot sync (LF-40), so these were traced in code.
- **Pattern evidence.** This is the accepted brief's "Conflict and rejection" row: "Review lists a
  refused file with its task title and reason, offering **Save file**, **Discard**, and, where it
  applies, **Upload again**." It also follows ADR 0056's "Conflicts and recovery" table. No new
  interaction.
- **Options compared.**
  - **Selected: a refused upload joins Review.** In the same transaction that marks the file, its
    add moves to `conflicts` as sync would file it: `not-found` for a missing task, `read-only`,
    and `invalid` for any other refusal. Review, the sign-out counts, and Discard already handle
    such an add.
  - **Rejected: a separate "needs attention" list for files.** It would add a second recovery
    surface next to Review.
  - **Selected: Save file downloads the device's copy.** The copy is retyped as
    `application/octet-stream` behind a `download` link, and its object URL is revoked after
    40 seconds. Nothing renders in the app's origin.
  - **Rejected: opening the copy in a tab.** An SVG or HTML file would run in the app's origin.
- **Review of a file, by outcome.** The attempted change reads "Attach “receipt.pdf”". Every card
  keeps **Discard local change**.
  - **Upload again** replaces "Try my change again" for a file. It is offered only when it can
    help: the device keeps the file, the task is on this device, and the owner can write.
  - **Server couldn't keep the upload** (`rejected/invalid`): "The server couldn't keep this
    upload. Upload again sends the file from this device, or save it to keep a copy." Without
    Upload again it reads "The server couldn't keep this upload. Save the file to keep a copy."
  - **Task at 20 files** (`rejected/invalid`, with the server's rows showing 20): "This task
    already has 20 files, so this one can't be attached." No Upload again.
  - **Task deleted forever** (`rejected/not-found`): "This task was deleted forever, so the file
    can't be attached." No Upload again.
  - **Access changed** (`rejected/read-only`): "Your access changed before this file could
    upload." Upload again follows the existing read-only rule.
  - **Another file under the same identity** (`conflict`): "The server already has a different
    file under this upload's identity." No Upload again.
  - Each card says "Save the file to keep a copy." and shows **Save file** while the device keeps
    the file, or says "This device no longer keeps the file." once it does not.
  - **A removal refused** because its file moved to another task says so, with no Retry.
- **Settings' sign-out warning** names unsynced files when there are any: "Signing out anyway
  discards these captures, 2 files, and any other unsynced planner changes on this device." When
  the warning opens is unchanged, so files alone, like other unsynced changes, do not open it.
- **The Files search** escapes `%`, `_`, and `\` on the server, so it matches the device's
  search.
- **The retried-upload sweep** (ADR 0056, "Retry") changes no screen. A device offline for long
  is unaffected: the sweep waits for a file's add before deleting anything under its prefix.
- **Step delta.**
  - Recovering a refused upload goes from impossible (it waited forever) to 1 step: Upload again,
    Save file, or Discard.
  - Every other flow is unchanged.
- **Regression surface:**
  - Review's other conflicts, their wording, Retry, Group again, and Restore;
  - Settings' sign-out with and without captures;
  - the online Files search;
  - the online attachment upload;
  - the daily cleanup cron.
- **States.**
  - **Loading.** Until the device's files are read, a file's card offers Discard only.
  - **Error.** A failed read answers as if no file were kept. A failed Save file shows "The file
    could not be saved. Try again." and keeps the card.
  - **Read-only.** No Upload again, as for every Retry. Save file and Discard stay.
  - **Keyboard, touch, and focus.** Save file and Upload again are ordinary buttons in the card's
    action row. No control is shown disabled.
  - **Narrow viewport.** The action row stacks as it does today. **Reduced motion.** No new
    animation.
  - **Destructive.** Discard is unchanged. The sweep deletes only objects no attachment records,
    and only an hour after the prefix's last upload token. When a listing lacks the recorded
    object, it deletes nothing under that prefix.
- **Rollback.** The Review wording and Save file need no switch, because nothing reaches them
  while the kinds are off. The sweep is forward-only cleanup: reverting the code leaves the ledger
  table unused.
- **Verification plan.**
  - **Transfer tests** over a real replica: each refusal moves its add to Review with its reason,
    task title, and rows, and a file an earlier build marked moves on the next run.
  - **Review tests:** every outcome's wording and buttons, Upload again, Save file's download
    type, name, and revocation, a failed save, and a card before the device's read answers.
  - **Hook and reader tests:** no read while closed or without files, re-reads, a stale answer
    dropped, a failed read, and the server's per-task counts gated on the `attachment` kind.
  - **Wording tests** for Settings, and route Quick Add reporting the file count.
  - **Search:** a unit test for the escape and an integration test over PostgreSQL.
  - **Sweep:** ledger integration tests over PostgreSQL, sweep unit tests with Blob storage
    faked, and token route and cron route tests.
  - **Live check.** It runs with the turn-on change (LF-40).

### Sweep hardening and Settings' file count (2026-12-13)

A narrow extension of the brief above, with the same evidence and regression plan.

- **Settings' sign-out warning** counts unsynced files whether or not the server still advertises
  `add-attachment`, as Planner's notice and sign-out already do. A file queued before the kind was
  turned off is still on this device, so the warning names it: "Signing out anyway discards these
  captures, 1 file, and any other unsynced planner changes on this device." When the warning opens
  is unchanged.
- **The sweep** changes no screen. It re-reads each prefix before every delete and stops for one
  that changed during the run. It also deletes a removed attachment's leftover uploads.
- **Step delta.** None.
- **Regression surface:** Settings' sign-out with and without captures, and the daily cleanup
  cron.
- **States.** Unchanged from the brief above. With no files the warning reads as before.
- **Rollback.** Reverting the code restores the advertisement gate on the count, and the sweep's
  earlier behavior. Nothing is stored differently.
- **Verification plan.** Hook tests for the count after the advertisement is withdrawn, sweep unit
  tests for each change during a run, and ledger integration tests over PostgreSQL.

### A refusal after the next task was started (2026-12-14)

A narrow extension of the composer and Quick Add records above, with the same evidence and
regression plan. No new interaction is added, so new external research would not change it.

- **The gap.** Both composers clear the title and file chips as soon as a task is submitted, so
  the user can start the next task. While a submit's files are saved on the device, the user
  may already be typing it. A refusal that arrived then could not restore the refused task
  without overwriting the new one. It showed the file's reason in a general alert, with no task
  and no file in view, and the refused title was lost. Quick Add's other failures said "Your
  draft is still here" when it was not.
- **Options.**
  - **Name the lost task (chosen).** The task being typed stays, and an alert names the one that
    was not added and why.
  - **Hold the draft until the files are saved.** Rejected: nothing is lost, but every capture
    with files would pause visibly, longest for large files.
  - **Restore the refused files into the new draft.** Rejected: they could be added to the wrong
    task.
- **Behavior.**
  - The rule above, "its text and every file stay in the composer", holds unless the user has
    already started the next task (typed, applied a directive, or added a file during the
    submit).
  - Then the task being typed stays as it is, and the alert names the lost task and why:
    "“Share the walkthrough” was not added. Not enough space on this device to keep this file
    until it uploads." For a failure that is not a refused file it reads "“Pay rent” was not
    added. Try adding it again."
  - The refused task's file previews are released, since they are no longer shown.
- **Step delta.** None. The user re-enters the lost task only when this race occurs.
- **Accessibility.** The alert is an `InlineError` (`role="alert"`), so it is announced when it
  appears and does not move focus: the user keeps typing in the title field. Typing does not
  clear it, unlike the composer's draft error, because it is about the earlier task. The next
  submit clears it. It is not the title field's description.
- **Responsive, touch, and motion.** It wraps below the composer as the existing inline error
  does, at every width. No animation is added.
- **Unchanged.** A refusal with no change during the submit restores the title and files, with
  the reason on each refused chip, as above. A successful submit is unchanged.
- **Rollback.** Reverting the code restores the earlier alert. Nothing is stored.
- **Verification.** A unit test covers the wording. Story interaction tests in both composers
  cover the file refusal after the next task was started. They check:
  - the alert's text;
  - the kept title and its focus;
  - the refused chips gone and their previews released;
  - the alert surviving more typing, and cleared by the next submit.

  A Quick Add story covers a failure that is not a file refusal. The existing refusal stories
  cover the unchanged path.

### The card's preview from a queued image (2026-12-14)

A narrow extension of the capture and task details records above, with the same evidence and
regression plan. The card's preview is an existing element, so new external research would not
change it.

- **User outcome.** A photo just added on this device shows on its task's card at once, offline
  or before it uploads. Before, the card changed only when the server's row arrived.
- **Options.**
  - **Show the device's copy (chosen).** The card shows the queued image from the file saved on
    the device, and requests no thumbnail until the server acknowledges the add.
  - **A placeholder tile until upload.** Rejected: an image tile plus a thumbnail request that
    fails until the add syncs is not worth the worker bytes.
  - **A file count on the card.** Rejected: the card has no count, and one would add a new
    element.
  - **Keep the documented gap.** Rejected once a device thumbnail proved practical.
- **Behavior.**
  - A queued image becomes the preview only when the task has none, as the server keeps the
    task's oldest image.
  - Removing the preview clears it. The card shows no preview until the server's row names the
    next image.
  - A file cancelled before it was sent, an undone removal, or a refused upload leaves the
    server's preview. A refused file's preview can stay until the upload run ends, up to two
    minutes while other files upload. Until then it still shows from the device, with no request.
  - Discarding the refused file from Review clears the preview at once in that tab, and in other
    tabs when they hear of the change. If another tab rereads its queue before then, its card can
    request the missing thumbnail once and fall back to the image tile. The same holds for a file
    cancelled in another tab.
  - Once the add is acknowledged, the card loads the server's thumbnail and caches it, as before.
- **Step delta.** None.
- **States.**
  - **Offline or online:** the same, because the image comes from the device.
  - **While the device's file is read:** the existing image tile. It also shows when the file is
    no longer on the device or cannot be decoded. None of these requests a thumbnail.
  - **Read-only:** unchanged. Nothing is queued.
- **Accessibility, responsive, and motion.** Unchanged. The preview stays decorative (an empty
  `alt`, or a hidden tile) at the existing size, and no animation is added.
- **Privacy.** The object URL is revoked once the server acknowledges the add or the file leaves
  Review, and on unmount, as for details' chips ("Privacy and the session fence").
- **Rollback.** Reverting the code restores the earlier card. The preview is derived from the
  queue, so nothing is stored differently.
- **Verification.**
  - Replica tests cover the projection's rules and each way a change leaves the queue unsent,
    including in two tabs that share a channel, and a refusal and its Discard while another upload
    is running.
  - Card tests cover the device's copy with no request (queued, or refused into Review),
    revocation, a missing file, and a removed preview.

### A full device keeps its cached thumbnails (2026-12-20)

ADR 0056 ("Durability") says the thumbnail cache is released first under quota pressure. The
commands step deferred releasing it for a file that does not fit. Measured in Chromium, a release
cannot make room for that file in the same session, so the behavior stays: a file the device has
no room for is refused, and the cached thumbnails are kept.

- **Evidence.** A probe ran in Playwright's Chromium and in installed Chrome. It used throwaway
  on-disk profiles, with the origin's quota set through the DevTools protocol
  (`Storage.overrideQuotaForOrigin`). Like the replica, it stored 16 KB incompressible thumbnail
  strings and 1 MB `File` records in IndexedDB. Both browsers gave the same results:
  - **Released when a 1 MB file was refused (6 MB quota).** The deletes committed, but the
    estimated usage rose from 6.2 MB to 12.2–16.5 MB. The file was still refused at once, after
    5 s, after 45 s, and after closing and reopening the database.
  - **Released early, at half of a 24 MB quota.** 11 files of 1 MB fit afterwards, the same as
    with the thumbnails kept. With no thumbnails ever written, 23 fit.
  - **Thumbnails in their own database, deleted with `deleteDatabase`.** The file was still
    refused at once.
  - **The connection closed for 60 s, with the page open.** The file was still refused.
  - **The page closed for 60 s.** The file then saved.

  Deleted data is reclaimed only once the page that wrote it has gone. A Uredan tab keeps the
  replica open while it is open, so within a session nothing frees the space. (The 2026-12-21
  record below narrows this: the page going away is necessary but not enough.)

- **Options.**
  - **Keep the refusal and the thumbnails (chosen).** The user sees the same field-scoped message,
    and cards keep their cached previews, which matters offline.
  - **Release, then save once more.** Rejected: in Chromium the file is still refused, and every
    cached thumbnail is gone.
  - **Release early, from `navigator.storage.estimate()` headroom.** Rejected: no file more fits,
    and the estimate itself rises after a release.
  - **A separate thumbnail database.** Rejected: deleting it frees nothing at once either. It
    would also be a storage change outside Track E.
- **Behavior.** Unchanged from the capture record: a file over the budget, or one the device has
  no room for, is refused with "Not enough space on this device to keep this file until it
  uploads". Nothing else on the device changes.
- **Not covered.**
  - **WebKit:** Playwright has no quota override for it.
  - **Firefox:** the installed Playwright build is not the one this version needs, and
    downloading it needs the owner's approval.

  A release may work in either browser, but nothing here relies on it.

- **Rollback.** Nothing to roll back: the product behaves as before.
- **Verification.** A replica test checks that a file the device has no room for is refused
  after one write, and that the cached thumbnails stay.

### Released space comes back only after the browser compacts (2026-12-21)

The 2026-12-20 record left one question open. `releaseDerivedCacheOnQuota` drops a derived cache
(`attachmentThumbnails` or `calendarEventRanges`) when that cache's own write hits the quota. Its
code comment said this was so task changes could still be saved. If a release frees nothing in
the same session, does it help at all?

- **Evidence.** A probe ran in Chrome 159 and in Playwright 1.65's Chromium. It used throwaway
  on-disk profiles, with an 8 MB origin quota set through `Storage.overrideQuotaForOrigin`.
  - **Setup.** It wrote 16 KB incompressible thumbnail strings, one per transaction, into a
    store keyed `[ownerId, id]` with an `ownerId` index, until a write was refused: 507 rows,
    about 8.1 MB. It then tried 60 task-like records of about 2 KB, one per transaction.
  - **Releases compared.** A cursor over the `ownerId` index deleting each row, which is what
    Dexie's `where("ownerId").equals(...).delete()` does here; one primary-key range delete; and
    `clear()`.
  - **Same page, at once and after 30 s.** No task record saved, whether the rows were kept or
    released. After a release the estimated usage rose: to 12.5–18.3 MB in Chrome and to
    12.5–28.1 MB in Chromium.
  - **Page closed for 60 s.** No task record saved in any variant. The estimate fell back to
    8.3–8.8 MB, with no thumbnail rows left.
  - **Browser restarted.** No task record saved, rows kept or released.
  - **Restarted, then the page closed for 120 s.** In Chrome, after a release, all 60 task
    records saved and the estimate was 0.27 MB. In Chromium, after the same release, none saved.
    With the rows kept, none saved in either browser.

  Across 10 released runs the space came back once; across 6 kept runs, never. Which delete was
  used made no difference to that; the cursor delete raised the estimate least. The results are
  consistent with Chromium reclaiming deleted IndexedDB data only when it compacts the database,
  after the page's connections have closed and at a time the page cannot choose. The 2026-12-20
  "page closed for 60 s" result was one such compaction.

- **In-session cost.** When a 16 KB thumbnail write is refused, less than 16 KB is left, so the
  rise costs at most a few small task writes that would otherwise have fit. No product logic reads
  the usage figure: the storage diagnostics only record it, and the pending-file budget reads the
  quota. Cached previews and calendar ranges are gone until they are fetched again online.
- **Options.**
  - **Keep releasing on the cache's own quota failure (chosen).** It is the only way the space
    ever came back. The code comment and the replica document now say that it helps a later
    session, not the current one.
  - **Stop releasing.** Rejected: kept rows never gave the space back, so a full device would stay
    full until the user frees space elsewhere.
  - **Also release when a task write hits the quota.** Not taken: it would drop cached previews and
    calendar ranges at that moment, for space that comes back at an unpredictable later time. It is
    a behavior change that needs its own UX decision.
  - **A range delete or `clear()` instead of the cursor.** Rejected: no difference in when the
    space came back, and a larger rise in the same session.
- **Behavior.** Unchanged. Only the code comment and the documentation change.
- **Not covered.**
  - **WebKit and Firefox,** for the reasons in the 2026-12-20 record.
  - **Calendar ranges** were not probed separately. They use the same release and the same
    IndexedDB engine.
  - **When compaction runs.** Not measured beyond these runs; nothing in the product depends on
    it.
- **Rollback.** Nothing to roll back.
- **Verification.** `pnpm format:check` and `pnpm lint`. The probe is not checked in; this record
  describes its setup.
