import { createHmac } from "node:crypto";

import { createProfileRepository, positionKeyFromLegacySortKey } from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * Characterization of `/api/sync` `patch` results against a disposable PostgreSQL, recorded
 * before the field comparison moved from `planner-sync-server/fields.ts` into
 * `@uredan/application` (ADR 0055, LF-38). A patch's `expected` values are the client's base;
 * each branch of the comparison (task fields, Timeline start, due date set and cleared) is applied,
 * found already applied (a no-op that writes nothing), and refused as a `changed-field` conflict
 * here. The results, the pulled changes, the receipts, and the change log must keep matching.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-field-patch-characterization-auth-32";
const rateLimitSecret = "sync-field-patch-characterization-rate-32";
const ownerId = "10000000-0000-4000-8000-0000000000e1";
const sessionId = "session-sync-field-patch-characterization";
const clientId = "30000000-0000-4000-8000-0000000000e1";
const now = new Date("2026-11-28T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);

const [fieldsTask, dueTask] = [
  "c0000000-0000-4000-8000-0000000000e1",
  "c0000000-0000-4000-8000-0000000000e2"
];
const names: Record<string, string> = {
  [ownerId]: "<owner>",
  [clientId]: "<client>",
  [fieldsTask]: "<fields-task>",
  [dueTask]: "<due-task>"
};

let harness: PostgresTestHarness;

function headers(): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-field-patch@example.test",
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

async function sync(cursor: string | null, mutations: unknown[]) {
  const response = await POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ schemaVersion: 1, scopeToken, cursor, continuation: null, mutations })
    })
  );
  expect(response.status).toBe(200);
  return (await response.json()) as {
    results: unknown[];
    changes: Array<Record<string, unknown>>;
    cursor: string;
  };
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const INSTANT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g;

/** Replaces known IDs with names, other IDs by order of appearance, and instants other than now. */
function normalize(value: unknown): unknown {
  const seen = new Map<string, string>();
  const text = JSON.stringify(value, (_key, item: unknown) =>
    item instanceof Date ? item.toISOString() : typeof item === "bigint" ? String(item) : item
  )
    .replace(UUID, (id) => {
      if (names[id]) return names[id];
      if (!seen.has(id)) seen.set(id, `<uuid-${seen.size + 1}>`);
      return seen.get(id)!;
    })
    .replace(INSTANT, (instant) =>
      new Date(instant).getTime() === now.getTime() ? "<now>" : "<instant>"
    );
  return JSON.parse(text);
}

