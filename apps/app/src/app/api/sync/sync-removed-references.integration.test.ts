import { createHmac } from "node:crypto";

import {
  createProfileRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  positionKeyFromLegacySortKey
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * ADR 0055 "Delete wins" for a List or label the client saw before it was removed: the change
 * that names it settles as a receipted `deleted` conflict that keeps the active task, and a
 * resend of the same batch (its first response lost) replays that outcome with the same
 * metadata-complete `serverTask`, so the client's rollback keeps the task's List, labels, and
 * due date.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-removed-references-auth-secret-32-b";
const rateLimitSecret = "sync-removed-references-rate-limit-32-b";
const ownerId = "10000000-0000-4000-8000-0000000000b7";
const sessionId = "session-sync-removed-references";
const clientId = "30000000-0000-4000-8000-0000000000b7";
const now = new Date("2026-12-10T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);

const taskId = "c0000000-0000-4000-8000-0000000000b7";
const keptListId = "f0000000-0000-4000-8000-0000000000b1";
const goneListId = "f0000000-0000-4000-8000-0000000000b2";
const keptLabelId = "d0000000-0000-4000-8000-0000000000b1";
const goneLabelId = "d0000000-0000-4000-8000-0000000000b2";

let harness: PostgresTestHarness;

type SyncBody = {
  results: Array<Record<string, unknown>>;
  changes: Array<Record<string, unknown>>;
  cursor: string;
};

function headers(): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-removed-references@example.test",
      name: null,
      sessionId,
      expiresAt: "2027-06-01T00:00:00.000Z"
    })
  ).toString("base64url");
  return new Headers({
    "content-type": "application/json",
    cookie: "uredan_timezone=UTC",
    origin: applicationOrigin,
    "x-uredan-sync-client": "2",
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
}

async function sync(mutations: unknown[]): Promise<SyncBody> {
  const response = await POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        schemaVersion: 1,
        scopeToken,
        cursor: null,
        continuation: null,
        mutations
      })
    })
  );
  expect(response.status).toBe(200);
  return (await response.json()) as SyncBody;
}

let sequence = 0;
function mutation(kind: string, baseRevision: string | null, fields: Record<string, unknown>) {
  sequence += 1;
  return {
    schemaVersion: 1,
    mutationId: `e0000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
    clientId,
    clientSequence: String(sequence),
    taskId,
    baseRevision,
    kind,
    ...fields
  };
}

function pulledTask(body: SyncBody): Record<string, unknown> {
  const change = body.changes.find(
    (item) => (item.task as { id?: string } | undefined)?.id === taskId
  );
  expect(change).toBeDefined();
  return change!.task as Record<string, unknown>;
}

describePostgres("sync conflicts for a List or label removed after the client saw it", () => {
  beforeAll(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", authSecret);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  afterAll(async () => {
    if (harness) {
      try {
        await harness.reset();
      } finally {
        await harness.close();
      }
    }
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    sequence = 0;
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensure({
      userId: ownerId,
      timezone: "UTC",
      now
    });
  });

  /** A task in List "Kept" with label "Kept" and a due date, and the client's copy of it. */
  async function keptTask() {
    const lists = createTaskListRepository(harness.database);
    const kept = await lists.create(ownerId, { id: keptListId, name: "Kept" });
    const gone = await lists.create(ownerId, { id: goneListId, name: "Gone" });
    const labels = createTaskLabelRepository(harness.database);
    await labels.create(ownerId, { id: keptLabelId, name: "Kept", expectedCount: 0 });
    const goneLabel = await labels.create(ownerId, {
      id: goneLabelId,
      name: "Gone",
      expectedCount: 1
    });
    const created = await sync([
      mutation("create", null, {
        task: {
          id: taskId,
          title: "Keep my metadata",
          notes: null,
          plannedMinutes: null,
          plannedStartMinutes: null,
          priority: "none",
          plannedDate: "2026-12-10",
          backlogWeekStart: null,
          dueDate: "2026-12-12",
          dueTime: null,
          positionKey: positionKeyFromLegacySortKey(1024)
        }
      })
    ]);
    const assigned = await sync([
      mutation("assign-list", String(pulledTask(created).revision), {
        listId: keptListId,
        previousListId: null,
        expectedListVersion: kept.version
      })
    ]);
    const labelled = await sync([
      mutation("set-labels", String(pulledTask(assigned).revision), {
        labels: [{ id: keptLabelId, name: "Kept" }],
        previousLabelIds: []
      })
    ]);
    const seen = pulledTask(labelled);
    expect(seen).toMatchObject({
      listId: keptListId,
      labels: [expect.objectContaining({ id: keptLabelId, name: "Kept" })],
      dueDate: "2026-12-12"
    });
    return { seen, gone, goneLabel };
  }

  it("returns the full task in a deleted List conflict and in its replay", async () => {
    const { seen, gone } = await keptTask();
    // The client saw List "Gone" and moved the task into it offline; then it was removed.
    const moveIntoGone = mutation("assign-list", String(seen.revision), {
      listId: goneListId,
      previousListId: keptListId,
      expectedListVersion: gone.version
    });
    await createTaskListRepository(harness.database).remove(ownerId, goneListId);

    const first = await sync([moveIntoGone]);
    expect(first.results).toEqual([
      expect.objectContaining({
        mutationId: moveIntoGone.mutationId,
        status: "conflict",
        reason: "deleted",
        fields: ["listId"],
        serverTask: expect.objectContaining({
          id: taskId,
          listId: keptListId,
          labels: [expect.objectContaining({ id: keptLabelId, name: "Kept" })],
          dueDate: "2026-12-12"
        })
      })
    ]);
    // The first response was lost: the same batch replays the same outcome and the same task.
    const replay = await sync([moveIntoGone]);
    expect(replay.results).toEqual(first.results);
  });

  it("returns the full task in a deleted label conflict and in its replay", async () => {
    const { seen, goneLabel } = await keptTask();
    // The client saw label "Gone" and added it offline; then it was removed.
    const addGone = mutation("set-labels", String(seen.revision), {
      labels: [
        { id: keptLabelId, name: "Kept" },
        { id: goneLabelId, name: "Gone" }
      ],
      previousLabelIds: [keptLabelId]
    });
    // A label is archived before it can be removed.
    const labels = createTaskLabelRepository(harness.database);
    const archived = await labels.setArchived(ownerId, goneLabelId, true, goneLabel.version);
    await labels.remove(ownerId, goneLabelId, { expectedVersion: archived.version });

    const first = await sync([addGone]);
    expect(first.results).toEqual([
      expect.objectContaining({
        mutationId: addGone.mutationId,
        status: "conflict",
        reason: "deleted",
        fields: ["labels"],
        serverTask: expect.objectContaining({
          id: taskId,
          listId: keptListId,
          labels: [expect.objectContaining({ id: keptLabelId, name: "Kept" })],
          dueDate: "2026-12-12"
        })
      })
    ]);
    const replay = await sync([addGone]);
    expect(replay.results).toEqual(first.results);
  });
});
