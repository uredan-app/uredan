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
