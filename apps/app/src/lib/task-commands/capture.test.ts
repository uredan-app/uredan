import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "@/lib/planner";
import { createPlannerReplica, type PlannerReplica } from "@/lib/planner-replica";
import { stubTableMethod } from "@/lib/planner-replica-test-support";

const attachDraftsToTask = vi.hoisted(() => vi.fn(async () => ({ attachments: [], failures: [] })));
vi.mock("@/lib/task-attachments-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/task-attachments-client")>()),
  attachDraftsToTask
}));

import {
  applyCaptureListLabels,
  applyLocalTaskDetails,
  assignCaptureListLabels,
  captureTask,
  CaptureListUnavailableError,
  copyDuplicateServerDetails,
  createLocallyOrOnServer,
  duplicateCanonicalTask,
  duplicateNeedsServerDetails,
  duplicateTask,
  duplicateTaskProjection,
  LocalTaskCreateUnavailableError,
  localTaskDetailFailureMessage,
  partitionCaptureLabels,
  partitionDuplicateLabels,
  retryCaptureDetails,
  uploadCaptureAttachments,
  type CaptureSyncReplica
} from "./capture";

const source: PlannerTask = {
  id: "source",
  title: "Prepare launch",
  notes: "Keep the context",
  plannedMinutes: 45,
  priority: "high",
  plannedDate: "2026-08-14",
  backlogWeekStart: null,
  listId: "work",
  dueDate: "2026-08-15",
  completed: false,
  rolloverCount: 0,
  sortKey: 1024,
  version: 3
};

const COPY_ID = "00000000-0000-4000-8000-0000000000c1";
const LIST_ID = "00000000-0000-4000-8000-0000000000a1";
const GLOBAL_LABEL_ID = "00000000-0000-4000-8000-0000000000b1";
const replicaSource: PlannerTask = { ...source, listId: LIST_ID };
const focusLabels = new Map([[GLOBAL_LABEL_ID, { name: "Focus", listId: null }]]);

async function openReplica(): Promise<PlannerReplica> {
  let next = 0;
  const replica = createPlannerReplica({
    ownerId: "owner-duplicate",
    mode: "live",
    databaseName: `duplicate-${crypto.randomUUID()}`,
    indexedDB: new IDBFactory(),
    IDBKeyRange,
    now: () => new Date("2026-08-14T08:00:00.000Z"),
    randomUUID: () => `00000000-0000-4000-9000-${String(next++).padStart(12, "0")}`,
    online: () => false,
    syncScopeToken: "d".repeat(64),
    sessionVerificationFetch: vi.fn(
      async () => new Response(JSON.stringify({ ownerId: "owner-duplicate" }), { status: 200 })
    ) as typeof fetch,
    entitlement: { state: "active", canWrite: true, writeEndsAt: null },
    initialTasks: []
  });
  await replica.initialize();
  return replica;
}

