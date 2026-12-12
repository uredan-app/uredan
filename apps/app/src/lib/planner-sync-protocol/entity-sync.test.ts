import { describe, expect, it } from "vitest";

import { task } from "../planner-replica-test-support";
import {
  entityMutationBase,
  formatSyncEntitySnapshotItem,
  formatSyncFeaturesHeader,
  parsePlannerSyncEntityResponse,
  parsePlannerSyncResponse,
  parseSyncEntityKindsHeader,
  parseSyncEntitySnapshotHeader,
  parseSyncFeaturesHeader,
  plannerSyncEntityResponseSchema,
  plannerSyncResponseSchema,
  syncEntityChangeSchema,
  syncEntityMutationReceiptIdentitySchema
} from "../planner-sync-protocol";

const id = "00000000-0000-4000-8000-000000000001";
const otherId = "00000000-0000-4000-8000-000000000002";
const instant = "2026-11-28T10:00:00.000Z";

const list = {
  id,
  name: "Errands",
  icon: "cart",
  colorToken: "teal",
  parentListId: null,
  sortKey: 1024,
  archivedAt: null,
  hasCustomIcon: false,
  version: 2,
  createdAt: instant,
  updatedAt: instant
};

function response(changes: unknown[], extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    results: [],
    changes,
    cursor: "7",
    continuation: null,
    hasMore: false,
    serverNow: instant,
    entitlement: { state: "active", canWrite: true, writeEndsAt: null },
    ...extra
  };
}

describe("entity request headers", () => {
  it("reads known entity kinds once, in order, and ignores the rest", () => {
    expect(parseSyncEntityKindsHeader(" label, LIST,unknown,label,,saved-view ")).toEqual([
      "label",
      "list",
      "saved-view"
    ]);
    expect(parseSyncEntityKindsHeader(null)).toEqual([]);
  });

  it("reads snapshot requests with and without a position", () => {
    expect(
      parseSyncEntitySnapshotHeader(
        `list, label@12:${otherId}, saved-view@0:${id}, trashed-task@x:${id}, list@3:${id}, nope`
      )
    ).toEqual([
      { entityKind: "list", position: null },
      { entityKind: "label", position: { revision: "12", afterEntityId: otherId } },
      { entityKind: "saved-view", position: { revision: "0", afterEntityId: id } },
      // A malformed position restarts the kind instead of failing the request.
      { entityKind: "trashed-task", position: null }
    ]);
    expect(formatSyncEntitySnapshotItem("label", { revision: "12", afterEntityId: otherId })).toBe(
      `label@12:${otherId}`
    );
    expect(formatSyncEntitySnapshotItem("list", null)).toBe("list");
  });

  it("round-trips the feature advertisement and rejects another version", () => {
    const header = formatSyncFeaturesHeader({
      entityKinds: ["list"],
      mutationKinds: ["create", "patch"]
    });
    expect(header).toBe("v1, entity:list, mutation:create, mutation:patch");
    expect(parseSyncFeaturesHeader(header)).toEqual({
      entityKinds: ["list"],
      mutationKinds: ["create", "patch"]
    });
    expect(parseSyncFeaturesHeader("v1")).toEqual({ entityKinds: [], mutationKinds: [] });
    expect(parseSyncFeaturesHeader("v2, entity:list")).toBeNull();
    expect(parseSyncFeaturesHeader(null)).toBeNull();
  });
});

describe("entity changes", () => {
  it("accepts each kind's payload and refuses a mismatched kind", () => {
    expect(
      syncEntityChangeSchema.safeParse({
        kind: "entity-upsert",
        revision: "7",
        entityKind: "list",
        entityId: id,
        entity: list
      }).success
    ).toBe(true);
    expect(
      syncEntityChangeSchema.safeParse({
        kind: "entity-upsert",
        revision: "7",
        entityKind: "label",
        entityId: id,
        entity: list
      }).success
    ).toBe(false);
    expect(
      syncEntityChangeSchema.safeParse({
        kind: "entity-delete",
        revision: "7",
        entityKind: "saved-view",
        entityId: id
      }).success
    ).toBe(true);
    expect(
      syncEntityChangeSchema.safeParse({
        kind: "entity-delete",
        revision: "7",
        entityKind: "status-catalog",
        entityId: id
      }).success
    ).toBe(false);
  });

  it("keeps entity changes out of the revision-2 response", () => {
    const entityChange = {
      kind: "entity-delete",
      revision: "7",
      entityKind: "list",
      entityId: id
    };
    expect(plannerSyncResponseSchema.safeParse(response([entityChange])).success).toBe(false);
    expect(parsePlannerSyncResponse(response([entityChange])).status).toBe("incompatible");
    expect(plannerSyncEntityResponseSchema.safeParse(response([entityChange])).success).toBe(true);
  });

  it("degrades unknown presentation tokens and keeps unknown kinds structural", () => {
    const parsed = parsePlannerSyncEntityResponse(
      response(
        [
          {
            kind: "entity-upsert",
            revision: "7",
            entityKind: "list",
            entityId: id,
            entity: { ...list, icon: "Not A Token", newField: true }
          }
        ],
        { entitySnapshots: [], futureField: 1 }
      )
    );
    expect(parsed).toMatchObject({ status: "compatible", degraded: ["entity.list.icon"] });
    expect(
      parsed.status === "compatible" &&
        parsed.response.changes[0]!.kind === "entity-upsert" &&
        parsed.response.changes[0]!.entityKind === "list" &&
        parsed.response.changes[0]!.entity.icon
    ).toBeNull();
    expect(
      parsePlannerSyncEntityResponse(
        response([{ kind: "entity-upsert", revision: "7", entityKind: "status", entityId: id }])
      ).status
    ).toBe("incompatible");
  });

  it("validates snapshot pages per kind", () => {
    const page = {
      entityKind: "planner-preferences",
      revision: "7",
      entities: [
        {
          entityId: "00000000-0000-0000-0000-000000000000",
          revision: "0",
          entity: {
            dailyCapacityMinutes: 420,
            workingHoursStartMinutes: null,
            workingHoursEndMinutes: null,
            planningIncrementMinutes: 15
          }
        }
      ],
      next: null
    };
    expect(
      plannerSyncEntityResponseSchema.safeParse(response([], { entitySnapshots: [page] })).success
    ).toBe(true);
    expect(
      plannerSyncEntityResponseSchema.safeParse(
        response([], { entitySnapshots: [{ ...page, entityKind: "list" }] })
      ).success
    ).toBe(false);
  });
});

