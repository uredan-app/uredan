# ADR 0034: Canonical checklist tasks and expandable cards

- Status: Accepted
- Date: 2026-08-14
- Amended: 2026-08-25 (grouped-child placement transfer)
- Supersedes the checklist-item boundary in:
  [ADR 0014](./0014-advanced-personal-task-workflows.md)
- Extends:
  [ADR 0012](./0012-mcp-first-application-access.md),
  [ADR 0013](./0013-personal-task-system-and-navigation.md),
  [ADR 0017](./0017-expanded-completion-and-inline-task-properties.md),
  [ADR 0018](./0018-task-details-dialog-and-braindump-disclosure.md), and
  [ADR 0026](./0026-list-scoped-task-labels.md)

## Context

ADR 0014 accepted one-level checklist items with title, completion, and order
only. The product direction now requires checklist work to be independently
prioritized, labelled, estimated, scheduled, and reminded while remaining
visibly attached to its parent. It also requires the parent task card to expand
and display those children.

Adding task-like fields and transports to the checklist-item model would create
a second implementation of canonical task ownership, placement, due dates,
status, labels, reminders, attachments, sync, and rollback. Converting an item
to an unrelated task avoids that duplication but loses the parent context and
adds a manual step before planning.

This introduces a bounded one-level child-task relationship, which the MVP
contract previously excluded. The explicit product request accepts that narrow
expansion. The evidence and complete interaction contract are recorded in
[Checklist task cards UX](../research/checklist-task-cards-ux.md).

## Decision

### Canonical child boundary

Every newly created checklist entry is a canonical owner-scoped task linked to
one parent task. The application permits one level: a linked child cannot own
another checklist.

A checklist task reuses the ordinary task's title, notes, completion, status,
priority, planned duration, execution placement, scheduled time, due date/time,
labels, reminder, attachments, version, sync revision, and lifecycle
capabilities. It cannot own recurrence. Parent and child completion remain
independent.

The child automatically inherits the parent's nullable List and cannot assign a
different one. It may assign its own global labels and labels scoped to that
inherited List. Parent label assignments are not automatically copied: List
inheritance determines the available vocabulary, while classification remains
explicit per task. The inherited List also determines the applicable status
catalog. Changing the parent List updates every active linked child in the same
owner-locked transaction and retains now-dormant old-List label assignments
under ADR 0026.

An unplaced child is visible inside its expanded parent and details only; it is
not a second Braindump or ordinary Tasks-library row. A child with a planned day
or weekly Backlog placement also appears in that execution projection as a
normal task card. Its serialized task payload retains the parent identifier for
context-aware surfaces. Search may match child content through its parent
checklist rather than returning an unplaced duplicate result.

### Card and details interaction

The parent card's checklist progress action is a direct disclosure, not a
popover. It starts collapsed per rendered parent instance and expands the
children immediately below that parent. Expansion is presentation-only. The
control exposes progress, `aria-expanded`, and `aria-controls`.

Each linked child renders with the ordinary compact task-card anatomy inside
the expanded region. Completion, planned time, priority, status, due date,
labels, placement, inherited List metadata, reminder summary, and task details
reuse the same controls and accessible names as an ordinary task card. The
child's title or **Open task details** action opens the existing details dialog
for notes, reminder editing, attachments, and the complete field set. The
inherited List is readable but not editable. Repeat and Checklist controls are
absent from linked-child cards and details.

Checklist ordering remains relationship ordering rather than Planner
placement. The existing labelled pointer, touch, and keyboard reorder handle
wraps each child card, while Move up and Move down remain in its More menu.
The card also keeps an explicit placement control because dragging within the
expanded checklist reorders children and must not ambiguously move work between
Planner destinations. Ordinary scheduled projections retain the standard
Planner card-surface drag behavior.

No global expand setting, top-level destination, new modal, project hierarchy,
or nesting mode is added.

### Creation and removal

Adding checklist text creates and links canonical children atomically with the
parent List and otherwise empty/default task fields. Unsupported recurrence and
nested checklist creation are rejected.

Removing a child from a checklist moves the canonical child to recoverable
Trash and removes the active relationship. The checklist Undo action restores
both during its normal undo window. Parent Trash and detaching a linked child
are unchanged by this decision.

**Group as checklist** uses the canonical child boundary. It creates one parent
and links every selected source task to it in visible order; it does not copy
their titles into legacy rows or move the source tasks to Trash. Each source
keeps its task fields and lifecycle, but grouping clears its planned day,
Backlog week, and scheduled start so it appears only inside the new parent. If
all sources shared one execution placement, that placement transfers to the
parent. A child that the owner explicitly plans after grouping remains
available in that execution projection. The capability rejects a source that
is already a child, owns a checklist, or recurs. If selected tasks do not share
one List, they transactionally inherit the new parent's null List.

