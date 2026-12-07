import { createHmac } from "node:crypto";

import {
  allocateOwnerTaskRevision,
  createProfileRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRepository,
  createTaskWorkSessionRepository,
  lockTaskSyncOwner,
  recordOwnerTaskChanges,
  tasks
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import {
  PLANNER_SYNC_CHANGE_LIMIT,
  PLANNER_SYNC_SERVER_ACCEPTED_REVISION,
  plannerSyncResponseSchema
} from "@/lib/planner-sync-protocol";
import { PLANNER_SYNC_SNAPSHOT_CONTINUATION_OFFSET } from "@/lib/planner-sync-server";

import { POST } from "./route";

const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-integration-auth-secret-at-least-32-characters";
const rateLimitSecret = "sync-integration-rate-limit-secret-at-least-32-characters";
const ownerId = "10000000-0000-4000-8000-000000000001";
const sessionId = "session-sync-owner";
const taskId = "20000000-0000-4000-8000-000000000002";
const clientId = "30000000-0000-4000-8000-000000000003";
const initialNow = new Date("2026-07-28T10:00:00.000Z");
const positionKey = "0000000000000000000000001024000000000000";
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);

let harness: PostgresTestHarness;

function signedHeaders(now = initialNow, timeZone = "UTC"): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-owner@example.test",
      name: null,
      sessionId,
      expiresAt: "2027-01-01T00:00:00.000Z"
    })
  ).toString("base64url");
  const signature = createHmac("sha256", authSecret).update(payload).digest("hex");

  return new Headers({
    "content-type": "application/json",
    cookie: `uredan_timezone=${encodeURIComponent(timeZone)}`,
    origin: applicationOrigin,
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: signature
  });
}

function request(body: unknown, now = initialNow, timeZone = "UTC"): Request {
  return new Request(`${applicationOrigin}/api/sync`, {
    method: "POST",
    headers: signedHeaders(now, timeZone),
    body: JSON.stringify({
      schemaVersion: 1,
      scopeToken,
      continuation: null,
      ...(body as object)
    })
  });
}

function mutationBase(mutationId: string, clientSequence: string, baseRevision: string | null) {
  return {
    schemaVersion: 1,
    mutationId,
    clientId,
    clientSequence,
    taskId,
    baseRevision
  };
}

