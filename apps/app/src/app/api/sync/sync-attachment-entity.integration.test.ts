import { createHmac } from "node:crypto";

import {
  createProfileRepository,
  createTaskAttachmentRepository,
  createTaskRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { syncEntityChangeSchema, syncEntitySnapshotPageSchema } from "@/lib/planner-sync-protocol";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * The `attachment` entity kind (ADR 0056) against a disposable PostgreSQL. It is off by default,
 * so a revision-3 client that lists it receives nothing until the deployment switches it on.
 * Once on, the client receives a snapshot of the owner's descriptors, then changes for an add, a
 * removal, and a task deleted forever. Every payload parses with the strict wire schema and
 * carries no storage pathname, and another owner's attachments never appear.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-attachment-entity-auth-secret-at-least-32";
const rateLimitSecret = "sync-attachment-entity-rate-limit-secret-32";
const ownerId = "10000000-0000-4000-8000-0000000000e2";
const otherOwnerId = "10000000-0000-4000-8000-0000000000e3";
const sessionId = "session-sync-attachment-entity";
const firstId = "20000000-0000-4000-8000-0000000000b1";
const secondId = "20000000-0000-4000-8000-0000000000b2";
const thirdId = "20000000-0000-4000-8000-0000000000b3";
const otherFirstId = "20000000-0000-4000-8000-0000000000c1";
const otherSecondId = "20000000-0000-4000-8000-0000000000c2";
const now = new Date("2026-11-28T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);

type SyncBody = {
  changes: Array<Record<string, unknown> & { kind: string }>;
  cursor: string;
  continuation: unknown;
  hasMore: boolean;
  entitySnapshots?: Array<Record<string, unknown>>;
};

let harness: PostgresTestHarness;

function headers(input: { anchor: string | null; entities?: string; snapshot?: string }) {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-attachment-entity@example.test",
      name: null,
      sessionId,
      expiresAt: "2027-06-01T00:00:00.000Z"
    })
  ).toString("base64url");
  const result = new Headers({
    "content-type": "application/json",
    cookie: "uredan_timezone=UTC",
    origin: applicationOrigin,
    "x-uredan-sync-client": "3",
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
  if (input.anchor) result.set("x-uredan-sync-cursor-anchor", input.anchor);
  if (input.entities !== undefined) result.set("x-uredan-sync-entities", input.entities);
  if (input.snapshot !== undefined) result.set("x-uredan-sync-entity-snapshot", input.snapshot);
  return result;
}

async function sync(input: {
  cursor: string | null;
  anchor: string | null;
  continuation?: unknown;
  entities?: string;
  snapshot?: string;
}) {
  const response = await POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: headers(input),
      body: JSON.stringify({
        schemaVersion: 1,
        scopeToken,
        cursor: input.cursor,
        continuation: input.continuation ?? null,
        mutations: []
      })
    })
  );
  expect(response.status).toBe(200);
  return {
    body: (await response.json()) as SyncBody,
    anchor: response.headers.get("x-uredan-sync-cursor-anchor"),
    features: response.headers.get("x-uredan-sync-features")
  };
}

/** Pulls every page from `cursor` as a revision-3 client listing `attachment`. */
async function pull(cursor: string | null, anchor: string | null, snapshot?: string) {
  let page = await sync({ cursor, anchor, entities: "attachment", snapshot });
  const changes = [...page.body.changes];
  const snapshots = [...(page.body.entitySnapshots ?? [])];
  while (page.body.continuation) {
    page = await sync({
      cursor,
      anchor: anchor ?? page.anchor,
      continuation: page.body.continuation,
      entities: "attachment"
    });
    changes.push(...page.body.changes);
  }
  return {
    changes,
    snapshots,
    cursor: page.body.cursor,
    anchor: page.anchor,
    features: page.features
  };
}

function entityChanges(changes: SyncBody["changes"]) {
  return changes.filter(({ kind }) => kind === "entity-upsert" || kind === "entity-delete");
}

function descriptor(id: string, taskId: string, filename: string, contentType: string) {
  return {
    id,
    taskId,
    filename,
    contentType,
    sizeBytes: 10,
    createdAt: expect.any(String)
  };
}