let sequence = 0;
function mutation(kind: string, taskId: string, fields: Record<string, unknown> = {}) {
  sequence += 1;
  return {
    schemaVersion: 1,
    mutationId: `e0000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
    clientId,
    clientSequence: String(sequence),
    taskId,
    baseRevision: kind === "create" ? null : "1",
    kind,
    ...fields
  };
}

function patch(taskId: string, values: Record<string, unknown>, expected: Record<string, unknown>) {
  return mutation("patch", taskId, { values, expected });
}

function create(id: string, title: string, task: Record<string, unknown> = {}) {
  return mutation("create", id, {
    task: {
      id,
      title,
      notes: null,
      plannedMinutes: null,
      plannedStartMinutes: null,
      priority: "none",
      plannedDate: "2026-11-28",
      backlogWeekStart: null,
      dueDate: null,
      dueTime: null,
      positionKey: positionKeyFromLegacySortKey(1024),
      ...task
    }
  });
}

describePostgres("sync field patch characterization", () => {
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
    vi.restoreAllMocks();
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensure({
      userId: ownerId,
      timezone: "UTC",
      now
    });
  });

  it("applies, skips, and refuses each kind of field patch exactly as before", async () => {
    const created = await sync(null, [
      create(fieldsTask, "Draft", { notes: "Short", plannedMinutes: 30, priority: "low" }),
      create(dueTask, "Pay", { dueDate: "2026-12-01", dueTime: "09:30" })
    ]);

    const patched = await sync(created.cursor, [
      // Task fields: applied when every current value is its expected base.
      patch(
        fieldsTask,
        { title: "Draft final", notes: null, plannedMinutes: 45, priority: "high" },
        { title: "Draft", notes: "Short", plannedMinutes: 30, priority: "low" }
      ),
      // Already the desired value, so applied without a write, whatever the base said.
      patch(fieldsTask, { title: "Draft final" }, { title: "Something else" }),
      // Neither the base nor the desired value: a conflict on that field.
      patch(fieldsTask, { notes: "Mine" }, { notes: "Theirs" }),
      // One stale field refuses the whole patch: the title, whose base matches, is not written.
      patch(
        fieldsTask,
        { title: "Never written", priority: "none" },
        { title: "Draft final", priority: "low" }
      ),
      // One field already desired and another applied in the same patch.
      patch(
        fieldsTask,
        { plannedMinutes: 45, priority: "medium" },
        { plannedMinutes: 30, priority: "high" }
      ),
      // Timeline start: applied, already applied, and refused.
      patch(fieldsTask, { plannedStartMinutes: 540 }, { plannedStartMinutes: null }),
      patch(fieldsTask, { plannedStartMinutes: 540 }, { plannedStartMinutes: 600 }),
      patch(fieldsTask, { plannedStartMinutes: 600 }, { plannedStartMinutes: 480 }),
      // Due date: set, already set, refused, cleared, and already clear.
      patch(
        dueTask,
        { dueDate: "2026-12-02", dueTime: "10:00" },
        { dueDate: "2026-12-01", dueTime: "09:30" }
      ),
      patch(
        dueTask,
        { dueDate: "2026-12-02", dueTime: "10:00" },
        { dueDate: "2026-11-01", dueTime: null }
      ),
      patch(
        dueTask,
        { dueDate: "2026-12-05", dueTime: null },
        { dueDate: "2026-12-01", dueTime: "09:30" }
      ),
      // A matching date with another time is still a due conflict on both fields.
      patch(
        dueTask,
        { dueDate: "2026-12-06", dueTime: null },
        { dueDate: "2026-12-02", dueTime: "11:00" }
      ),
      patch(dueTask, { dueDate: null, dueTime: null }, { dueDate: "2026-12-02", dueTime: "10:00" }),
      patch(dueTask, { dueDate: null, dueTime: null }, { dueDate: "2026-12-09", dueTime: null }),
      // A title is compared like every other field: neither its base nor the wanted value.
      patch(fieldsTask, { title: "Mine" }, { title: "Theirs" }),
      // A due time changed on the same date: applied, already applied, and refused. The time
      // takes part in both checks, not only the date.
      patch(dueTask, { dueDate: "2026-12-10", dueTime: "09:00" }, { dueDate: null, dueTime: null }),
      patch(
        dueTask,
        { dueDate: "2026-12-10", dueTime: "10:00" },
        { dueDate: "2026-12-10", dueTime: "09:00" }
      ),
      patch(
        dueTask,
        { dueDate: "2026-12-10", dueTime: "10:00" },
        { dueDate: "2026-12-10", dueTime: "08:00" }
      ),
      patch(
        dueTask,
        { dueDate: "2026-12-10", dueTime: "11:00" },
        { dueDate: "2026-12-10", dueTime: "09:00" }
      )
    ]);

    const receipts = await harness.queryRows(
      `select client_sequence::int as "clientSequence", task_id::text as "taskId",
              mutation_kind as "mutationKind", protocol_mutation_kind as "protocolMutationKind",
              status, reason, conflict_fields as "conflictFields",
              applied_revision::text as "appliedRevision"
       from sync_mutation_receipts
       where owner_id = $1
       order by client_sequence`,
      [ownerId]
    );
    const changeLog = await harness.queryRows(
      `select revision::int as revision, task_id::text as "taskId", change_kind as "changeKind"
       from task_changes
       where owner_id = $1
       order by revision, task_id`,
      [ownerId]
    );

    expect(
      normalize({
        results: patched.results,
        changes: patched.changes,
        receipts,
        changeLog
      })
    ).toMatchSnapshot();
  });
});
