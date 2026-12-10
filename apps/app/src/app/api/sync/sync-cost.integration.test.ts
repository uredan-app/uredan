import { createHmac, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

import {
  createProfileRepository,
  positionKeyFromLegacySortKey,
  taskChanges,
  tasks,
  taskTrash
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * Opt-in cost benchmark for `/api/sync` (LF-31, LF-32). It seeds one owner with
 * a realistic history and reports statement counts and wall time for an empty
 * poll, a 25-mutation upload, and a new-device bootstrap. `test:db` collects it
 * with every other `.integration.test.` file but skips it unless
 * `UREDAN_RUN_SYNC_COST=1`; run it explicitly against a disposable PostgreSQL:
 *
 *   UREDAN_RUN_DB_INTEGRATION=1 UREDAN_RUN_SYNC_COST=1 \
 *     pnpm --filter @uredan/app exec vitest run src/app/api/sync/sync-cost.integration.test.ts
 *
 * `UREDAN_SYNC_COST_TASKS` (default 2000) sets the live task count; history has
 * ten change rows per task and one in eleven tasks is in Trash. Set
 * `UREDAN_SYNC_COST_REPORT` to a file path to receive the JSON report.
 */
const enabled =
  process.env.UREDAN_RUN_DB_INTEGRATION === "1" && process.env.UREDAN_RUN_SYNC_COST === "1";
const describeCost = enabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-cost-auth-secret-at-least-32-characters-long";
const rateLimitSecret = "sync-cost-rate-limit-secret-at-least-32-characters";
const ownerId = "10000000-0000-4000-8000-0000000000c0";
const sessionId = "session-sync-cost";
const clientId = "30000000-0000-4000-8000-0000000000c0";
const now = new Date("2026-11-08T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);
const liveTaskCount = Number(process.env.UREDAN_SYNC_COST_TASKS ?? "2000");
const trashedTaskCount = Math.floor(liveTaskCount / 10);
const changesPerTask = 10;

type Statement = { text: string; rows: number | null };
let harness: PostgresTestHarness;
let recording = false;
let statements: Statement[] = [];

function headers(): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-cost@example.test",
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

async function sync(body: {
  cursor: string | null;
  continuation?: { revision: string; afterTaskId: string } | null;
  mutations?: unknown[];
  anchor?: string | null;
}) {
  const requestHeaders = headers();
  if (body.anchor) requestHeaders.set("x-uredan-sync-cursor-anchor", body.anchor);
  const response = await POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: requestHeaders,
      body: JSON.stringify({
        schemaVersion: 1,
        scopeToken,
        cursor: body.cursor,
        continuation: body.continuation ?? null,
        mutations: body.mutations ?? []
      })
    })
  );
  expect(response.status).toBe(200);
  return {
    body: (await response.json()) as {
      cursor: string;
      continuation: { revision: string; afterTaskId: string } | null;
      hasMore: boolean;
      changes: Array<{ kind: string; revision: string }>;
      results: Array<{ status: string }>;
    },
    anchor: response.headers.get("x-uredan-sync-cursor-anchor")
  };
}

function summarize(recorded: Statement[], calls: number) {
  const matching = (pattern: RegExp) => recorded.filter(({ text }) => pattern.test(text));
  const lockedRows = matching(/\bfor update\b/i).reduce((sum, { rows }) => sum + (rows ?? 0), 0);
  return {
    statementsPerCall: +(recorded.length / calls).toFixed(1),
    transactionsPerCall: +(matching(/^\s*begin\b/i).length / calls).toFixed(1),
    advisoryLocksPerCall: +(matching(/pg_advisory_xact_lock/i).length / calls).toFixed(1),
    forUpdateScansPerCall: +(matching(/\bfor update\b/i).length / calls).toFixed(1),
    rowsLockedPerCall: Math.round(lockedRows / calls),
    distinctOnHistoryScansPerCall: +(matching(/distinct on/i).length / calls).toFixed(1),
    writesPerCall: +(matching(/^\s*(insert|update|delete)\b/i).length / calls).toFixed(1)
  };
}

async function measure<T>(calls: number, operation: (index: number) => Promise<T>) {
  const durations: number[] = [];
  statements = [];
  recording = true;
  let last: T | undefined;
  try {
    for (let index = 0; index < calls; index += 1) {
      const startedAt = performance.now();
      last = await operation(index);
      durations.push(performance.now() - startedAt);
    }
  } finally {
    recording = false;
  }
  durations.sort((left, right) => left - right);
  return {
    last: last as T,
    medianMs: +durations[Math.floor(durations.length / 2)]!.toFixed(1),
    ...summarize(statements, calls)
  };
}

