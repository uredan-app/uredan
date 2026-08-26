# Task attachments and Files UX impact

Status: implementation brief

Reviewed: 2026-08-08

Decision: [ADR 0024](../adr/0024-task-attachments-and-private-files.md)

## User outcome and frequency

A signed-in user can keep an image or file beside the task that needs it, paste
clipboard content without leaving task capture, and later find every retained
attachment from Tasks even when its task is complete. Attachment capture is an
occasional extension of the frequent task-create and task-details journeys;
browsing the complete file library is less frequent.

Entry stays at the existing task text inputs and task-details dialog. Pasted or
chosen files are staged visibly before a new task is submitted. An exact pasted
HTTPS image URL is staged as an image instead of becoming task-title text. For
an existing task, paste or file selection adds the attachment in place. Success
means the attachment is visible in details, the first image supplies a compact
thumbnail to the left of the task title on every task-card projection, and the
same attachment is available from the secondary **Files** view in Tasks.

The ordinary text-only create flow keeps its current step count. Attaching a
file adds only the user's paste or file-selection action. Tasks -> Files adds no
top-level application destination and does not change Planner, Braindump,
completion, planning, or task-detail entry.

## Existing journey and regression surface

The current product was inspected in code, stories, end-to-end tests, and a
running mock-auth build at 1280 x 800 and 375 x 812. Tasks currently has one
secondary library with smart views, saved views, Lists, labels, Archived items,
Import, and Trash. Inline `TaskComposer` fields and global Quick Add are
title-first. `TaskInspector` is the accepted centered desktop/full-screen mobile
details dialog and already owns notes and less-frequent task properties.
`TaskCard` is shared by Planner, Braindump, Plan, and Tasks. The running pages
had meaningful content, no framework overlay, no browser console error, and no
horizontal overflow. The prescribed `agent-browser` executable was unavailable,
so Playwright supplied the live desktop/mobile inspection.

Adjacent regressions are text paste, Enter and Control/Command+Enter submit,
Escape cancellation, draft reset and retention, optimistic create rollback,
details autosave, dialog focus and Back behavior, card density, completed and
Trash visibility, Tasks URL restoration, task pagination, offline capture,
read-only entitlement, private-file authorization, permanent task deletion,
and narrow-screen overflow.

## Current pattern evidence