describe("shared task duplication", () => {
  it("creates a lifecycle-clean local projection with only incomplete checklist items", () => {
    let id = 0;
    const duplicate = duplicateTaskProjection(
      {
        ...source,
        completed: true,
        completedAt: "2026-08-14T12:00:00.000Z",
        plannedStartMinutes: 600,
        recurrenceStatus: "active",
        reminder: {
          localDate: "2026-08-14",
          localTime: "09:00",
          timezone: "Europe/Zagreb",
          status: "scheduled"
        },
        checklistItems: [
          { id: "keep", title: "Keep", completed: false, version: 2 },
          { id: "done", title: "Done", completed: true, version: 2 }
        ]
      },
      () => `copy-${(id += 1)}`
    );

    expect(duplicate).toMatchObject({
      id: "copy-2",
      completed: false,
      completedAt: null,
      plannedStartMinutes: null,
      recurrenceStatus: null,
      reminder: null,
      checklistItems: [{ id: "copy-1", title: "Keep", completed: false, version: 1 }],
      checklistProgress: { completed: 0, total: 1 }
    });
  });

  it("reuses one canonical flow for global labels, List labels, and active checklist items", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const request = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.endsWith("/source/checklist")) {
        return Response.json({
          taskVersion: 3,
          items: [
            { id: "keep", title: "Keep", completed: false, version: 1 },
            { id: "done", title: "Done", completed: true, version: 1 }
          ]
        });
      }
      if (url === "/api/task-system/tasks") {
        return Response.json({ task: { ...source, id: "copy", version: 1, labelIds: [] } });
      }
      if (url.endsWith("/copy/labels")) {
        return Response.json({
          taskId: "copy",
          taskVersion: 2,
          labels: [
            { id: "global", name: "Focus", normalizedName: "focus", archived: false, version: 1 }
          ]
        });
      }
      if (url.endsWith("/copy/list-labels")) {
        return Response.json({
          taskId: "copy",
          taskVersion: 3,
          labels: [
            { id: "local", name: "Review", normalizedName: "review", archived: false, version: 1 }
          ]
        });
      }
      return Response.json({
        taskVersion: 4,
        items: [{ id: "item-copy", title: "Keep", completed: false, version: 1 }]
      });
    };
    let id = 0;
    const result = await duplicateCanonicalTask({
      source,
      globalLabelIds: ["global"],
      listLabelIds: ["local"],
      createId: () => `id-${(id += 1)}`,
      request: request as typeof fetch
    });

    expect(result).toMatchObject({
      task: {
        id: "copy",
        version: 4,
        labelIds: ["global", "local"],
        labels: ["Focus", "Review"],
        checklistProgress: { completed: 0, total: 1 }
      },
      metadataFailures: []
    });
    const checklistPatch = requests.find(
      ({ url, init }) => url.endsWith("/copy/checklist") && init?.method === "PATCH"
    );
    expect(JSON.parse(String(checklistPatch?.init?.body))).toMatchObject({
      command: { items: [{ title: "Keep" }] }
    });
  });

  it("returns a usable duplicate when optional metadata cannot be copied", async () => {
    const request = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/source/checklist")) return Response.json({ taskVersion: 3, items: [] });
      if (url === "/api/task-system/tasks") {
        return Response.json({ task: { ...source, id: "copy", version: 1, labelIds: [] } });
      }
      return Response.json({ error: "Unavailable" }, { status: 503 });
    };
    const result = await duplicateCanonicalTask({
      source,
      globalLabelIds: ["global"],
      listLabelIds: ["local"],
      createId: () => "id",
      request: request as typeof fetch
    });

    expect(result.task.id).toBe("copy");
    expect(result.metadataFailures).toEqual(["global labels", "List labels"]);
  });

  it("commits the copy, its List, and its global labels in one replica write", async () => {
    const replica = await openReplica();
    try {
      const result = await duplicateTask(
        { replica },
        {
          source: {
            ...replicaSource,
            dueTime: "09:30",
            labelIds: [GLOBAL_LABEL_ID],
            labels: ["Focus"]
          },
          id: COPY_ID,
          labelsById: focusLabels,
          listVersion: () => 7
        }
      );

      expect(result).toMatchObject({
        task: {
          id: COPY_ID,
          title: "Prepare launch",
          notes: "Keep the context",
          plannedMinutes: 45,
          priority: "high",
          plannedDate: "2026-08-14",
          dueDate: "2026-08-15",
          dueTime: "09:30",
          listId: LIST_ID,
          labelIds: [GLOBAL_LABEL_ID]
        },
        failures: [],
        retryList: null
      });
      // Three outbox records, one transaction: every record has the same instant and
      // consecutive client sequences.
      const queued = replica.getSnapshot().queuedChanges;
      expect(queued.map(({ mutation }) => mutation.kind)).toEqual([
        "create",
        "assign-list",
        "set-labels"
      ]);
      expect(
        queued.find(({ mutation }) => mutation.kind === "assign-list")?.mutation
      ).toMatchObject({ listId: LIST_ID, expectedListVersion: 7 });
    } finally {
      replica.close();
    }
  });

  it("drops a due time the source keeps without a due date", async () => {
    const replica = await openReplica();
    try {
      const result = await duplicateTask(
        { replica },
        {
          source: { ...replicaSource, dueDate: null, dueTime: "09:30" },
          id: COPY_ID,
          labelsById: new Map(),
          listVersion: () => 7
        }
      );

      expect(result.task).toMatchObject({ id: COPY_ID, dueDate: null, dueTime: null });
      const create = replica
        .getSnapshot()
        .queuedChanges.find(({ mutation }) => mutation.kind === "create")?.mutation;
      expect(create).toMatchObject({ task: { dueDate: null, dueTime: null } });
    } finally {
      replica.close();
    }
  });

  it("keeps the local copy and reports the List when its version is unknown", async () => {
    const replica = await openReplica();
    try {
      const result = await duplicateTask(
        { replica },
        { source: replicaSource, id: COPY_ID, labelsById: new Map(), listVersion: () => null }
      );
      expect(result.task).toMatchObject({ id: COPY_ID, listId: null });
      expect(result.failures).toEqual(["List"]);
      expect(replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation.kind)).toEqual([
        "create"
      ]);

      const retried = await result.retryList!();
      expect(retried).toMatchObject({ failures: ["List"], retry: expect.any(Function) });
    } finally {
      replica.close();
    }
  });

  it("writes nothing when any part of the duplicate cannot be stored", async () => {
    const replica = await openReplica();
    try {
      const original = (
        replica as unknown as { db: { Table: { prototype: { put(...args: unknown[]): unknown } } } }
      ).db.Table.prototype.put;
      let calls = 0;
      // The label record is the third of three; the create and List records came first.
      const restore = stubTableMethod(
        (replica as unknown as { db: object }).db,
        "outbox",
        "put",
        function (this: { put: unknown }, ...args: unknown[]) {
          calls += 1;
          if (calls === 3) throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
          return original.apply(this, args);
        }
      );
      await expect(
        duplicateTask(
          { replica },
          {
            source: { ...replicaSource, labelIds: [GLOBAL_LABEL_ID], labels: ["Focus"] },
            id: COPY_ID,
            labelsById: focusLabels,
            listVersion: () => 7
          }
        )
      ).rejects.toMatchObject({ code: "quota" });
      restore();
      expect(replica.getSnapshot()).toMatchObject({ pendingCount: 0, tasks: [] });
    } finally {
      replica.close();
    }
  });
  it("keeps List-scoped and unclassified labels out of the replica's global label write", () => {
    const labelsById = new Map([
      ["global", { name: "Focus", listId: null }],
      ["local", { name: "Review", listId: "work" }]
    ]);
    const labeled = { ...source, labelIds: ["global", "local"], labels: ["Focus", "Review"] };
    // Replica rows hold both scopes, so scope comes from the catalog, never from the row.
    expect(partitionDuplicateLabels(labeled, labeled, labelsById)).toEqual({
      globalLabels: [{ id: "global", name: "Focus" }],
      listLabelIds: ["local"],
      unknownLabelIds: []
    });
    expect(
      partitionDuplicateLabels(
        labeled,
        { ...labeled, labelIds: ["global", "local", "uncached"] },
        labelsById
      )
    ).toEqual({
      globalLabels: [{ id: "global", name: "Focus" }],
      listLabelIds: ["local"],
      unknownLabelIds: ["uncached"]
    });
  });

  it("knows which details only the online routes can copy", () => {
    expect(duplicateNeedsServerDetails({ ...source, checklistProgress: null }, [])).toBe(false);
    expect(
      duplicateNeedsServerDetails({ ...source, checklistProgress: { completed: 2, total: 2 } }, [])
    ).toBe(false);
    expect(
      duplicateNeedsServerDetails({ ...source, checklistProgress: { completed: 1, total: 2 } }, [])
    ).toBe(true);
    expect(duplicateNeedsServerDetails({ ...source, checklistProgress: null }, ["local"])).toBe(
      true
    );
  });

  it("copies the checklist and List labels after the local copy is acknowledged", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const request = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.endsWith("/copy/list-labels")) {
        return Response.json({ taskId: "copy", taskVersion: 5, labels: [] });
      }
      if (url.endsWith("/source/checklist")) {
        return Response.json({
          taskVersion: 3,
          items: [{ id: "keep", title: "Keep", completed: false, version: 1 }]
        });
      }
      return Response.json({ taskVersion: 6, items: [] });
    };
    const prepareDuplicate = vi.fn(async () => ({ ...source, id: "copy", version: 4 }));
    const failures = await copyDuplicateServerDetails({
      source: { ...source, checklistProgress: { completed: 0, total: 1 } },
      listId: "work",
      listLabelIds: ["local"],
      prepareDuplicate,
      createId: () => "id",
      request: request as typeof fetch
    });

    expect(failures).toEqual([]);
    expect(prepareDuplicate).toHaveBeenCalledOnce();
    const listLabels = requests.find(({ url }) => url.endsWith("/copy/list-labels"));
    expect(JSON.parse(String(listLabels?.init?.body))).toMatchObject({
      expectedTaskVersion: 4,
      listId: "work",
      labelIds: ["local"]
    });
    const checklist = requests.find(
      ({ url, init }) => url.endsWith("/copy/checklist") && init?.method === "PATCH"
    );
    expect(JSON.parse(String(checklist?.init?.body))).toMatchObject({
      expectedTaskVersion: 5,
      command: { kind: "add_many", items: [{ title: "Keep" }] }
    });
  });

  it("skips the network when there is nothing to copy and reports an unacknowledged copy", async () => {
    const request = vi.fn();
    await expect(
      copyDuplicateServerDetails({
        source: { ...source, checklistProgress: null },
        listId: "work",
        listLabelIds: [],
        prepareDuplicate: vi.fn(),
        createId: () => "id",
        request: request as unknown as typeof fetch
      })
    ).resolves.toEqual([]);
    expect(request).not.toHaveBeenCalled();

    await expect(
      copyDuplicateServerDetails({
        source: { ...source, checklistProgress: { completed: 0, total: 2 } },
        listId: "work",
        listLabelIds: ["local"],
        prepareDuplicate: async () => {
          throw new Error("This task is still being saved.");
        },
        createId: () => "id",
        request: request as unknown as typeof fetch
      })
    ).resolves.toEqual(["List labels", "checklist"]);
    expect(request).not.toHaveBeenCalled();
  });
});

