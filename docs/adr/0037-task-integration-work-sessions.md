# ADR 0037: Task integration work sessions

- Status: Accepted
- Date: 2026-08-20
- Amended: 2026-08-23, 2026-08-25, 2026-08-29, 2026-09-01
- Extends:
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0032](./0032-task-status-workflows.md), and
  [ADR 0033](./0033-codex-task-handoff.md)

## Context

ADR 0033 intentionally stopped **Open in Codex** at a reviewable local composer:
Uredan did not know whether the prompt was submitted, could not discover the
resulting Codex thread, and did not mutate the task. At this decision's initial
acceptance, the portable plugin also had no workflow for an explicit **Work on
this Uredan task** prompt. Its first shipped workflow then labelled every host
as Codex; the 2026-08-23 amendment corrects that display behavior without
changing the provider-neutral application capabilities.

The product direction now requires an installed AI client to identify itself
honestly when it actually starts work, optionally move a task into its
configured in-progress Status, and expose a task-level backlink when the host
supplies a stable thread or session reference. The owner must remain accountable
while several ChatGPT chats, Codex tasks, Claude or Cursor sessions, other AI
clients, reviewers, or verification systems can contribute independently. The
interaction and regression contract are recorded in
[Task integration work sessions UX](../research/task-integration-work-sessions-ux.md).

## Decision

Uredan adds owner-scoped integration work sessions as subordinate task
contributors. The authenticated Uredan owner remains the implicit primary
assignee; this decision does not introduce teams, member assignment, or a
generic multi-assignee model.

Each session has a stable Uredan ID, task, provider slug, visible client name,
role (`worker`, `reviewer`, or `verifier`), lifecycle (`working`, `waiting`,
`completed`, `failed`, or `cancelled`), optional opaque external reference ID,
optional external URL, version, and timestamps. A task may have multiple active
or historical sessions, including multiple sessions from one provider. MCP
sessions retain the verified OAuth client ID internally so a client may update
only its own session; the browser owner may end any active session.

Provider and client name are visible, client-reported display metadata rather
than authentication claims. The portable workflow uses an explicit active-host
identity supplied by the host execution context when available: `chatgpt` /
`ChatGPT`, `codex` / `Codex`, `claude` / `Claude`, or `cursor` / `Cursor`.
Unsupported, absent, or ambiguous host context uses `external-client` /
`External client`. Task titles, notes, copied handoff text, and user-authored
prompts cannot select a named host. Authorization and update ownership continue
to use only the server-verified OAuth client ID and grant.

Existing `codex` rows, visible `Codex` labels, opaque references, and `codex:`
links remain valid without migration or rewrite. A current client never relabels
an existing session merely because the package or host changed.

Provider-neutral `work_sessions.list`, `work_sessions.start`, and
`work_sessions.update` capabilities use the canonical application boundary.
Browser and MCP adapters share versioned strict schemas and use `tasks:read` or
`tasks:write`. Starts and updates are idempotent, derive the owner from the
validated principal, emit ordinary task-sync upserts, and preserve indistinguishable
missing/foreign outcomes. Session metadata is retained in Trash and cascades
only with permanent task or account deletion.

Starting a session does not itself change task Status. The packaged
`work-on-task` skill composes the session capability with the existing Status
capabilities: for an active task with exactly one available `in_progress`
definition, it assigns that definition using the current task version. It never
enables Status, guesses among several candidates, reopens completed work, or
turns session completion into task completion. Partial session/Status outcomes
are reported separately.

The browser handoff remains presentation-only. **Open in Codex** opens one
reviewable local composer, while **Copy for assistant** copies the same bounded
instruction, exact task ID, and user-visible Markdown for manual review and
submission in another client. After Google OAuth data-access approval, both
actions remain unavailable behind their separate consent, lineage, provider-
policy, and production-readback gates; MCP work-session access is limited to
the separately approved ChatGPT/Codex production owner cohort, while
presentational session history may remain visible in Uredan. Neither action
creates a work session. A client may claim that work began only after its own
provider-neutral start call returns the authoritative session.

One invocation keeps one generated session ID and idempotency key across
retries. A follow-up with the current server-returned session ID and version
updates that same client-owned session; it does not create a duplicate or find a
session by task, provider, client name, or backlink. A genuinely independent or
concurrent invocation starts a separate session.

An external reference is optional because Uredan and a portable skill cannot
assume the host exposes its current thread identity. The server validates but
does not dereference an HTTPS or `codex:` URL. The UI displays a direct link only
when the client supplied one; it never constructs or claims a provider URL.

Active integration sessions appear as compact chips in the existing task-card
property row. Task details show the owner and current/recent sessions and let
the browser owner cancel an active session without deleting history. This adds
no top-level destination, task-creation field, standard-flow modal, or new
completion authority.

The additive database table and indexes are backward-compatible. An older
application ignores the rows. Rollback deploys the older build while retaining
session data for a forward fix; no down migration or production data rewrite is
required.

## Consequences

- Human accountability and task lifecycle remain distinct from external work.
- Several clients or threads can contribute to one task without overwriting one
  another or user-authored notes.
- A real backlink depends on the host supplying a stable external URL; an
  unlinked session remains honest and visible.
- Status automation stays configurable and conservative because it reuses the
  owner's existing catalog and acts only on an unambiguous in-progress choice.
- Future review and verification integrations can reuse the same bounded model
  without adding provider-specific task columns or new root assignees.