- [Todoist attachment capture](https://www.todoist.com/help/articles/attach-files-when-creating-tasks-in-todoist-JkTC1kJXh)
  was reviewed on 2026-08-08. Its web and desktop Quick Add accepts pasted or
  dragged files and shows the staged filename before task creation. Uredan uses
  the same low-interruption capture principle while allowing more than one
  bounded attachment and retaining its own task-card anatomy.
- [Microsoft To Do file attachments](https://support.microsoft.com/en-US/ToDo/add-files-to-your-tasks)
  was reviewed on 2026-08-08. It places file upload in task details and supports
  ordinary file types with a bounded per-task upload. Uredan keeps durable
  management in its existing details dialog instead of adding an upload modal.
- [ClickUp task attachments](https://help.clickup.com/hc/en-us/articles/6309666546199-Add-attachments-to-tasks)
  was reviewed on 2026-08-08. It groups all task attachments in one details
  section, provides image preview, and can require authenticated attachment
  links. Uredan adopts the grouped details section and authenticated delivery,
  but not collaboration, proofing, or externally shareable links.

## Options and rejected alternatives

1. Add an attachment modal before task creation. Rejected because it inserts a
   blocking step into the most frequent capture journey and duplicates native
   paste/file selection.
2. Store public object URLs and render pasted remote URLs directly. Rejected
   because task content would become publicly reachable or leak the user's
   address and referrer to third-party image hosts.
3. Store binary content in PostgreSQL. Rejected because large immutable files
   would compete with transactional task data, backups, and migration work.
4. Stage inline, manage in existing details, store immutable objects in private
   Vercel Blob, and expose a secondary Files task-library view. Chosen. It keeps
   capture direct, centralizes durable management, preserves task context, and
   makes every read pass through Uredan owner authorization.

The Files view is a requested secondary Tasks view, not a fourth authenticated
app destination. **Photos** and **Files** are filters inside that view rather
than separate navigation items. A file opens through an authenticated content
route; selecting its task name returns to the corresponding Tasks view, where
the existing details dialog remains the task-management surface.

## Recommended integration and before/after steps

- Text-only task: type -> Enter remains type -> Enter.
- Clipboard file or image: paste into the title input -> staged preview -> type
  or retain the title -> submit. The paste does not insert binary placeholder
  text. Removing a staged item returns focus to the task input.
- Image URL: paste one exact HTTPS URL -> staged image-link preview -> submit.
  The server fetches only a verified public HTTP(S) image with bounded size and
  stores an immutable private copy. Mixed prose and URLs remain ordinary text.
- Existing task: open details -> paste or choose files -> bounded upload ->
  attachment appears in the same section. No extra confirmation is added.
- Central access: Tasks -> Files -> Photos or Files -> open/download, or open
  the owning task. Active, completed, and recoverable Trash tasks are labelled
  rather than silently excluded.

## State, responsive, accessibility, and data contract

| Dimension          | Contract                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop            | Composer previews stay inside the existing card width. Details uses a compact image grid followed by file rows. Files uses the existing Tasks content pane.                                                                                                                                                                                                                                                            |
| Mobile/touch       | The same controls use 44 px targets, wrap without horizontal overflow, and remain inside the full-screen details dialog. Photos use a two-column grid only when space permits.                                                                                                                                                                                                                                         |
| Keyboard           | Paste works in focused task title and notes fields. A labelled Attach files button opens the native picker. Staged-item removal, photo/file filters, content links, task links, retry, and remove actions are tabbable. Escape retains its existing composer/dialog behavior.                                                                                                                                          |
| Focus              | Native file selection returns to its Attach files trigger. Removing a staged attachment returns to the task input. Adding or removing an existing attachment returns to the attachment action. Dialog dismissal keeps its accepted originating-task fallback.                                                                                                                                                          |
| Loading            | Each upload reports progress and disables only duplicate submission/removal for that item. The Files view and details list retain their shells and labelled status.                                                                                                                                                                                                                                                    |
| Empty              | Details says `No attachments yet.` Files distinguishes `No photos yet` and `No files yet` and keeps the filter available.                                                                                                                                                                                                                                                                                              |
| Error              | A rejected type, oversize file, failed remote fetch, upload, list, content read, or removal stays inline with Retry where safe. A task created before an attachment failure remains created and is announced honestly; retry occurs from its details.                                                                                                                                                                  |
| Disabled/read-only | Existing files remain readable. Paste and attach controls are unavailable while offline, read-only, saving, or in permanent-delete flow. Offline text capture remains complete and never claims to have saved a staged attachment.                                                                                                                                                                                     |
| Rollback           | Staged files remain local until task creation succeeds. A failed attachment add never changes the task. A failed remove leaves the metadata visible and retryable.                                                                                                                                                                                                                                                     |
| Destructive        | Attachment removal is permanent, names the file, and uses the existing destructive action treatment. Moving a task to Trash retains files; permanent task deletion removes attachment metadata and schedules object deletion.                                                                                                                                                                                          |
| Privacy/security   | Objects are immutable and private. Upload tokens and content reads validate the server session, task ownership, entitlement, bounded size/type, and owner/task pathname. Filenames are display metadata, never path authority. Remote image fetch rejects credentials, redirects to non-public addresses, non-image types, and oversized bodies. Logs contain no filenames, source URLs, task content, or blob tokens. |
| Parity             | `attachments.list`, `attachments.add`, and `attachments.remove` are owner-scoped application capabilities shared by browser and MCP. MCP may add a public HTTPS image URL; browser file selection is the presentation adapter that creates the verified private-upload reference consumed by the same add capability.                                                                                                  |

Uploads are limited to 25 MB per file and 20 attachments per task. Remote image
ingestion is limited to 10 MB. Accepted upload content types exclude executable
HTML/SVG/script content; unknown documents are delivered as downloads. Private
content responses are never publicly cached. Attachment changes do not alter
placement, organization, completion, recurrence, reminder, or due semantics.

## Verification plan

- Unit-test clipboard extraction, exact image-URL detection, filename/path
  normalization, size/type limits, private-address rejection, schemas, owner
  predicates, pagination, photo/file filters, first-image preview selection,
  and task-delete cleanup records.
- Application and route-test foreign task/attachment IDs, read-only writes,
  idempotent attachment IDs, private upload verification, authenticated
  content reads, URL ingestion failures, delete failure, and browser/MCP schema
  parity.
- Storybook-test TaskComposer blank/drafted/staged image/staged file, paste,
  removal, success reset, retained failure, read-only, narrow viewport, keyboard
  focus, and reduced motion; test TaskCard with and without a thumbnail.
- End-to-end test clipboard image and file paste into creation, image URL paste,
  details image/file rendering, thumbnail placement, Photos/Files switching,
  completed-task inclusion, task opening, desktop and 375 px layout, focus,
  read-only/offline behavior, and existing text-only capture/details flows.
- Run formatting, architecture, MCP registry, lint, typecheck, migration-chain,
  unit, Storybook accessibility/interaction, build, and focused cross-browser
  Planner/Tasks tests before merge.

## Native attachment trigger semantics correction

Reviewed: 2026-08-13

### User outcome and frequency

People who choose an attachment from task details keep the existing
open-details -> Add files -> choose flow. The standard-flow step delta is zero;
success means the visible trigger has native button semantics and opens the
same native file picker without a Base UI runtime warning.

### Existing journey and regression surface

The accepted Task Inspector attachment section remains the insertion point.
The affected surface is limited to its hidden file input and Add files trigger;
upload, loading, empty, error, read-only, offline, rollback, removal, and task
data behavior remain unchanged. Adjacent Task Composer and Quick Add attachment
flows already use a native button that activates an off-tab-order file input.

### Current pattern evidence and options

The existing Uredan attachment brief requires a labelled Attach files button,
native picker behavior, focus return, keyboard access, and 44 px mobile touch
targets. Reusing the established Task Composer and Quick Add trigger pattern is
the least disruptive option. Setting `nativeButton={false}` on the rendered
label would silence Base UI but would keep non-native button semantics; exposing
the visually hidden input as a second keyboard stop would duplicate the action.
No additional product research would change this correction to the already
accepted interaction.

### State, responsive, accessibility, and data contract

The trigger is a native `type="button"`, uses the existing shared Button size
and visible label, and is disabled whenever attachment selection is unavailable.
The visually hidden input is programmatically labelled, removed from the tab
order, and activated through its ref. Desktop, 375 px, pointer, touch, keyboard,
focus, reduced-motion, loading, empty, error, read-only, offline, rollback, and
destructive behavior otherwise remain unchanged. No ownership, entitlement,
persistence, browser route, application capability, or MCP contract changes.

### Verification plan

Add focused Task Inspector markup coverage proving the visible file trigger is
a native button and the hidden input is labelled and outside the tab order.
Run the focused component test and the repository format, architecture, MCP,
lint, type, test, and relevant build gates.

## Task-card thumbnail alignment and offline fallback

Reviewed: 2026-08-25

### User outcome and frequency

People can scan an attachment-backed task without its thumbnail pulling the
title and notes away from their normal top edge, and a previously loaded task
keeps a useful thumbnail while the device is offline. This affects every scan
of a task whose first retained attachment is an image. Success means the image
top-aligns with the title-and-notes block, a very small raster is kept in the
existing owner-partitioned browser replica, and the same bounded slot shows a
quiet image fallback when no cached raster can be read offline.

The standard-flow step delta is zero. Entry, completion, cancellation, focus
return, task-details opening, attachment management, and Files navigation do
not change.

### Existing journey and regression surface

The accepted journey remains task capture or details attachment add -> first
retained image appears at the left of every canonical task-card projection ->
open details when the full attachment is needed. Current `TaskCard` code and
its attachment story show the thumbnail vertically centered against the whole
text block and always requesting the authenticated full-content route. The
Planner replica already owns durable owner-scoped IndexedDB state and is the
accepted offline source; a second browser cache would weaken session cleanup
and account partitioning.

The regression surface is Planner, Braindump, Plan, Tasks, and expanded
checklist task cards; one-line and wrapped titles; two-line note previews;
desktop, 375 px, touch, keyboard, read-only, completed, loading, offline, failed
private-content reads, sign-out cleanup, account switching, and attachment
removal. The feature adds no interactive element or focus transition.

### Current pattern evidence

The original accepted attachment research above already establishes a compact
thumbnail to the title's left, authenticated private reads, owner-scoped data,
offline unavailability for attachment mutation, and fallback without exposing
the private Blob or pasted source URL. The accepted offline-sync research keeps
durable device data in the verified owner partition and clears it at session
end. The product UI guidelines also require private raster List and label icons
to fall back to their normal glyph rather than leave a gap. These are exact
Uredan patterns for this narrow layout and degraded-state correction, so
additional external workflow research would not change the insertion point or
information hierarchy.

### Options and rejected alternatives

1. Keep using the full authenticated attachment response and rely on the HTTP
   cache. Rejected because private content is intentionally `no-store`, the
   full image is unnecessarily large for a 36-44 px slot, and response caching
   does not join owner-partitioned replica cleanup.
2. Store the original image or a public/private Blob URL in task data. Rejected
   because it would enlarge task synchronization, weaken the private-read
   boundary, and make offline task records carry attachment bytes.
3. Add a separate service-worker image cache. Rejected because it duplicates
   owner/session partitioning and cleanup for one small presentation artifact.
4. Serve a bounded authenticated thumbnail, convert the displayed result to a
   tiny base64 raster, and retain it in a bounded replica store keyed by owner
   and attachment. Selected because it preserves authorization, minimizes
   transfer and storage, and reuses the accepted offline lifecycle.

### Recommended integration and before/after steps

Keep the existing thumbnail before the title-and-notes block, but align both at
their top edge. Online, request a server-generated static 64 px WebP thumbnail
through the same authenticated attachment route. After it renders, reduce it
to the displayed square and save only that small data URL in the verified
owner partition. Later task-card projections read the local data URL first,
including offline. While no cached thumbnail is available, preserve the exact
slot and show a neutral image glyph if the device is offline or the thumbnail
request fails. Reconnection retries the authenticated thumbnail without a user
action.

Before and after, scanning requires no action and opening the task or full
attachment retains its existing single activation. The local raster is
presentation-only and never enters the task synchronization protocol or MCP
payload.

### State, responsive, accessibility, and data contract

- Desktop and 375 px mobile keep the existing 36 px and 44 px thumbnail sizes,
  title width, note clamp, action-row geometry, and touch targets. Long text
  wraps beside the top-aligned slot without horizontal overflow.
- The thumbnail and fallback remain decorative because the card's existing
  accessible metadata names the image attachment. They add no tab stop,
  announcement, tooltip, motion, or focus change.
- Loading preserves the thumbnail slot to avoid text reflow. Offline with a
  cached raster shows it immediately; offline without one, a failed thumbnail
  read, invalid cached data, or unavailable browser storage shows the neutral
  fallback without hiding the title or actions. Returning online retries
  automatically. Reduced motion is not applicable because no transition is
  added.
- Read-only and completed cards read the same cache. Attachment add/remove
  remains online-only and server-authoritative. Optimistic attachment removal
  and rollback keep their current exact-row behavior; successful removal may
  evict the removed local miniature.
- Cache records are keyed by validated owner plus immutable attachment ID,
  accept only bounded PNG/JPEG/WebP data URLs, use a fixed record limit, and
  are cleared with the owner replica on sign-out or account deletion. Full
  private bytes, filenames, task text, Blob paths, and source URLs are not
  duplicated in this cache.
- The authenticated thumbnail route repeats the existing session and explicit
  owner predicate before reading Blob content. This presentation-only cache
  changes no task, attachment capability, browser contract, MCP schema,
  ownership, entitlement, or database migration.

### Verification plan

- Unit-test authenticated thumbnail generation and response headers, including
  non-image and missing/foreign attachment behavior.
- Unit-test replica thumbnail validation, owner isolation, bounded eviction,
  persistence across reopen/offline restore, and session-end cleanup.
- Extend the shared TaskCard story and tests for top alignment, cached-data use,
  loading-slot stability, request failure/offline fallback, reconnection, long
  text, completed/read-only state, and 375 px sizing without a new focus stop.
- Exercise an attachment-backed card online, reload it offline at 1280 px and
  375 px, and verify cached and intentionally uncached fallbacks plus unchanged
  details activation and action geometry.
- Run format, architecture, MCP, lint, typecheck, focused unit/Storybook tests,
  the relevant app build, and focused browser coverage.

### Verification evidence

Completed on 2026-08-25. The authenticated content route returned the bounded
WebP variant only after the existing owner-scoped attachment lookup, and the
replica tests covered cache persistence, owner isolation, invalid-data
rejection, fixed-limit eviction, and session cleanup. The full app and shared
UI unit suites passed, as did all 455 Storybook tests.

In the running Storybook, the title and thumbnail shared the same measured top
edge on desktop (36 px thumbnail) and at 375 px (44 px thumbnail). The cached
story rendered from a base64 data URL without a new tab stop, while a failed
thumbnail read preserved the same slot with the neutral image fallback. The
app production build and Storybook production build also passed, together
with format, architecture, MCP, lint, typecheck, database, and migration
checks.

## Mobile rich-clipboard advertisement correction

Reviewed: 2026-08-26

### User outcome and frequency

People using the Braindump, a Planner day, Weekly Backlog, a deterministic
Tasks view, or Quick Add can choose an image or file offered by a mobile
clipboard without leaving the existing title field. Attachment paste remains
an occasional extension of frequent title-first capture. Success means a
writable online title input advertises that it can receive rich clipboard
content, while the existing paste handler stages the retained file or image
outside the title. Text-only capture remains focus -> type -> Enter, so the
standard-flow step delta is zero.

### Existing journey and regression surface

The shared `TaskSmartTitleInput` currently renders a native `textarea`.
`TaskComposer` and Quick Add already listen for clipboard files, exact HTTPS
image URLs, and file drops, then show the accepted staged-attachment rows.
Desktop keyboard paste therefore works after the browser dispatches the
clipboard event, but the focused control exposes only its native text-editing
semantics to a mobile clipboard before that event exists.

The correction extends the accepted title-field insertion point; it does not
add an attachment prompt, picker, destination, or modal. Adjacent regressions
are ordinary and multiline text paste, smart directives and caret movement,
Enter and Command/Control+Enter submission, Escape clearing, 44 px height and
bounded growth, draft restore, attachment staging and removal, focus return,
offline capture, read-only state, and 375 px overflow.

### Current pattern evidence

The original attachment research above already establishes paste in the
focused task title, visible staging, native file selection, and the same
behavior across contextual composers and Quick Add. That exact Uredan pattern
fixes the insertion point and state model, so another competitor comparison
would not change the decision.

The [W3C Clipboard API](https://www.w3.org/TR/clipboard-apis/) was rechecked on
2026-08-26. It requires paste events to expose native `text/plain`,
`text/html`, and `image/png` representations when present. The
[W3C ContentEditable specification](https://www.w3.org/TR/content-editable/)
defines an editing host as the surface where the user expresses paste intent,
and [WebKit's clipboard integration notes](https://webkit.org/blog/8170/clipboard-api-improvements/)
show pasted image resources being exposed to editable web content as local
Blob-backed data. Android's current
[rich-content input guidance](https://developer.android.com/develop/ui/views/receive-rich-content)
likewise requires an editor to declare accepted MIME types before clipboard,
keyboard, or drag content is offered. The repository runner has no physical
iOS or Android device, so the native mobile clipboard tray cannot be exercised
here; automated Chromium and WebKit coverage can verify the advertised markup,
unchanged text editing, and the resulting paste-event handling.

### Options and rejected alternatives

1. Keep the text-only editing declaration and rely on the paperclip action.
   Rejected because it leaves supported clipboard content undiscoverable on
   mobile and adds a detour through native file selection.
2. Add a dedicated **Paste attachment** button backed by the asynchronous
   Clipboard API. Rejected because it duplicates paste, adds a capture step,
   and introduces a separate permission and failure path.
3. Replace the title field with a custom rich-text editor. Rejected because
   task titles remain plain text and the replacement would risk IME, caret,
   form, placeholder, draft, and keyboard behavior for no visible product
   benefit.
4. Keep the native textarea and mark only writable, online,
   attachment-capable instances as content-editable. Selected because it adds
   the rich-content acceptance signal at the exact existing focus target while
   retaining native textarea value and form semantics; Uredan still prevents
   binary content from entering the title and stages it through the accepted
   attachment path.

### Recommended integration and before/after steps

Set `contenteditable="true"` on the shared smart title input only when its
consumer can accept clipboard attachments. `TaskComposer` derives that state
from attachment availability and read-only access; Quick Add derives it from
online and read-only state. Keep the existing `paste` and `drop` handlers,
native file input, previews, attachment limits, and submit behavior unchanged.

Before and after, text capture is focus -> type or paste text -> Enter. Rich
clipboard capture becomes focus -> choose Paste from the mobile clipboard ->
staged attachment -> type or retain the title -> submit, matching the already
accepted desktop path. Escape, removal, submission, and focus return do not
gain a step.

### State, responsive, accessibility, and data contract

- Desktop, mobile, touch, hardware-keyboard, IME, focus ring, placeholder,
  textarea sizing, reduced motion, and smart-title suggestion behavior remain
  native and unchanged. The attribute adds no visual state or tab stop.
- Clipboard files and images continue to be intercepted before default title
  insertion and appear in the existing labelled staged list. Ordinary text and
  mixed prose remain title text. Removing a staged item and submitting keep
  their existing focus behavior.
- Offline or read-only inputs do not advertise rich clipboard acceptance.
  Offline text capture remains available; read-only inputs remain disabled.
  Existing loading, empty, error, rollback, destructive, limit, and upload
  failure behavior is unchanged.
- Attachment bytes remain document-scoped until canonical task creation and
  then use the existing owner-scoped, server-authoritative add capability.
  There is no task schema, route, ownership, entitlement, persistence, browser
  contract, or MCP change.

### Verification plan

- Extend the shared smart-title/composer/Quick Add stories to assert that
  writable attachment-capable inputs advertise rich clipboard acceptance,
  while offline and read-only variants do not.
- Retain image-file, image-URL, ordinary text, directives, Enter, Escape,
  failure restoration, focus, wrapping, and 375 px interaction coverage.
- In focused Planner browser coverage, assert the Braindump and day-column
  title inputs expose the same rich-content declaration and still keep the
  44 px compact geometry.
- Run format, architecture, MCP, lint, typecheck, shared UI and Storybook tests,
  focused Planner browser coverage, and the relevant builds.
