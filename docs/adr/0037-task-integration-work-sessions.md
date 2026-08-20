# ADR 0037: Task integration work sessions

- Status: Accepted
- Date: 2026-08-20
- Extends:
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0032](./0032-task-status-workflows.md), and
  [ADR 0033](./0033-codex-task-handoff.md)

## Context

ADR 0033 intentionally stopped **Open in Codex** at a reviewable local composer:
Uredan did not know whether the prompt was submitted, could not discover the
resulting Codex thread, and did not mutate the task. The portable plugin also
has no workflow for an explicit **Work on this Uredan task** prompt.

The product direction now requires an installed AI client to identify itself
when it actually starts work, optionally move a task into its configured
in-progress Status, and expose a task-level backlink when the host supplies a
stable thread or session reference. The owner must remain accountable while
several Codex threads, other AI clients, reviewers, or verification systems can
contribute independently. The interaction and regression contract are recorded
in [Task integration work sessions UX](../research/task-integration-work-sessions-ux.md).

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
