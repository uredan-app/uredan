import { describe, expect, it, vi } from "vitest";

import { syncPlanner, type PlannerSyncPersistence } from "../planner-sync-server";
import { enabledSyncEntityKinds, servedSyncEntityKinds } from "./entity-reads";

const ownerId = "11111111-1111-4111-8111-111111111111";
const scopeToken = "a".repeat(64);
const now = new Date("2026-11-28T10:00:00.000Z");
const listId = "22222222-2222-4222-8222-222222222222";

describe("entity kind switches", () => {
  it("serves no kind until the deployment lists it", () => {
    expect(enabledSyncEntityKinds({})).toEqual([]);
    expect(enabledSyncEntityKinds({ UREDAN_SYNC_ENTITY_KINDS: "" })).toEqual([]);
    expect(
      enabledSyncEntityKinds({ UREDAN_SYNC_ENTITY_KINDS: " label,list,unknown,label " })
    ).toEqual(["list", "label"]);
  });

  it("serves a kind only to a revision-3 client that lists it", () => {
    expect(servedSyncEntityKinds(3, ["label", "saved-view"], ["list", "label"])).toEqual(["label"]);
    expect(servedSyncEntityKinds(2, ["label"], ["label"])).toEqual([]);
  });
});

describe("revision-3 synchronization", () => {
  function persistence(options: { snapshotComplete?: boolean } = {}) {
    const admitCostlyPull = vi.fn(async () => undefined);
    const pullChanges = vi.fn<PlannerSyncPersistence["pullChanges"]>(async (input) => {
      await input.admitCostlyPull?.();
      return { changes: [], cursor: "9", cursorAnchor: null, continuation: null, hasMore: false };
    });
    const readEntitySnapshots = vi.fn<NonNullable<PlannerSyncPersistence["readEntitySnapshots"]>>(
      async () => ({
        pages: [
          {
            entityKind: "list",
            revision: "9",
            entities: [],
            next: options.snapshotComplete === false ? `list@9:${listId}` : null
          }
        ],
        complete: options.snapshotComplete ?? true
      })
    );
    const settleInvalidMutation = vi.fn<PlannerSyncPersistence["settleInvalidMutation"]>(
      async ({ rawMutation, deferWithoutReceipt }) =>
        deferWithoutReceipt
          ? null
          : { mutationId: rawMutation.mutationId, status: "rejected", reason: "invalid" }
    );
    return {
      admitCostlyPull,
      pullChanges,
      readEntitySnapshots,
      settleInvalidMutation,
      persistence: {
        applyMutation: vi.fn(),
        settleInvalidMutation,
        pullChanges,
        readEntitySnapshots
      } satisfies PlannerSyncPersistence
    };
  }

  const context = {
    ownerId,
    entitlement: { state: "active" as const, canWrite: true, writeEndsAt: null },
    now,
    localToday: "2026-11-28"
  };
  const request = {
    schemaVersion: 1 as const,
    scopeToken,
    cursor: "8",
    continuation: null,
    mutations: []
  };

  it("pulls the served kinds, admits once, and adds snapshot pages", async () => {
    const fake = persistence({ snapshotComplete: false });
    const { response } = await syncPlanner(
      {
        ...context,
        clientRevision: 3,
        admitCostlyPull: fake.admitCostlyPull,
        enabledEntityKinds: ["list"],
        entityKinds: ["list"],
        entitySnapshots: [
          { entityKind: "list", position: null },
          // Not served to this request, so never read.
          { entityKind: "label", position: null }
        ]
      },
      request,
      fake.persistence
    );

    expect(fake.pullChanges).toHaveBeenCalledWith(
      expect.objectContaining({ entityKinds: ["list"] })
    );
    expect(fake.readEntitySnapshots).toHaveBeenCalledWith({
      ownerId,
      requests: [{ entityKind: "list", position: null }],
      recurrencePreviewToday: "2026-11-28"
    });
    expect(fake.admitCostlyPull).toHaveBeenCalledTimes(1);
    expect(response).toMatchObject({
      cursor: "9",
      // A kind with pages left keeps the client pulling.
      hasMore: true,
      entitySnapshots: [{ entityKind: "list", next: `list@9:${listId}` }]
    });
  });

  it("gives an earlier client no entity kinds and no snapshot field", async () => {
    const fake = persistence();
    const { response } = await syncPlanner(
      {
        ...context,
        clientRevision: 2,
        enabledEntityKinds: ["list"],
        entityKinds: ["list"],
        entitySnapshots: [{ entityKind: "list", position: null }]
      },
      request,
      fake.persistence
    );
    expect(fake.pullChanges.mock.calls[0]![0]).not.toHaveProperty("entityKinds");
    expect(fake.readEntitySnapshots).not.toHaveBeenCalled();
    expect(response).not.toHaveProperty("entitySnapshots");
  });

  const taskId = "55555555-5555-4555-8555-555555555555";
  const base = {
    schemaVersion: 1,
    mutationId: "33333333-3333-4333-8333-333333333333",
    clientId: "44444444-4444-4444-8444-444444444444",
    clientSequence: "1",
    baseRevision: "4"
  };
  const entityMutation = {
    ...base,
    entityKind: "list",
    entityId: listId,
    baseRevision: null,
    // A List kind no build registers; this release registers the B1 List kinds.
    kind: "list-future-create"
  };
  // A task-addressed kind a later build adds (ADR 0055); this release registers `restore`.
  const laterTaskKind = { ...base, taskId, kind: "set-organization-order" };
  // A kind this build knows, sent invalid.
  const invalidKnownKind = { ...base, taskId, kind: "patch", values: {}, expected: {} };

  async function settle(clientRevision: number, mutation: object, enabledEntityKinds: string[]) {
    const fake = persistence();
    const { response } = await syncPlanner(
      {
        ...context,
        clientRevision,
        enabledEntityKinds: enabledEntityKinds as ["list"]
      },
      { ...request, mutations: [mutation as { mutationId: string }] },
      fake.persistence
    );
    return {
      deferred: fake.settleInvalidMutation.mock.calls[0]![0].deferWithoutReceipt,
      results: response.results
    };
  }

  it("leaves an entity mutation unsettled while its kind is switched off", async () => {
    await expect(settle(3, entityMutation, [])).resolves.toEqual({
      deferred: true,
      results: []
    });
  });

  it("leaves a revision-3 client's unknown kinds unsettled, also with the entity kind on", async () => {
    // After a rollback from a build that registered `list-create` or `set-organization-order`,
    // the user's queued intent must survive until that build returns.
    await expect(settle(3, entityMutation, ["list"])).resolves.toEqual({
      deferred: true,
      results: []
    });
    await expect(settle(3, laterTaskKind, ["list"])).resolves.toEqual({
      deferred: true,
      results: []
    });
  });

  it("rejects a malformed kind, which no later build can register", async () => {
    const rejected = [{ mutationId: base.mutationId, status: "rejected", reason: "invalid" }];
    for (const kind of ["Patch", "restore_from_trash", "x".repeat(41), 7, null, undefined]) {
      await expect(settle(3, { ...laterTaskKind, kind }, [])).resolves.toEqual({
        deferred: false,
        results: rejected
      });
    }
    // A well-formed unknown kind still waits.
    await expect(
      settle(3, { ...laterTaskKind, kind: "set-organization-order" }, [])
    ).resolves.toEqual({ deferred: true, results: [] });
  });

  it("does not hold back a task's later mutations behind a malformed kind", async () => {
    const fake = persistence();
    const applyMutation = vi.fn<PlannerSyncPersistence["applyMutation"]>(async (input) => ({
      mutationId: input.mutation.mutationId,
      status: "applied",
      revision: "9"
    }));
    const later = {
      ...base,
      mutationId: "66666666-6666-4666-8666-666666666666",
      clientSequence: "2",
      taskId,
      kind: "set-completion",
      completed: true
    };
    const { response } = await syncPlanner(
      { ...context, clientRevision: 3 },
      { ...request, mutations: [{ ...laterTaskKind, kind: "Patch" }, later] },
      { ...fake.persistence, applyMutation }
    );
    expect(response.results).toEqual([
      { mutationId: base.mutationId, status: "rejected", reason: "invalid" },
      { mutationId: later.mutationId, status: "applied", revision: "9" }
    ]);
  });

  it("still rejects a known kind that fails validation, and an earlier client's unknown kind", async () => {
    const rejected = [{ mutationId: base.mutationId, status: "rejected", reason: "invalid" }];
    await expect(settle(3, invalidKnownKind, [])).resolves.toEqual({
      deferred: false,
      results: rejected
    });
    await expect(settle(2, laterTaskKind, [])).resolves.toEqual({
      deferred: false,
      results: rejected
    });
  });
});