A linked child cannot create or join a recurring series. Existing legacy
title-only checklist templates remain readable during the transition but do not
authorize new nested or recurring children. Recurring-parent template behavior
is otherwise unchanged in this increment.

### Authority, parity, and migration

The provider-neutral application boundary owns relationship creation, reads,
ordering, removal, List cascade, and the recurrence and nesting prohibitions.
Browser and MCP adapters call the same versioned
capabilities. Existing ordinary task capabilities remain the authority for
supported child fields. Transport code does not infer the parent, owner, List,
or permitted label catalog.

Add an owner-scoped parent/child reference through an expand-only schema
change. Existing checklist rows remain valid as legacy title-only items because
the canonical child reference is nullable. The migration performs no data
backfill, drops no storage, and creates no user records. Legacy promotion is an
explicit idempotent owner mutation, never a read side effect. When an existing
checklist contains legacy rows, the browser and MCP adapters may invoke one
`checklists.promote_legacy` batch capability. It validates the parent version,
the complete legacy-row count, every row version, unique caller-supplied child
IDs, ownership, and the one-level constraint, then atomically creates unplaced
canonical children with the parent List and links them without changing title,
completion, or checklist order. A failure leaves every legacy row unchanged.

The offline task projection includes the ordered checklist relationship rows as
well as the canonical child task records. A hydrated replica can therefore
reconstruct and read every cached checklist without a server request. Checklist
relationship mutation remains online-only until a versioned composite sync
mutation is accepted; ordinary task fields supported by the replica retain their
existing offline behavior.

The schema is compatible with the previously deployed application before new
linked rows are written. New linked-child writes create a rollback data
compatibility barrier because an older application does not understand their
projection rules. Rollback therefore first disables linked writes and detaches
or safely hides linked children, or proceeds forward with a correcting release;
it never drops the relationship column in a shared environment.

Logs contain no task titles, notes, checklist text, labels, reminder details,
attachment metadata beyond existing sanitized operational fields, owner IDs,
or relationship payloads.

## Consequences

- Uredan gains one bounded subtask-like relationship and keeps deeper nesting,
  projects, and arbitrary hierarchy out of scope.
- Checklist work no longer needs conversion before planning and can share the
  reliable task/reminder/label/attachment authorities.
- Parent cards can grow when explicitly expanded, while ordinary days retain
  their collapsed density by default.
- Parent List changes have a larger transactional regression surface and
  require exact integration coverage.
- Recurrence remains one task at a time and never implicitly repeats checklist
  children.

## 2026-11-08 amendment: offline checklist, split, and grouping

- Status: Accepted on 2026-11-28. It replaces the sentence above that keeps
  checklist relationship mutation online-only, except for legacy promotion
  and conversion, which stay online.
- Backlog items: LF-16 and LF-17. Framework:
  [ADR 0055](./0055-multi-entity-offline-replica-and-outbox.md).
- UX brief:
  [Offline checklist operations](../research/offline-checklist-operations-ux.md).

### Context

This ADR anticipated "a versioned composite sync mutation" for checklist
relationships. Today every checklist command goes to
`PATCH /api/task-system/tasks/:taskId/checklist-tasks` (`checklists.apply_v2`)
with the parent's expected version. Its commands assume an exact view of the
checklist: `add_many` and `restore` check `expectedItemCount`, and `reorder`
takes a `targetIndex`. Split duration (`tasks.split_duration`, ADR 0036) and
**Group as checklist** (`tasks.group_as_checklist_v3`) are separate multi-task
transactions. All three are disabled offline.

A child can also be visible before the replica holds it, for example right
after the canonical route created it and before the next pull. Some Planner and
Tasks code paths write to such a child through the replica without checking,
which risks "Task not found". A legacy title-only item has no task row at all.

### Decision

Each operation is either one semantic mutation that the server applies in one
owner-locked transaction at one revision, or it stays online with a stated
reason. A semantic mutation that touches several tasks is addressed by its
primary task's `taskId` and lists every other task it touches in
`affectedTaskIds`. ADR 0055's waiting rule then applies to each of them: a later
mutation of any touched task waits behind it. A conflict returns the primary
task as `serverTask`; the other tasks' server state arrives through the same
pull, which the replica already rebases on.