const createdTask: PlannerTask = {
  id: "task",
  title: "Capture",
  priority: "none",
  plannedDate: null,
  backlogWeekStart: null,
  completed: false,
  rolloverCount: 0,
  sortKey: 1024,
  version: 1
};

describe("local task details after a create", () => {
  it("retries only the failed step, on the same task, with a refreshed List version", async () => {
    let listVersion: number | null = null;
    const replica = {
      assignList: vi.fn(async (taskId: string, listId: string | null, version?: number) => ({
        ...createdTask,
        id: taskId,
        listId,
        version: version ?? 0
      })),
      setLabels: vi.fn(async (taskId: string) => ({ ...createdTask, id: taskId, version: 2 }))
    };
    const first = await applyLocalTaskDetails(replica, "task", {
      listId: "work",
      listVersion: () => listVersion,
      globalLabels: [{ id: "focus", name: "Focus" }]
    });
    expect(first.failures).toEqual(["List"]);
    expect(replica.assignList).not.toHaveBeenCalled();
    expect(replica.setLabels).toHaveBeenCalledOnce();
    expect(localTaskDetailFailureMessage("Capture", first.failures)).toBe(
      "Capture was created, but its List still needs to be applied."
    );

    listVersion = 4;
    const retried = await first.retry!();
    expect(replica.assignList).toHaveBeenCalledWith("task", "work", 4);
    expect(replica.setLabels).toHaveBeenCalledOnce();
    expect(retried).toMatchObject({ failures: [], retry: null, task: { id: "task" } });
  });

  it("reports both details when both local steps fail", async () => {
    const replica = {
      assignList: vi.fn().mockRejectedValue(new Error("Storage failed")),
      setLabels: vi.fn().mockRejectedValue(new Error("Storage failed"))
    };
    const result = await applyLocalTaskDetails(replica, "task", {
      listId: "work",
      listVersion: () => 3,
      globalLabels: [{ id: "focus", name: "Focus" }]
    });
    expect(result).toMatchObject({ task: null, failures: ["List", "labels"] });
    expect(localTaskDetailFailureMessage("Copy", result.failures, "duplicated")).toBe(
      "Copy was duplicated, but its List and labels still need to be applied."
    );
  });
});

