# ADR 0026: List-scoped task labels

- Status: Accepted
- Date: 2026-08-09
- Partially supersedes:
  [ADR 0014](./0014-advanced-personal-task-workflows.md) and
  [ADR 0021](./0021-compact-task-label-actions-and-color-cues.md)
- Extends:
  [ADR 0012](./0012-mcp-first-application-access.md) and
  [ADR 0013](./0013-personal-task-system-and-navigation.md)

## Context

Uredan currently treats every owner label as global. That works for contexts
such as `Waiting` or `Deep work`, but a List may need its own small vocabulary,
such as a publishing List's `Draft`, `Review`, and `Ready` labels. Adding those
names to the global catalog makes unrelated task pickers noisy, while replacing
the List with labels would collapse the accepted distinction between one
organizational home and overlapping metadata.

The confirmed product direction is to let a List own custom labels that are
available in addition to global labels when a task belongs to that List. The UX
evidence, integration choice, state model, and whole-journey regression plan are
recorded in
[List-scoped labels UX](../research/list-scoped-labels-ux.md).

## Decision

Uredan supports two label scopes:

- a **global label** belongs to the owner and may be assigned to any owned task;
- a **List label** belongs to the owner and exactly one owned List, and may be
  assigned only while the task's current organization is that List.

Both kinds remain flat named metadata with the existing eight curated color
tokens. A List label is not a nested label, section, status workflow, custom
field, inheritance rule, or team-visible value. It does not change task
placement, due date, recurrence, priority, completion, or ordering.

Label names remain case-insensitively unique per owner in this additive release.
List scope changes catalog visibility and assignment authority, not label-name
identity.

### Interaction

The existing searchable task Labels picker remains the assignment surface. For
a task with a List it presents **Global labels** followed by the current
List's named labels. A task with no List presents only global labels. Creating a
label from task details keeps the current inline form and adds one scope choice:
**Available everywhere** or **Only in _List name_**. The latter is absent when
the task has no active List.

Applying or removing an existing label retains the current two-step path:
Labels action, then checkbox. The standard capture, List assignment, planner
movement, and details-open paths gain no step. Global label management stays in
the existing Labels section. List-label lifecycle management is contextual to
its List and does not add a top-level or Tasks-sidebar destination.

Changing a task's List immediately changes which List-label group is visible.
Assignments from another List are retained as dormant owner data rather than
silently deleted; returning the task to that List restores them. Queries,
rendering, suggestions, and assignment reads expose only global labels plus
labels belonging to the current List. Permanent label or List deletion still
removes the corresponding dormant assignments through owner-scoped,
transactional repository cleanup.

### Authority and parity

List scope is server-authoritative. No client supplies an owner ID or treats a
visible picker group as authorization. Every List-label read and mutation
verifies the owner, List, task, current List membership, active state,
entitlement, exact task or label version, and idempotency key.

List-label creation and assignment are online-only in this release. A client
may continue to display an already cached applicable List catalog while
offline, but it disables scoped mutation until the canonical server is
reachable. Existing global-label mutations retain their accepted durable
offline-replica behavior.

The existing global `labels.*` v1 contracts retain global-only catalog and
assignment semantics. New versioned `list_labels.*` capabilities expose List
catalog, task assignment, lifecycle, and permanent deletion through browser and
MCP adapters with the same schemas and least-privilege scopes. Reads use
`tasks:read`, mutations use `tasks:write`, and permanent deletion uses
`tasks:delete`.

Task queries may render and search the currently applicable List labels, but a
global label filter never silently begins matching a List label. A future saved
view or cross-List filter over List-label IDs requires a separately versioned
query contract.

### Migration and rollback

The database adds a nullable List reference to the existing owner-scoped label
definition. Existing labels remain global because their new value is null. The
application validates an owner-matching List before every scoped write, and
List deletion removes scoped labels in the same owner-locked transaction. The
migration performs no backfill and drops or renames no table, column, index,
constraint, or enum value.

The nullable-column migration is compatible with the previously deployed
application before scoped rows are created. Once a List label exists, an older
global-only build would misclassify it as global, so rollback crosses a data
compatibility barrier: disable scoped writes and remove or convert scoped rows
before redeploying that build. Otherwise recovery is forward-only. A later
migration repairs defects without dropping the new column.

## Consequences

- Lists gain a private vocabulary without making every label global or adding
  another organizational hierarchy.
- Ordinary label assignment remains explicit and reversible; assigning a List
  never auto-applies a label.
- Moving between Lists does not destroy classification work, but dormant
  assignments are deliberately invisible outside their owning List.
- Label loading and task-card rendering must resolve the task's current List
  before offering or displaying List labels.