describePostgres("the attachment entity kind", () => {
  beforeAll(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", authSecret);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);
    harness = await createPostgresTestHarness();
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
    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "");
    await harness.reset();
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    for (const userId of [ownerId, otherOwnerId]) {
      await createProfileRepository(harness.database).ensure({ userId, timezone: "UTC", now });
    }
  });

  /** Another owner's task and file, which the signed-in owner must never receive. */
  async function otherOwnerFile(id: string) {
    const task = await createTaskRepository(harness.database).create(otherOwnerId, {
      title: "Someone else's task",
      plannedDate: "2026-11-28",
      backlogWeekStart: null,
      sortKey: 512
    });
    await createTaskAttachmentRepository(harness.database).create(otherOwnerId, {
      id,
      taskId: task.id,
      filename: "private.pdf",
      contentType: "application/pdf",
      sizeBytes: 10,
      pathname: `task-attachments/${otherOwnerId}/${task.id}/${id}/private.pdf`
    });
  }

  async function taskWithFile() {
    const tasks = createTaskRepository(harness.database);
    const task = await tasks.create(ownerId, {
      title: "Task with files",
      plannedDate: "2026-11-28",
      backlogWeekStart: null,
      sortKey: 512
    });
    await createTaskAttachmentRepository(harness.database).create(ownerId, {
      id: firstId,
      taskId: task.id,
      filename: "brief.pdf",
      contentType: "application/pdf",
      sizeBytes: 10,
      pathname: `task-attachments/${ownerId}/${task.id}/${firstId}/brief.pdf`
    });
    return task;
  }

  it("serves nothing for the kind while the deployment leaves it off", async () => {
    await taskWithFile();
    const pulled = await pull(null, null, "attachment");
    expect(entityChanges(pulled.changes)).toEqual([]);
    expect(pulled.snapshots).toEqual([]);
    expect(pulled.features).not.toContain("entity:attachment");
  });

  it("serves a snapshot of descriptors, then their adds, removals, and deletion with the task", async () => {
    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "attachment");
    await otherOwnerFile(otherFirstId);
    const task = await taskWithFile();
    const tasks = createTaskRepository(harness.database);
    const attachments = createTaskAttachmentRepository(harness.database);

    const bootstrap = await pull(null, null, "attachment");
    expect(bootstrap.features).toContain("entity:attachment");
    expect(bootstrap.snapshots).toHaveLength(1);
    const [page] = bootstrap.snapshots;
    expect(syncEntitySnapshotPageSchema.parse(page)).toEqual({
      entityKind: "attachment",
      revision: expect.any(String),
      entities: [
        {
          entityId: firstId,
          revision: expect.any(String),
          entity: descriptor(firstId, task.id, "brief.pdf", "application/pdf")
        }
      ],
      next: null
    });
    expect(JSON.stringify(page)).not.toContain("task-attachments/");
    expect(JSON.stringify(bootstrap)).not.toContain(otherFirstId);

    await otherOwnerFile(otherSecondId);
    await attachments.create(ownerId, {
      id: secondId,
      taskId: task.id,
      filename: "photo.png",
      contentType: "image/png",
      sizeBytes: 10,
      pathname: `task-attachments/${ownerId}/${task.id}/${secondId}/photo.png`
    });
    await attachments.remove(ownerId, firstId);
    const changed = await pull(bootstrap.cursor, bootstrap.anchor);
    const changes = entityChanges(changed.changes).map((change) =>
      syncEntityChangeSchema.parse(change)
    );
    expect(changes).toEqual([
      {
        kind: "entity-upsert",
        revision: expect.any(String),
        entityKind: "attachment",
        entityId: secondId,
        entity: descriptor(secondId, task.id, "photo.png", "image/png")
      },
      {
        kind: "entity-delete",
        revision: expect.any(String),
        entityKind: "attachment",
        entityId: firstId
      }
    ]);
    expect(JSON.stringify(changed.changes)).not.toContain("task-attachments/");
    expect(JSON.stringify(changed)).not.toContain(otherSecondId);

    // Deleting the task forever deletes its remaining descriptors in the same revision.
    await attachments.create(ownerId, {
      id: thirdId,
      taskId: task.id,
      filename: "notes.txt",
      contentType: "text/plain",
      sizeBytes: 10,
      pathname: `task-attachments/${ownerId}/${task.id}/${thirdId}/notes.txt`
    });
    const beforeDelete = await pull(changed.cursor, changed.anchor);
    const current = await tasks.getById(ownerId, task.id);
    const trashed = await tasks.trash(ownerId, task.id, { expectedVersion: current!.version });
    await tasks.permanentlyDelete(ownerId, task.id, { expectedVersion: trashed.version });
    const deleted = await pull(beforeDelete.cursor, beforeDelete.anchor);
    const deletions = entityChanges(deleted.changes)
      .map((change) => syncEntityChangeSchema.parse(change))
      .filter(({ entityKind }) => entityKind === "attachment");
    expect(deletions).toEqual([
      expect.objectContaining({ kind: "entity-delete", entityId: secondId }),
      expect.objectContaining({ kind: "entity-delete", entityId: thirdId })
    ]);
    expect(new Set(deletions.map(({ revision }) => revision)).size).toBe(1);
  });
});