| Operation                                 | Decision                | Mutation and rules                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add items                                 | Offline                 | `checklist-add` on the parent: child task IDs and item IDs generated by the client, titles, and anchors (append by default). The server creates the canonical children with the parent's current List and empty fields, and links them. The 100-item bound is checked under the lock; overflow is `rejected/invalid`. A recurring or child parent is `rejected/invalid`.                                              |
| Complete, rename, and edit a linked child | Offline already         | Ordinary task mutations on the child (`set-completion`, `patch`, and so on). No checklist mutation is needed.                                                                                                                                                                                                                                                                                                         |
| Reorder children                          | Offline                 | `checklist-reorder` on the parent: the child, `beforeId`, `afterId`, and the previous neighbours. The latest accepted reorder wins. The server renumbers the parent's integer keys in the same revision. Missing anchors fall back as LF-39 defines.                                                                                                                                                                  |
| Remove a child (to Trash) and its Undo    | Offline                 | `checklist-remove` on the parent moves the child to Trash and removes the link. Undo cancels it locally while it is unsent. After that, Undo is `checklist-restore`, which restores the child and relinks it next to its former neighbours. A child deleted forever is a `deleted` conflict.                                                                                                                          |
| Split duration                            | Offline                 | `split-duration` on the source, with a client-generated `createdTaskId`, the new and remaining minutes, and the expected source `plannedMinutes`. A changed estimate is a `changed-field` conflict on `plannedMinutes`. The server copies the source's current content and labels, including List labels; the local copy is provisional until the pull.                                                               |
| Group as checklist                        | Offline, all or nothing | `group-as-checklist` with a client-generated parent ID, its title, and 2 to 100 sources in visible order, each with its base revision and its expected List, placement, parent, checklist, and recurrence state. If any source changed in one of those fields, or was trashed or deleted, the whole mutation is a `changed-field` conflict and nothing applies. Review offers **Group again** with the current tasks. |
| Promote legacy title-only items           | Online                  | A one-time idempotent migration batch that validates the complete legacy row set. It runs automatically when the parent opens online.                                                                                                                                                                                                                                                                                 |
| Convert a legacy item to a task           | Online                  | Legacy rows have no task record to project. Promotion removes the need.                                                                                                                                                                                                                                                                                                                                               |

**Local application.** Each offline operation commits the projection rows and
its one outbox record in one IndexedDB transaction. Group, split, and add write
several task rows for one record, which the current `appendAll` cannot do,
because it handles one task. They use the atomic multi-mutation replica write
planned for Wave 2, which must support one record with many rows as well as
many records. The replica applies the same rules as the server, extracted into
a client-safe pure module with shared tests:

- List inheritance, and the List cascade when a parent's List changes;
- placement clearing, and the shared-placement transfer to the new parent;
- the one-level and no-recurrence prohibitions;
- the split's adjacency and fixed-start rule.

The server result stays authoritative.

**Replica coverage.** A checklist command acts only on tasks the replica holds.
The pull already includes canonical children, and children created by
`checklist-add` are replica rows from the start, so the gap closes once these
commands stop using the canonical route. A command on a task the replica does
not hold triggers a pull while online and shows "needs a connection" while
offline. It never writes blind. Legacy items are always handled by the online
route.

**Parity.** `checklists.apply_v3` replaces count and index preconditions with
caller-generated IDs, anchors, and server-side counting under the lock.
`tasks.split_duration` and `tasks.group_as_checklist_v3` already take a
caller-generated task ID and expected versions, which the sync adapter reads
under the lock. The per-task expected fields are compared by the application,
through optional `expected` inputs in new `tasks.split_duration_v2` and
`tasks.group_as_checklist_v4`, so MCP clients get the same checks. Each new
version ships with its MCP tool and `tasks:write` scope in the same change.
Earlier versions stay unchanged.

**Rollout and rollback.** Each mutation kind is advertised separately under
ADR 0055's feature switch, in the order of the table. While a kind is not
advertised, its command keeps today's online path and offline state. Turning it
off leaves queued work unsettled until it returns. No new column is needed. The
rollback barrier for linked children described above is unchanged.

### Accepted decision

The owner accepted every recommended option on 2026-11-28. Each alternative
below is recorded as rejected.

- **C1 Group as checklist.** Accepted: offline as one all-or-nothing semantic
  mutation, matching the other bulk actions that already work offline. Rejected
  alternative: keep it online, because it checks preconditions across up to 100
  tasks and is infrequent.
- **C2 Split duration.** Accepted: offline as one two-task semantic mutation.
  Rejected alternative: keep it online.
- **C3 Checklist relationship commands.** Accepted: add, reorder, remove, and
  restore offline through `checklists.apply_v3`; legacy promotion and conversion
  stay online. Rejected alternative: keep all relationship commands online and
  only guarantee that children are replica rows.
