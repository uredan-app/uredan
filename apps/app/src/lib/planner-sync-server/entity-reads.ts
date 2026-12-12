import {
  createSyncEntityRepository,
  type SyncEntityRows,
  type TaskRepositoryDatabase,
  type TaskView
} from "@uredan/db";

import {
  formatSyncEntitySnapshotItem,
  PLANNER_SYNC_ENTITY_CLIENT_REVISION,
  SYNC_ENTITY_KINDS,
  syncEntityChangeSchema,
  syncEntitySnapshotPageSchema,
  type SyncEntityChange,
  type SyncEntityKind,
  type SyncEntityPayloads,
  type SyncEntitySnapshotPage,
  type SyncEntitySnapshotRequest,
  type SyncTask
} from "../planner-sync-protocol";

/**
 * Release B of ADR 0055 on the server's read side: which entity kinds a
 * request receives, their wire payloads, and entity snapshot pages. Entity
 * mutation kinds arrive with Track B; nothing here writes.
 */

/**
 * The deployment switch: the entity kinds this server serves and advertises.
 * Every kind is off by default and turns on one at a time (ADR 0055,
 * "Rollout"). Unknown tokens are ignored here; the environment contract
 * rejects them before a deployment.
 */
export const SYNC_ENTITY_KINDS_VARIABLE = "UREDAN_SYNC_ENTITY_KINDS";

