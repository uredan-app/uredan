import type { PutBlobResult } from "@vercel/blob";
import { afterEach } from "vitest";

import {
  ATTACHMENT_TOKEN_URL,
  createAttachmentTransfer
} from "./planner-replica/attachment-transfer";
import type { PlannerReplicaAttachmentTransferContext } from "./planner-replica/replica";
import {
  ReplicaDatabase,
  transactionTables,
  type PlannerReplicaConflict,
  type ReplicaAttachmentBlobRecord,
  type ReplicaOutboxRecord
} from "./planner-replica/storage";
import { PLANNER_SYNC_SCHEMA_VERSION } from "./planner-sync-protocol";
import {
  describe,
  expect,
  IDBKeyRange,
  indexedDB,
  it,
  ownerId,
  task,
  vi
} from "./planner-replica-test-support";

/**
 * ADR 0056, "Transfer" and "Retry": the transfer the sync engine runs in the leader. The engine's
 * own bounds (deadline, leadership, close, purge, the session fence) are covered in
 * planner-replica-attachment-transfer.test.ts; this file drives one transfer against a real
 * replica database with the token route and Blob storage faked.
 */

const acknowledgedTask = "10000000-0000-4000-8000-000000000001";
const unacknowledgedTask = "10000000-0000-4000-8000-000000000002";
/** Trashed or deleted and synced away, here or on another device: no local row is left. */
const removedTask = "10000000-0000-4000-8000-000000000003";
const otherOwner = "owner-two";

const databases: ReplicaDatabase[] = [];
afterEach(async () => {
  for (const database of databases.splice(0)) {
    database.close();
    await indexedDB.deleteDatabase(database.name);
  }
});

async function openDatabase() {
  const database = new ReplicaDatabase(
    `replica-upload-${crypto.randomUUID()}`,
    indexedDB,
    IDBKeyRange
  );
  databases.push(database);
  await database.open();
  await database.tasks.bulkPut([
    {
      ownerId,
      id: acknowledgedTask,
      serverTask: task({ id: acknowledgedTask }),
      task: task({ id: acknowledgedTask })
    },
    // Created offline: the server has not acknowledged it, so the token route would refuse.
    { ownerId, id: unacknowledgedTask, serverTask: null, task: task({ id: unacknowledgedTask }) },
    {
      ownerId: otherOwner,
      id: acknowledgedTask,
      serverTask: task({ id: acknowledgedTask }),
      task: task({ id: acknowledgedTask })
    }
  ]);
  return database;
}

/** A context shaped like the engine's: every read and write refuses once the signal aborts. */
function contextFor(
  database: ReplicaDatabase,
  signal: AbortSignal = new AbortController().signal
): PlannerReplicaAttachmentTransferContext {
  const run = <T>(
    mode: "r" | "rw",
    stores: readonly string[],
    scope: (tables: ReturnType<typeof transactionTables>) => Promise<T>
  ): Promise<T> => {
    if (signal.aborted) return Promise.reject(signal.reason);
    return database.transaction(mode, [...new Set(["meta", ...stores])], async (transaction) => {
      if (signal.aborted) throw signal.reason;
      return scope(transactionTables(transaction));
    });
  };
  return {
    ownerId,
    signal,
    read: (stores, scope) => run("r", stores, scope),
    write: (stores, scope) => run("rw", stores, scope)
  };
}

let sequence = 0;
function file(overrides: Partial<ReplicaAttachmentBlobRecord> = {}): ReplicaAttachmentBlobRecord {
  sequence += 1;
  const attachmentId = `20000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`;
  return {
    ownerId,
    attachmentId,
    taskId: acknowledgedTask,
    blob: new Blob(["waiting bytes"], { type: "application/pdf" }),
    filename: "brief.pdf",
    contentType: "application/pdf",
    sizeBytes: 13,
    sha256: "0".repeat(64),
    state: "stored",
    createdAt: `2026-12-12T10:00:${String(sequence % 60).padStart(2, "0")}.000Z`,
    ...overrides
  };
}

