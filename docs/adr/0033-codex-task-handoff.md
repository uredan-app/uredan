# ADR 0033: Explicit Codex task handoff

- Status: Accepted
- Date: 2026-08-14
- Extends:
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0013](./0013-personal-task-system-and-navigation.md), and
  [ADR 0023](./0023-ai-assisted-task-suggestions.md)

## Context

Uredan's product contract excludes a general in-product AI assistant and keeps
provider-neutral MCP as the application boundary for authenticated task
capabilities. The product direction now includes one smaller desktop workflow:
continue an individual task in the local Codex app from the task's existing
context menu.

This is not an automatic delegation or a new task capability. Codex deep links
prefill a composer without sending it. Uredan cannot discover a user's absolute
local repository path from a hosted browser, but Codex also supports matching
an existing local workspace by Git remote URL. The interaction decision and
regression plan are recorded in
[Desktop task context menu and multi-selection UX](../research/task-context-menu-multi-select-ux.md#2026-08-14-open-in-codex-follow-up).

## Decision

Uredan accepts one provider-specific, presentation-only action named **Open in
Codex** in the existing desktop single-task context menu.

Activating it opens a `codex://new` URL whose encoded prompt contains a bounded
handoff instruction, the selected task's title, and its notes when present. The
link includes the canonical Uredan Git remote through Codex's `originUrl`
parameter so Codex can match a local checkout without Uredan storing or
guessing an absolute filesystem path. It does not include credentials, owner
IDs, attachment contents, calendar source URLs, task history, or hidden
metadata.

Codex presents the prompt in a new local chat composer. The user reviews and
submits it there. Uredan does not automatically send content, create or track a
Codex thread, infer completion, or mutate the task. Multi-selection and mobile
do not gain the action.

The action is an allowed presentation integration rather than an authenticated
user-data or workflow capability. It therefore adds no application schema,
browser route, MCP tool, scope, database state, entitlement rule, server call,
or audit event. Existing provider-neutral MCP access remains the only boundary
through which an AI client may read or mutate canonical Uredan data.

## Consequences

- A user can explicitly continue one code-oriented task in Codex without a new
  Uredan destination, modal, setting, or persistent card control.
- Task title and notes cross into the local Codex composer only after the user
  chooses the action, and they are not submitted automatically.
- Workspace matching depends on the local Codex app already knowing a checkout
  with the canonical Uredan Git remote. Uredan does not collect a local path or
  claim a match when none exists.
- Any automatic submission, thread synchronization, completion callback,
  additional AI provider, per-task repository association, or server-side AI
  behavior requires a separate product and capability decision.
