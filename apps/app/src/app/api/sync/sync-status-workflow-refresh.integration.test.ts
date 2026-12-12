import { createHmac, randomUUID } from "node:crypto";

import {
  createProfileRepository,
  createTaskListRepository,
  createTaskRepository,
  createTaskStatusRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { PLANNER_SYNC_ENTITY_CLIENT_REVISION } from "@/lib/planner-sync-protocol";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * A task row embeds the status the task shows and its workflow's options, which a workflow
 * write changes without touching the task. Against a disposable PostgreSQL, each workflow write
 * must send the affected rows in the next incremental pull, and only those, so the offline
 * replica never keeps a status the server no longer shows: the Status command trusts the row
 * (`shownStatus`), and the cards show it.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-status-workflow-refresh-auth-secret-32";
const rateLimitSecret = "sync-status-workflow-refresh-rate-limit-32";
const ownerId = "10000000-0000-4000-8000-0000000000c6";
const sessionId = "session-sync-status-workflow-refresh";
const clientId = "30000000-0000-4000-8000-0000000000c6";
const now = new Date("2026-12-12T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);

type SyncTaskBody = {
  id: string;
  title: string;
  revision: string;
  listId: string | null;
  status?: { id: string; name: string } | null;
  statusOptions?: Array<{ id: string; name: string }>;
};
type SyncBody = {
  results: Array<{ mutationId: string; status: string }>;
  changes: Array<{ kind: "upsert"; task: SyncTaskBody } | { kind: "delete"; taskId: string }>;
  cursor: string;
  continuation: unknown;
};

let harness: PostgresTestHarness;
let sequence = 0;

function headers(anchor: string | null): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-status-workflow-refresh@example.test",
      name: null,
      sessionId,
      expiresAt: "2027-06-01T00:00:00.000Z"
    })
  ).toString("base64url");
  const result = new Headers({
    "content-type": "application/json",
    cookie: "uredan_timezone=UTC",
    origin: applicationOrigin,
    "x-uredan-sync-client": String(PLANNER_SYNC_ENTITY_CLIENT_REVISION),
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
  if (anchor) result.set("x-uredan-sync-cursor-anchor", anchor);
  return result;
}

async function sync(input: {
  cursor: string | null;
  anchor: string | null;
  continuation?: unknown;
  mutations?: unknown[];
}): Promise<{ body: SyncBody; anchor: string | null }> {
  const response = await POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: headers(input.anchor),
      body: JSON.stringify({
        schemaVersion: 1,
        scopeToken,
        cursor: input.cursor,
        continuation: input.continuation ?? null,
        mutations: input.mutations ?? []
      })
    })
  );
  expect(response.status).toBe(200);
  return {
    body: (await response.json()) as SyncBody,
    anchor: response.headers.get("x-uredan-sync-cursor-anchor")
  };
}

type Position = { cursor: string | null; anchor: string | null };

/** Pulls every page after `from`: the task rows it sends, by ID, and the position after them. */
async function pull(from: Position, mutations: unknown[] = []) {
  let page = await sync({ ...from, mutations });
  const results = [...page.body.results];
  const rows = new Map<string, SyncTaskBody>();
  const collect = (body: SyncBody) => {
    for (const change of body.changes)
      if (change.kind === "upsert") rows.set(change.task.id, change.task);
  };
  collect(page.body);
  while (page.body.continuation) {
    page = await sync({
      cursor: from.cursor,
      anchor: from.anchor ?? page.anchor,
      continuation: page.body.continuation
    });
    collect(page.body);
  }
  return { rows, results, position: { cursor: page.body.cursor, anchor: page.anchor } };
}