- The previous ADR 0014 statement that every label is global is superseded only
  by this bounded one-List scope; labels remain flat and owner-only.

## 2026-11-08 amendment: offline List label assignment

- Status: Accepted on 2026-11-28. It replaces the paragraph above that keeps
  List-label creation and assignment online-only. Permanent List-label removal
  stays online, as ADR 0055 decides for all removals.
- Backlog item: LF-14. Framework:
  [ADR 0055](./0055-multi-entity-offline-replica-and-outbox.md).
- UX brief:
  [Offline status and List label assignment](../research/offline-status-and-list-label-assignment-ux.md).

### Context

The replica `set-labels` mutation carries global labels only, and it must not
carry a List label: the server then fails the batch. The List-label picker is
disabled offline. Quick Add with List labels creates the task in the replica,
then waits for the create acknowledgement, reads the server version, sends
`PUT /api/task-system/tasks/:taskId/list-labels`, and syncs again. Offline that
path fails, and online it adds a round trip after capture.

### Decision

List-label assignment becomes an ordinary replica command. List-label
creation, rename, colour, icon, archive, restore, and move become offline
commands through ADR 0055's `label` entity kind with a non-null `listId`.
Permanent List-label removal stays online, as ADR 0055 decides for all
removals.

- **Mutation.** Add a task-addressed `set-list-labels` kind with:
  - `listId`, the List the client believes the task belongs to;
  - `labels`, the List labels to assign, as `{ id, name }`;
  - `previousLabelIds`, the task's assignments from that List as the client
    last saw them.

  `set-labels` keeps its global-only meaning, matching the global `labels.*`
  contracts. A command that changes both kinds appends both mutations in one
  replica transaction.

- **Local projection.** The task row's label array is partitioned by scope. Each
  mutation replaces only its own partition. When a task moves to another List,
  the replica keeps the List labels it last saw for the old List as local
  presentation data and hides them. Moving the task back shows them again
  before the next pull. The server's dormant assignments stay the authority.
- **Server checks**, under the owner lock:
  1. The task's current List must be `listId`. Otherwise the mutation is a
     `changed-field` conflict on `listId`. Assignment authority still requires
     current membership.
  2. Every label must belong to that List. A removed label is a `deleted`
     conflict (`CONFLICT` with reason `label_missing`). An archived label the
     assignment would add is a `changed-field` conflict on `listLabels`
     (`CONFLICT` with reason `label_archived`); an archived label the task
     already has may stay. Owner decision, 2026-12-10, recorded below.
  3. A current assignment set already equal to the target is applied as a
     no-op.
  4. A current set that differs from `previousLabelIds` is a `changed-field`
     conflict on `listLabels`.
  5. Otherwise the canonical assignment runs. A read-only entitlement settles
     the mutation as `rejected/read-only`.
- **Quick Add.** Capture with a List and List labels commits `create`,
  `assign-list`, `set-labels`, and `set-list-labels` in one atomic
  multi-mutation replica write (the Wave 2 method referenced by ADR 0055). It
  no longer waits for the create acknowledgement. The server applies the
  mutations in order. A List label created in the same capture is a
  `label-create` that the assignment depends on, so the assignment waits if the
  create is left unsettled.
- **Dependencies.** A queued `set-list-labels` that references a label whose
  create needs attention is held back and shown under that create in Review, as
  ADR 0055 defines.

**Parity.** Add `list_labels.assign_v2`, which accepts optional expected
`listId` and `previousLabelIds`, and ship its MCP tool `list_labels_assign_v2`
with `tasks:write` in the same change. The sync adapter calls it with the
current task version read under the lock. `list_labels.assign` stays
unchanged.

**Rollout and rollback.** `set-list-labels` is advertised separately under
ADR 0055's feature switch. While it is not advertised, the picker and Quick Add
keep today's online path. Turning it off leaves queued assignments unsettled
until it returns. This amendment adds no column. The data-compatibility
barrier for rollback described above is unchanged.

### Accepted decision

The owner accepted every recommended option on 2026-11-28. Each alternative
below is recorded as rejected.

- **L1 Offline List labels.** Accepted: a separate `set-list-labels` mutation
  that requires the task's current List to match. Rejected alternative: widen
  `set-labels` to carry both scopes, which changes its global-only contract and
  breaks older servers that receive a List label in it.

### Owner decision, 2026-12-10

- **Archived labels in step 2.** Accepted: an archived List label the task
  already has stays, and only an archived label the assignment would add
  conflicts, as `list_labels.assign` (v1) already behaves. Rationale: archiving
  a label should not make an unrelated label edit on an older task fail. The
  label picker sends the task's whole List-label set, so under the original
  wording every toggle on such a task would fail. Rejected alternative: the
  original wording, under which any archived label in the target conflicts.
