import { createHmac } from "node:crypto";

import {
  createProfileRepository,
  createTaskAttachmentRepository,
  createTaskRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

/**
 * A task's attachment preview against a disposable PostgreSQL: when an image is added to a
 * task or removed from it, a second device pulling `/api/sync` receives the task again with
 * the new preview and a newer version. It covers revision-2 clients, which receive only task
 * changes, and revision-3 clients.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-attachment-preview-auth-secret-at-least-32";
const rateLimitSecret = "sync-attachment-preview-rate-limit-secret-32";
const ownerId = "10000000-0000-4000-8000-0000000000e1";
const sessionId = "session-sync-attachment-preview";
const attachmentId = "20000000-0000-4000-8000-0000000000a1";
const now = new Date("2026-11-28T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);

type PulledTask = {
  id: string;
  version: number;
  attachmentPreview: { id: string } | null;
};
type SyncBody = {
  changes: Array<{ task?: PulledTask }>;
  cursor: string;
  continuation: unknown;
};

let harness: PostgresTestHarness;

function headers(clientRevision: number, anchor: string | null): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-attachment-preview@example.test",
      name: null,
      sessionId,
      expiresAt: "2027-06-01T00:00:00.000Z"
    })
  ).toString("base64url");
  const result = new Headers({
    "content-type": "application/json",
    cookie: "uredan_timezone=UTC",
    origin: applicationOrigin,
    "x-uredan-sync-client": String(clientRevision),
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
  if (anchor) result.set("x-uredan-sync-cursor-anchor", anchor);
  return result;
}

async function sync(
  clientRevision: number,
  cursor: string | null,
  anchor: string | null,
  continuation: unknown
): Promise<{ body: SyncBody; anchor: string | null }> {
  const response = await POST(
    new Request(`${applicationOrigin}/api/sync`, {
      method: "POST",
      headers: headers(clientRevision, anchor),
      body: JSON.stringify({ schemaVersion: 1, scopeToken, cursor, continuation, mutations: [] })
    })
  );
  expect(response.status).toBe(200);
  return {
    body: (await response.json()) as SyncBody,
    anchor: response.headers.get("x-uredan-sync-cursor-anchor")
  };
}

/** Pulls every page from `cursor`, as a device without queued changes does. */
async function pull(clientRevision: number, cursor: string | null, anchor: string | null) {
  let page = await sync(clientRevision, cursor, anchor, null);
  const changes = [...page.body.changes];
  while (page.body.continuation) {
    page = await sync(clientRevision, cursor, anchor ?? page.anchor, page.body.continuation);
    changes.push(...page.body.changes);
  }
  return { changes, cursor: page.body.cursor, anchor: page.anchor };
}

function pulledTask(changes: SyncBody["changes"], taskId: string): PulledTask | undefined {
  return changes.find((change) => change.task?.id === taskId)?.task;
}

describePostgres("a second device pulls a task's attachment preview", () => {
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
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensure({
      userId: ownerId,
      timezone: "UTC",
      now
    });
  });

  for (const clientRevision of [2, 3]) {
    it(`sends a revision-${clientRevision} client the preview an image adds and removes`, async () => {
      const tasks = createTaskRepository(harness.database);
      const attachments = createTaskAttachmentRepository(harness.database);
      const task = await tasks.create(ownerId, {
        title: "Task with a photo",
        plannedDate: "2026-11-28",
        backlogWeekStart: null,
        sortKey: 512
      });
      const bootstrap = await pull(clientRevision, null, null);
      const bootstrapTask = pulledTask(bootstrap.changes, task.id);
      expect(bootstrapTask?.attachmentPreview).toBeNull();

      await attachments.create(ownerId, {
        id: attachmentId,
        taskId: task.id,
        filename: "photo.png",
        contentType: "image/png",
        sizeBytes: 10,
        pathname: `task-attachments/${ownerId}/${task.id}/${attachmentId}/photo.png`
      });
      const added = await pull(clientRevision, bootstrap.cursor, bootstrap.anchor);
      const addedTask = pulledTask(added.changes, task.id);
      expect(addedTask?.attachmentPreview?.id).toBe(attachmentId);
      expect(addedTask!.version).toBeGreaterThan(bootstrapTask!.version);

      await attachments.remove(ownerId, attachmentId);
      const removed = await pull(clientRevision, added.cursor, added.anchor);
      const removedTask = pulledTask(removed.changes, task.id);
      expect(removedTask?.attachmentPreview).toBeNull();
      expect(removedTask!.version).toBeGreaterThan(addedTask!.version);
    });
  }
});