/**
 * The queued `add-attachment` that waits for a file, as `appendAttachmentAdd` leaves it. Its
 * mutation ID follows the attachment's, so writing a file again keeps one record.
 */
function queuedAdd(row: ReplicaAttachmentBlobRecord): ReplicaOutboxRecord {
  const mutationId = `3${row.attachmentId.slice(1)}`;
  return {
    ownerId: row.ownerId,
    mutationId,
    taskId: row.taskId,
    sequenceKey: mutationId,
    createdAt: row.createdAt,
    attempts: 0,
    mutation: {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      kind: "add-attachment",
      mutationId,
      clientId: "40000000-0000-4000-8000-000000000001",
      clientSequence: "1",
      taskId: row.taskId,
      baseRevision: "1",
      attachmentId: row.attachmentId,
      filename: row.filename,
      contentType: row.contentType,
      sizeBytes: row.sizeBytes,
      sha256: row.sha256,
      pathname: null
    }
  };
}

/** Writes files with the queued adds that wait for them. */
async function seedFiles(database: ReplicaDatabase, ...rows: ReplicaAttachmentBlobRecord[]) {
  await database.attachmentBlobs.bulkPut(rows);
  await database.outbox.bulkPut(rows.map(queuedAdd));
}

/** The `pathname` a file's queued add carries: null until the upload releases it. */
async function releasedPathname(database: ReplicaDatabase, row: ReplicaAttachmentBlobRecord) {
  const record = await database.outbox.get([row.ownerId, queuedAdd(row).mutationId]);
  return record?.mutation.kind === "add-attachment" ? record.mutation.pathname : undefined;
}

function expectedPathname(row: ReplicaAttachmentBlobRecord) {
  return `task-attachments/${row.ownerId}/${row.taskId}/${row.attachmentId}/${row.filename}`;
}

type TokenRequest = {
  type: string;
  payload: { pathname: string; multipart: boolean; clientPayload: string };
};

function tokenRequestOf(init?: RequestInit): TokenRequest {
  return JSON.parse(String(init?.body)) as TokenRequest;
}

/** A token route that answers each request with `answer`, or a token for the attachment. */
function tokenRoute(answer?: (request: TokenRequest) => Response | Promise<Response>) {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = tokenRequestOf(init);
    if (answer) return answer(request);
    const { attachmentId } = JSON.parse(request.payload.clientPayload) as {
      attachmentId: string;
    };
    return Response.json({
      type: "blob.generate-client-token",
      clientToken: `token-${attachmentId}`
    });
  });
}

/** Blob storage that accepts every upload and adds a suffix, as `addRandomSuffix` does. */
function blobStorage() {
  return vi.fn(
    async (pathname: string, _body?: unknown, _options?: unknown) =>
      ({ pathname: `${pathname}-x1` }) as PutBlobResult
  );
}

function refusal(status: number, code: string) {
  return Response.json({ error: "Refused.", code }, { status });
}

