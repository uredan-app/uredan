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