describePostgres("a workflow write and the task rows the next pull sends", () => {
  beforeAll(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", authSecret);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);
    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "");
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "");
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensure({
      userId: ownerId,
      timezone: "UTC",
      now
    });
  });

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

  it("sends exactly the rows whose status or options a workflow write changes", async () => {
    const lists = createTaskListRepository(harness.database);
    const statuses = createTaskStatusRepository(harness.database);
    const taskRepository = createTaskRepository(harness.database);
    // The global workflow, on and assigning its default.
    let global = await statuses.listCatalog(ownerId, null);
    global = await statuses.setListSettings(
      ownerId,
      null,
      { enabled: true, assignByDefault: true },
      global.version
    );
    // Errands inherits the global workflow, with Statuses on; Off never turned them on.
    const errands = await lists.create(ownerId, { id: randomUUID(), name: "Errands" });
    await statuses.setListSettings(
      ownerId,
      errands.id,
      { enabled: true, assignByDefault: false },
      (await statuses.listCatalog(ownerId, errands.id)).version
    );
    const off = await lists.create(ownerId, { id: randomUUID(), name: "Off" });
    // Off inherits too, through a row that keeps Statuses off.
    await statuses.setListSettings(
      ownerId,
      off.id,
      { enabled: false, assignByDefault: false },
      (await statuses.listCatalog(ownerId, off.id)).version
    );
    // Launch has its own workflow, with Statuses on.
    const launch = await lists.create(ownerId, { id: randomUUID(), name: "Launch" });
    const launchEnabled = await statuses.setListSettings(
      ownerId,
      launch.id,
      { enabled: true, assignByDefault: false },
      (await statuses.listCatalog(ownerId, launch.id)).version
    );
    await statuses.setListMode(ownerId, launch.id, false, launchEnabled.version);

    const create = (title: string) =>
      taskRepository.create(ownerId, {
        title,
        plannedDate: null,
        backlogWeekStart: null,
        sortKey: 1024
      });
    const idea = await create("Sketch the idea");
    const parcel = await create("Return the parcel");
    const plant = await create("Water the plant");
    const release = await create("Write the release notes");
    const snapshot = await pull({ cursor: null, anchor: null });
    for (const [task, list] of [
      [parcel, errands],
      [plant, off],
      [release, launch]
    ] as const) {
      sequence += 1;
      const base = snapshot.rows.get(task.id)!;
      const moved = await sync({
        cursor: null,
        anchor: null,
        mutations: [
          {
            schemaVersion: 1,
            mutationId: randomUUID(),
            clientId,
            clientSequence: String(sequence),
            taskId: task.id,
            baseRevision: base.revision,
            kind: "assign-list",
            listId: list.id,
            previousListId: null,
            expectedListVersion: (await lists.getById(ownerId, list.id)).version
          }
        ]
      });
      expect(moved.body.results).toEqual([expect.objectContaining({ status: "applied" })]);
    }
    let position = (await pull({ cursor: null, anchor: null })).position;
    const before = await pull({ cursor: null, anchor: null });
    expect(before.rows.get(idea.id)?.status?.name).toBe("New");

    // Braindump's settings: automatic assignment off. Only Braindump uses them.
    global = await statuses.setListSettings(
      ownerId,
      null,
      { enabled: true, assignByDefault: false },
      global.version
    );
    let next = await pull(position);
    expect([...next.rows.keys()]).toEqual([idea.id]);
    expect(next.rows.get(idea.id)?.status ?? null).toBeNull();
    position = next.position;

    // The global workflow renames New: Braindump and Errands embed it as an option.
    global = await statuses.replaceCatalog(
      ownerId,
      null,
      global.version,
      global.statuses.map(({ id, name, colorToken, category, isDefault }) => ({
        id,
        name: name === "New" ? "Inbox" : name,
        colorToken,
        category,
        isDefault
      }))
    );
    next = await pull(position);
    expect([...next.rows.keys()].sort()).toEqual([idea.id, parcel.id].sort());
    for (const row of next.rows.values()) {
      expect(row.statusOptions?.map(({ name }) => name)).toContain("Inbox");
    }
    position = next.position;

    // Launch assigns its default now. Off writing settings that keep Statuses off, and Errands
    // writing the settings it has, change nothing.
    const launchCatalog = await statuses.listCatalog(ownerId, launch.id);
    await statuses.setListSettings(
      ownerId,
      launch.id,
      { enabled: true, assignByDefault: true },
      launchCatalog.version
    );
    await statuses.setListSettings(
      ownerId,
      off.id,
      { enabled: false, assignByDefault: false },
      (await statuses.listCatalog(ownerId, off.id)).version
    );
    await statuses.setListSettings(
      ownerId,
      errands.id,
      { enabled: true, assignByDefault: false },
      (await statuses.listCatalog(ownerId, errands.id)).version
    );
    next = await pull(position);
    expect([...next.rows.keys()]).toEqual([release.id]);
    expect(next.rows.get(release.id)?.status?.name).toBe("New");
    position = next.position;

    // Errands switches to its own workflow.
    await statuses.setListMode(
      ownerId,
      errands.id,
      false,
      (await statuses.listCatalog(ownerId, errands.id)).version
    );
    next = await pull(position);
    expect([...next.rows.keys()]).toEqual([parcel.id]);
    position = next.position;

    // A change queued before those writes still applies: its base revision stays valid, and
    // nothing it expects changed.
    sequence += 1;
    const mutationId = randomUUID();
    const queued = await pull(position, [
      {
        schemaVersion: 1,
        mutationId,
        clientId,
        clientSequence: String(sequence),
        taskId: idea.id,
        baseRevision: before.rows.get(idea.id)!.revision,
        kind: "patch",
        values: { title: "Sketch the idea twice" },
        expected: { title: "Sketch the idea" }
      }
    ]);
    expect(queued.results).toEqual([expect.objectContaining({ mutationId, status: "applied" })]);
    expect(queued.rows.get(idea.id)?.title).toBe("Sketch the idea twice");
  });
});
