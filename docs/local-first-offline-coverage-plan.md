# Offline coverage implementation plan

Status: accepted on 2026-11-28. The owner accepted every recommended decision,
with B3 at 240 pull-only requests per minute per owner, in
[ADR 0055](./adr/0055-multi-entity-offline-replica-and-outbox.md),
[ADR 0056](./adr/0056-offline-task-attachments.md),
[ADR 0057](./adr/0057-sync-change-notification-and-background-drain.md), and
the 2026-11-08 amendments to
[ADR 0026](./adr/0026-list-scoped-task-labels.md),
[ADR 0032](./adr/0032-task-status-workflows.md), and
[ADR 0034](./adr/0034-canonical-checklist-tasks-and-expandable-cards.md).
It covers backlog items LF-05, LF-13 to LF-20, LF-33, and LF-38. Work starts
only on decisions that are accepted. A rejected alternative changes the
affected track, not the order.

## Prerequisites owned elsewhere

- **Wave 2 atomic multi-mutation replica write.** It must support both many
  outbox records in one transaction and one record that writes many task rows.
  Quick Add with List labels, split, group, and checklist add need it.
- **LF-30 leader tab and LF-31 empty-pull fast path.** The client-cost and
  server-cost sessions own them. Track F waits for both.
- **LF-32 retention horizon.** Entity tombstones follow it. If it adds an owner
  head record, track A's allocator uses it.
- **Migration numbering.** `0058` is taken. Track A adds this wave's only
  migration and renumbers on rebase if another session lands one first.

## Order

1. **Track A, foundation.** One session, serial. Nothing else starts until
   step A3 is merged.
2. **Tracks B, C, D, and E** run in parallel after A3. Track D also waits for
   the Wave 2 write. Track E needs only A.
3. **Track F** runs in parallel once LF-30 and LF-31 have merged.
4. **Track G, LF-38 migration of existing commands.** It runs alongside B to F,
   but it alone edits the two page clients' existing command code.

### Track A: foundation (ADR 0055)

| Step | Change                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1   | Expand migration: `owner_entity_changes` and `sync_mutation_receipts.entity_kind`. Release A server: union allocator, head, cursor anchor, and pull; `afterEntity` continuation for revision 3. Server protocol revision stays 2.                                                                                                                                                                                            |
| A2   | Split `planner-sync-server.ts` dispatch and `planner-sync-protocol.ts` mutation schemas into per-family modules with one registry, without changing behavior. This gives later tracks separate files.                                                                                                                                                                                                                        |
| A3   | Release B: entity base and change kinds, request and response headers, feature advertisement with a default-off switch per kind, snapshots and floors, and entity change writers for every catalog, preference, and Trash writer, with the contract test. Client: Dexie version 5 stores, snapshot staging, stale handling after a rollback, the `task-commands/` skeleton, and the dependency-holding rule in queue review. |

### Track B: catalog, Trash, and List order (ADR 0055)

Lists, labels, and saved-view commands; the `trashed-task` store with Trash
view reads; `restore` with local cancel; `set-organization-order` with the
Planner mirror; Planner preference reads; and inspector panels reading from the
projection. It adds `lists.create_v5`, `lists.update_v5`, `lists.move`,
`labels.apply_v2`, `list_labels.apply_v2`, `saved_views.apply_v2`, and
`tasks.move_in_list`, each with its MCP tool. Turn kinds on in the order
Planner preferences (read only), Lists, labels, saved views, `restore`, then
`set-organization-order`.

### Track C: Status and List labels (ADR 0032 and ADR 0026 amendments)

The `status-catalog` read kind, `set-status`, and `set-list-labels`. It adds
`statuses.assign_v4` and `list_labels.assign_v2` with MCP tools. Quick Add with
List labels follows once the Wave 2 write exists.

### Track D: checklists, split, and grouping (ADR 0034 amendment)

`checklist-add`, `checklist-reorder`, `checklist-remove`, and
`checklist-restore`, then `split-duration`, then `group-as-checklist`. It
extracts the pure grouping, cascade, and split rules into a client-safe module.
It adds `checklists.apply_v3`, `tasks.split_duration_v2`, and
`tasks.group_as_checklist_v4` with MCP tools.

### Track E: attachments (ADR 0056)

The `attachment` descriptor kind and the Files view first, then local blob
storage, the upload queue, `add-attachment` and `remove-attachment`, and Review
actions.

### Track F: freshness and background drain (ADR 0057)

Adaptive cadence first. Then the bundled service worker with Background Sync
behind a default-off constant, and the pull rate limit coordinated with the
server-cost session.

### Track G: shared task commands (LF-38)

Move existing command families into `task-commands/` one at a time behind
characterization tests: Duplicate, Quick Add, placement, List and label
assignment, then field patches. Delete each per-client copy in the same
change.

## File ownership for parallel sessions

A session edits only the files it owns. Shared files are append-only and are
rebased onto `origin/main` before every merge (Uredan merges with merge commits
only).

| Track | Owns                                                                                                                                                                                                                                                                                      | Shared, append-only                                                                                           |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| A     | `packages/db/src/task-sync.ts`, the new migration, `packages/db/src/schema.ts` (sync tables), `apps/app/src/lib/planner-replica/{storage,replica-base,replica}.ts`, the new protocol and sync-server registries, `apps/app/src/app/api/sync/route.ts`                                     | `docs/offline-planner-replica.md`                                                                             |
| B     | `planner-sync-server/entities.ts`, `planner-sync-server/trash.ts`, `planner-sync-protocol/entities.ts`, `task-commands/{catalog,trash,organization}.ts`, `packages/db/src/repositories/task-lists.ts`, the label and saved-view repositories, the Tasks sidebar and Trash view components | `capability-manifest.json`, `packages/mcp` tool registry, `task-materialization.ts` (new pure functions only) |
| C     | `planner-sync-server/status.ts`, `planner-sync-server/list-labels.ts`, matching protocol modules, `task-commands/{status,labels}.ts`, `packages/db/src/repositories/statuses.ts`, the Status and Labels pickers                                                                           | the same as B                                                                                                 |
| D     | `planner-sync-server/checklists.ts`, its protocol module, `task-commands/checklist.ts`, the new client-safe checklist rules module, `task-advanced-properties.tsx`, checklist card components                                                                                             | the same as B, plus `packages/db/src/repositories/checklists.ts`, coordinated with B for List cascade calls   |
| E     | `planner-sync-server/attachments.ts`, its protocol module, `task-commands/attachments.ts`, `apps/app/src/lib/task-attachments-client.ts`, a new `planner-replica/attachment-blobs.ts`, `packages/ui` `TaskComposer` attachment states, the Files view                                     | the same as B, plus `packages/db/src/repositories/attachments.ts`                                             |
| F     | `apps/app/public/sw.js` and its new build step, `apps/app/src/components/planner/use-planner-session.ts`, `apps/app/src/lib/rate-limit.ts` (pull limit)                                                                                                                                   | `planner-replica/replica.ts` sync engine export, coordinated with A's owner                                   |
| G     | Existing command code in `planner-client.tsx`, `tasks-client.tsx`, and `route-quick-add.tsx`, and `task-commands/{capture,fields,placement}.ts`                                                                                                                                           | none                                                                                                          |

Tracks B to E wire their new commands into the page clients through
`task-commands/` and a single call site each. They do not restructure existing
command code in `planner-client.tsx` or `tasks-client.tsx`; track G owns that.
Each track ships its UX brief's verification plan, `pnpm mcp:check`, and the
root gates.