export function enabledSyncEntityKinds(
  environment: Readonly<Record<string, string | undefined>> = process.env
): SyncEntityKind[] {
  const listed = new Set(
    (environment[SYNC_ENTITY_KINDS_VARIABLE] ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
  );
  return SYNC_ENTITY_KINDS.filter((kind) => listed.has(kind));
}

/**
 * The kinds one request receives: those the client listed, switched on here,
 * and only for a client that can parse entity changes.
 */
export function servedSyncEntityKinds(
  clientRevision: number,
  requested: readonly SyncEntityKind[],
  enabled: readonly SyncEntityKind[]
): SyncEntityKind[] {
  if (clientRevision < PLANNER_SYNC_ENTITY_CLIENT_REVISION) return [];
  const on = new Set(enabled);
  return [...new Set(requested)].filter((kind) => on.has(kind));
}

type EntityRow<Kind extends SyncEntityKind> = SyncEntityRows[Kind] & { id: string };
type SerializeTasks = (tasks: TaskView[]) => Promise<SyncTask[]>;

function instant(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

async function payloadsFor<Kind extends SyncEntityKind>(
  kind: Kind,
  rows: EntityRow<Kind>[],
  serializeTasks: SerializeTasks
): Promise<Map<string, SyncEntityPayloads[Kind]>> {
  const payloads = new Map<string, SyncEntityPayloads[Kind]>();
  switch (kind) {
    case "list":
      for (const row of rows as unknown as EntityRow<"list">[]) {
        payloads.set(row.id, {
          id: row.id,
          name: row.name,
          icon: row.icon,
          colorToken: row.colorToken,
          parentListId: row.parentListId,
          sortKey: row.sortKey,
          archivedAt: instant(row.archivedAt),
          hasCustomIcon: row.hasCustomIcon,
          version: row.version,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString()
        } as SyncEntityPayloads[Kind]);
      }
      break;
    case "label":
      for (const row of rows as unknown as EntityRow<"label">[]) {
        payloads.set(row.id, {
          id: row.id,
          listId: row.listId,
          name: row.name,
          normalizedName: row.normalizedName,
          icon: row.icon,
          colorToken: row.colorToken,
          sortKey: row.sortKey,
          archivedAt: instant(row.archivedAt),
          hasCustomIcon: row.hasCustomIcon,
          version: row.version,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString()
        } as SyncEntityPayloads[Kind]);
      }
      break;
    case "saved-view":
      for (const row of rows as unknown as EntityRow<"saved-view">[]) {
        payloads.set(row.id, {
          id: row.id,
          name: row.name,
          definition: row.definition as unknown as Record<string, unknown>,
          sortKey: row.sortKey,
          archivedAt: instant(row.archivedAt),
          version: row.version,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString()
        } as SyncEntityPayloads[Kind]);
      }
      break;
    case "planner-preferences":
      for (const row of rows as unknown as EntityRow<"planner-preferences">[]) {
        payloads.set(row.id, {
          dailyCapacityMinutes: row.dailyCapacityMinutes,
          workingHoursStartMinutes: row.workingHoursStartMinutes,
          workingHoursEndMinutes: row.workingHoursEndMinutes,
          planningIncrementMinutes: row.planningIncrementMinutes
        } as SyncEntityPayloads[Kind]);
      }
      break;
    case "trashed-task": {
      const trashed = rows as unknown as EntityRow<"trashed-task">[];
      const tasks = await serializeTasks(trashed);
      for (const [index, row] of trashed.entries()) {
        const task = tasks[index];
        if (!task) continue;
        payloads.set(row.id, {
          task,
          trashedAt: row.deletedAt.toISOString()
        } as SyncEntityPayloads[Kind]);
      }
      break;
    }
    case "attachment":
      for (const row of rows as unknown as EntityRow<"attachment">[]) {
        payloads.set(row.id, {
          id: row.id,
          taskId: row.taskId,
          filename: row.filename,
          contentType: row.contentType,
          sizeBytes: row.sizeBytes,
          createdAt: row.createdAt.toISOString()
        } as SyncEntityPayloads[Kind]);
      }
      break;
    case "status-catalog":
      for (const row of rows as unknown as EntityRow<"status-catalog">[]) {
        payloads.set(row.id, {
          id: row.id,
          listId: row.listId,
          inherited: row.inherited,
          enabled: row.enabled ?? false,
          assignByDefault: row.assignByDefault ?? false,
          version: row.version,
          statuses: row.statuses.map(({ id, name, colorToken, category, isDefault, position }) => ({
            id,
            name,
            colorToken,
            category,
            isDefault,
            position
          })),
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString()
        } as SyncEntityPayloads[Kind]);
      }
      break;
  }
  return payloads;
}

export type StoredEntityChange = {
  revision: bigint;
  entityKind: SyncEntityKind;
  entityId: string;
  changeKind: "upsert" | "delete";
};

/**
 * Serializes one page's entity changes. An upsert carries the entity's
 * current payload, as a task upsert carries the current task; an entity that
 * no longer exists is skipped, because its later delete is still unread.
 */
export async function serializeEntityChanges(input: {
  database: TaskRepositoryDatabase;
  ownerId: string;
  changes: readonly StoredEntityChange[];
  serializeTasks: SerializeTasks;
}): Promise<SyncEntityChange[]> {
  const repository = createSyncEntityRepository(input.database);
  const payloadsByKind = new Map<SyncEntityKind, Map<string, unknown>>();
  for (const kind of SYNC_ENTITY_KINDS) {
    const ids = input.changes
      .filter((change) => change.entityKind === kind && change.changeKind === "upsert")
      .map(({ entityId }) => entityId);
    if (ids.length === 0) continue;
    const rows = await repository.getMany(input.ownerId, kind, ids);
    payloadsByKind.set(kind, await payloadsFor(kind, rows, input.serializeTasks));
  }

  return input.changes.flatMap((change): SyncEntityChange[] => {
    const revision = change.revision.toString();
    if (change.changeKind === "delete") {
      return [
        {
          kind: "entity-delete",
          revision,
          entityKind: change.entityKind,
          entityId: change.entityId
        }
      ];
    }
    const entity = payloadsByKind.get(change.entityKind)?.get(change.entityId);
    if (entity === undefined) return [];
    return [
      syncEntityChangeSchema.parse({
        kind: "entity-upsert",
        revision,
        entityKind: change.entityKind,
        entityId: change.entityId,
        entity
      })
    ];
  });
}

/**
 * Serves entity snapshot pages (ADR 0055, "Entity snapshots") for the kinds a
 * revision-3 client asked to bootstrap, at most `limit` entities in all, in
 * request order. A kind starts at the current owner head; a continued kind
 * keeps the revision of its first page as long as that revision is not above
 * the head. Otherwise it restarts at the head, and the client discards what
 * it staged for the kind. Kinds past the limit are not served this time.
 */
export async function readEntitySnapshotPages(input: {
  database: TaskRepositoryDatabase;
  ownerId: string;
  headRevision: bigint;
  requests: readonly SyncEntitySnapshotRequest[];
  limit: number;
  serializeTasks: SerializeTasks;
}): Promise<{ pages: SyncEntitySnapshotPage[]; complete: boolean }> {
  const repository = createSyncEntityRepository(input.database);
  const pages: SyncEntitySnapshotPage[] = [];
  let budget = input.limit;
  let complete = true;
  for (const request of input.requests) {
    if (budget <= 0) {
      complete = false;
      break;
    }
    const continued =
      request.position !== null && BigInt(request.position.revision) <= input.headRevision
        ? request.position
        : null;
    const revision = continued ? BigInt(continued.revision) : input.headRevision;
    const rows = await repository.listAfter(
      input.ownerId,
      request.entityKind,
      continued?.afterEntityId ?? null,
      budget + 1
    );
    const page = rows.slice(0, budget);
    const more = rows.length > budget;
    const payloads = await payloadsFor(request.entityKind, page, input.serializeTasks);
    const latest = await repository.latestRevisions(
      input.ownerId,
      request.entityKind,
      page.map(({ id }) => id)
    );
    const last = page.at(-1);
    pages.push(
      syncEntitySnapshotPageSchema.parse({
        entityKind: request.entityKind,
        revision: revision.toString(),
        entities: page.flatMap((row) => {
          const entity = payloads.get(row.id);
          return entity === undefined
            ? []
            : [{ entityId: row.id, revision: (latest.get(row.id) ?? 0n).toString(), entity }];
        }),
        next:
          more && last
            ? formatSyncEntitySnapshotItem(request.entityKind, {
                revision: revision.toString(),
                afterEntityId: last.id
              })
            : null
      })
    );
    if (more) complete = false;
    budget -= page.length;
  }
  return { pages, complete };
}