/** A promise that rejects with the signal's reason once it aborts, as `fetch` does. */
function untilAborted(signal: AbortSignal | undefined | null): Promise<never> {
  return new Promise((_, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

describe("attachment upload transfer", () => {
  it("uploads stored files of acknowledged tasks, two at a time, and records where each went", async () => {
    const database = await openDatabase();
    const ready = [file(), file(), file()];
    const skipped = [
      file({ state: "staged" }),
      file({ state: "uploaded", pathname: "task-attachments/already/there" }),
      file({ taskId: unacknowledgedTask }),
      file({ needsAttention: { reason: "not-found", at: "2026-12-12T09:00:00.000Z" } }),
      file({ ownerId: otherOwner })
    ];
    await seedFiles(database, ...[...ready, ...skipped]);
    const fetcher = tokenRoute();
    let inFlight = 0;
    let mostInFlight = 0;
    const put = vi.fn(async (pathname: string) => {
      inFlight += 1;
      mostInFlight = Math.max(mostInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return { pathname: `${pathname}-x1` } as PutBlobResult;
    });
    const context = contextFor(database);

    await createAttachmentTransfer({ fetch: fetcher as typeof fetch, put })(context);

    expect(mostInFlight).toBe(2);
    expect(put).toHaveBeenCalledTimes(3);
    for (const row of ready) {
      const call = fetcher.mock.calls.find(
        ([, init]) => tokenRequestOf(init).payload.pathname === expectedPathname(row)
      );
      expect(call?.[0]).toBe(ATTACHMENT_TOKEN_URL);
      expect(tokenRequestOf(call?.[1])).toEqual({
        type: "blob.generate-client-token",
        payload: {
          pathname: expectedPathname(row),
          multipart: false,
          clientPayload: JSON.stringify({
            taskId: row.taskId,
            attachmentId: row.attachmentId,
            filename: "brief.pdf",
            contentType: "application/pdf",
            sizeBytes: 13
          })
        }
      });
      expect(call?.[1]?.signal).toBe(context.signal);
      expect(put).toHaveBeenCalledWith(expectedPathname(row), row.blob, {
        access: "private",
        token: `token-${row.attachmentId}`,
        contentType: "application/pdf",
        multipart: false,
        abortSignal: context.signal
      });
      await expect(
        database.attachmentBlobs.get([ownerId, row.attachmentId])
      ).resolves.toMatchObject({ state: "uploaded", pathname: `${expectedPathname(row)}-x1` });
      // The upload's own transaction releases the add that waited for it.
      await expect(releasedPathname(database, row)).resolves.toBe(`${expectedPathname(row)}-x1`);
    }
    for (const row of skipped) {
      await expect(database.attachmentBlobs.get([row.ownerId, row.attachmentId])).resolves.toEqual(
        row
      );
    }
    // A file that already uploaded has its add released without another upload; a refused one's
    // add is in Review; the others wait.
    const [staged, uploaded, unacknowledged, refused, otherOwners] = skipped;
    await expect(releasedPathname(database, uploaded!)).resolves.toBe(
      "task-attachments/already/there"
    );
    for (const row of [staged!, unacknowledged!, otherOwners!]) {
      await expect(releasedPathname(database, row)).resolves.toBeNull();
    }
    await expect(releasedPathname(database, refused!)).resolves.toBeUndefined();
    await expect(
      database.conflicts.get([ownerId, queuedAdd(refused!).mutationId])
    ).resolves.toMatchObject({ status: "rejected", reason: "not-found" });
  });

  it("uploads only files whose add is queued, and sweeps a file nothing refers to", async () => {
    const database = await openDatabase();
    const queued = file();
    // Set aside or refused: its add waits in Review, which keeps the file without uploading it.
    const inReview = file();
    const orphan = file();
    await seedFiles(database, queued);
    await database.attachmentBlobs.bulkPut([inReview, orphan]);
    const { mutationId, mutation } = queuedAdd(inReview);
    const conflict: PlannerReplicaConflict = {
      ownerId,
      mutationId,
      taskId: inReview.taskId,
      mutation,
      status: "paused",
      reason: "set-aside",
      queuedRecord: queuedAdd(inReview),
      fields: [],
      taskTitle: "Task",
      localTask: null,
      serverTask: null,
      createdAt: inReview.createdAt
    };
    await database.conflicts.put(conflict);
    const put = blobStorage();

    await createAttachmentTransfer({ fetch: tokenRoute() as typeof fetch, put })(
      contextFor(database)
    );

    expect(put.mock.calls.map(([pathname]) => pathname)).toEqual([expectedPathname(queued)]);
    await expect(database.attachmentBlobs.get([ownerId, inReview.attachmentId])).resolves.toEqual(
      inReview
    );
    await expect(
      database.attachmentBlobs.get([ownerId, orphan.attachmentId])
    ).resolves.toBeUndefined();
  });

  it("uploads a large file in parts, as the online upload does", async () => {
    const database = await openDatabase();
    const large = file({ sizeBytes: 5 * 1024 * 1024 });
    await seedFiles(database, large);
    const fetcher = tokenRoute();
    const put = blobStorage();

    await createAttachmentTransfer({ fetch: fetcher as typeof fetch, put })(contextFor(database));

    expect(tokenRequestOf(fetcher.mock.calls[0]?.[1]).payload.multipart).toBe(true);
    expect(put.mock.calls[0]?.[2]).toMatchObject({ multipart: true });
  });

  it("records nothing when the run is cancelled during the token request", async () => {
    const database = await openDatabase();
    const row = file();
    await seedFiles(database, row);
    const controller = new AbortController();
    const put = blobStorage();
    let cancelled = false;
    const fetcher = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      if (cancelled) return Promise.resolve(Response.json({ clientToken: "token" }));
      cancelled = true;
      queueMicrotask(() => controller.abort(new Error("Run cancelled.")));
      return untilAborted(init?.signal);
    });
    const transfer = createAttachmentTransfer({ fetch: fetcher as typeof fetch, put });

    await expect(transfer(contextFor(database, controller.signal))).rejects.toThrow(
      "Run cancelled."
    );

    expect(put).not.toHaveBeenCalled();
    await expect(database.attachmentBlobs.get([ownerId, row.attachmentId])).resolves.toEqual(row);
    // A cancellation is not a failure: it starts no backoff, so the next run uploads at once and
    // reports nothing.
    await expect(transfer(contextFor(database))).resolves.toBeUndefined();
    await expect(database.attachmentBlobs.get([ownerId, row.attachmentId])).resolves.toMatchObject({
      state: "uploaded"
    });
  });

  it("records nothing when the run is cancelled during the upload", async () => {
    const database = await openDatabase();
    const row = file();
    await seedFiles(database, row);
    const controller = new AbortController();
    const put = vi.fn(
      (_pathname: string, _body: unknown, options: { abortSignal?: AbortSignal }) => {
        queueMicrotask(() => controller.abort(new Error("Run cancelled.")));
        return untilAborted(options.abortSignal);
      }
    );
    const transfer = createAttachmentTransfer({
      fetch: tokenRoute() as typeof fetch,
      put: put as never
    });

    await expect(transfer(contextFor(database, controller.signal))).rejects.toThrow(
      "Run cancelled."
    );

    await expect(database.attachmentBlobs.get([ownerId, row.attachmentId])).resolves.toEqual(row);
    put.mockImplementation(blobStorage() as never);
    await expect(transfer(contextFor(database))).resolves.toBeUndefined();
    await expect(database.attachmentBlobs.get([ownerId, row.attachmentId])).resolves.toMatchObject({
      state: "uploaded"
    });
  });

  it("does not start when the run is already cancelled", async () => {
    const database = await openDatabase();
    await seedFiles(database, file());
    const controller = new AbortController();
    controller.abort(new Error("Run cancelled."));
    const fetcher = tokenRoute();

    await expect(
      createAttachmentTransfer({ fetch: fetcher as typeof fetch, put: blobStorage() })(
        contextFor(database, controller.signal)
      )
    ).rejects.toThrow("Run cancelled.");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("retries a transient failure after its backoff and reports it until the upload succeeds", async () => {
    const database = await openDatabase();
    const row = file();
    await seedFiles(database, row);
    let clock = 0;
    let unavailable = true;
    const fetcher = tokenRoute(() =>
      unavailable
        ? new Response(null, { status: 503, headers: { "Retry-After": "30" } })
        : Response.json({ clientToken: "token" })
    );
    const put = blobStorage();
    const transfer = createAttachmentTransfer({
      fetch: fetcher as typeof fetch,
      put,
      monotonicNow: () => clock,
      random: () => 0
    });

    await expect(transfer(contextFor(database))).rejects.toThrow(
      "A file could not upload yet. It retries automatically."
    );
    await expect(database.attachmentBlobs.get([ownerId, row.attachmentId])).resolves.toEqual(row);

    // Retry-After asks for 30 seconds: a run before then does not ask again, and still reports.
    clock = 29_000;
    await expect(transfer(contextFor(database))).rejects.toThrow("could not upload yet");
    expect(fetcher).toHaveBeenCalledTimes(1);

    clock = 30_000;
    unavailable = false;
    await expect(transfer(contextFor(database))).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
    await expect(database.attachmentBlobs.get([ownerId, row.attachmentId])).resolves.toMatchObject({
      state: "uploaded"
    });
  });

  it("backs off exponentially after network failures and counts every waiting file", async () => {
    const database = await openDatabase();
    await seedFiles(database, ...[file(), file()]);
    let clock = 0;
    const fetcher = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const transfer = createAttachmentTransfer({
      fetch: fetcher as typeof fetch,
      put: blobStorage(),
      monotonicNow: () => clock,
      random: () => 1
    });

    await expect(transfer(contextFor(database))).rejects.toThrow(
      "2 files could not upload yet. They retry automatically."
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    // First failure: up to 1 s. Second: up to 2 s.
    clock = 1_000;
    await expect(transfer(contextFor(database))).rejects.toThrow("2 files");
    expect(fetcher).toHaveBeenCalledTimes(4);
    clock = 2_999;
    await expect(transfer(contextFor(database))).rejects.toThrow("2 files");
    expect(fetcher).toHaveBeenCalledTimes(4);
    clock = 3_000;
    await expect(transfer(contextFor(database))).rejects.toThrow("2 files");
    expect(fetcher).toHaveBeenCalledTimes(6);
  });

  it("treats a failed upload to Blob storage as transient", async () => {
    const database = await openDatabase();
    const row = file();
    await seedFiles(database, row);
    const put = vi.fn(async () => {
      throw new Error("Vercel Blob: service unavailable");
    });

    await expect(
      createAttachmentTransfer({ fetch: tokenRoute() as typeof fetch, put })(contextFor(database))
    ).rejects.toThrow("A file could not upload yet.");
    await expect(database.attachmentBlobs.get([ownerId, row.attachmentId])).resolves.toEqual(row);
  });

  it("stops reporting a waiting retry once its file is removed", async () => {
    const database = await openDatabase();
    const row = file();
    await seedFiles(database, row);
    const transfer = createAttachmentTransfer({
      fetch: tokenRoute(() => new Response(null, { status: 502 })) as typeof fetch,
      put: blobStorage(),
      monotonicNow: () => 0
    });
    await expect(transfer(contextFor(database))).rejects.toThrow("could not upload yet");

    await database.attachmentBlobs.delete([ownerId, row.attachmentId]);

    await expect(transfer(contextFor(database))).resolves.toBeUndefined();
  });

  it("marks a refused upload for review and never tries it again", async () => {
    const database = await openDatabase();
    const missing = file();
    const readOnly = file();
    const forbidden = file();
    const unsupported = file();
    const conflicting = file();
    await seedFiles(database, ...[missing, readOnly, forbidden, unsupported, conflicting]);
    const answers = new Map<string, Response>([
      [missing.attachmentId, refusal(404, "task_not_found")],
      [readOnly.attachmentId, refusal(403, "read_only")],
      [forbidden.attachmentId, refusal(403, "unsafe_request")],
      [unsupported.attachmentId, refusal(400, "upload_refused")],
      [conflicting.attachmentId, refusal(409, "demo_unavailable")]
    ]);
    const fetcher = tokenRoute((request) => {
      const { attachmentId } = JSON.parse(request.payload.clientPayload) as {
        attachmentId: string;
      };
      return answers.get(attachmentId)!;
    });
    const put = blobStorage();
    const at = new Date("2026-12-12T11:00:00.000Z");
    const transfer = createAttachmentTransfer({
      fetch: fetcher as typeof fetch,
      put,
      now: () => at
    });

    // A refusal is reviewable state, not a transfer failure.
    await expect(transfer(contextFor(database))).resolves.toBeUndefined();

    expect(put).not.toHaveBeenCalled();
    const reasons = new Map([
      [missing.attachmentId, "not-found"],
      [readOnly.attachmentId, "read-only"],
      [forbidden.attachmentId, "refused"],
      [unsupported.attachmentId, "refused"],
      [conflicting.attachmentId, "refused"]
    ]);
    for (const [attachmentId, reason] of reasons) {
      await expect(database.attachmentBlobs.get([ownerId, attachmentId])).resolves.toMatchObject({
        state: "stored",
        needsAttention: { reason, at: at.toISOString() }
      });
    }
    // Each add moved to Review in the same transaction, as sync files a refusal.
    await expect(database.outbox.count()).resolves.toBe(0);
    const reviewed = new Map(
      (await database.conflicts.toArray()).map((conflict) => [
        conflict.mutation.kind === "add-attachment" ? conflict.mutation.attachmentId : "",
        conflict
      ])
    );
    const reviewReasons = new Map([
      [missing.attachmentId, "not-found"],
      [readOnly.attachmentId, "read-only"],
      [forbidden.attachmentId, "invalid"],
      [unsupported.attachmentId, "invalid"],
      [conflicting.attachmentId, "invalid"]
    ]);
    for (const [attachmentId, reason] of reviewReasons) {
      const row = [missing, readOnly, forbidden, unsupported, conflicting].find(
        (candidate) => candidate.attachmentId === attachmentId
      )!;
      expect(reviewed.get(attachmentId)).toEqual({
        ownerId,
        mutationId: queuedAdd(row).mutationId,
        taskId: acknowledgedTask,
        mutation: queuedAdd(row).mutation,
        status: "rejected",
        reason,
        fields: ["attachments"],
        taskTitle: task({ id: acknowledgedTask }).title,
        localTask: task({ id: acknowledgedTask }),
        serverTask: task({ id: acknowledgedTask }),
        createdAt: at.toISOString()
      } satisfies PlannerReplicaConflict);
    }
    await transfer(contextFor(database));
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it("moves the add of a file an earlier run refused to Review, keeping the file", async () => {
    const database = await openDatabase();
    // An earlier build marked the file and left its add queued.
    const refused = file({
      needsAttention: { reason: "read-only", at: "2026-12-12T09:00:00.000Z" }
    });
    await seedFiles(database, refused);
    const fetcher = tokenRoute();
    const at = new Date("2026-12-12T11:00:00.000Z");

    await createAttachmentTransfer({
      fetch: fetcher as typeof fetch,
      put: blobStorage(),
      now: () => at
    })(contextFor(database));

    expect(fetcher).not.toHaveBeenCalled();
    await expect(database.outbox.count()).resolves.toBe(0);
    await expect(database.conflicts.toArray()).resolves.toMatchObject([
      {
        mutationId: queuedAdd(refused).mutationId,
        status: "rejected",
        reason: "read-only",
        createdAt: at.toISOString()
      }
    ]);
    await expect(database.attachmentBlobs.get([ownerId, refused.attachmentId])).resolves.toEqual(
      refused
    );
  });

  it("retries a sign-in the session can renew and the statuses that ask for a retry", async () => {
    const database = await openDatabase();
    const rows = [file(), file(), file(), file()];
    await seedFiles(database, ...rows);
    const statuses = [401, 408, 425, 429];
    const fetcher = tokenRoute((request) => {
      const { attachmentId } = JSON.parse(request.payload.clientPayload) as {
        attachmentId: string;
      };
      const index = rows.findIndex((row) => row.attachmentId === attachmentId);
      return refusal(statuses[index]!, "retry");
    });

    await expect(
      createAttachmentTransfer({ fetch: fetcher as typeof fetch, put: blobStorage() })(
        contextFor(database)
      )
    ).rejects.toThrow("4 files could not upload yet.");
    for (const row of rows) {
      await expect(database.attachmentBlobs.get([ownerId, row.attachmentId])).resolves.toEqual(row);
    }
  });

  it("never brings back a file removed while it uploads", async () => {
    const database = await openDatabase();
    const row = file();
    await seedFiles(database, row);
    let finish!: () => void;
    const put = vi.fn(async (pathname: string) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return { pathname: `${pathname}-x1` } as PutBlobResult;
    });
    const running = createAttachmentTransfer({ fetch: tokenRoute() as typeof fetch, put })(
      contextFor(database)
    );
    await vi.waitFor(() => expect(put).toHaveBeenCalled());

    await database.attachmentBlobs.delete([ownerId, row.attachmentId]);
    finish();

    await expect(running).resolves.toBeUndefined();
    await expect(
      database.attachmentBlobs.get([ownerId, row.attachmentId])
    ).resolves.toBeUndefined();
  });

  it("never overwrites a file another writer finished while it uploads", async () => {
    const database = await openDatabase();
    const row = file();
    await seedFiles(database, row);
    let finish!: () => void;
    const put = vi.fn(async (pathname: string) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return { pathname: `${pathname}-x1` } as PutBlobResult;
    });
    const running = createAttachmentTransfer({ fetch: tokenRoute() as typeof fetch, put })(
      contextFor(database)
    );
    await vi.waitFor(() => expect(put).toHaveBeenCalled());

    const finished = { ...row, state: "uploaded" as const, pathname: "task-attachments/earlier" };
    await seedFiles(database, finished);
    finish();

    await expect(running).resolves.toBeUndefined();
    await expect(database.attachmentBlobs.get([ownerId, row.attachmentId])).resolves.toEqual(
      finished
    );
  });

  it("never marks a file refused once another writer finished it", async () => {
    const database = await openDatabase();
    const row = file();
    await seedFiles(database, row);
    const finished = { ...row, state: "uploaded" as const, pathname: "task-attachments/earlier" };
    const fetcher = tokenRoute(async () => {
      await seedFiles(database, finished);
      return refusal(404, "task_not_found");
    });

    await createAttachmentTransfer({ fetch: fetcher as typeof fetch, put: blobStorage() })(
      contextFor(database)
    );

    await expect(database.attachmentBlobs.get([ownerId, row.attachmentId])).resolves.toEqual(
      finished
    );
  });

  it("sends a file whose task row is gone, so the route's 404 marks it for review", async () => {
    const database = await openDatabase();
    const row = file({ taskId: removedTask });
    await seedFiles(database, row);
    const fetcher = tokenRoute(() => refusal(404, "task_not_found"));

    // Marked, not waiting: the run reports nothing.
    await expect(
      createAttachmentTransfer({ fetch: fetcher as typeof fetch, put: blobStorage() })(
        contextFor(database)
      )
    ).resolves.toBeUndefined();

    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(database.attachmentBlobs.get([ownerId, row.attachmentId])).resolves.toMatchObject({
      state: "stored",
      needsAttention: { reason: "not-found" }
    });
    // With no row to name it, Review says "Task", as sync does.
    await expect(database.conflicts.toArray()).resolves.toMatchObject([
      { reason: "not-found", taskTitle: "Task", localTask: null, serverTask: null }
    ]);
  });

  it("stops reporting a retry once the file's task is gone and the route refuses it", async () => {
    const database = await openDatabase();
    const row = file();
    await seedFiles(database, row);
    let clock = 0;
    let removed = false;
    const fetcher = tokenRoute(() =>
      removed ? refusal(404, "task_not_found") : new Response(null, { status: 503 })
    );
    const transfer = createAttachmentTransfer({
      fetch: fetcher as typeof fetch,
      put: blobStorage(),
      monotonicNow: () => clock,
      random: () => 1
    });
    await expect(transfer(contextFor(database))).rejects.toThrow("could not upload yet");

    // The task is deleted on another device, and the next sync removes its local row.
    removed = true;
    await database.tasks.delete([ownerId, acknowledgedTask]);
    clock = 1_000;

    await expect(transfer(contextFor(database))).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
    await expect(database.attachmentBlobs.get([ownerId, row.attachmentId])).resolves.toMatchObject({
      needsAttention: { reason: "not-found" }
    });
  });

  it("honours Retry-After given as an HTTP date", async () => {
    const database = await openDatabase();
    await seedFiles(database, file());
    const wallClock = Date.parse("2026-12-12T12:00:00.000Z");
    const now = vi.spyOn(Date, "now").mockReturnValue(wallClock);
    let clock = 0;
    const fetcher = tokenRoute(
      () =>
        new Response(null, {
          status: 503,
          headers: { "Retry-After": new Date(wallClock + 60_000).toUTCString() }
        })
    );
    const transfer = createAttachmentTransfer({
      fetch: fetcher as typeof fetch,
      put: blobStorage(),
      monotonicNow: () => clock,
      random: () => 0
    });

    try {
      await expect(transfer(contextFor(database))).rejects.toThrow("could not upload yet");
      clock = 59_999;
      await expect(transfer(contextFor(database))).rejects.toThrow("could not upload yet");
      expect(fetcher).toHaveBeenCalledTimes(1);
      clock = 60_000;
      await expect(transfer(contextFor(database))).rejects.toThrow("could not upload yet");
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      now.mockRestore();
    }
  });

  it("waits at most 10 minutes for a longer Retry-After", async () => {
    const database = await openDatabase();
    await seedFiles(database, file());
    let clock = 0;
    const fetcher = tokenRoute(
      () => new Response(null, { status: 429, headers: { "Retry-After": "3600" } })
    );
    const transfer = createAttachmentTransfer({
      fetch: fetcher as typeof fetch,
      put: blobStorage(),
      monotonicNow: () => clock,
      random: () => 0
    });

    await expect(transfer(contextFor(database))).rejects.toThrow("could not upload yet");
    clock = 599_999;
    await expect(transfer(contextFor(database))).rejects.toThrow("could not upload yet");
    expect(fetcher).toHaveBeenCalledTimes(1);
    clock = 600_000;
    await expect(transfer(contextFor(database))).rejects.toThrow("could not upload yet");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("honours the wait Blob storage asks for when it rate-limits an upload", async () => {
    const database = await openDatabase();
    const row = file();
    await seedFiles(database, row);
    let clock = 0;
    let limited = true;
    const put = vi.fn(async (pathname: string) => {
      if (limited) {
        // `@vercel/blob`'s rate-limit error carries Retry-After as `retryAfter`, in seconds.
        throw Object.assign(new Error("Vercel Blob: Too many requests"), { retryAfter: 30 });
      }
      return { pathname: `${pathname}-x1` } as PutBlobResult;
    });
    const transfer = createAttachmentTransfer({
      fetch: tokenRoute() as typeof fetch,
      put,
      monotonicNow: () => clock,
      random: () => 0
    });

    await expect(transfer(contextFor(database))).rejects.toThrow("could not upload yet");
    clock = 29_999;
    limited = false;
    await expect(transfer(contextFor(database))).rejects.toThrow("could not upload yet");
    expect(put).toHaveBeenCalledTimes(1);
    clock = 30_000;
    await expect(transfer(contextFor(database))).resolves.toBeUndefined();
    await expect(database.attachmentBlobs.get([ownerId, row.attachmentId])).resolves.toMatchObject({
      state: "uploaded"
    });
  });
});