async function seed() {
  await harness.seedAuthUsers([ownerId]);
  await createProfileRepository(harness.database).ensure({ userId: ownerId, timezone: "UTC", now });
  const total = liveTaskCount + trashedTaskCount;
  const ids = Array.from({ length: total }, () => randomUUID());
  const history: Array<typeof taskChanges.$inferInsert> = [];
  const latest = new Map<string, { revision: bigint; changedAt: Date }>();
  const base = now.getTime() - 90 * 24 * 60 * 60 * 1000;
  for (let revision = 1; revision <= total * changesPerTask; revision += 1) {
    const index = (revision - 1) % total;
    const taskId = ids[index]!;
    const last = revision > total * (changesPerTask - 1);
    const changedAt = new Date(base + revision * 1000);
    history.push({
      ownerId,
      revision: BigInt(revision),
      taskId,
      changeKind: last && index >= liveTaskCount ? "delete" : "upsert",
      changedAt
    });
    latest.set(taskId, { revision: BigInt(revision), changedAt });
  }
  const rows = ids.map((id, index) => {
    const head = latest.get(id)!;
    return {
      id,
      ownerId,
      title: `Benchmark task ${index}`,
      plannedDate: index % 3 === 0 ? "2026-11-08" : null,
      sortKey: (index + 1) * 1024,
      positionKey: positionKeyFromLegacySortKey((index + 1) * 1024),
      revision: head.revision,
      version: changesPerTask,
      createdAt: new Date(base),
      updatedAt: head.changedAt
    };
  });
  for (let offset = 0; offset < rows.length; offset += 500) {
    await harness.database.insert(tasks).values(rows.slice(offset, offset + 500));
  }
  for (let offset = 0; offset < history.length; offset += 2000) {
    await harness.database.insert(taskChanges).values(history.slice(offset, offset + 2000));
  }
  await harness.database
    .insert(taskTrash)
    .values(ids.slice(liveTaskCount).map((taskId) => ({ taskId, ownerId, deletedAt: now })));
  await harness.queryRows("analyze");
  return { ids, head: BigInt(total * changesPerTask) };
}

describeCost("sync cost benchmark", () => {
  let restoreQuery: (() => void) | null = null;

  beforeAll(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", authSecret);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
    await harness.reset();
    const pool = harness.database.$client as unknown as {
      connect(): Promise<{ release(): void }>;
    };
    const client = await pool.connect();
    const prototype = Object.getPrototypeOf(client) as {
      query: (...args: unknown[]) => unknown;
    };
    client.release();
    const original = prototype.query;
    prototype.query = function query(this: unknown, ...args: unknown[]) {
      const config = args[0];
      const text =
        typeof config === "string"
          ? config
          : typeof config === "object" && config !== null && "text" in config
            ? String((config as { text: unknown }).text)
            : "";
      const result = original.apply(this, args);
      if (recording && text) {
        const statement: Statement = { text, rows: null };
        statements.push(statement);
        if (result && typeof (result as Promise<unknown>).then === "function") {
          (result as Promise<{ rowCount?: number | null }>).then(
            (value) => {
              statement.rows = value?.rowCount ?? null;
            },
            () => undefined
          );
        }
      }
      return result;
    };
    restoreQuery = () => {
      prototype.query = original;
    };
  }, 120_000);

  afterAll(async () => {
    restoreQuery?.();
    if (harness) {
      try {
        await harness.reset();
      } finally {
        await harness.close();
      }
    }
    vi.unstubAllEnvs();
  });

  it("reports the cost of an empty poll, a mutation batch, and a bootstrap", async () => {
    const { ids, head } = await seed();
    // The first request of the day claims rollover; measure steady state after it.
    const warm = await sync({ cursor: head.toString() });

    const emptyPoll = await measure(10, () =>
      sync({ cursor: warm.body.cursor, anchor: warm.anchor })
    );

    let cursor = emptyPoll.last.body.cursor;
    let sequence = 0;
    const batch = await measure(4, async () => {
      const mutations = ids.slice(sequence, sequence + 25).map((taskId, index) => ({
        schemaVersion: 1,
        mutationId: randomUUID(),
        clientId,
        clientSequence: String(sequence + index + 1),
        taskId,
        baseRevision: "1",
        kind: "set-completion",
        completed: true
      }));
      sequence += 25;
      const response = await sync({ cursor, mutations });
      expect(response.body.results.every(({ status }) => status === "applied")).toBe(true);
      cursor = response.body.cursor;
      return response;
    });

    let requests = 0;
    let upserts = 0;
    const bootstrapStartedAt = performance.now();
    const bootstrap = await measure(1, async () => {
      let state: {
        cursor: string | null;
        continuation: { revision: string; afterTaskId: string } | null;
        anchor: string | null;
      } = { cursor: null, continuation: null, anchor: null };
      for (;;) {
        requests += 1;
        const page = await sync(state);
        upserts += page.body.changes.filter(({ kind }) => kind === "upsert").length;
        state = {
          cursor: page.body.cursor,
          continuation: page.body.continuation,
          anchor: page.anchor
        };
        if (!page.body.hasMore && page.body.continuation === null) return page;
        if (requests > 5_000) throw new Error("Bootstrap did not finish.");
      }
    });
    const bootstrapMs = performance.now() - bootstrapStartedAt;

    const report = {
      dataset: {
        liveTasks: liveTaskCount,
        trashedTasks: trashedTaskCount,
        changeRows: Number(head)
      },
      emptyPoll: { ...emptyPoll, last: undefined },
      mutationBatchOf25: { ...batch, last: undefined },
      bootstrap: {
        requests,
        upserts,
        totalMs: Math.round(bootstrapMs),
        statements: summarize(statements, 1).statementsPerCall,
        rowsLocked: summarize(statements, 1).rowsLockedPerCall,
        forUpdateScans: summarize(statements, 1).forUpdateScansPerCall,
        distinctOnHistoryScans: summarize(statements, 1).distinctOnHistoryScansPerCall,
        finalCursor: bootstrap.last.body.cursor
      }
    };
    const reportPath = process.env.UREDAN_SYNC_COST_REPORT;
    if (reportPath) writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    expect(upserts).toBeGreaterThanOrEqual(liveTaskCount);
  }, 600_000);
});
