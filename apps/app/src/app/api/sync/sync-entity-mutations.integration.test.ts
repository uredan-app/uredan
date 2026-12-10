import { createProfileRepository, createTaskListRepository } from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { SyncEntityMutation } from "@/lib/planner-sync-protocol";
import { createPostgresSyncPersistence } from "@/lib/planner-sync-server";
import type { SyncEntityMutationHandlers } from "@/lib/planner-sync-server/context";
import { appliedResult } from "@/lib/planner-sync-server/results";

/**
 * The entity-addressed apply path (ADR 0055, Track B step B0) against PostgreSQL. No entity
 * kind is registered yet, so a test handler stands in for one; the receipts, replay, read-only
 * gate, and shared conflict rules are the production path.
 */

const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const ownerId = "10000000-0000-4000-8000-0000000000e1";
const clientId = "30000000-0000-4000-8000-0000000000e1";
const listId = "40000000-0000-4000-8000-0000000000e1";
const now = new Date("2026-12-08T10:00:00.000Z");

let harness: PostgresTestHarness;

/** Archives the addressed List through the canonical repository and reports its revision. */
const handlers: SyncEntityMutationHandlers = {
  "list-set-archived": {
    target: "entity",
    creates: false,
    async apply(context, mutation) {
      await createTaskListRepository(context.transaction).archive(
        context.ownerId,
        mutation.entityId,
        {},
        now
      );
      const latest = await context.latestEntityChange();
      return context.storeResult(appliedResult(mutation.mutationId, latest!.revision));
    }
  }
};

function mutation(sequence: number, baseRevision: string | null): SyncEntityMutation {
  return {
    schemaVersion: 1,
    mutationId: `50000000-0000-4000-8000-${sequence.toString().padStart(12, "0")}`,
    clientId,
    clientSequence: String(sequence),
    entityKind: "list",
    entityId: listId,
    baseRevision,
    kind: "list-set-archived",
    archived: true,
    previousArchived: false
  } as SyncEntityMutation;
}

async function receipts() {
  return harness.queryRows<Record<string, unknown>>(
    `select client_sequence::int as "sequence", task_id::text as "address",
            entity_kind as "entityKind", mutation_kind as "mutationKind",
            protocol_mutation_kind as "protocolKind", status, reason,
            conflict_fields as "fields", applied_revision::text as "revision"
       from sync_mutation_receipts where owner_id = $1
      order by client_sequence`,
    [ownerId]
  );
}

async function listHead(): Promise<string> {
  const [row] = await harness.queryRows<{ revision: string }>(
    `select max(revision)::text as revision from owner_entity_changes
      where owner_id = $1 and entity_kind = 'list' and entity_id = $2`,
    [ownerId, listId]
  );
  return row!.revision;
}

describePostgres("entity mutation apply path (ADR 0055) with disposable PostgreSQL", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  afterAll(async () => {
    if (!harness) return;
    try {
      await harness.reset();
    } finally {
      await harness.close();
    }
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensure({
      userId: ownerId,
      timezone: "UTC",
      now
    });
    await createTaskListRepository(harness.database).create(ownerId, {
      id: listId,
      name: "Errands"
    });
  });

  it("applies, receipts under the entity, and replays the outcome", async () => {
    const persistence = createPostgresSyncPersistence(harness.database, {
      entityHandlers: handlers
    });
    const base = await listHead();
    const first = mutation(1, base);
    const applied = await persistence.applyMutation({
      ownerId,
      mutation: first,
      rawMutation: first,
      canWrite: true,
      now
    });
    expect(applied).toEqual({
      mutationId: first.mutationId,
      status: "applied",
      revision: await listHead()
    });
    expect(BigInt(await listHead())).toBeGreaterThan(BigInt(base));

    // A replay returns the receipt; the same ID with another payload is refused.
    await expect(
      persistence.applyMutation({
        ownerId,
        mutation: first,
        rawMutation: first,
        canWrite: true,
        now
      })
    ).resolves.toEqual({ ...applied, status: "duplicate" });
    const altered = { ...first, previousArchived: true } as SyncEntityMutation;
    await expect(
      persistence.applyMutation({
        ownerId,
        mutation: altered,
        rawMutation: altered,
        canWrite: true,
        now
      })
    ).resolves.toEqual({ mutationId: first.mutationId, status: "rejected", reason: "invalid" });

    expect(await receipts()).toEqual([
      {
        sequence: 1,
        address: listId,
        entityKind: "list",
        mutationKind: "patch",
        protocolKind: "list-set-archived",
        status: "applied",
        reason: null,
        fields: [],
        revision: applied.status === "applied" ? applied.revision : null
      }
    ]);
  });

  it("settles read-only, a stale base, and a removed entity before the handler", async () => {
    const apply = vi.spyOn(handlers["list-set-archived"]!, "apply");
    const persistence = createPostgresSyncPersistence(harness.database, {
      entityHandlers: handlers
    });
    const head = await listHead();

    const readOnly = mutation(1, head);
    await expect(
      persistence.applyMutation({
        ownerId,
        mutation: readOnly,
        rawMutation: readOnly,
        canWrite: false,
        now
      })
    ).resolves.toEqual({
      mutationId: readOnly.mutationId,
      status: "rejected",
      reason: "read-only"
    });

    const restored = mutation(2, (BigInt(head) + 5n).toString());
    await expect(
      persistence.applyMutation({
        ownerId,
        mutation: restored,
        rawMutation: restored,
        canWrite: true,
        now
      })
    ).resolves.toEqual({ mutationId: restored.mutationId, status: "rejected", reason: "invalid" });

    await createTaskListRepository(harness.database).remove(ownerId, listId);
    const afterRemoval = mutation(3, head);
    await expect(
      persistence.applyMutation({
        ownerId,
        mutation: afterRemoval,
        rawMutation: afterRemoval,
        canWrite: true,
        now
      })
    ).resolves.toEqual({
      mutationId: afterRemoval.mutationId,
      status: "conflict",
      reason: "deleted",
      fields: [],
      serverTask: null
    });

    expect(apply).not.toHaveBeenCalled();
    expect((await receipts()).map(({ status, reason }) => `${status}/${reason}`)).toEqual([
      "rejected/read-only",
      "rejected/invalid",
      "conflict/deleted"
    ]);
  });
});
