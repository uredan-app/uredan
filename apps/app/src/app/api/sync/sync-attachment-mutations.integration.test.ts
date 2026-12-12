import { createHmac, randomUUID } from "node:crypto";

import {
  createProfileRepository,
  createTaskAttachmentRepository,
  createTaskRepository
} from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { BlobNotFoundError } from "@vercel/blob";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { PLANNER_SYNC_ENTITY_CLIENT_REVISION } from "@/lib/planner-sync-protocol";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST } from "./route";

const blob = vi.hoisted(() => ({ head: vi.fn(), del: vi.fn() }));
vi.mock("@vercel/blob", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/blob")>()),
  head: blob.head,
  del: blob.del
}));

/**
 * Track E's attachment kinds through `/api/sync` against a disposable PostgreSQL (ADR 0056,
 * "Upload queue"). `add-attachment` finalizes an uploaded file through `attachments.add`, which
 * checks the object in storage (stubbed here); `remove-attachment` removes one through
 * `attachments.remove`, and its file is deleted later by the cleanup queue, never inside the sync
 * transaction. Both wait behind `UREDAN_SYNC_MUTATION_KINDS`.
 */
const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;
const applicationOrigin = "https://app.uredan.test";
const authSecret = "sync-attachment-mutations-auth-secret-at-least-32";
const rateLimitSecret = "sync-attachment-mutations-rate-limit-at-least-32";
const ownerId = "10000000-0000-4000-8000-0000000000e5";
const otherOwnerId = "10000000-0000-4000-8000-0000000000e6";
const sessionId = "session-sync-attachment-mutations";
const clientId = "30000000-0000-4000-8000-0000000000e5";
const now = new Date("2026-12-12T10:00:00.000Z");
const scopeToken = createPlannerSyncScopeToken(ownerId, sessionId, rateLimitSecret);
const BOTH_KINDS = "add-attachment,remove-attachment";

type SyncTaskBody = { id: string; revision: string };
type SyncResult = {
  mutationId: string;
  status: string;
  reason?: string;
  fields?: string[];
  revision?: string;
  serverTask?: SyncTaskBody | null;
};
type SyncBody = {
  results: SyncResult[];
  changes: Array<{ kind: string; task?: SyncTaskBody }>;
  cursor: string;
};

let harness: PostgresTestHarness;
let sequence = 0;

function headers(): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: ownerId,
      email: "sync-attachment-mutations@example.test",
      name: null,
      sessionId,
      expiresAt: "2027-06-01T00:00:00.000Z"
    })
  ).toString("base64url");
  return new Headers({
    "content-type": "application/json",
    cookie: "uredan_timezone=UTC",
    origin: applicationOrigin,
    "x-uredan-sync-client": String(PLANNER_SYNC_ENTITY_CLIENT_REVISION),
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex")
  });
}

