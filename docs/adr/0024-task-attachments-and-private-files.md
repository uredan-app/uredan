# ADR 0024: Task attachments and private file access

- Status: Accepted
- Date: 2026-08-08
- Extends:
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0013](./0013-personal-task-system-and-navigation.md), and
  [ADR 0018](./0018-task-details-dialog-and-braindump-disclosure.md)

## Context

Tasks need bounded file and image context without turning task capture into a
document workflow. Users also need one place to find retained attachments from
active and completed tasks, and pasted image URLs should become durable images
rather than third-party hotlinks.

Public object URLs would weaken owner privacy. PostgreSQL binary storage would
mix immutable files with the transactional task and migration workload. A new
top-level application destination or upload modal would interrupt the accepted
day-first Planner and title-first capture journeys.

The interaction evidence, rejected alternatives, states, and whole-journey
regression plan are recorded in
[Task attachments and Files UX](../research/task-attachments-and-files-ux.md).

## Decision

Uredan accepts owner-scoped task attachments with three shared application
capabilities: list, add, and remove. Attachment metadata is stored in
PostgreSQL with an explicit owner predicate and task foreign key. Immutable
content is stored in a private Vercel Blob store and delivered only through an
authenticated Uredan route after attachment ownership is verified.

The browser can stage pasted clipboard files, pasted clipboard images, native
file selections, and an exact pasted HTTPS image URL in existing task text
inputs. New-task attachments upload only after the canonical task exists. An
existing task adds attachments inside its accepted details dialog. The first
retained image supplies one compact task-card thumbnail; it never replaces the
visible task title or completion control.

Tasks adds one secondary **Files** view. Its internal **Photos** and **Files**
filters list attachment metadata across active, completed, and recoverable
Trash tasks. It is not a top-level authenticated destination. The owning task
link returns the user to its Tasks view, where the existing details dialog is
available, and content opens or downloads through the authenticated delivery
route.

### Storage and security

Client uploads use short-lived, owner/task-scoped private Blob upload tokens,
immutable randomized paths, a 25 MB per-file bound, and a maximum of 20 retained
attachments per task. The application add capability accepts only an uploaded
object that the storage adapter verifies at the expected owner/task path, or a
public HTTPS image URL that the server fetches into a private immutable object.

Remote ingestion rejects URL credentials, non-HTTP(S) schemes, loopback,
private, link-local, multicast, and metadata-service addresses before every
request and redirect. It requires an image content type, enforces a 10 MB
streaming bound and timeout, and never renders the remote origin directly.
Upload types exclude executable HTML, SVG, and script content. Unrecognized
documents download instead of rendering inline.

Moving a task to Trash keeps its attachments. Permanent attachment removal is
authorized separately and deletes the private object plus metadata. Permanent
task deletion removes attachment metadata and records object cleanup so a Blob
failure can be forward-fixed without restoring task data. Logs and MCP audit
events contain no filenames, source URLs, pathnames, task content, or tokens.

Account deletion records owner cleanup rows before deleting the Neon identity,
but those rows are not eligible to delete objects while the owner profile still
exists. A successful identity cascade activates them; if the request stops
between those steps, the cleanup sweep recognizes the missing profile and
continues. A failed identity deletion therefore leaves retained attachments
intact, while a completed deletion cannot strand private objects merely because
the final activation response failed.

### Capability and MCP boundary

`@uredan/application` owns attachment validation, ownership, entitlement,
limits, stable errors, and output schemas. Browser routes and MCP tools call
the same application methods. MCP can list attachments, add a verified public
HTTPS image URL, finalize a previously authorized private upload reference,
and remove an attachment under least-privilege scopes. Browser clipboard and
native file-picker behavior is presentation logic; it does not bypass the add
capability or supply an owner ID.

Attachment reads use `tasks:read`, adds use `tasks:write`, and permanent removal
uses `tasks:delete`. Existing task create/update/list contracts remain
backward-compatible. Task summaries may carry an optional first-image preview
for browser card composition; clients needing the complete set use the
versioned attachment-list capability.

### Interaction and failure boundary

Text-only capture keeps its current step count. Staged attachment removal is
reversible before submission. Existing files remain readable in read-only
mode, while add/remove controls are unavailable offline or without entitlement.
A task created before a later upload failure remains created and the interface
reports that partial outcome without inviting duplicate task creation.

Attachment UI adds no modal, recurring prompt, chat surface, collaboration,
comments, proofing, sharing link, public CDN URL, or cloud-drive integration.
Rollback disables attachment mutations and Files navigation while retaining
private metadata and content for a forward fix; ordinary task flows remain
complete.

## Consequences

- Task context can include durable files without changing Planner placement or
  completion semantics.
- Private Blob configuration becomes required for attachment mutations and
  delivery, while missing or partial configuration fails closed.
- Object storage and database changes require cleanup reconciliation and
  privacy-safe operational checks.
- Browser and MCP parity expands to attachment data, but native clipboard and
  file-picker mechanics remain browser presentation concerns.
- Shared composer, card, details, Tasks navigation, migration, and
  end-to-end/accessibility coverage are release gates.