describePostgres("planner sync route with disposable PostgreSQL", () => {
  beforeAll(async () => {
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
  });

  beforeEach(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", authSecret);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("calls Neon Auth get-session once for a successful live sync", async () => {
    const authUrl = "https://auth.uredan.test";
    const cookie = "__Secure-neon-auth.session_token=sync-test-token";
    vi.stubEnv("UREDAN_AUTH_MODE", "live");
    vi.stubEnv("NEON_AUTH_BASE_URL", authUrl);
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", authSecret);
    const fetchSession = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({
        user: { id: ownerId, email: "sync-owner@example.test", emailVerified: true },
        session: { id: sessionId, expiresAt: "2027-01-01T00:00:00.000Z" }
      })
    );

    const response = await POST(
      new Request(`${applicationOrigin}/api/sync`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie,
          origin: applicationOrigin,
          [TEST_NOW_HEADER]: initialNow.toISOString()
        },
        body: JSON.stringify({
          schemaVersion: 1,
          scopeToken,
          cursor: null,
          continuation: null,
          mutations: []
        })
      })
    );

    expect(response.status).toBe(200);
    const body = plannerSyncResponseSchema.parse(await response.json());
    expect(body.entitlement.canWrite).toBe(true);
    expect(fetchSession).toHaveBeenCalledExactlyOnceWith(`${authUrl}/get-session`, {
      method: "GET",
      headers: expect.any(Headers)
    });
    expect(new Headers(fetchSession.mock.calls[0]?.[1]?.headers).get("cookie")).toBe(cookie);
  });

  it("pulls nonempty work-session history without internal fields, past a legacy trial end", async () => {
    const foreignOwnerId = "10000000-0000-4000-8000-000000000009";
    await harness.seedAuthUsers([foreignOwnerId]);
    const profiles = createProfileRepository(harness.database);
    const taskRepository = createTaskRepository(harness.database);
    const sessions = createTaskWorkSessionRepository(harness.database);
    const ownerTasks = new Map<string, string>();
    for (const owner of [ownerId, foreignOwnerId]) {
      await profiles.ensure({ userId: owner, timezone: "UTC", now: initialNow });
      const task = await taskRepository.create(owner, {
        title: owner === ownerId ? "Owner work-session task" : "Foreign work-session task",
        plannedDate: null,
        backlogWeekStart: null,
        sortKey: 1024
      });
      ownerTasks.set(owner, task.id);
      await sessions.start(owner, {
        sessionId:
          owner === ownerId
            ? "41000000-0000-4000-8000-000000000001"
            : "41000000-0000-4000-8000-000000000009",
        taskId: task.id,
        source: "mcp",
        clientId: "private-test-oauth-client",
        provider: "codex",
        clientName: "Codex",
        role: "worker",
        referenceId: "test-conversation",
        referenceUrl: "codex://threads/test-conversation"
      });
    }

    const response = await POST(request({ cursor: null, mutations: [] }));
    expect(response.status).toBe(200);
    const body = plannerSyncResponseSchema.parse(await response.json());
    expect(body.changes).toHaveLength(1);
    const change = body.changes[0]!;
    expect(change.kind).toBe("upsert");
    if (change.kind !== "upsert") throw new Error("Expected the owner's task projection.");
    expect(change.task.id).toBe(ownerTasks.get(ownerId));
    expect(change.task.workSessions).toEqual([
      {
        id: "41000000-0000-4000-8000-000000000001",
        taskId: change.task.id,
        provider: "codex",
        clientName: "Codex",
        role: "worker",
        status: "working",
        referenceId: "test-conversation",
        referenceUrl: "codex://threads/test-conversation",
        version: 1,
        startedAt: expect.any(String),
        updatedAt: expect.any(String),
        finishedAt: null
      }
    ]);
    expect(JSON.stringify(body)).not.toContain(foreignOwnerId);
    expect(JSON.stringify(body)).not.toContain(ownerTasks.get(foreignOwnerId));
    expect(JSON.stringify(body)).not.toContain("ownerId");
    expect(JSON.stringify(body)).not.toContain("oauthClientId");
    expect(JSON.stringify(body)).not.toContain("private-test-oauth-client");

    await sessions.update(ownerId, {
      sessionId: "41000000-0000-4000-8000-000000000001",
      taskId: change.task.id,
      source: "mcp",
      clientId: "private-test-oauth-client",
      expectedVersion: 1,
      status: "completed"
    });
    const readOnlyResponse = await POST(
      request({ cursor: body.cursor, mutations: [] }, new Date("2026-07-31T10:00:00.000Z"))
    );
    expect(readOnlyResponse.status).toBe(200);
    const readOnlyBody = plannerSyncResponseSchema.parse(await readOnlyResponse.json());
    expect(readOnlyBody.entitlement.canWrite).toBe(true);
    expect(readOnlyBody.changes).toMatchObject([
      {
        kind: "upsert",
        task: {
          id: change.task.id,
          workSessions: [{ status: "completed", version: 2, finishedAt: expect.any(String) }]
        }
      }
    ]);
  });

  it("applies once, returns duplicates, preserves conflicts, and still pulls when read-only", async () => {
    const createMutation = {
      ...mutationBase("40000000-0000-4000-8000-000000000004", "1", null),
      kind: "create",
      task: {
        id: taskId,
        title: "Original",
        notes: null,
        plannedMinutes: null,
        priority: "none",
        plannedDate: "2026-07-28",
        backlogWeekStart: null,
        positionKey
      }
    };
    const createResponse = await POST(
      request({
        cursor: null,
        mutations: [createMutation]
      })
    );
    expect(createResponse.status).toBe(200);
    expect(createResponse.headers.get("cache-control")).toBe("no-store");
    const created = (await createResponse.json()) as {
      cursor: string;
      results: Array<{ status: string; revision?: string }>;
      changes: Array<{ kind: string; task?: { title: string; revision: string } }>;
    };
    expect(created.results).toEqual([
      expect.objectContaining({ status: "applied", revision: expect.any(String) })
    ]);
    expect(created.changes).toEqual([
      expect.objectContaining({
        kind: "upsert",
        task: expect.objectContaining({ title: "Original" })
      })
    ]);
    const createdRevision = created.results[0]!.revision!;

    const duplicateResponse = await POST(
      request({
        cursor: created.cursor,
        mutations: [createMutation]
      })
    );
    await expect(duplicateResponse.json()).resolves.toMatchObject({
      results: [{ status: "duplicate", revision: createdRevision }],
      changes: []
    });

    const firstPatch = {
      ...mutationBase("50000000-0000-4000-8000-000000000005", "2", createdRevision),
      kind: "patch",
      values: { title: "Accepted" },
      expected: { title: "Original" }
    };
    const acceptedResponse = await POST(
      request({
        cursor: created.cursor,
        mutations: [firstPatch]
      })
    );
    const accepted = (await acceptedResponse.json()) as {
      cursor: string;
      results: Array<{ status: string; revision?: string }>;
    };
    expect(accepted.results[0]).toMatchObject({ status: "applied" });
    const acceptedRevision = accepted.results[0]!.revision!;

    const conflictingPatch = {
      ...mutationBase("60000000-0000-4000-8000-000000000006", "3", createdRevision),
      kind: "patch",
      values: { title: "Conflicting" },
      expected: { title: "Original" }
    };
    const conflictResponse = await POST(
      request({
        cursor: accepted.cursor,
        mutations: [conflictingPatch]
      })
    );
    await expect(conflictResponse.json()).resolves.toMatchObject({
      results: [
        {
          status: "conflict",
          reason: "changed-field",
          fields: ["title"],
          serverTask: { title: "Accepted" }
        }
      ]
    });

    const deleteMutation = {
      ...mutationBase("70000000-0000-4000-8000-000000000007", "4", acceptedRevision),
      kind: "delete"
    };
    const deleteResponse = await POST(
      request({
        cursor: accepted.cursor,
        mutations: [deleteMutation]
      })
    );
    const deleted = (await deleteResponse.json()) as {
      cursor: string;
      results: Array<{ status: string; revision?: string }>;
      changes: Array<{ kind: string; revision: string; taskId: string }>;
    };
    expect(deleted.results[0]).toMatchObject({
      status: "applied",
      revision: expect.any(String)
    });
    expect(deleted.changes).toEqual([expect.objectContaining({ kind: "delete", taskId })]);

    const duplicateDeleteResponse = await POST(
      request({
        cursor: deleted.cursor,
        mutations: [deleteMutation]
      })
    );
    await expect(duplicateDeleteResponse.json()).resolves.toMatchObject({
      results: [{ status: "duplicate", revision: deleted.results[0]!.revision }],
      changes: []
    });

    const staleAfterDelete = {
      ...mutationBase("80000000-0000-4000-8000-000000000008", "5", acceptedRevision),
      kind: "patch",
      values: { notes: "Stale note" },
      expected: { notes: null }
    };
    const staleResponse = await POST(
      request({
        cursor: deleted.cursor,
        mutations: [staleAfterDelete]
      })
    );
    await expect(staleResponse.json()).resolves.toMatchObject({
      results: [
        {
          status: "conflict",
          reason: "deleted",
          serverTask: null
        }
      ]
    });

    const expiredNow = new Date(initialNow.getTime() + 72 * 60 * 60 * 1000);
    const readOnlyResponse = await POST(
      request(
        {
          cursor: accepted.cursor,
          mutations: []
        },
        expiredNow
      )
    );
    expect(readOnlyResponse.status).toBe(200);
    await expect(readOnlyResponse.json()).resolves.toMatchObject({
      changes: [{ kind: "delete", taskId }],
      entitlement: { state: "active", canWrite: true }
    });

    const rows = await harness.queryRows<{
      receiptCount: number;
      taskCount: number;
      trashCount: number;
      ownerHeadRevision: string;
      latestChangeRevision: string;
      deleteChangeCount: number;
    }>(
      `select
         (select count(*)::int from sync_mutation_receipts where owner_id = $1) as "receiptCount",
         (select count(*)::int from tasks where owner_id = $1) as "taskCount",
         (select count(*)::int from task_trash where owner_id = $1) as "trashCount",
         (select max(revision)::text from task_changes where owner_id = $1) as "ownerHeadRevision",
         (select max(revision)::text from task_changes where owner_id = $1) as "latestChangeRevision",
         (
           select count(*)::int
           from task_changes
           where owner_id = $1 and task_id = $2 and change_kind = 'delete'
         ) as "deleteChangeCount"`,
      [ownerId, taskId]
    );
    expect(rows[0]).toEqual({
      receiptCount: 5,
      taskCount: 1,
      trashCount: 1,
      ownerHeadRevision: deleted.results[0]!.revision,
      latestChangeRevision: deleted.results[0]!.revision,
      deleteChangeCount: 1
    });
  });

  it.each([
    { plannedStartMinutes: 600, plannedMinutes: 60, completedAt: "2026-08-30T09:00:00.000Z" },
    { plannedStartMinutes: 66, plannedMinutes: 15, completedAt: "2026-08-29T23:21:00.000Z" },
    { plannedStartMinutes: 1439, plannedMinutes: 1, completedAt: "2026-08-30T22:00:00.000Z" }
  ])(
    "syncs completed history at minute $plannedStartMinutes and drains later moves",
    async (interval) => {
      const timeZone = "Europe/Zagreb";
      const correctionNow = new Date("2026-08-30T10:00:00.000Z");
      const createResponse = await POST(
        request(
          {
            cursor: null,
            mutations: [
              {
                ...mutationBase("90000000-0000-4000-8000-000000000001", "1", null),
                kind: "create",
                task: {
                  id: taskId,
                  title: "Correct completed time",
                  notes: null,
                  plannedMinutes: 60,
                  priority: "none",
                  plannedDate: "2026-08-30",
                  backlogWeekStart: null,
                  positionKey
                }
              }
            ]
          },
          correctionNow,
          timeZone
        )
      );
      expect(createResponse.status).toBe(200);
      const created = (await createResponse.json()) as {
        cursor: string;
        results: Array<{ revision?: string; status: string }>;
      };

      const completionResponse = await POST(
        request(
          {
            cursor: created.cursor,
            mutations: [
              {
                ...mutationBase(
                  "90000000-0000-4000-8000-000000000002",
                  "2",
                  created.results[0]!.revision!
                ),
                kind: "set-completion",
                completed: true
              }
            ]
          },
          correctionNow,
          timeZone
        )
      );
      expect(completionResponse.status).toBe(200);
      const completed = (await completionResponse.json()) as {
        cursor: string;
        results: Array<{ revision?: string; status: string }>;
        changes: Array<{ task?: { completedAt: string | null } }>;
      };
      const previousCompletedAt = completed.changes[0]?.task?.completedAt;
      expect(previousCompletedAt).toEqual(expect.any(String));
      if (!previousCompletedAt)
        throw new Error("Completion did not return an authoritative instant.");

      const followingTask = await createTaskRepository(harness.database).create(ownerId, {
        title: "Move after the completed correction",
        plannedDate: null,
        backlogWeekStart: null,
        sortKey: 1024
      });
      const correctionBatch = {
        cursor: completed.cursor,
        mutations: [
          {
            ...mutationBase(
              "90000000-0000-4000-8000-000000000003",
              "3",
              completed.results[0]!.revision!
            ),
            kind: "correct-completed-timeline",
            plannedStartMinutes: interval.plannedStartMinutes,
            plannedMinutes: interval.plannedMinutes,
            // The saved timezone, rather than this client projection, is authoritative.
            completedAt: "2026-08-30T00:00:00.000Z",
            previousPlannedStartMinutes: null,
            previousPlannedMinutes: 60,
            previousCompletedAt
          },
          {
            ...mutationBase(
              "90000000-0000-4000-8000-000000000004",
              "4",
              followingTask.revision!.toString()
            ),
            taskId: followingTask.id,
            kind: "place",
            plannedDate: "2026-08-31",
            backlogWeekStart: null,
            positionKey,
            previousPlannedDate: null,
            previousBacklogWeekStart: null,
            previousPositionKey: followingTask.positionKey,
            beforeId: null,
            afterId: null
          }
        ]
      };
      const correctionResponse = await POST(request(correctionBatch, correctionNow, timeZone));
      expect(correctionResponse.status).toBe(200);
      const corrected = plannerSyncResponseSchema.parse(await correctionResponse.json());
      expect(corrected).toMatchObject({
        results: [
          { status: "applied", revision: expect.any(String) },
          { status: "applied", revision: expect.any(String) }
        ],
        changes: [
          {
            kind: "upsert",
            task: {
              id: taskId,
              ...interval
            }
          },
          {
            kind: "upsert",
            task: { id: followingTask.id, plannedDate: "2026-08-31" }
          }
        ]
      });
      await expect(
        harness.queryRows<{ completedAt: Date; timezone: string }>(
          `select tasks.completed_at as "completedAt", profiles.timezone as timezone
         from tasks
         join profiles on profiles.user_id = tasks.owner_id
         where tasks.owner_id = $1 and tasks.id = $2`,
          [ownerId, taskId]
        )
      ).resolves.toEqual([
        {
          completedAt: new Date(interval.completedAt),
          timezone: timeZone
        }
      ]);

      const replayResponse = await POST(request(correctionBatch, correctionNow, timeZone));
      expect(replayResponse.status).toBe(200);
      const replayed = plannerSyncResponseSchema.parse(await replayResponse.json());
      expect(replayed.results).toEqual(
        corrected.results.map((result) => ({ ...result, status: "duplicate" }))
      );
      expect(replayed.cursor).toBe(corrected.cursor);
      await expect(
        harness.queryRows<{ receiptCount: number }>(
          `select count(*)::int as "receiptCount" from sync_mutation_receipts
         where owner_id = $1 and mutation_id in ($2, $3)`,
          [ownerId, ...correctionBatch.mutations.map(({ mutationId }) => mutationId)]
        )
      ).resolves.toEqual([{ receiptCount: 2 }]);
    }
  );

  it("settles poison mutations per item with receipts and replays them by canonical or legacy hash", async () => {
    const createMutation = {
      ...mutationBase("40000000-0000-4000-8000-000000000014", "1", null),
      kind: "create",
      task: {
        id: taskId,
        title: "Original",
        notes: null,
        plannedMinutes: null,
        priority: "none",
        plannedDate: "2026-07-28",
        backlogWeekStart: null,
        positionKey
      }
    };
    const invalidPatch = {
      ...mutationBase("50000000-0000-4000-8000-000000000015", "2", "1"),
      kind: "patch",
      values: { title: "" },
      expected: { title: "Original" }
    };
    const newerKind = {
      ...mutationBase("60000000-0000-4000-8000-000000000016", "3", "1"),
      kind: "restore-from-trash"
    };
    const batch = [createMutation, invalidPatch, newerKind];
    const revisionTwo = new Headers({ "x-uredan-sync-client": "2" });
    const withHeaders = (value: Request, headers: Headers) => {
      for (const [key, header] of headers) value.headers.set(key, header);
      return value;
    };

    const first = await POST(request({ cursor: null, mutations: batch }));
    expect(first.status).toBe(200);
    const firstBody = plannerSyncResponseSchema.parse(await first.json());
    expect(firstBody.results).toEqual([
      expect.objectContaining({ mutationId: createMutation.mutationId, status: "applied" }),
      { mutationId: invalidPatch.mutationId, status: "rejected", reason: "invalid" },
      { mutationId: newerKind.mutationId, status: "rejected", reason: "invalid" }
    ]);
    expect(firstBody.changes).toEqual([
      expect.objectContaining({
        kind: "upsert",
        task: expect.objectContaining({ title: "Original" })
      })
    ]);

    const receipts = await harness.queryRows<{
      mutationId: string;
      status: string;
      reason: string | null;
      mutationKind: string;
      protocolMutationKind: string | null;
      requestHash: string;
      canonicalRequestHash: string | null;
    }>(
      `select mutation_id as "mutationId", status, reason, mutation_kind as "mutationKind",
              protocol_mutation_kind as "protocolMutationKind", request_hash as "requestHash",
              canonical_request_hash as "canonicalRequestHash"
         from sync_mutation_receipts where owner_id = $1::uuid order by client_sequence`,
      [ownerId]
    );
    expect(receipts).toEqual([
      expect.objectContaining({
        mutationId: createMutation.mutationId,
        status: "applied",
        canonicalRequestHash: expect.stringMatching(/^[a-f0-9]{64}$/)
      }),
      expect.objectContaining({
        mutationId: invalidPatch.mutationId,
        status: "rejected",
        reason: "invalid",
        mutationKind: "patch",
        protocolMutationKind: "patch"
      }),
      expect.objectContaining({
        mutationId: newerKind.mutationId,
        status: "rejected",
        reason: "invalid",
        mutationKind: "patch",
        protocolMutationKind: "restore-from-trash"
      })
    ]);
    // The applied receipt keeps the legacy hash for a rollback-compatible server.
    expect(receipts[0]!.requestHash).not.toBe(receipts[0]!.canonicalRequestHash);
    expect(receipts[1]!.requestHash).toBe(receipts[1]!.canonicalRequestHash);

    const replay = await POST(request({ cursor: firstBody.cursor, mutations: batch }));
    await expect(replay.json()).resolves.toMatchObject({
      results: [
        { status: "duplicate", revision: (firstBody.results[0] as { revision: string }).revision },
        { status: "rejected", reason: "invalid" },
        { status: "rejected", reason: "invalid" }
      ],
      changes: []
    });

    // A receipt written before canonical hashing still recognizes its duplicate.
    await harness.queryRows(
      "update sync_mutation_receipts set canonical_request_hash = null where owner_id = $1::uuid and mutation_id = $2::uuid",
      [ownerId, createMutation.mutationId]
    );
    const legacyReplay = await POST(
      request({ cursor: firstBody.cursor, mutations: [createMutation] })
    );
    await expect(legacyReplay.json()).resolves.toMatchObject({
      results: [{ status: "duplicate" }]
    });

    // Once canonical, a changed parse (simulated by a different legacy hash) still matches.
    await harness.queryRows(
      `update sync_mutation_receipts
          set canonical_request_hash = $3, request_hash = repeat('0', 64)
        where owner_id = $1::uuid and mutation_id = $2::uuid`,
      [ownerId, createMutation.mutationId, receipts[0]!.canonicalRequestHash]
    );
    const canonicalReplay = await POST(
      request({
        cursor: firstBody.cursor,
        // Key order is not part of a request's identity.
        mutations: [Object.fromEntries(Object.entries(createMutation).reverse())]
      })
    );
    await expect(canonicalReplay.json()).resolves.toMatchObject({
      results: [{ status: "duplicate" }]
    });

    // Reusing a mutation ID for different content is never a duplicate.
    const reused = await POST(
      request({
        cursor: firstBody.cursor,
        mutations: [{ ...createMutation, task: { ...createMutation.task, title: "Different" } }]
      })
    );
    await expect(reused.json()).resolves.toMatchObject({
      results: [{ status: "rejected", reason: "invalid" }]
    });

    // An anchored cursor pulls normally and returns its anchor.
    const anchored = await POST(
      withHeaders(request({ cursor: firstBody.cursor, mutations: [] }), revisionTwo)
    );
    expect(anchored.status).toBe(200);
    const anchor = anchored.headers.get("x-uredan-sync-cursor-anchor");
    expect(anchor).toMatch(/^[a-f0-9]{32}$/);
    const confirmed = await POST(
      withHeaders(
        request({ cursor: firstBody.cursor, mutations: [] }),
        new Headers({ "x-uredan-sync-client": "2", "x-uredan-sync-cursor-anchor": anchor! })
      )
    );
    expect(confirmed.status).toBe(200);
    expect(confirmed.headers.get("x-uredan-sync-cursor-anchor")).toBe(anchor);

    // The same revision number from another history, or a cursor past the head, resets.
    for (const [cursor, cursorAnchor] of [
      [firstBody.cursor, "f".repeat(32)],
      [String(BigInt(firstBody.cursor) + 50n), null]
    ] as const) {
      const headers = new Headers({ "x-uredan-sync-client": "2" });
      if (cursorAnchor) headers.set("x-uredan-sync-cursor-anchor", cursorAnchor);
      const reset = await POST(withHeaders(request({ cursor, mutations: [] }), headers));
      expect(reset.status).toBe(409);
      await expect(reset.json()).resolves.toMatchObject({ code: "cursor-reset" });
    }
  });

  it("leaves a newer client's unreadable mutation unsettled, without a receipt", async () => {
    const newerKind = {
      ...mutationBase("60000000-0000-4000-8000-000000000026", "1", "1"),
      kind: "restore-from-trash"
    };
    const receiptCount = async () =>
      (
        await harness.queryRows<{ count: string }>(
          "select count(*)::text as count from sync_mutation_receipts where owner_id = $1::uuid and mutation_id = $2::uuid",
          [ownerId, newerKind.mutationId]
        )
      )[0]!.count;

    const fromNewerClient = request({ cursor: null, mutations: [newerKind] });
    // Newer than every revision this server accepts (3 since ADR 0055 Release B).
    fromNewerClient.headers.set(
      "x-uredan-sync-client",
      String(PLANNER_SYNC_SERVER_ACCEPTED_REVISION + 1)
    );
    const deferred = await POST(fromNewerClient);
    expect(deferred.status).toBe(200);
    await expect(deferred.json()).resolves.toMatchObject({ results: [] });
    expect(await receiptCount()).toBe("0");

    // A client at the server's revision gets the permanent per-item rejection.
    const fromCurrentClient = request({ cursor: null, mutations: [newerKind] });
    fromCurrentClient.headers.set("x-uredan-sync-client", "2");
    const rejected = await POST(fromCurrentClient);
    await expect(rejected.json()).resolves.toMatchObject({
      results: [{ mutationId: newerKind.mutationId, status: "rejected", reason: "invalid" }]
    });
    expect(await receiptCount()).toBe("1");
  });

  it("persists extended label and List mutation kinds through sync receipts", async () => {
    const createMutation = {
      ...mutationBase("91000000-0000-4000-8000-000000000001", "1", null),
      kind: "create",
      task: {
        id: taskId,
        title: "Label through sync",
        notes: null,
        plannedMinutes: null,
        priority: "none",
        plannedDate: null,
        backlogWeekStart: null,
        positionKey
      }
    };
    const createResponse = await POST(
      request({
        cursor: null,
        mutations: [createMutation]
      })
    );
    expect(createResponse.status).toBe(200);
    const created = (await createResponse.json()) as {
      cursor: string;
      results: Array<{ revision?: string; status: string }>;
    };

    const label = await createTaskLabelRepository(harness.database).create(ownerId, {
      id: "92000000-0000-4000-8000-000000000002",
      name: "Sync label",
      colorToken: "stone",
      expectedCount: 0
    });
    const labelResponse = await POST(
      request({
        cursor: created.cursor,
        mutations: [
          {
            ...mutationBase(
              "93000000-0000-4000-8000-000000000003",
              "2",
              created.results[0]!.revision!
            ),
            kind: "set-labels",
            labels: [{ id: label.id, name: label.name }],
            previousLabelIds: []
          }
        ]
      })
    );

    expect(labelResponse.status).toBe(200);
    const labelled = (await labelResponse.json()) as {
      cursor: string;
      results: Array<{ revision?: string; status: string }>;
      changes: unknown[];
    };
    expect(labelled).toMatchObject({
      results: [{ status: "applied", revision: expect.any(String) }],
      changes: [
        {
          kind: "upsert",
          task: {
            id: taskId,
            labels: [{ id: label.id, name: label.name }]
          }
        }
      ]
    });

    const list = await createTaskListRepository(harness.database).create(ownerId, {
      name: "Sync List"
    });
    const listResponse = await POST(
      request({
        cursor: labelled.cursor,
        mutations: [
          {
            ...mutationBase(
              "93000000-0000-4000-8000-000000000004",
              "3",
              labelled.results[0]!.revision!
            ),
            kind: "assign-list",
            listId: list.id,
            previousListId: null,
            expectedListVersion: list.version
          }
        ]
      })
    );

    expect(listResponse.status).toBe(200);
    await expect(listResponse.json()).resolves.toMatchObject({
      results: [{ status: "applied", revision: expect.any(String) }],
      changes: [
        {
          kind: "upsert",
          task: {
            id: taskId,
            listId: list.id,
            labels: [{ id: label.id, name: label.name }]
          }
        }
      ]
    });
    await expect(
      harness.queryRows<{ mutationKind: string; protocolMutationKind: string }>(
        `select
           mutation_kind as "mutationKind",
           protocol_mutation_kind as "protocolMutationKind"
         from sync_mutation_receipts
         where owner_id = $1 and client_sequence in (2, 3)
         order by client_sequence`,
        [ownerId]
      )
    ).resolves.toEqual([
      { mutationKind: "patch", protocolMutationKind: "set-labels" },
      { mutationKind: "patch", protocolMutationKind: "assign-list" }
    ]);
  });

  it("moves durably among a weekly backlog, a day, and Braindump", async () => {
    const createMutation = {
      ...mutationBase("94000000-0000-4000-8000-000000000001", "1", null),
      kind: "create",
      task: {
        id: taskId,
        title: "Place through every planning level",
        notes: null,
        plannedMinutes: null,
        priority: "none",
        plannedDate: null,
        backlogWeekStart: "2026-07-27",
        positionKey
      }
    };
    const createResponse = await POST(
      request({
        cursor: null,
        mutations: [createMutation]
      })
    );
    expect(createResponse.status).toBe(200);
    const created = (await createResponse.json()) as {
      cursor: string;
      results: Array<{ status: string; revision?: string }>;
      changes: Array<{
        kind: string;
        task?: {
          id: string;
          plannedDate: string | null;
          backlogWeekStart: string | null;
        };
      }>;
    };
    expect(created.results[0]).toMatchObject({
      status: "applied",
      revision: expect.any(String)
    });
    expect(created.changes).toEqual([
      expect.objectContaining({
        kind: "upsert",
        task: expect.objectContaining({
          id: taskId,
          plannedDate: null,
          backlogWeekStart: "2026-07-27"
        })
      })
    ]);

    const dayMutation = {
      ...mutationBase("94000000-0000-4000-8000-000000000002", "2", created.results[0]!.revision!),
      kind: "place",
      plannedDate: "2026-07-30",
      backlogWeekStart: null,
      positionKey,
      previousPlannedDate: null,
      previousBacklogWeekStart: "2026-07-27",
      previousPositionKey: positionKey,
      beforeId: null,
      afterId: null
    };
    const dayResponse = await POST(
      request({
        cursor: created.cursor,
        mutations: [dayMutation]
      })
    );
    expect(dayResponse.status).toBe(200);
    const movedToDay = (await dayResponse.json()) as {
      cursor: string;
      results: Array<{ status: string; revision?: string }>;
      changes: Array<{
        kind: string;
        task?: {
          plannedDate: string | null;
          backlogWeekStart: string | null;
        };
      }>;
    };
    expect(movedToDay.results[0]).toMatchObject({
      status: "applied",
      revision: expect.any(String)
    });
    expect(movedToDay.changes[0]?.task).toMatchObject({
      plannedDate: "2026-07-30",
      backlogWeekStart: null
    });

    const duplicateDayResponse = await POST(
      request({
        cursor: movedToDay.cursor,
        mutations: [dayMutation]
      })
    );
    await expect(duplicateDayResponse.json()).resolves.toMatchObject({
      results: [
        {
          status: "duplicate",
          revision: movedToDay.results[0]!.revision
        }
      ],
      changes: []
    });

    const braindumpMutation = {
      ...mutationBase(
        "94000000-0000-4000-8000-000000000003",
        "3",
        movedToDay.results[0]!.revision!
      ),
      kind: "place",
      plannedDate: null,
      backlogWeekStart: null,
      positionKey,
      previousPlannedDate: "2026-07-30",
      previousBacklogWeekStart: null,
      previousPositionKey: positionKey,
      beforeId: null,
      afterId: null
    };
    const braindumpResponse = await POST(
      request({
        cursor: movedToDay.cursor,
        mutations: [braindumpMutation]
      })
    );
    expect(braindumpResponse.status).toBe(200);
    const movedToBraindump = (await braindumpResponse.json()) as {
      results: Array<{ status: string; revision?: string }>;
      changes: Array<{
        kind: string;
        task?: {
          plannedDate: string | null;
          backlogWeekStart: string | null;
        };
      }>;
    };
    expect(movedToBraindump.results[0]).toMatchObject({
      status: "applied",
      revision: expect.any(String)
    });
    expect(movedToBraindump.changes[0]?.task).toMatchObject({
      plannedDate: null,
      backlogWeekStart: null
    });

    await expect(
      harness.queryRows<{
        plannedDate: string | null;
        backlogWeekStart: string | null;
      }>(
        `select
           planned_date::text as "plannedDate",
           backlog_week_start::text as "backlogWeekStart"
         from tasks
         where owner_id = $1 and id = $2`,
        [ownerId, taskId]
      )
    ).resolves.toEqual([{ plannedDate: null, backlogWeekStart: null }]);
  });

  it("repairs writes that skipped the change log at a snapshot bootstrap, per owner", async () => {
    const bootstrapResponse = await POST(
      request({
        cursor: null,
        mutations: []
      })
    );
    expect(bootstrapResponse.status).toBe(200);
    await expect(bootstrapResponse.json()).resolves.toMatchObject({
      changes: [],
      cursor: "0"
    });

    const priorWriter = async (
      writerOwnerId: string,
      statement: string,
      values: readonly (Date | number | string | null)[]
    ) => {
      const connection = await harness.connect();
      try {
        await connection.queryRows("begin");
        await connection.queryRows("select pg_advisory_xact_lock(hashtextextended($1::text, 0))", [
          writerOwnerId
        ]);
        await connection.queryRows(statement, values);
        await connection.queryRows("commit");
      } finally {
        await connection.queryRows("rollback").catch(() => undefined);
        await connection.close();
      }
    };
    const legacyTaskId = "95000000-0000-4000-8000-000000000001";
    const foreignOwnerId = "10000000-0000-4000-8000-000000000009";
    const foreignTaskId = "95000000-0000-4000-8000-000000000002";
    await harness.seedAuthUsers([foreignOwnerId]);
    await createProfileRepository(harness.database).ensure({
      userId: foreignOwnerId,
      timezone: "UTC",
      now: initialNow
    });
    await priorWriter(
      ownerId,
      `insert into tasks (
         id, owner_id, title, planned_date, sort_key, created_at, updated_at
       )
       values ($1::uuid, $2::uuid, $3, '2030-01-01'::date, 1024, $4, $4)`,
      [legacyTaskId, ownerId, "Rollback-compatible task", initialNow]
    );
    await priorWriter(
      foreignOwnerId,
      `insert into tasks (
         id, owner_id, title, planned_date, sort_key, created_at, updated_at
       )
       values ($1::uuid, $2::uuid, $3, '2030-01-01'::date, 1024, $4, $4)`,
      [foreignTaskId, foreignOwnerId, "Another owner's task", initialNow]
    );

    await expect(
      harness.queryRows<{
        ownerId: string;
        positionKey: string | null;
        revision: string | null;
      }>(
        `select
           owner_id::text as "ownerId",
           position_key as "positionKey",
           revision::text as revision
         from tasks
         where id in ($1::uuid, $2::uuid)
         order by owner_id`,
        [legacyTaskId, foreignTaskId]
      )
    ).resolves.toEqual([
      { ownerId, positionKey: null, revision: null },
      { ownerId: foreignOwnerId, positionKey: null, revision: null }
    ]);

    type ReconciliationPull = {
      changes: Array<{
        kind: "delete" | "upsert";
        revision: string;
        task?: {
          id: string;
          title: string;
          plannedDate: string | null;
          backlogWeekStart: string | null;
          positionKey: string;
          revision: string;
        };
        taskId?: string;
      }>;
      cursor: string;
    };
    const initialPullResponse = await POST(
      request({
        cursor: "0",
        mutations: []
      })
    );
    expect(initialPullResponse.status).toBe(200);
    const initialPull = (await initialPullResponse.json()) as ReconciliationPull;
    expect(initialPull).toMatchObject({
      changes: [
        {
          kind: "upsert",
          revision: expect.any(String),
          task: {
            id: legacyTaskId,
            title: "Rollback-compatible task",
            plannedDate: "2030-01-01",
            backlogWeekStart: null,
            positionKey: expect.any(String),
            revision: expect.any(String)
          }
        }
      ],
      cursor: expect.any(String)
    });
    const initialRevision = initialPull.cursor;

    await expect(
      harness.queryRows<{
        changeCount: number;
        foreignPositionKey: string | null;
        foreignRevision: string | null;
        ownerPositionKey: string | null;
        ownerRevision: string | null;
      }>(
        `select
           (
             select count(*)::int
             from task_changes
             where owner_id = $1
           ) as "changeCount",
           (
             select position_key
             from tasks
             where owner_id = $1 and id = $2
           ) as "ownerPositionKey",
           (
             select revision::text
             from tasks
             where owner_id = $1 and id = $2
           ) as "ownerRevision",
           (
             select position_key
             from tasks
             where owner_id = $3 and id = $4
           ) as "foreignPositionKey",
           (
             select revision::text
             from tasks
             where owner_id = $3 and id = $4
           ) as "foreignRevision"`,
        [ownerId, legacyTaskId, foreignOwnerId, foreignTaskId]
      )
    ).resolves.toEqual([
      {
        changeCount: 1,
        foreignPositionKey: null,
        foreignRevision: null,
        ownerPositionKey: positionKey,
        ownerRevision: initialRevision
      }
    ]);

    const unchangedResponse = await POST(
      request({
        cursor: initialRevision,
        mutations: []
      })
    );
    await expect(unchangedResponse.json()).resolves.toMatchObject({
      changes: [],
      cursor: initialRevision
    });
    await expect(
      harness.queryRows<{ changeCount: number }>(
        `select count(*)::int as "changeCount"
         from task_changes
         where owner_id = $1`,
        [ownerId]
      )
    ).resolves.toEqual([{ changeCount: 1 }]);

    await priorWriter(
      ownerId,
      `update tasks
       set title = $3, updated_at = $4
       where owner_id = $1 and id = $2`,
      [ownerId, legacyTaskId, "Rollback-compatible update", new Date("2026-07-27T09:00:00.000Z")]
    );
    // Polls no longer scan the owner for writes that skipped the change log
    // (ADR 0010, 2026-11-08 amendment): an up-to-date poll is the fast path.
    const pollAfterLegacyUpdate = await POST(
      request({
        cursor: initialRevision,
        mutations: []
      })
    );
    await expect(pollAfterLegacyUpdate.json()).resolves.toMatchObject({
      changes: [],
      cursor: initialRevision
    });
    const countChanges = async () =>
      (
        await harness.queryRows<{ changeCount: number }>(
          `select count(*)::int as "changeCount"
           from task_changes
           where owner_id = $1`,
          [ownerId]
        )
      )[0]!.changeCount;
    expect(await countChanges()).toBe(1);

    // A snapshot bootstrap repairs it with one revision and serves the result.
    const snapshotAfterUpdate = (await (
      await POST(request({ cursor: null, mutations: [] }))
    ).json()) as ReconciliationPull & { continuation: unknown; hasMore: boolean };
    expect(snapshotAfterUpdate).toMatchObject({
      changes: [
        {
          kind: "upsert",
          task: { id: legacyTaskId, title: "Rollback-compatible update", backlogWeekStart: null }
        }
      ],
      continuation: null,
      hasMore: false
    });
    expect(BigInt(snapshotAfterUpdate.cursor)).toBeGreaterThan(BigInt(initialRevision));
    expect(await countChanges()).toBe(2);
    // Every other device then receives the repair through its ordinary pull.
    await expect(
      (await POST(request({ cursor: initialRevision, mutations: [] }))).json()
    ).resolves.toMatchObject({
      changes: [
        { kind: "upsert", task: { id: legacyTaskId, title: "Rollback-compatible update" } }
      ],
      cursor: snapshotAfterUpdate.cursor
    });

    await priorWriter(ownerId, "delete from tasks where owner_id = $1 and id = $2", [
      ownerId,
      legacyTaskId
    ]);
    const snapshotAfterDelete = (await (
      await POST(request({ cursor: null, mutations: [] }))
    ).json()) as ReconciliationPull;
    expect(snapshotAfterDelete.changes).toEqual([]);
    expect(BigInt(snapshotAfterDelete.cursor)).toBeGreaterThan(BigInt(snapshotAfterUpdate.cursor));
    const deletion = (await (
      await POST(request({ cursor: snapshotAfterUpdate.cursor, mutations: [] }))
    ).json()) as ReconciliationPull;
    expect(deletion).toMatchObject({
      changes: [{ kind: "delete", revision: snapshotAfterDelete.cursor, taskId: legacyTaskId }],
      cursor: snapshotAfterDelete.cursor
    });

    await expect(
      harness.queryRows<{
        foreignChangeCount: number;
        foreignPositionKey: string | null;
        foreignRevision: string | null;
        ownerChangeCount: number;
      }>(
        `select
           (
             select count(*)::int
             from task_changes
             where owner_id = $1
           ) as "ownerChangeCount",
           (
             select count(*)::int
             from task_changes
             where owner_id = $2
           ) as "foreignChangeCount",
           (
             select position_key
             from tasks
             where owner_id = $2 and id = $3
           ) as "foreignPositionKey",
           (
             select revision::text
             from tasks
             where owner_id = $2 and id = $3
           ) as "foreignRevision"`,
        [ownerId, foreignOwnerId, foreignTaskId]
      )
    ).resolves.toEqual([
      {
        foreignChangeCount: 0,
        foreignPositionKey: null,
        foreignRevision: null,
        ownerChangeCount: 3
      }
    ]);
  });

  it("allocates app-owned revisions in commit order behind the owner lock", async () => {
    const bootstrapResponse = await POST(
      request({
        cursor: null,
        mutations: []
      })
    );
    expect(bootstrapResponse.status).toBe(200);

    const firstTaskId = "92000000-0000-4000-8000-000000000001";
    let releaseFirstWriter!: () => void;
    const firstWriterHold = new Promise<void>((resolve) => {
      releaseFirstWriter = resolve;
    });
    let signalFirstWriterReady!: () => void;
    const firstWriterReady = new Promise<void>((resolve) => {
      signalFirstWriterReady = resolve;
    });
    const firstWriter = harness.database.transaction(
      async (transaction) => {
        await lockTaskSyncOwner(transaction, ownerId);
        const revision = await allocateOwnerTaskRevision(transaction, ownerId);
        const changedAt = new Date("2026-07-28T10:01:00.000Z");
        const [created] = await transaction
          .insert(tasks)
          .values({
            id: firstTaskId,
            ownerId,
            title: "First committing writer",
            plannedDate: "2026-07-28",
            backlogWeekStart: null,
            sortKey: 1024,
            positionKey,
            revision,
            createdAt: changedAt,
            updatedAt: changedAt
          })
          .returning();
        if (!created) throw new Error("The first writer did not create its task.");
        await recordOwnerTaskChanges(transaction, ownerId, revision, [
          {
            taskId: created.id,
            changeKind: "upsert",
            changedAt: created.updatedAt
          }
        ]);
        signalFirstWriterReady();
        await firstWriterHold;
        return { revision, taskId: created.id };
      },
      {
        isolationLevel: "read committed",
        accessMode: "read write"
      }
    );
    let secondWriter: ReturnType<ReturnType<typeof createTaskRepository>["create"]> | null = null;

    try {
      await Promise.race([
        firstWriterReady,
        firstWriter.then(() => {
          throw new Error("The first writer committed before the test released it.");
        })
      ]);

      secondWriter = createTaskRepository(harness.database).create(ownerId, {
        title: "Second committing writer",
        plannedDate: "2026-07-28",
        backlogWeekStart: null,
        sortKey: 2048
      });

      let waitingForOwnerLock = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const [state] = await harness.queryRows<{ waiting: boolean }>(
          `select exists (
             select 1
             from pg_locks
             where locktype = 'advisory' and not granted
           ) as waiting`
        );
        waitingForOwnerLock = state?.waiting ?? false;
        if (waitingForOwnerLock) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(waitingForOwnerLock).toBe(true);

      await expect(
        harness.queryRows<{ changeCount: number }>(
          `select count(*)::int as "changeCount"
           from task_changes
           where owner_id = $1`,
          [ownerId]
        )
      ).resolves.toEqual([{ changeCount: 0 }]);

      releaseFirstWriter();
      const [firstResult, secondTask] = await Promise.all([firstWriter, secondWriter]);
      expect(BigInt(secondTask.revision!)).toBeGreaterThan(firstResult.revision);

      const pullResponse = await POST(
        request({
          cursor: "0",
          mutations: []
        })
      );
      expect(pullResponse.status).toBe(200);
      // A snapshot lists active tasks in ID order, each at its own revision,
      // and ends at the head.
      await expect(pullResponse.json()).resolves.toMatchObject({
        changes: [
          {
            kind: "upsert",
            revision: firstResult.revision.toString(),
            task: { id: firstTaskId, backlogWeekStart: null }
          },
          {
            kind: "upsert",
            revision: secondTask.revision!.toString(),
            task: { id: secondTask.id, backlogWeekStart: null }
          }
        ].sort((left, right) => left.task.id.localeCompare(right.task.id)),
        cursor: secondTask.revision!.toString()
      });
    } finally {
      releaseFirstWriter();
      await firstWriter.catch(() => undefined);
      await secondWriter?.catch(() => undefined);
    }
  });

  it("groups upgraded reorder and rollover writes into atomic pull revisions", async () => {
    const bootstrapResponse = await POST(
      request({
        cursor: null,
        mutations: []
      })
    );
    expect(bootstrapResponse.status).toBe(200);

    const taskRepository = createTaskRepository(harness.database);
    const seededTasks = [];
    for (let index = 0; index < 3; index += 1) {
      seededTasks.push(
        await taskRepository.create(ownerId, {
          title: `Upgraded task ${index + 1}`,
          plannedDate: "2026-07-27",
          backlogWeekStart: null,
          sortKey: (index + 1) * 1024
        })
      );
    }
    const taskIds = seededTasks.map((task) => task.id);
    const [seedHead] = await harness.queryRows<{ revision: string }>(
      `select max(revision)::text as revision
       from task_changes
       where owner_id = $1`,
      [ownerId]
    );

    await taskRepository.reorder(ownerId, {
      lists: [
        {
          plannedDate: "2026-07-27",
          backlogWeekStart: null,
          taskIds: [...taskIds].reverse()
        }
      ]
    });

    const [reorderGroup] = await harness.queryRows<{
      changeCount: number;
      distinctRevisionCount: number;
      revision: string;
    }>(
      `select
         count(*)::int as "changeCount",
         count(distinct revision)::int as "distinctRevisionCount",
         min(revision)::text as revision
       from task_changes
       where owner_id = $1
         and revision > $2::bigint`,
      [ownerId, seedHead!.revision]
    );
    expect(reorderGroup).toEqual({
      changeCount: taskIds.length,
      distinctRevisionCount: 1,
      revision: expect.any(String)
    });

    const reorderPull = await POST(
      request({
        cursor: seedHead!.revision,
        mutations: []
      })
    );
    const reordered = (await reorderPull.json()) as {
      changes: Array<{
        revision: string;
        task?: { id: string; backlogWeekStart: string | null };
      }>;
      cursor: string;
    };
    expect(reordered.cursor).toBe(reorderGroup!.revision);
    expect(reordered.changes).toHaveLength(taskIds.length);
    expect(reordered.changes.every(({ revision }) => revision === reorderGroup!.revision)).toBe(
      true
    );
    expect(new Set(reordered.changes.map(({ task }) => task?.id))).toEqual(new Set(taskIds));
    expect(reordered.changes.every(({ task }) => task?.backlogWeekStart === null)).toBe(true);

    await harness.queryRows(
      `update profiles
       set rollover_checkpoint = '2026-07-27'::date
       where user_id = $1`,
      [ownerId]
    );
    const profileRepository = createProfileRepository(harness.database);
    await expect(
      profileRepository.rolloverIncompleteTasks(
        ownerId,
        "2026-07-28",
        new Date("2026-07-28T12:00:00.000Z")
      )
    ).resolves.toBe(taskIds.length);

    const [rolloverGroup] = await harness.queryRows<{
      changeCount: number;
      distinctRevisionCount: number;
      revision: string;
    }>(
      `select
         count(*)::int as "changeCount",
         count(distinct revision)::int as "distinctRevisionCount",
         min(revision)::text as revision
       from task_changes
       where owner_id = $1
         and revision > $2::bigint`,
      [ownerId, reorderGroup!.revision]
    );
    expect(rolloverGroup).toEqual({
      changeCount: taskIds.length,
      distinctRevisionCount: 1,
      revision: expect.any(String)
    });

    const rolloverPull = await POST(
      request({
        cursor: reorderGroup!.revision,
        mutations: []
      })
    );
    const rolledOver = (await rolloverPull.json()) as {
      changes: Array<{
        revision: string;
        task?: {
          id: string;
          plannedDate: string;
          backlogWeekStart: string | null;
          rolloverCount: number;
        };
      }>;
      cursor: string;
    };
    expect(rolledOver.cursor).toBe(rolloverGroup!.revision);
    expect(rolledOver.changes).toHaveLength(taskIds.length);
    expect(rolledOver.changes).toEqual(
      expect.arrayContaining(
        taskIds.map((id) =>
          expect.objectContaining({
            revision: rolloverGroup!.revision,
            task: expect.objectContaining({
              id,
              plannedDate: "2026-07-28",
              backlogWeekStart: null,
              rolloverCount: 1
            })
          })
        )
      )
    );
  });

  it("continues a large atomic revision without advancing its cursor early", async () => {
    const bootstrapResponse = await POST(
      request({
        cursor: null,
        mutations: []
      })
    );
    expect(bootstrapResponse.status).toBe(200);

    await harness.queryRows(
      `insert into tasks (
         id,
         owner_id,
         title,
         planned_date,
         sort_key
       )
       select
         ('90000000-0000-4000-8000-' || lpad(series::text, 12, '0'))::uuid,
         $1::uuid,
         'Bulk task ' || series::text,
         '2026-07-28'::date,
         series * 1024
       from generate_series(1, 501) as series`,
      [ownerId]
    );

    type PullPage = {
      changes: Array<{
        kind: string;
        revision: string;
        task?: { id: string; backlogWeekStart: string | null };
      }>;
      continuation: { revision: string; afterTaskId: string } | null;
      cursor: string;
      hasMore: boolean;
    };
    const pages: PullPage[] = [];
    let cursor = "0";
    let continuation: PullPage["continuation"] = null;
    for (let pageIndex = 0; pageIndex < 10; pageIndex += 1) {
      const pageResponse = await POST(
        request({
          cursor,
          continuation,
          mutations: []
        })
      );
      expect(pageResponse.status).toBe(200);
      const page = (await pageResponse.json()) as PullPage;
      pages.push(page);
      cursor = page.cursor;
      continuation = page.continuation;
      if (continuation === null) break;
    }

    const first = pages[0]!;
    const snapshotContinuation = first.continuation?.revision;
    if (!snapshotContinuation) {
      throw new Error("The reconciliation revision did not require continuation.");
    }
    // Snapshot continuations carry the revision offset by 2^62 (ADR 0010, 2026-11-08).
    const reconciliationRevision = (
      BigInt(snapshotContinuation) - PLANNER_SYNC_SNAPSHOT_CONTINUATION_OFFSET
    ).toString();
    expect(first).toMatchObject({
      cursor: "0",
      continuation: {
        revision: snapshotContinuation,
        afterTaskId: expect.any(String)
      },
      hasMore: true
    });
    expect(first.changes).toHaveLength(PLANNER_SYNC_CHANGE_LIMIT);
    expect(new Set(first.changes.map((change) => change.task?.id)).size).toBe(
      PLANNER_SYNC_CHANGE_LIMIT
    );
    expect(first.changes.every((change) => change.task?.backlogWeekStart === null)).toBe(true);
    await expect(
      harness.queryRows<{
        changeCount: number;
        distinctRevisionCount: number;
        nullMetadataCount: number;
        revision: string;
      }>(
        `select
           (
             select count(*)::int
             from task_changes
             where owner_id = $1
           ) as "changeCount",
           (
             select count(distinct revision)::int
             from task_changes
             where owner_id = $1
           ) as "distinctRevisionCount",
           (
             select count(*)::int
             from tasks
             where owner_id = $1
               and (position_key is null or revision is null)
           ) as "nullMetadataCount",
           (
             select min(revision)::text
             from task_changes
             where owner_id = $1
           ) as revision`,
        [ownerId]
      )
    ).resolves.toEqual([
      {
        changeCount: 501,
        distinctRevisionCount: 1,
        nullMetadataCount: 0,
        revision: reconciliationRevision
      }
    ]);

    expect(pages).toHaveLength(Math.ceil(501 / PLANNER_SYNC_CHANGE_LIMIT));
    for (const page of pages.slice(0, -1)) {
      expect(page).toMatchObject({
        cursor: "0",
        continuation: {
          revision: snapshotContinuation,
          afterTaskId: expect.any(String)
        },
        hasMore: true
      });
      expect(page.changes).toHaveLength(PLANNER_SYNC_CHANGE_LIMIT);
    }
    const finalPage = pages.at(-1)!;
    expect(finalPage).toMatchObject({
      cursor: reconciliationRevision,
      continuation: null,
      hasMore: false
    });
    expect(finalPage.changes).toHaveLength(501 % PLANNER_SYNC_CHANGE_LIMIT);
    expect(
      new Set(pages.flatMap((page) => page.changes.map((change) => change.task?.id))).size
    ).toBe(501);
  });

  it("packs multiple complete revision groups into one bounded pull", async () => {
    const bootstrapResponse = await POST(
      request({
        cursor: null,
        mutations: []
      })
    );
    expect(bootstrapResponse.status).toBe(200);

    const taskRepository = createTaskRepository(harness.database);
    const earlier = await taskRepository.create(ownerId, {
      title: "Already synced task",
      plannedDate: "2026-07-28",
      backlogWeekStart: null,
      sortKey: 512
    });
    const createdTasks = [];
    for (let index = 0; index < 3; index += 1) {
      createdTasks.push(
        await taskRepository.create(ownerId, {
          title: `Backlog task ${index + 1}`,
          plannedDate: "2026-07-28",
          backlogWeekStart: null,
          sortKey: (index + 1) * 1024
        })
      );
    }
    const taskIds = createdTasks.map((task) => task.id);

    const [revisionSummary] = await harness.queryRows<{
      distinctRevisionCount: number;
      head: string;
    }>(
      `select
         count(distinct revision)::int as "distinctRevisionCount",
         max(revision)::text as "head"
       from task_changes
       where owner_id = $1 and revision > $2`,
      [ownerId, earlier.revision!.toString()]
    );
    expect(revisionSummary).toMatchObject({ distinctRevisionCount: 3 });

    const response = await POST(
      request({
        cursor: earlier.revision!.toString(),
        mutations: []
      })
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      changes: taskIds.map((id) => ({
        kind: "upsert",
        task: { id, backlogWeekStart: null }
      })),
      cursor: revisionSummary!.head,
      continuation: null,
      hasMore: false
    });
  });
});
