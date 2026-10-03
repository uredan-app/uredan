# ADR 0033: Explicit Codex task handoff

- Status: Accepted
- Date: 2026-08-14
- Amended: 2026-08-15, 2026-08-23, 2026-08-25, 2026-08-26, 2026-08-29, 2026-09-01, 2026-10-03
- Extends:
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0013](./0013-personal-task-system-and-navigation.md), and
  [ADR 0023](./0023-ai-assisted-task-suggestions.md)

## Context

Uredan's product contract excludes a general in-product AI assistant and keeps
provider-neutral MCP as the application boundary for authenticated task
capabilities. The product direction now includes one smaller explicit workflow:
continue an individual task in the local Codex app from the task's existing
desktop context menu, visible mobile ellipsis menu, or focused task-details
header.

This is not an automatic delegation or a new task capability. Codex deep links
prefill a composer without sending it. Uredan cannot discover a user's absolute
local repository path from a hosted browser, but Codex also supports matching
an existing local workspace by Git remote URL. The interaction decision and
regression plan are recorded in
[Desktop task context menu and multi-selection UX](../research/task-context-menu-multi-select-ux.md#2026-08-14-open-in-codex-follow-up).

## Decision

Uredan accepts one provider-specific, presentation-only action named **Open in
Codex** in the existing desktop single-task context menu, visible mobile
ellipsis menu, and task-details header. The details-header action is available
at every viewport; narrow layouts may use the labelled external-link icon
without visible button text.

Uredan also accepts one provider-neutral, presentation-only action named **Copy
for assistant** at those same single-task insertion points. It preserves **Open
in Codex** as the direct Codex path instead of replacing it with a provider
submenu. The neutral action prepares the same bounded instruction, explicit task
ID, and user-visible Markdown, then copies that text for review and submission
in ChatGPT, Codex, Claude, Cursor, or another compatible client. It does not
choose or open a host. Multi-selection does not gain the action.

Activating it prepares the selected task through the same Markdown formatter as
**Copy as Markdown**, including completion state, notes, nested checklist items,
and saved attachments. Each saved attachment is one Markdown link to its
absolute authenticated Uredan content route, written as an image link when the
attachment is an image, so the owner and an owner-authenticated client can
preview or open the exact file instead of guessing from a filename. The encoded
prompt contains that Markdown, a bounded handoff instruction, and the explicit
Uredan task ID so Codex can reference the canonical task when needed. It opens a
`codex://new` URL with the canonical Uredan Git remote through Codex's
`originUrl` parameter so Codex can match a local checkout without Uredan storing
or guessing an absolute filesystem path. It does not include credentials, owner
IDs, attachment bytes, storage pathnames, signed or otherwise
pre-authenticated links, calendar source URLs, task history, or other hidden
metadata. An attachment link stays owner-scoped: it resolves only for a request
that already carries the owner's authenticated Uredan session, and copying it
grants no access by itself.

Codex presents the prompt in a new local chat composer. The user reviews and
submits it there. Uredan does not automatically send content, create or track a
Codex thread, infer completion, or mutate the task. Multi-selection does not
gain the action. Mobile reaches it through either the visible task-card
ellipsis or the explicit task-details header, never through a long-press menu.

The neutral copy path makes the same claims: **Assistant handoff copied** means
only that the local clipboard write succeeded. It never means a provider was
opened, a prompt was submitted, a host identity was verified, or work began.
Only the client-side provider-neutral session capability accepted by ADR 0037
can make work visible after server confirmation.

The action is an allowed presentation integration rather than an authenticated
user-data or workflow capability. It therefore adds no application schema,
browser route, MCP tool, scope, database state, entitlement rule, server call,
or audit event. Existing provider-neutral MCP access remains the only boundary
through which an AI client may read or mutate canonical Uredan data.

### Google-derived-data transfer pause amendment (2026-08-29, reaffirmed 2026-09-01)

A Calendar-created task can contain a copied Google event title and planned date
and, for a timed event, planned start and duration. Unlinking deliberately clears
its current origin, source link, and event association without clearing that
user-visible task content; disconnecting Calendar does not alter the task or its
origin/source link, and duplicating the task keeps ordinary copied
title/date/duration fields while dropping origin and planned start. **Copy for assistant**
and **Open in Codex** can therefore prepare Google-derived task content for an
external provider even while MCP is disabled. A user-selected provider model,
plan, workspace policy, retention, and training setting are not visible to or
enforceable by Uredan.

Both assistant handoff actions and their device-local Settings controls remain
unavailable after Google approved Uredan's read-only Calendar data-access review
on August 31, 2026. That approval did not establish the separate external-client consent,
durable-lineage, provider-policy, or protected-production-readback conditions
below. The side-effect helpers fail closed before checklist or attachment
preparation, clipboard writes, or Codex navigation; single-task menus and task-
details headers omit the actions. The ordinary provider-neutral **Copy as
Markdown** and **Copy as plain text** actions remain available for the owner's
own use. No stored task, attachment, preference, thread, work session, or
provider authorization is deleted.

Re-enabling either handoff requires the same accepted per-client consent,
direct-and-derived Google-data coverage, durable lineage or exclusion, verified
provider no-training-or-improvement protection, updated disclosure, and
protected-production readback required by ADRs 0012 and 0027. This temporary
fail-closed amendment supersedes the normal availability consequences below
until that gate is satisfied.

[ADR 0037](./0037-task-integration-work-sessions.md) separately allows an
installed ChatGPT, Codex, Claude, Cursor, or other compatible client to register
an observable subordinate work session after the user submits an explicit
handoff. That later capability does not rename, relocate, duplicate, or add a
step to **Open in Codex**, and it does not let the presentation handoff claim
that submission or work began.

### Explicit local-export restoration amendment (2026-10-03)

The product owner explicitly requested restoration of all existing task AI
features and removal of disabling feature flags. This supersedes the temporary
handoff pause above and its cross-references in ADRs 0012 and 0027 for these two
presentation actions only. **Copy for assistant**, **Open in Codex**, and the
existing device-local Assistant copy settings return without a rollout switch.

Each action prepares only the selected task's user-visible Markdown, task ID,
and optional owner-written prefix/suffix. This may include Google-derived text
already in an ordinary task. Copy writes to the owner's local clipboard; Codex
opens an unsent local composer. The owner chooses the receiving client, reviews
content, and explicitly submits it there. Public disclosure describes that
boundary and asks owners to use clients whose data-use settings are appropriate
for their content; Uredan makes no provider-wide no-training or retention promise
for this local export. There is no automatic transfer, assistant execution,
new Google scope, external-client grant, or broader MCP cohort. Existing
owner-scoped attachment access and preparation failures remain authoritative.

Built-in suggestions retain ADR 0023's separate reviewed provider boundary.
The restoration brief and regression coverage are in the existing
[task-menu research](../research/task-context-menu-multi-select-ux.md#2026-10-03-restore-existing-task-ai-actions).

## Consequences

- A user can explicitly continue one code-oriented task in Codex without a new
  Uredan destination, modal, setting, or persistent card control.
- A user can copy one equivalent reviewed task handoff for another compatible
  client without adding provider-specific commands or implying a portable deep
  link exists.
- The task ID and task Markdown, including notes, checklist items, and
  authenticated attachment links, cross into the local Codex composer only after
  the user chooses the action, and they are not submitted automatically.
- A pasted attachment link is useful only where the owner's Uredan session
  exists. A disconnected client sees the filename as link text and no file
  bytes, so the handoff neither widens attachment access nor depends on the
  client fetching one.
- Workspace matching depends on the local Codex app already knowing a checkout
  with the canonical Uredan Git remote. Uredan does not collect a local path or
  claim a match when none exists.
- Any automatic submission, conversation synchronization, completion callback,
  per-task repository association, or provider-specific server behavior
  requires a separate product and capability decision. Provider-neutral work
  sessions remain governed by ADR 0037.