async function post(mutations: unknown[]): Promise<Response> {
  return POST(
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
}

async function sync(mutations: unknown[] = []) {
  const response = await post(mutations);
  expect(response.status).toBe(200);
  return {
    body: (await response.json()) as SyncBody,
    features: response.headers.get("x-uredan-sync-features") ?? ""
  };
}

/** The task as the server projects it now, from a fresh snapshot. */
async function pulledTask(taskId: string): Promise<SyncTaskBody> {
  const { body } = await sync();
  const task = body.changes.find((change) => change.task?.id === taskId)?.task;
  if (!task) throw new Error("The task is missing from the pull.");
  return task;
}

function base(taskId: string, baseRevision: string) {
  sequence += 1;
  return {
    schemaVersion: 1,
    mutationId: randomUUID(),
    clientId,
    clientSequence: String(sequence),
    taskId,
    baseRevision
  };
}

function uploadPath(
  taskId: string,
  attachmentId: string,
  filename = "receipt.png",
  owner = ownerId
) {
  return `task-attachments/${owner}/${taskId}/${attachmentId}/${filename.replace(".", "-x7Q2.")}`;
}

function attachmentAdd(
  taskId: string,
  baseRevision: string,
  file: {
    attachmentId?: string;
    filename?: string;
    contentType?: string;
    pathname?: string | null;
  } = {}
) {
  const attachmentId = file.attachmentId ?? randomUUID();
  const filename = file.filename ?? "receipt.png";
  return {
    ...base(taskId, baseRevision),
    kind: "add-attachment",
    attachmentId,
    filename,
    contentType: file.contentType ?? "image/png",
    sizeBytes: 2048,
    sha256: "0123456789abcdef".repeat(4),
    pathname:
      file.pathname === undefined ? uploadPath(taskId, attachmentId, filename) : file.pathname
  };
}

function attachmentRemove(taskId: string, baseRevision: string, attachmentId: string) {
  return { ...base(taskId, baseRevision), kind: "remove-attachment", attachmentId };
}

/** Storage answers for the object the mutation uploaded, as `head` does. */
function storageHas(mutation: { pathname: string | null; contentType: string }, size = 2048) {
  blob.head.mockResolvedValueOnce({
    pathname: mutation.pathname,
    size,
    contentType: mutation.contentType
  });
}

async function createTask(title: string, owner = ownerId) {
  return createTaskRepository(harness.database).create(owner, {
    title,
    plannedDate: "2026-12-12",
    backlogWeekStart: null,
    sortKey: 1024
  });
}

async function count(table: string, owner = ownerId): Promise<number> {
  const [row] = await harness.queryRows<{ count: number }>(
    `select count(*)::integer as count from ${table} where owner_id = $1`,
    [owner]
  );
  return row?.count ?? 0;
}

async function attachmentRow(id: string) {
  const [row] = await harness.queryRows<{
    task_id: string;
    filename: string;
    content_type: string;
    size_bytes: number;
    pathname: string;
  }>(
    `select task_id, filename, content_type, size_bytes, pathname
       from task_attachments where id = $1`,
    [id]
  );
  return row ?? null;
}

async function cleanupRows() {
  return harness.queryRows<{ pathname: string; ready: boolean }>(
    `select pathname, ready_at is not null as ready from task_attachment_cleanup order by pathname`
  );
}

describePostgres("add-attachment and remove-attachment through /api/sync", () => {
  beforeAll(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", authSecret);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  beforeEach(async () => {
    vi.stubEnv("UREDAN_SYNC_ENTITY_KINDS", "");
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "");
    blob.head.mockReset();
    blob.del.mockReset();
    await harness.reset();
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    for (const userId of [ownerId, otherOwnerId]) {
      await createProfileRepository(harness.database).ensure({ userId, timezone: "UTC", now });
    }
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

  it("defers both kinds, without a receipt, until a deployment lists them", async () => {
    const task = await createTask("Expenses");
    const before = await pulledTask(task.id);
    const mutations = [
      attachmentAdd(task.id, before.revision),
      attachmentRemove(task.id, before.revision, randomUUID())
    ];

    const off = await sync(mutations);
    expect(off.features).not.toContain("mutation:add-attachment");
    expect(off.features).not.toContain("mutation:remove-attachment");
    expect(off.body.results).toEqual(
      mutations.map(({ mutationId }) => ({ mutationId, status: "deferred", reason: "gate-closed" }))
    );
    expect(await count("sync_mutation_receipts")).toBe(0);
    expect(await count("task_attachments")).toBe(0);
    expect(blob.head).not.toHaveBeenCalled();

    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", "add-attachment");
    expect((await sync()).features).toContain("mutation:add-attachment");
    expect((await sync()).features).not.toContain("mutation:remove-attachment");
  });

  it("finalizes an uploaded image, which becomes the task's preview, and replays it", async () => {
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", BOTH_KINDS);
    const task = await createTask("Expenses");
    const before = await pulledTask(task.id);
    const add = attachmentAdd(task.id, before.revision);
    storageHas(add);

    const applied = await sync([add]);
    const after = await pulledTask(task.id);
    // The preview moved the task, so the device adopts the task's new revision.
    expect(BigInt(after.revision)).toBeGreaterThan(BigInt(before.revision));
    expect(applied.body.results).toEqual([
      { mutationId: add.mutationId, status: "applied", revision: after.revision }
    ]);
    expect(await attachmentRow(add.attachmentId)).toEqual({
      task_id: task.id,
      filename: "receipt.png",
      content_type: "image/png",
      size_bytes: 2048,
      pathname: add.pathname
    });
    expect(blob.head).toHaveBeenCalledTimes(1);
    expect(blob.head).toHaveBeenCalledWith(add.pathname, {
      abortSignal: expect.any(AbortSignal)
    });

    // A resend answers from its receipt, without asking storage again.
    const replayed = await sync([add]);
    expect(replayed.body.results).toEqual([{ ...applied.body.results[0], status: "duplicate" }]);
    expect(blob.head).toHaveBeenCalledTimes(1);
    expect(await count("task_attachments")).toBe(1);
  });

  it("keeps the task's revision for a file that is not an image", async () => {
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", BOTH_KINDS);
    const task = await createTask("Contract");
    const before = await pulledTask(task.id);
    const add = attachmentAdd(task.id, before.revision, {
      filename: "contract.pdf",
      contentType: "application/pdf"
    });
    storageHas(add);

    const { body } = await sync([add]);
    expect(body.results).toEqual([
      { mutationId: add.mutationId, status: "applied", revision: before.revision }
    ]);
    expect((await pulledTask(task.id)).revision).toBe(before.revision);
    expect(await attachmentRow(add.attachmentId)).toMatchObject({
      content_type: "application/pdf"
    });
  });

  it("refuses an upload that can never finalize, and keeps every file", async () => {
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", BOTH_KINDS);
    const task = await createTask("Expenses");
    const other = await createTask("Elsewhere");
    const { revision } = await pulledTask(task.id);

    const held = attachmentAdd(task.id, revision, { pathname: null });
    const wrongTask = attachmentAdd(task.id, revision);
    wrongTask.pathname = uploadPath(other.id, wrongTask.attachmentId);
    const resized = attachmentAdd(task.id, revision);
    storageHas(resized, 4096);
    const missing = attachmentAdd(task.id, revision);
    blob.head.mockRejectedValueOnce(new BlobNotFoundError());

    const { body } = await sync([held, wrongTask, resized, missing]);
    expect(body.results).toEqual(
      [held, wrongTask, resized, missing].map(({ mutationId }) => ({
        mutationId,
        status: "rejected",
        reason: "invalid"
      }))
    );
    // Neither the held record nor the path under another task reached storage.
    expect(blob.head).toHaveBeenCalledTimes(2);
    expect(await count("task_attachments")).toBe(0);
    expect(await count("sync_mutation_receipts")).toBe(4);
    // The device keeps its copy for Review; sync deletes no stored object either.
    expect(blob.del).not.toHaveBeenCalled();
    expect(await cleanupRows()).toEqual([]);
  });

  it("fails the request without a receipt when storage cannot answer, so a resend applies", async () => {
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", BOTH_KINDS);
    const task = await createTask("Expenses");
    const { revision } = await pulledTask(task.id);
    const add = attachmentAdd(task.id, revision, { contentType: "application/pdf" });
    blob.head.mockRejectedValueOnce(new Error("storage unavailable"));

    const failed = await post([add]);
    expect(failed.status).toBeGreaterThanOrEqual(500);
    expect(await count("sync_mutation_receipts")).toBe(0);
    expect(await count("task_attachments")).toBe(0);

    storageHas(add);
    const { body } = await sync([add]);
    expect(body.results).toEqual([{ mutationId: add.mutationId, status: "applied", revision }]);
    expect(await count("task_attachments")).toBe(1);
  });

  it("settles a file past a task's limit as a changed-field conflict on attachments", async () => {
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", BOTH_KINDS);
    const task = await createTask("Full");
    const attachments = createTaskAttachmentRepository(harness.database);
    for (let index = 0; index < 20; index += 1) {
      const id = randomUUID();
      await attachments.create(ownerId, {
        id,
        taskId: task.id,
        filename: `file-${index}.pdf`,
        contentType: "application/pdf",
        sizeBytes: 10,
        pathname: uploadPath(task.id, id, `file-${index}.pdf`)
      });
    }
    const { revision } = await pulledTask(task.id);
    const add = attachmentAdd(task.id, revision, { contentType: "application/pdf" });
    storageHas(add);

    const { body } = await sync([add]);
    expect(body.results).toEqual([
      {
        mutationId: add.mutationId,
        status: "conflict",
        reason: "changed-field",
        fields: ["attachments"],
        serverTask: expect.objectContaining({ id: task.id, revision })
      }
    ]);
    expect(await count("task_attachments")).toBe(20);
    expect(blob.del).not.toHaveBeenCalled();
  });

  it("removes through the cleanup queue, and a second removal is already done", async () => {
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", BOTH_KINDS);
    const task = await createTask("Expenses");
    const other = await createTask("Elsewhere");
    const before = await pulledTask(task.id);
    const add = attachmentAdd(task.id, before.revision);
    const elsewhere = attachmentAdd(other.id, (await pulledTask(other.id)).revision);
    storageHas(add);
    storageHas(elsewhere);
    await sync([add, elsewhere]);
    const withPreview = await pulledTask(task.id);

    const remove = attachmentRemove(task.id, withPreview.revision, add.attachmentId);
    const removed = await sync([remove]);
    const after = await pulledTask(task.id);
    // Removing the preview moves the task again.
    expect(BigInt(after.revision)).toBeGreaterThan(BigInt(withPreview.revision));
    expect(removed.body.results).toEqual([
      { mutationId: remove.mutationId, status: "applied", revision: after.revision }
    ]);
    expect(await attachmentRow(add.attachmentId)).toBeNull();
    // The file waits for the cleanup job, which deletes it only after this commit.
    expect(blob.del).not.toHaveBeenCalled();
    expect(await cleanupRows()).toEqual([{ pathname: add.pathname, ready: true }]);

    const again = attachmentRemove(task.id, after.revision, add.attachmentId);
    const misdirected = attachmentRemove(task.id, after.revision, elsewhere.attachmentId);
    const { body } = await sync([again, misdirected]);
    expect(body.results).toEqual([
      { mutationId: again.mutationId, status: "applied", revision: after.revision },
      // A removal holds only its own task, so it may not remove another task's file.
      { mutationId: misdirected.mutationId, status: "rejected", reason: "invalid" }
    ]);
    expect(await attachmentRow(elsewhere.attachmentId)).not.toBeNull();
    expect(await cleanupRows()).toHaveLength(1);
  });

  it("never reaches another owner's attachment", async () => {
    vi.stubEnv("UREDAN_SYNC_MUTATION_KINDS", BOTH_KINDS);
    const theirs = await createTask("Theirs", otherOwnerId);
    const theirFileId = randomUUID();
    await createTaskAttachmentRepository(harness.database).create(otherOwnerId, {
      id: theirFileId,
      taskId: theirs.id,
      filename: "theirs.pdf",
      contentType: "application/pdf",
      sizeBytes: 10,
      pathname: uploadPath(theirs.id, theirFileId, "theirs.pdf", otherOwnerId)
    });
    const task = await createTask("Mine");
    const { revision } = await pulledTask(task.id);

    const remove = attachmentRemove(task.id, revision, theirFileId);
    const claim = attachmentAdd(task.id, revision, {
      pathname: uploadPath(task.id, randomUUID(), "theirs.pdf", otherOwnerId),
      contentType: "application/pdf"
    });
    const { body } = await sync([remove, claim]);
    // To this owner the file does not exist, so the removal is already done.
    expect(body.results).toEqual([
      { mutationId: remove.mutationId, status: "applied", revision },
      { mutationId: claim.mutationId, status: "rejected", reason: "invalid" }
    ]);
    expect(await attachmentRow(theirFileId)).not.toBeNull();
    expect(await count("task_attachments", otherOwnerId)).toBe(1);
    expect(await cleanupRows()).toEqual([]);
    expect(blob.head).not.toHaveBeenCalled();
  });
});