describe("local-first create with a server fallback", () => {
  it("uses the server only when the replica could not create the task and the browser is online", async () => {
    const createOnServer = vi.fn(async () => "server");
    const unavailable = async () => {
      throw new LocalTaskCreateUnavailableError(new Error("IndexedDB is unavailable."));
    };
    await expect(
      createLocallyOrOnServer({ createLocally: unavailable, createOnServer, online: () => true })
    ).resolves.toBe("server");
    await expect(
      createLocallyOrOnServer({ createLocally: unavailable, createOnServer, online: () => false })
    ).rejects.toThrow("IndexedDB is unavailable.");
    expect(createOnServer).toHaveBeenCalledOnce();

    // A failure after anything was written locally never creates a second task on the server.
    await expect(
      createLocallyOrOnServer({
        createLocally: async () => {
          throw new Error("The selected List is no longer available.");
        },
        createOnServer,
        online: () => true
      })
    ).rejects.toThrow("The selected List is no longer available.");
    await expect(
      createLocallyOrOnServer({
        createLocally: async () => "local",
        createOnServer,
        online: () => true
      })
    ).resolves.toBe("local");
    expect(createOnServer).toHaveBeenCalledOnce();
  });
});

describe("Quick Add capture", () => {
  const LIST_LABEL_ID = "00000000-0000-4000-8000-0000000000b2";
  const OTHER_LIST_LABEL_ID = "00000000-0000-4000-8000-0000000000b3";
  const labelsById = new Map([
    [GLOBAL_LABEL_ID, { id: GLOBAL_LABEL_ID, name: "Focus", listId: null }],
    [LIST_LABEL_ID, { id: LIST_LABEL_ID, name: "Client", listId: LIST_ID }],
    [OTHER_LIST_LABEL_ID, { id: OTHER_LIST_LABEL_ID, name: "Home", listId: "other-list" }]
  ]);
  const input = {
    title: "Call the printer",
    plannedMinutes: 30,
    priority: "medium" as const,
    plannedDate: "2026-08-14",
    backlogWeekStart: null,
    dueDate: "2026-08-15",
    dueTime: "16:00"
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    attachDraftsToTask.mockClear();
  });

  it("keeps global labels and labels of the selected List apart, and drops the rest", () => {
    expect(
      partitionCaptureLabels(
        [GLOBAL_LABEL_ID, LIST_LABEL_ID, OTHER_LIST_LABEL_ID, "unknown"],
        LIST_ID,
        labelsById
      )
    ).toEqual({
      globalLabels: [labelsById.get(GLOBAL_LABEL_ID)],
      listLabels: [labelsById.get(LIST_LABEL_ID)]
    });
    expect(partitionCaptureLabels([LIST_LABEL_ID], null, labelsById)).toEqual({
      globalLabels: [],
      listLabels: []
    });
  });

  it("commits the task, its List, and its global label in one write and returns its List labels", async () => {
    const replica = await openReplica();
    try {
      const result = await captureTask(
        { replica },
        { ...input, listId: LIST_ID, labelIds: [GLOBAL_LABEL_ID, LIST_LABEL_ID] },
        { labelsById, listAvailable: () => true, listVersion: () => 7 }
      );

      expect(result).toMatchObject({
        task: { title: "Call the printer", listId: LIST_ID, labelIds: [GLOBAL_LABEL_ID] },
        failures: [],
        retry: null,
        listLabels: [labelsById.get(LIST_LABEL_ID)]
      });
      expect(replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation.kind)).toEqual([
        "create",
        "assign-list",
        "set-labels"
      ]);
    } finally {
      replica.close();
    }
  });

  it("refuses a List the device does not offer before writing anything", async () => {
    const replica = await openReplica();
    try {
      await expect(
        captureTask(
          { replica },
          { ...input, listId: LIST_ID, labelIds: [GLOBAL_LABEL_ID] },
          { labelsById, listAvailable: () => false, listVersion: () => 7 }
        )
      ).rejects.toThrow(CaptureListUnavailableError);
      expect(replica.getSnapshot().queuedChanges).toEqual([]);
    } finally {
      replica.close();
    }
  });

  it("retries a List whose version was unknown on the same task until it is applied", async () => {
    const replica = await openReplica();
    try {
      let version: number | null = null;
      const result = await captureTask(
        { replica },
        { ...input, listId: LIST_ID, labelIds: [] },
        { labelsById, listAvailable: () => true, listVersion: () => version }
      );
      expect(result).toMatchObject({ task: { listId: null }, failures: ["List"] });

      const applied: unknown[] = [];
      const retry = retryCaptureDetails("Call the printer", result.retry!, (attempt) =>
        applied.push(attempt.failures)
      );
      await expect(retry()).rejects.toThrow(
        "Call the printer was created, but its List still needs to be applied."
      );
      version = 7;
      await expect(retry()).resolves.toBeUndefined();
      expect(applied).toEqual([["List"], []]);
      expect(replica.getSnapshot().tasks.find(({ id }) => id === result.task.id)).toMatchObject({
        listId: LIST_ID
      });
    } finally {
      replica.close();
    }
  });

  it("reports a List's labels with the List they were left out with, and applies them after it", async () => {
    const replica = await openReplica();
    try {
      let version: number | null = null;
      const result = await captureTask(
        { replica },
        { ...input, listId: LIST_ID, labelIds: [GLOBAL_LABEL_ID, LIST_LABEL_ID] },
        { labelsById, listAvailable: () => true, listVersion: () => version }
      );
      // Not dropped: they are named with the List, and still returned to apply.
      expect(result).toMatchObject({
        task: { listId: null, labelIds: [GLOBAL_LABEL_ID] },
        failures: ["List", "List labels"],
        listLabelsQueued: false,
        listLabels: [labelsById.get(LIST_LABEL_ID)]
      });
      expect(localTaskDetailFailureMessage(input.title, result.failures)).toBe(
        "Call the printer was created, but its List and List labels still need to be applied."
      );

      const assignList = vi.spyOn(replica, "assignList");
      let labelsFail = true;
      const applyListLabels = vi.fn(async () => {
        if (labelsFail) throw new Error("offline");
      });
      const retry = retryCaptureDetails(input.title, result.retry!, undefined, applyListLabels);
      // The List labels need their List, so they wait for it.
      await expect(retry()).rejects.toThrow(
        "Call the printer was created, but its List and List labels still need to be applied."
      );
      expect(applyListLabels).not.toHaveBeenCalled();

      version = 7;
      await expect(retry()).rejects.toThrow(
        "Call the printer was created, but its List labels still need to be applied."
      );
      expect(replica.getSnapshot().tasks.find(({ id }) => id === result.task.id)).toMatchObject({
        listId: LIST_ID
      });

      // Once the List is applied, a retry repeats only the List labels.
      labelsFail = false;
      await expect(retry()).resolves.toBeUndefined();
      expect(applyListLabels).toHaveBeenCalledTimes(2);
      expect(assignList).toHaveBeenCalledOnce();
    } finally {
      replica.close();
    }
  });

  it("names every missing detail, in order", () => {
    expect(localTaskDetailFailureMessage("Capture", ["List labels", "labels", "List"])).toBe(
      "Capture was created, but its List, labels, and List labels still need to be applied."
    );
    expect(localTaskDetailFailureMessage("Capture", ["List labels"])).toBe(
      "Capture was created, but its List labels still need to be applied."
    );
  });

  /** A replica whose create the server has already acknowledged. */
  function acknowledgedReplica(taskId: string, version: number) {
    const snapshot = { tasks: [{ id: taskId, version }], pendingCreates: [], conflicts: [] };
    return {
      sync: vi.fn(async () => snapshot),
      getSnapshot: () => snapshot,
      subscribe: () => () => undefined
    } as unknown as CaptureSyncReplica & { sync: ReturnType<typeof vi.fn> };
  }

  it("assigns List labels with the synced task version, then syncs the result", async () => {
    const replica = acknowledgedReplica("task", 3);
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ taskId: "task", taskVersion: 4, labels: [] }), {
          status: 200,
          headers: { "content-type": "application/json" }
        })
    );
    vi.stubGlobal("fetch", fetch);

    await assignCaptureListLabels(replica, {
      taskId: "task",
      listId: LIST_ID,
      labelIds: [LIST_LABEL_ID],
      idempotencyKey: "labels-key"
    });

    expect(fetch).toHaveBeenCalledWith(
      "/api/task-system/tasks/task/list-labels",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({
          idempotencyKey: "labels-key",
          expectedTaskVersion: 3,
          listId: LIST_ID,
          labelIds: [LIST_LABEL_ID]
        })
      })
    );
    // Once to wait for the acknowledgement, once to read back the assignment.
    expect(replica.sync).toHaveBeenCalledTimes(2);
  });

  it("assigns a retried capture's List labels online while set-list-labels is not queueable", async () => {
    const replica = acknowledgedReplica("task", 3);
    const readProjectedEntities = vi.fn();
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ taskId: "task", taskVersion: 4, labels: [] }), {
          status: 200,
          headers: { "content-type": "application/json" }
        })
    );
    vi.stubGlobal("fetch", fetch);

    await applyCaptureListLabels(Object.assign(replica, { readProjectedEntities }), {
      taskId: "task",
      listId: LIST_ID,
      labels: [labelsById.get(LIST_LABEL_ID)!],
      idempotencyKey: "labels-key"
    });

    // Not advertised: no label cache is read, and the server assigns them as before.
    expect(readProjectedEntities).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledWith(
      "/api/task-system/tasks/task/list-labels",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({
          idempotencyKey: "labels-key",
          expectedTaskVersion: 3,
          listId: LIST_ID,
          labelIds: [LIST_LABEL_ID]
        })
      })
    );
  });

  it("uploads staged attachments only after the server acknowledges the task", async () => {
    const replica = acknowledgedReplica("task", 1);
    const drafts = [{ id: "draft", kind: "image_url" as const, url: "https://example.test/a.png" }];

    await uploadCaptureAttachments(replica, "owner", "task", drafts);

    expect(replica.sync).toHaveBeenCalledOnce();
    expect(attachDraftsToTask).toHaveBeenCalledWith("owner", "task", drafts);
    expect(replica.sync.mock.invocationCallOrder[0]).toBeLessThan(
      attachDraftsToTask.mock.invocationCallOrder[0]!
    );
  });
});
