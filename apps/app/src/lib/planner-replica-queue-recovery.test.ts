import { afterEach, beforeEach } from "vitest";
import {
  createPlannerReplica,
  describe,
  expect,
  it,
  vi,
  task,
  options,
  response,
  jsonResponse,
  type PlannerSyncRequest
} from "./planner-replica-test-support";

describe("device-local queue recovery", () => {
  const replicas: ReturnType<typeof createPlannerReplica>[] = [];
  let locks: Map<string, Promise<unknown>>;
  beforeEach(() => {
    locks = new Map();
    vi.stubGlobal("navigator", {
      locks: {
        request: (name: string, action: () => Promise<unknown>) => {
          const previous = locks.get(name) ?? Promise.resolve();
          const next = previous.catch(() => undefined).then(action);
          locks.set(name, next);
          return next;
        }
      }
    });
  });
  afterEach(async () => {
    for (const replica of replicas.splice(0)) {
      await replica.purge();
      replica.close();
    }
    vi.unstubAllGlobals();
  });
  function make(
    fetcher: typeof fetch,
    overrides: Parameters<typeof options>[1] = {},
    databaseName = `queue-${crypto.randomUUID()}`
  ) {
    const replica = createPlannerReplica(
      options(databaseName, { initialTasks: [task()], fetch: fetcher, ...overrides })
    );
    replicas.push(replica);
    return replica;
  }

  it("highlights only the server-identified request mutation and retains it across reload", async () => {
    const fetcher = vi.fn(async (_url, init) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      return Response.json(
        {
          error: "private error must not be retained",
          failure: { phase: "mutation", mutationId: request.mutations[1]!.mutationId }
        },
        { status: 500 }
      );
    }) as typeof fetch;
    const name = `queue-failure-${crypto.randomUUID()}`;
    const replica = make(fetcher, {}, name);
    await replica.initialize();
    await replica.patch(task().id, { title: "Attempt" });
    await replica.patch(task().id, { notes: "Retained notes" });
    await expect(replica.sync()).rejects.toThrow("unavailable (500)");
    expect(replica.getSnapshot().queuedChanges.map((item) => item.failed)).toEqual([false, true]);
    expect(JSON.stringify(replica.getSnapshot())).not.toContain("private error");
    replica.close();
    replicas.splice(replicas.indexOf(replica), 1);
    const reopened = make(fetcher, {}, name);
    await reopened.initialize();
    expect(reopened.getSnapshot().queuedChanges.map((item) => item.failed)).toEqual([false, true]);
  });

  it.each([
    null,
    { phase: "mutation", mutationId: "not-an-id" },
    { phase: "mutation", mutationId: "00000000-0000-4000-8000-999999999999" },
    { phase: "pull", mutationId: "00000000-0000-4000-8000-000000000011" },
    { phase: "mutation", mutationId: "00000000-0000-4000-8000-000000000011", rawError: "private" }
  ])("does not guess a failed item for untrusted error detail %j", async (failure) => {
    const replica = make(
      vi.fn(async () => Response.json({ failure }, { status: 500 })) as typeof fetch
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "Attempt" });
    await expect(replica.sync()).rejects.toThrow();
    expect(replica.getSnapshot().queuedChanges.every((item) => !item.failed)).toBe(true);
  });

  it("checks committed prefixes, sets aside the whole task, and restores exact immutable intent", async () => {
    const other = task({ id: "00000000-0000-4000-8000-000000000002", title: "Other" });
    const committed = task({ title: "Already committed", revision: "2" });
    const fetcher = vi.fn(async (_url, init) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      expect(request.mutations).toEqual([]);
      return jsonResponse(
        response({ changes: [{ kind: "upsert", revision: "2", task: committed }], cursor: "2" })
      );
    }) as typeof fetch;
    const replica = make(fetcher, { initialTasks: [task(), other] });
    await replica.initialize();
    await replica.patch(task().id, { title: "Already committed" });
    await replica.patch(task().id, { notes: "Still pending" });
    await replica.patch(other.id, { title: "Unrelated pending" });
    const original = replica
      .getSnapshot()
      .queuedChanges.filter((item) => item.taskId === task().id);
    // Queue decisions rewrite rows, so other tabs must see that their projections are behind.
    const rowsStamp = async () =>
      (
        await (
          replica as unknown as {
            db: { meta: { get(key: string): Promise<{ taskRowsStamp?: string }> } };
          }
        ).db.meta.get("owner-one")
      ).taskRowsStamp;
    const beforeSetAside = await rowsStamp();
    await replica.setAsideQueuedTask(
      task().id,
      original.map((item) => item.mutationId)
    );
    const afterSetAside = await rowsStamp();
    expect(afterSetAside).toBeDefined();
    expect(afterSetAside).not.toBe(beforeSetAside);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      conflicts: [{ status: "paused" }, { status: "paused" }]
    });
    expect(replica.getSnapshot().tasks.find((item) => item.id === task().id)).toMatchObject({
      title: "Already committed"
    });
    expect(replica.getSnapshot().tasks.find((item) => item.id === other.id)?.title).toBe(
      "Unrelated pending"
    );
    await expect(replica.prepareForSessionEnd()).resolves.toMatchObject({
      status: "blocked",
      pendingCount: 1,
      conflictCount: 2
    });
    await replica.restoreQueuedTask(task().id);
    expect(await rowsStamp()).not.toBe(afterSetAside);
    expect(replica.getSnapshot().queuedChanges.filter((item) => item.taskId === task().id)).toEqual(
      original
    );
    expect(replica.getSnapshot().tasks.find((item) => item.id === task().id)?.notes).toBe(
      "Still pending"
    );
    expect(replica.getSnapshot().conflicts).toEqual([]);
  });

  it("retains create and edit together when a new task has no synced version", async () => {
    const name = `queue-create-${crypto.randomUUID()}`;
    const fetcher = vi.fn(async () => jsonResponse(response())) as typeof fetch;
    const replica = make(fetcher, {}, name);
    await replica.initialize();
    const created = await replica.create({
      title: "New task",
      plannedDate: null,
      backlogWeekStart: null
    });
    await replica.patch(created.id, { notes: "Never lose this" });
    const original = replica.getSnapshot().queuedChanges;
    await replica.setAsideQueuedTask(
      created.id,
      original.map((item) => item.mutationId)
    );
    expect(replica.getSnapshot().pendingCount).toBe(0);
    expect(replica.getSnapshot().tasks.some((item) => item.id === created.id)).toBe(false);
    replica.close();
    replicas.splice(replicas.indexOf(replica), 1);
    const reopened = make(fetcher, {}, name);
    await reopened.initialize();
    expect(reopened.getSnapshot().conflicts).toHaveLength(2);
    await reopened.restoreQueuedTask(created.id);
    expect(reopened.getSnapshot().queuedChanges).toEqual(original);
    expect(reopened.getSnapshot().tasks.find((item) => item.id === created.id)).toMatchObject({
      title: "New task",
      notes: "Never lose this"
    });
  });

  it("keeps the queue and local projection when the canonical check fails", async () => {
    const replica = make(vi.fn(async () => Response.json({}, { status: 503 })) as typeof fetch);
    await replica.initialize();
    await replica.patch(task().id, { title: "Attempt" });
    const queued = replica.getSnapshot().queuedChanges;
    await expect(
      replica.setAsideQueuedTask(
        task().id,
        queued.map((item) => item.mutationId)
      )
    ).rejects.toThrow("unavailable");
    expect(replica.getSnapshot().queuedChanges).toEqual(queued);
    expect(replica.getSnapshot().tasks[0]?.title).toBe("Attempt");
    expect(replica.getSnapshot().conflicts).toEqual([]);
  });

  it("refuses a stale review and refuses restoring over newer task work", async () => {
    const replica = make(vi.fn(async () => jsonResponse(response())) as typeof fetch);
    await replica.initialize();
    await replica.patch(task().id, { title: "Attempt" });
    const reviewed = replica.getSnapshot().queuedChanges.map((item) => item.mutationId);
    await replica.patch(task().id, { notes: "New unreviewed work" });
    await expect(replica.setAsideQueuedTask(task().id, reviewed)).rejects.toThrow("queue changed");
    await replica.setAsideQueuedTask(
      task().id,
      replica.getSnapshot().queuedChanges.map((item) => item.mutationId)
    );
    await replica.patch(task().id, { notes: "Newer still" });
    await expect(replica.restoreQueuedTask(task().id)).rejects.toThrow("newer changes");
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      conflicts: [{ status: "paused" }, { status: "paused" }]
    });
  });

  it("serializes recovery after an in-flight sync and rejects its stale review", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetcher = vi.fn(async (_url, init) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      if (request.mutations.length) await gate;
      return jsonResponse(
        response({
          results: request.mutations.map((item) => ({
            mutationId: item.mutationId,
            status: "applied" as const,
            revision: "2"
          }))
        })
      );
    }) as typeof fetch;
    const replica = make(fetcher);
    await replica.initialize();
    await replica.patch(task().id, { title: "Synced" });
    const reviewed = replica.getSnapshot().queuedChanges.map((item) => item.mutationId);
    const sync = replica.sync();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    const removing = replica.setAsideQueuedTask(task().id, reviewed);
    const assertion = expect(removing).rejects.toThrow("queue changed");
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledOnce();
    release();
    await sync;
    await assertion;
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 0, conflicts: [] });
  });

  it("gates offline, missing coordination, and read-only restoration", async () => {
    let online = true;
    const replica = make(
      vi.fn(async () =>
        jsonResponse(
          response({ entitlement: { state: "expired", canWrite: false, writeEndsAt: null } })
        )
      ) as typeof fetch,
      { online: () => online }
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "Attempt" });
    const reviewed = replica.getSnapshot().queuedChanges.map((item) => item.mutationId);
    online = false;
    await expect(replica.setAsideQueuedTask(task().id, reviewed)).rejects.toThrow("Connect");
    online = true;
    const coordinatedNavigator = navigator;
    vi.stubGlobal("navigator", {});
    await expect(replica.setAsideQueuedTask(task().id, reviewed)).rejects.toThrow("coordinate");
    vi.stubGlobal("navigator", coordinatedNavigator);
    await replica.setAsideQueuedTask(task().id, reviewed);
    await expect(replica.restoreQueuedTask(task().id)).rejects.toThrow("Writable access");
    expect(replica.getSnapshot().conflicts).toHaveLength(1);
  });

  it("does not replay an old acknowledged create over the checked canonical task", async () => {
    let canonical = task({
      title: "Newer server title",
      notes: "Newer server notes",
      revision: "5",
      version: 5
    });
    const fetcher = vi.fn(async (_url, init) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      return jsonResponse(
        response({
          cursor: "5",
          changes: request.mutations.length
            ? []
            : [{ kind: "upsert", revision: "5", task: canonical }],
          results: request.mutations.map((item) => ({
            mutationId: item.mutationId,
            status: "duplicate" as const,
            revision: "2"
          }))
        })
      );
    }) as typeof fetch;
    const replica = make(fetcher, { initialTasks: [] });
    await replica.initialize();
    const created = await replica.create({
      title: "Old attempted title",
      plannedDate: null,
      backlogWeekStart: null
    });
    canonical = { ...canonical, id: created.id };
    const ids = replica.getSnapshot().queuedChanges.map((item) => item.mutationId);
    await replica.setAsideQueuedTask(created.id, ids);
    await replica.restoreQueuedTask(created.id);
    await replica.sync();
    expect(replica.getSnapshot().syncTasks[0]).toMatchObject({
      title: "Newer server title",
      notes: "Newer server notes",
      version: 5,
      revision: "5"
    });
  });

  it("does not strand another queued task that uses an unsynced placement anchor", async () => {
    const replica = make(
      vi.fn(async () =>
        jsonResponse(
          response({ changes: [{ kind: "upsert", revision: "1", task: task({ revision: "1" }) }] })
        )
      ) as typeof fetch
    );
    await replica.initialize();
    const created = await replica.create({
      title: "Anchor",
      plannedDate: "2026-07-28",
      backlogWeekStart: null
    });
    await replica.place(task().id, { plannedDate: "2026-07-28", backlogWeekStart: null, index: 1 });
    const ids = replica
      .getSnapshot()
      .queuedChanges.filter((item) => item.taskId === created.id)
      .map((item) => item.mutationId);
    await expect(replica.setAsideQueuedTask(created.id, ids)).rejects.toThrow("position");
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 2, conflicts: [] });
  });

  it("fences a recovery response when the account changes during the canonical check", async () => {
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const name = `queue-session-${crypto.randomUUID()}`;
    const replica = make(
      vi.fn(async () => {
        entered();
        await gate;
        return jsonResponse(response());
      }) as typeof fetch,
      {},
      name
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "Old owner attempt" });
    const removing = replica.setAsideQueuedTask(
      task().id,
      replica.getSnapshot().queuedChanges.map((item) => item.mutationId)
    );
    const assertion = expect(removing).rejects.toThrow(/account changed|not been initialized/);
    await started;
    await replica.purge();
    const nextOwner = make(
      vi.fn(async () => jsonResponse(response())) as typeof fetch,
      {
        ownerId: "owner-two",
        syncScopeToken: "b".repeat(64),
        initialTasks: [task({ title: "New owner data" })]
      },
      name
    );
    await nextOwner.initialize();
    release();
    await assertion;
    expect(nextOwner.getSnapshot().tasks[0]?.title).toBe("New owner data");
    expect(nextOwner.getSnapshot()).toMatchObject({ pendingCount: 0, conflicts: [] });
  });

  it.each(["assign-list", "set-labels"] as const)(
    "retries a settled %s conflict as the same operation",
    async (kind) => {
      const fetcher = vi.fn(async (_url, init) => {
        const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
        return jsonResponse(
          response({
            results: [
              {
                mutationId: request.mutations[0]!.mutationId,
                status: "conflict",
                reason: "changed-field",
                fields: [kind === "assign-list" ? "listId" : "labels"],
                serverTask: task({ revision: "2" })
              }
            ]
          })
        );
      }) as typeof fetch;
      const replica = make(fetcher);
      await replica.initialize();
      if (kind === "assign-list")
        await replica.assignList(task().id, "00000000-0000-4000-8000-000000000222", 1);
      else
        await replica.setLabels(task().id, [
          { id: "00000000-0000-4000-8000-000000000223", name: "Focus" }
        ]);
      await replica.sync();
      const conflict = replica.getSnapshot().conflicts[0]!;
      await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);
      expect(replica.getSnapshot().queuedChanges[0]?.mutation.kind).toBe(kind);
      expect(replica.getSnapshot().tasks).toHaveLength(1);
    }
  );
});
