# ADR 0025: Unified local-first authenticated shell

- Status: Accepted
- Date: 2026-08-09
- Extends: [ADR 0010](./0010-offline-first-task-sync.md)
- Partially supersedes: [ADR 0014](./0014-advanced-personal-task-workflows.md)

## Context

ADR 0010 requires planner task interactions to complete against a durable local
replica without waiting for the network. Later task-system work added due dates,
Lists, labels, Trash, and attachments through separate online-first browser
routes. Planner and Tasks also evolved as independent page clients with
duplicated authenticated navigation and server task loading.

The result contradicts the accepted local-first interaction: route switches
replace stable navigation, Tasks waits for data already held in IndexedDB, and
ordinary commands can disable a task card or show progress until a backend
response arrives.

## Decision

Use one authenticated product shell and one owner-and-session-bound browser
replica for Planner and Tasks.

The shared route layout owns persistent desktop and mobile primary navigation
and Braindump disclosure state. Planner and Tasks use the same owner-scoped
browser database and synchronization protocol. Planner-only week and timeline
controls are rendered in a route-owned shell slot; they may change without
remounting the shared navigation.

An amendment accepted on 2026-08-09 extends the same persistent navigation
shell to every `/settings` route. Settings does not join the Planner/Tasks
replica projection: its pages keep their existing server-authoritative
preference, billing, notification, MCP, and account boundaries. On Settings,
the Braindump control navigates to the Braindump destination because no
Braindump panel is mounted. Authenticated shell identities never render the
Alpha flag; the separate Alpha notice retains its existing behavior.

After the first online bootstrap, IndexedDB is the immediate read model for
both Planner and Tasks. Navigation never waits for a complete backend task
query. Server context that is unsafe or impossible to cache, including session
validation and current entitlement authority, may gate the first bootstrap but
does not replace an already validated local projection during product-route
navigation. Background pulls reconcile the mounted projection.

Extend the versioned replica and its semantic outbox to the ordinary task
fields introduced after ADR 0010:

- due date and local due time;
- List assignment and organization order;
- label assignment;
- recoverable Move to Trash; and
- locally visible attachment descriptors while upload or removal reconciles.

The existing client-generated task and mutation identifiers, atomic
entity-plus-outbox transaction, owner/session activation marker, session-ending
fence, entitlement lease, receipts, revisions, conflict records, and bounded
sync protocol remain authoritative. Protocol evolution is additive: deployed
v1 mutation kinds remain accepted while the same schema version accepts the new
optional semantic mutation variants.

An ordinary command is complete when its local projection and durable outbox
record commit. React promise duration is not user-visible task progress. The
initiating control and unrelated card controls therefore do not enter routine
loading or card-wide disabled states while upload/pull work continues. Healthy
checking, pending counts, uploads, acknowledgement, and recovery remain silent.
Only offline, delayed, rejected, conflicted, or unsafe-storage states use the
existing recovery notice.

The server response remains authoritative. A permanent rejection rebases only
the fields owned by that semantic mutation, retains the attempted values for
recovery, and cannot overwrite a newer local command. Cached entitlement never
grants write access.

Move to Trash remains an immediate recoverable command with Undo. Irreversible
permanent deletion, account deletion, sign-in, billing, import commit,
notification permission, AI inference, and server-authored recurrence
transitions are not ordinary replica mutations and may retain contextual
progress where the user must wait for an authoritative result. They must not
disable unrelated task work.

This decision supersedes ADR 0014 only where it described offline support as
title-only Quick Add or excluded general offline task editing. Its recurrence,
reminder, checklist, labels, saved views, import, authority, and scope decisions
otherwise remain accepted.

## Consequences

- Planner and Tasks are projections of one mounted local collection rather than
  independent page bootstraps.
- Stable navigation does not flash or remount during product-route changes.
- Ordinary task changes survive reload immediately and synchronize without
  healthy-state chrome.
- Browser and MCP adapters still converge on the same provider-neutral server
  capabilities. Local optimism is a browser presentation adapter, not a second
  ownership or validation policy.
- The implementation and regression contract is recorded in
  [the local-first authenticated shell UX impact](../research/local-first-authenticated-shell-ux.md).
