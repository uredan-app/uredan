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