describe("tolerant parses discriminate before an entity schema runs", () => {
  const NIL = "00000000-0000-0000-0000-000000000000";
  const entities = {
    list,
    label: {
      id,
      listId: null,
      name: "Calls",
      normalizedName: "calls",
      icon: null,
      colorToken: "teal",
      sortKey: 1024,
      archivedAt: null,
      hasCustomIcon: false,
      version: 1,
      createdAt: instant,
      updatedAt: instant
    },
    "saved-view": {
      id,
      name: "This week",
      definition: { kind: "filter" },
      sortKey: 1024,
      archivedAt: null,
      version: 1,
      createdAt: instant,
      updatedAt: instant
    },
    "planner-preferences": {
      dailyCapacityMinutes: 420,
      workingHoursStartMinutes: null,
      workingHoursEndMinutes: null,
      planningIncrementMinutes: 15
    },
    "trashed-task": { task: task({ id }), trashedAt: instant },
    attachment: {
      id,
      taskId: task().id,
      filename: "brief.pdf",
      contentType: "application/pdf",
      sizeBytes: 2048,
      createdAt: instant
    }
  } as const;
  const entityIdOf = (kind: string) => (kind === "planner-preferences" ? NIL : id);

  // Each kind after the first once also recorded the List and label fallbacks it was tried
  // against, and the replica reported that as an available update.
  it.each(Object.entries(entities))(
    "records no degradation for a well-formed %s upsert and snapshot page",
    (entityKind, entity) => {
      const entityId = entityIdOf(entityKind);
      const parsed = parsePlannerSyncEntityResponse(
        response([{ kind: "entity-upsert", revision: "7", entityKind, entityId, entity }], {
          entitySnapshots: [
            {
              entityKind,
              revision: "7",
              entities: [{ entityId, revision: "0", entity }],
              next: null
            }
          ]
        })
      );
      expect(parsed).toEqual(expect.objectContaining({ status: "compatible", degraded: [] }));
    }
  );

  it("records only the fallbacks of the entity's own kind", () => {
    const parsed = parsePlannerSyncEntityResponse(
      response([
        {
          kind: "entity-upsert",
          revision: "7",
          entityKind: "label",
          entityId: id,
          entity: { ...entities.label, icon: "Not A Token" }
        }
      ])
    );
    expect(parsed).toEqual(
      expect.objectContaining({ status: "compatible", degraded: ["entity.label.icon"] })
    );
  });

  it("keeps an unknown entity kind structural in changes, deletes, and snapshot pages", () => {
    const unknownUpsert = {
      kind: "entity-upsert",
      revision: "7",
      entityKind: "unknown-kind",
      entityId: id,
      entity: list
    };
    const unknownDelete = {
      kind: "entity-delete",
      revision: "7",
      entityKind: "unknown-kind",
      entityId: id
    };
    const unknownPage = { entityKind: "unknown-kind", revision: "7", entities: [], next: null };
    expect(parsePlannerSyncEntityResponse(response([unknownUpsert])).status).toBe("incompatible");
    expect(parsePlannerSyncEntityResponse(response([unknownDelete])).status).toBe("incompatible");
    expect(
      parsePlannerSyncEntityResponse(response([], { entitySnapshots: [unknownPage] })).status
    ).toBe("incompatible");
    expect(
      parsePlannerSyncEntityResponse(
        response([{ ...unknownDelete, kind: "entity-move", entityKind: "list" }])
      ).status
    ).toBe("incompatible");
  });
});

describe("entity mutation identity", () => {
  it("addresses an entity without a task ID", () => {
    expect(Object.keys(entityMutationBase)).toEqual([
      "schemaVersion",
      "mutationId",
      "clientId",
      "clientSequence",
      "entityKind",
      "entityId",
      "baseRevision"
    ]);
    expect(
      syncEntityMutationReceiptIdentitySchema.safeParse({
        mutationId: id,
        clientId: otherId,
        clientSequence: "4",
        entityKind: "list",
        entityId: id
      }).success
    ).toBe(true);
    expect(
      syncEntityMutationReceiptIdentitySchema.safeParse({
        mutationId: id,
        clientId: otherId,
        clientSequence: "4",
        entityKind: "List",
        entityId: id
      }).success
    ).toBe(false);
  });
});
