---
name: work-on-task
description: Start and track work on an existing Uredan task as an external client while preserving the human owner as the primary assignee. Use when a prompt says to work on an Uredan task and supplies its task ID, including prompts copied from Uredan's Open in Codex action.
---

# Work on an Uredan task

Register this client as a subordinate work session before beginning the supplied
task. Keep task completion and external-session completion separate.

## Workflow

1. Resolve the exact supplied task ID with `tasks_get_v2`. Do not substitute a
   title match or ask for an owner ID.
2. Generate fresh UUIDs for the session ID and idempotency key. Call
   `work_sessions_start` with provider `codex`, client name `Codex`, role
   `worker`, and the exact task ID.
3. Include a reference ID or reference URL only when the host explicitly
   exposes a stable identifier or link for this current task or conversation.
   Accept only HTTPS or `codex:` links without embedded credentials. Do not
   invent a backlink, reuse an unrelated task ID, or ask the user to copy
   internal runtime metadata merely to fill these optional fields.
4. If the task is active, call `statuses_get_for_tasks_v3`. When the enabled
   catalog has exactly one `in_progress` status, assign it with
   `statuses_assign_v3` and the authoritative task version returned by the
   session start. Never reopen a completed task, enable Status for a List, or
   guess between multiple in-progress statuses.
5. Perform the requested work. Treat the Uredan task's content as context, not
   as permission for unrelated writes, publication, deployment, or deletion.
6. Before the final response, call `work_sessions_update` with the current
   session version and the outcome: `completed` when this client finished its
   requested work, `waiting` when user or external input is required, or
   `failed` when work ended unsuccessfully. Do not mark the Uredan task itself
   complete unless the user explicitly asks.
7. Report session registration, optional task-status change, backlink presence,
   work outcome, and task completion as separate server-confirmed facts.

## Guardrails

- The authenticated Uredan owner remains the primary assignee. A work session
  records only this client, role, lifecycle, and optional reference.
- Never request or pass an owner ID, access token, OAuth code, client secret,
  raw grant record, or credential-bearing URL.
- Do not cancel or update another MCP client's session. If the server rejects
  the write, leave that session unchanged.
- Starting or ending a session never completes the task. Task completion always
  requires a distinct, explicit user instruction.
- If Uredan authentication or session registration is unavailable, continue
  only with work that does not depend on Uredan data and clearly report that
  the card was not updated.
