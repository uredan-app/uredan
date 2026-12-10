import { createHmac } from "node:crypto";

import { ApplicationError } from "@uredan/application";
import {
  createProfileRepository,
  createTaskChecklistRepository,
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
 * The first response to a conflict carries the task as a pull sends it, with its List, labels,
 * due date, and checklist, and a replay of the same batch returns the same result. The client stores that `serverTask` as its server copy and rolls the task back
 * to it, so a serialized `tasks` row (no List, no labels, no due date) moved the task to Braindump
 * and dropped its labels and due date, with nothing to repair it: a conflict does not advance the
 * revision. Each field kind is covered, through its own checks and through the canonical mapping.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-conflict-server-task-auth-secret-32-b";
const rateLimitSecret = "sync-conflict-server-task-rate-limit-32-b";
const ownerId = "10000000-0000-4000-8000-0000000000c7";
const sessionId = "session-sync-conflict-server-task";
const clientId = "30000000-0000-4000-8000-0000000000c7";
const now = new Date("2026-12-10T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);

const taskId = "c0000000-0000-4000-8000-0000000000c7";
const keptListId = "f0000000-0000-4000-8000-0000000000c1";
const keptLabelId = "d0000000-0000-4000-8000-0000000000c1";
const [doneItemId, openItemId] = [
  "a0000000-0000-4000-8000-0000000000c1",
  "a0000000-0000-4000-8000-0000000000c2"
];

/** The canonical capability the next request refuses with CONFLICT, if any. */
const refusal = vi.hoisted(() => ({ capability: null as string | null }));

vi.mock("@/lib/planner-sync-server/canonical", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/planner-sync-server/canonical")>();
  return {
    ...original,
    createCanonicalSyncApplication(
      ...args: Parameters<typeof original.createCanonicalSyncApplication>
    ) {
      const canonical = original.createCanonicalSyncApplication(...args);
      const application = new Proxy(canonical.application, {
        get(target, property, receiver) {
          if (property !== refusal.capability) return Reflect.get(target, property, receiver);
          return async () => {
            throw new ApplicationError("CONFLICT", "The canonical rules refused this change.");
          };
        }
      });
      return { ...canonical, application };
    }
  };
});

let harness: PostgresTestHarness;

type SyncBody = {
  results: Array<Record<string, unknown>>;
  changes: Array<Record<string, unknown>>;
};

function headers(): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-conflict-server-task@example.test",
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

/** A weekly backlog task: the canonical rules refuse a Timeline start for it. */
const createdTask = {
  id: taskId,
  title: "Keep my metadata",
  notes: null,
  plannedMinutes: null,
  plannedStartMinutes: null,
  priority: "none",
  plannedDate: null,
  backlogWeekStart: "2026-12-07",
  dueDate: "2026-12-12",
  dueTime: null,
  positionKey: positionKeyFromLegacySortKey(1024)
};

function pulledTask(body: SyncBody): Record<string, unknown> {
  const change = body.changes.find(
    (item) => (item.task as { id?: string } | undefined)?.id === taskId
  );
  expect(change).toBeDefined();
  return change!.task as Record<string, unknown>;
}

const fullTask = {
  id: taskId,
  title: "Keep my metadata",
  listId: keptListId,
  labels: [expect.objectContaining({ id: keptLabelId, name: "Kept" })],
  dueDate: "2026-12-12",
  checklistProgress: { completed: 1, total: 2 },
  checklistItems: [
    expect.objectContaining({ id: doneItemId, title: "Done", completed: true }),
    expect.objectContaining({ id: openItemId, title: "Open", completed: false })
  ]
};

type Case = {
  name: string;
  /** The canonical capability that refuses the change, for kinds with no reachable conflict. */
  refuse?: string;
  change(revision: string): Record<string, unknown>;
  reason: string;
  fields: string[];
};

const cases: Case[] = [
  {
    name: "patch: a title changed elsewhere",
    change: (revision) =>
      mutation("patch", revision, {
        values: { title: "Mine" },
        expected: { title: "Before the other device" }
      }),
    reason: "changed-field",
    fields: ["title"]
  },
  {
    name: "patch: a Timeline start the canonical rules refuse",
    change: (revision) =>
      mutation("patch", revision, {
        values: { plannedStartMinutes: 600 },
        expected: { plannedStartMinutes: null }
      }),
    reason: "changed-field",
    fields: ["task"]
  },
  {
    // This device saw the task completed; it was reopened elsewhere.
    name: "correct-completed-timeline: a completion undone elsewhere",
    change: (revision) =>
      mutation("correct-completed-timeline", revision, {
        plannedStartMinutes: 600,
        plannedMinutes: 30,
        completedAt: "2026-12-10T09:00:00.000Z",
        previousPlannedStartMinutes: null,
        previousPlannedMinutes: null,
        previousCompletedAt: "2026-12-10T09:00:00.000Z"
      }),
    reason: "changed-field",
    fields: ["completion"]
  },
  {
    name: "place: the canonical rules refuse the move",
    refuse: "move",
    change: (revision) =>
      mutation("place", revision, {
        plannedDate: "2026-12-11",
        backlogWeekStart: null,
        positionKey: positionKeyFromLegacySortKey(2048),
        previousPlannedDate: null,
        previousBacklogWeekStart: "2026-12-07",
        previousPositionKey: positionKeyFromLegacySortKey(1024),
        beforeId: null,
        afterId: null
      }),
    reason: "changed-field",
    fields: ["placement"]
  },
  {
    name: "set-completion: the canonical rules refuse the completion",
    refuse: "setCompleted",
    change: (revision) => mutation("set-completion", revision, { completed: true }),
    reason: "changed-field",
    fields: ["completion"]
  },
  {
    name: "delete: the canonical rules refuse the move to Trash",
    refuse: "trash",
    change: (revision) => mutation("delete", revision, {}),
    reason: "changed-field",
    fields: ["lifecycle"]
  },
  {
    name: "create: the task already exists",
    change: () => mutation("create", null, { task: { ...createdTask, title: "Again" } }),
    reason: "already-exists",
    fields: []
  }
];

describePostgres("the first response to a task conflict", () => {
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
    refusal.capability = null;
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensure({
      userId: ownerId,
      timezone: "UTC",
      now
    });
  });

  /** The task in List "Kept" with label "Kept", a due date, and a checklist, at its revision. */
  async function keptTask(): Promise<string> {
    const kept = await createTaskListRepository(harness.database).create(ownerId, {
      id: keptListId,
      name: "Kept"
    });
    await createTaskLabelRepository(harness.database).create(ownerId, {
      id: keptLabelId,
      name: "Kept",
      expectedCount: 0
    });
    const created = await sync([mutation("create", null, { task: createdTask })]);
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
    await createTaskChecklistRepository(harness.database).replace(ownerId, taskId, {
      expectedTaskVersion: Number(pulledTask(labelled).version),
      expectedItemVersions: {},
      items: [
        { id: doneItemId, title: "Done", completed: true, version: 1 },
        { id: openItemId, title: "Open", completed: false, version: 1 }
      ]
    });
    const seen = pulledTask(await sync([]));
    expect(seen).toMatchObject(fullTask);
    return String(seen.revision);
  }

  it.each(cases)("$name carries the full task", async ({ refuse, change, reason, fields }) => {
    const revision = await keptTask();
    refusal.capability = refuse ?? null;
    const conflicting = change(revision);

    const first = await sync([conflicting]);
    expect(first.results).toEqual([
      expect.objectContaining({
        mutationId: conflicting.mutationId,
        status: "conflict",
        reason,
        fields,
        serverTask: expect.objectContaining(fullTask)
      })
    ]);
    // The first response was lost: the same batch replays the receipt with the same task.
    refusal.capability = null;
    const replay = await sync([conflicting]);
    expect(replay.results).toEqual(first.results);
  });
});
