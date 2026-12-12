import { describe, expect, it } from "vitest";

import type { PlannerReplicaWrite } from "../planner-replica";
import { task as syncTask } from "../planner-replica-test-support";
import type { SyncMutation, SyncTask } from "../planner-sync-protocol";
import { TaskCommandNeedsConnectionError, type TaskCommandContext } from "./context";
import {
  chooseTaskStatus,
  effectiveStatusCatalog,
  TaskStatusChoiceError,
  type StatusCatalogRecord,
  type SyncTaskStatus
} from "./status";
import { planStatusRetry, statusShownAfterReopen } from "../planner-sync-protocol/status";

const instant = "2026-12-12T10:00:00.000Z";
const GLOBAL = "00000000-0000-4000-8000-0000000000a1";
const LAUNCH_ROW = "00000000-0000-4000-8000-0000000000a2";
const ERRANDS_ROW = "00000000-0000-4000-8000-0000000000a3";
const LAUNCH = "00000000-0000-4000-8000-0000000000b1";
const ERRANDS = "00000000-0000-4000-8000-0000000000b2";
const UNSET = "00000000-0000-4000-8000-0000000000b3";
const OFF = "00000000-0000-4000-8000-0000000000b4";
const OFF_ROW = "00000000-0000-4000-8000-0000000000a4";

function status(
  id: string,
  name: string,
  category: SyncTaskStatus["category"],
  position: number,
  isDefault = false
): SyncTaskStatus {
  return { id, name, colorToken: "stone", category, isDefault, position };
}

const todo = status("00000000-0000-4000-8000-0000000000c1", "To do", "not_started", 0, true);
const doing = status("00000000-0000-4000-8000-0000000000c2", "Doing", "in_progress", 1);
const done = status("00000000-0000-4000-8000-0000000000c3", "Done", "complete", 2, true);
const draft = status("00000000-0000-4000-8000-0000000000d1", "Draft", "not_started", 0, true);
const shipped = status("00000000-0000-4000-8000-0000000000d2", "Shipped", "complete", 1, true);

function catalog(
  id: string,
  listId: string | null,
  overrides: Partial<StatusCatalogRecord["entity"]> = {}
): StatusCatalogRecord {
  return {
    id,
    entity: {
      id,
      listId,
      inherited: false,
      enabled: true,
      assignByDefault: true,
      version: 1,
      // Out of order on purpose: the picker shows them by position.
      statuses: [done, todo, doing],
      createdAt: instant,
      updatedAt: instant,
      ...overrides
    }
  };
}

const catalogs: StatusCatalogRecord[] = [
  catalog(GLOBAL, null),
  // Launch has its own workflow; Errands inherits the global one but turned it on.
  catalog(LAUNCH_ROW, LAUNCH, { statuses: [draft, shipped], assignByDefault: false }),
  catalog(ERRANDS_ROW, ERRANDS, { inherited: true, statuses: [], assignByDefault: false }),
  // Off keeps Statuses turned off.
  catalog(OFF_ROW, OFF, { inherited: true, statuses: [], enabled: false, assignByDefault: false })
];

describe("effectiveStatusCatalog", () => {
  it("resolves a task's workflow as the server does", () => {
    expect(effectiveStatusCatalog(catalogs, null)).toEqual({
      catalogId: GLOBAL,
      enabled: true,
      assignByDefault: true,
      statuses: [todo, doing, done]
    });
    expect(effectiveStatusCatalog(catalogs, LAUNCH)).toEqual({
      catalogId: LAUNCH_ROW,
      enabled: true,
      assignByDefault: false,
      statuses: [draft, shipped]
    });
    // An inheriting List names the global catalog, with its own settings.
    expect(effectiveStatusCatalog(catalogs, ERRANDS)).toEqual({
      catalogId: GLOBAL,
      enabled: true,
      assignByDefault: false,
      statuses: [todo, doing, done]
    });
    expect(effectiveStatusCatalog(catalogs, OFF)).toMatchObject({
      catalogId: GLOBAL,
      enabled: false
    });
    // A List without a cached row resolves nothing: the row may not have been pulled yet.
    expect(effectiveStatusCatalog(catalogs, UNSET)).toBeNull();
  });

  it("resolves nothing before the global catalog is cached", () => {
    expect(effectiveStatusCatalog([catalogs[1]!], LAUNCH)).toBeNull();
  });
});

const TASK = "00000000-0000-4000-8000-000000000001";

function harness(input: {
  advertised?: boolean;
  online?: boolean;
  catalogs?: StatusCatalogRecord[] | null;
  task?: Partial<SyncTask>;
  queuedTaskIds?: string[];
}) {
  let current: SyncTask = syncTask({ id: TASK, listId: null, ...input.task });
  const appended: SyncMutation[] = [];
  const write = {
    at: instant,
    get: async (taskId: string) => (taskId === current.id ? current : null),
    append: async (mutation: SyncMutation) => {
      appended.push(mutation);
      if (mutation.kind === "set-status") current = { ...current, status: mutation.status };
      return mutation;
    }
  } as unknown as PlannerReplicaWrite;
  const context = {
    online: input.online ?? true,
    replica: {
      getSnapshot: () => ({
        syncFeatures: {
          entityKinds: ["status-catalog"],
          mutationKinds: input.advertised === false ? [] : ["set-status"]
        },
        queuedChanges: (input.queuedTaskIds ?? []).map((taskId) => ({
          mutation: { kind: "set-completion", taskId }
        }))
      }),
      readProjectedEntities: async () => (input.catalogs === undefined ? catalogs : input.catalogs),
      write: async <T>(scope: (write: PlannerReplicaWrite) => Promise<T>) => {
        const result = await scope(write);
        // The projection of every task the write changed.
        const tasks = new Map(
          appended.length > 0 ? [[current.id, { id: current.id, status: current.status }]] : []
        );
        return { result, tasks };
      }
    }
  } as unknown as TaskCommandContext;
  return { context, appended };
}

describe("chooseTaskStatus", () => {
  it("keeps the online path while the kind is not advertised, and needs a connection offline", async () => {
    const online = harness({ advertised: false });
    expect(await chooseTaskStatus(online.context, { taskId: TASK, statusId: doing.id })).toEqual({
      route: "online"
    });
    const offline = harness({ advertised: false, online: false });
    await expect(
      chooseTaskStatus(offline.context, { taskId: TASK, statusId: doing.id })
    ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
    expect([...online.appended, ...offline.appended]).toEqual([]);
  });

  it("queues set-status against the resolved workflow, offline too", async () => {
    const { context, appended } = harness({
      online: false,
      task: { listId: ERRANDS, revision: "12", status: todo }
    });
    const result = await chooseTaskStatus(context, { taskId: TASK, statusId: doing.id });
    expect(appended).toEqual([
      {
        schemaVersion: 1,
        taskId: TASK,
        baseRevision: "12",
        kind: "set-status",
        // Errands inherits, so the choice names the global catalog.
        catalogId: GLOBAL,
        statusId: doing.id,
        previousStatusId: todo.id,
        expectedCategory: "in_progress",
        status: doing
      }
    ]);
    expect(result).toEqual({ route: "outbox", task: { id: TASK, status: doing } });
  });

  it("queues a first choice on a task captured offline, with no previous status", async () => {
    const { context, appended } = harness({ task: { listId: LAUNCH, status: undefined } });
    await chooseTaskStatus(context, { taskId: TASK, statusId: shipped.id });
    expect(appended).toEqual([
      expect.objectContaining({
        catalogId: LAUNCH_ROW,
        statusId: shipped.id,
        previousStatusId: null,
        expectedCategory: "complete"
      })
    ]);
  });

  it("queues nothing for the status the task already shows", async () => {
    const { context, appended } = harness({ task: { status: doing } });
    expect(await chooseTaskStatus(context, { taskId: TASK, statusId: doing.id })).toEqual({
      route: "outbox",
      task: null
    });
    expect(appended).toEqual([]);
  });

  it("refuses what the server would refuse, before queuing", async () => {
    const disabled = harness({ task: { listId: OFF } });
    await expect(
      chooseTaskStatus(disabled.context, { taskId: TASK, statusId: doing.id })
    ).rejects.toThrow(new TaskStatusChoiceError("Statuses are not enabled for this task's List."));
    const other = harness({ task: { listId: LAUNCH } });
    await expect(
      chooseTaskStatus(other.context, { taskId: TASK, statusId: doing.id })
    ).rejects.toThrow("The status was not found.");
    const recurring = harness({ task: { recurrenceStatus: "active", status: todo } });
    await expect(
      chooseTaskStatus(recurring.context, { taskId: TASK, statusId: done.id })
    ).rejects.toThrow("Complete this recurring task with its Complete action.");
    expect([...disabled.appended, ...other.appended, ...recurring.appended]).toEqual([]);
  });

  it("reopens a completed recurring occurrence online only, whatever is queued", async () => {
    const completed = { recurrenceStatus: "active" as const, completedAt: instant, status: done };
    // Online, the page's online command runs as it always has, queued changes or not.
    for (const online of [
      harness({ task: completed }),
      harness({ task: completed, queuedTaskIds: [TASK] })
    ]) {
      expect(await chooseTaskStatus(online.context, { taskId: TASK, statusId: doing.id })).toEqual({
        route: "online"
      });
      expect(online.appended).toEqual([]);
    }
    const offline = harness({ task: completed, online: false });
    await expect(
      chooseTaskStatus(offline.context, { taskId: TASK, statusId: doing.id })
    ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
    expect(offline.appended).toEqual([]);
  });

  it("keeps the online path for an unadvertised kind while the task has queued changes", async () => {
    const queued = harness({ advertised: false, queuedTaskIds: [TASK] });
    expect(await chooseTaskStatus(queued.context, { taskId: TASK, statusId: doing.id })).toEqual({
      route: "online"
    });
    expect(queued.appended).toEqual([]);
  });

  it("takes the online path for a List the cache holds no row for", async () => {
    const online = harness({ task: { listId: UNSET } });
    expect(await chooseTaskStatus(online.context, { taskId: TASK, statusId: doing.id })).toEqual({
      route: "online"
    });
    const offline = harness({ task: { listId: UNSET }, online: false });
    await expect(
      chooseTaskStatus(offline.context, { taskId: TASK, statusId: doing.id })
    ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
    expect([...online.appended, ...offline.appended]).toEqual([]);
  });

  it("expects the status the server shows in the task's current workflow", async () => {
    // Moved into Launch from a List using the global workflow, before the move synced: the row
    // still shows To do, which Launch does not have, and Launch assigns nothing by default.
    const intoLaunch = harness({ task: { listId: LAUNCH, status: todo } });
    await chooseTaskStatus(intoLaunch.context, { taskId: TASK, statusId: draft.id });
    expect(intoLaunch.appended).toEqual([
      expect.objectContaining({ catalogId: LAUNCH_ROW, statusId: draft.id, previousStatusId: null })
    ]);
    // Moved out of Launch: the global workflow assigns its default, To do.
    const outOfLaunch = harness({ task: { listId: null, status: draft } });
    await chooseTaskStatus(outOfLaunch.context, { taskId: TASK, statusId: doing.id });
    expect(outOfLaunch.appended).toEqual([
      expect.objectContaining({ catalogId: GLOBAL, statusId: doing.id, previousStatusId: todo.id })
    ]);
    // A capture that has not synced shows the default too, so choosing it changes nothing.
    const captured = harness({ task: { listId: null, status: undefined } });
    expect(await chooseTaskStatus(captured.context, { taskId: TASK, statusId: todo.id })).toEqual({
      route: "outbox",
      task: null
    });
    expect(captured.appended).toEqual([]);
  });

  it("falls back to the online path until the workflows are cached", async () => {
    const online = harness({ catalogs: null });
    expect(await chooseTaskStatus(online.context, { taskId: TASK, statusId: doing.id })).toEqual({
      route: "online"
    });
    const offline = harness({ catalogs: null, online: false });
    await expect(
      chooseTaskStatus(offline.context, { taskId: TASK, statusId: doing.id })
    ).rejects.toBeInstanceOf(TaskCommandNeedsConnectionError);
  });
});

describe("planStatusRetry", () => {
  const global = effectiveStatusCatalog(catalogs, null)!;
  const completed = syncTask({
    status: done,
    statusOptions: [todo, doing, done],
    recurrenceStatus: "active",
    completedAt: instant,
    revision: "4"
  });

  it("expects the status the server shows once a completed recurring occurrence reopens", () => {
    for (const [previousStatusId, assignByDefault, shown] of [
      // The owner's stored choice, which completing the occurrence left alone.
      [doing.id, false, doing.id],
      // No choice: the non-Complete default, or nothing without assign by default.
      [null, true, todo.id],
      [null, false, null],
      // A choice removed from the workflow since is no longer shown.
      [UNSET, true, todo.id],
      // The server never shows a Complete status on an open task.
      [done.id, true, todo.id]
    ] as const) {
      expect(
        statusShownAfterReopen(previousStatusId, { ...global, assignByDefault })?.id ?? null
      ).toBe(shown);
      const plan = planStatusRetry(
        completed,
        { statusId: doing.id, previousStatusId },
        { ...global, assignByDefault }
      );
      expect(plan).toEqual({
        kind: "queue",
        reopen: true,
        mutation: expect.objectContaining({
          baseRevision: "4",
          catalogId: GLOBAL,
          statusId: doing.id,
          previousStatusId: shown
        })
      });
    }
  });

  it("checks the workflow and the definition before it reopens anything", () => {
    expect(
      planStatusRetry(
        completed,
        { statusId: doing.id, previousStatusId: todo.id },
        { ...global, statuses: [todo, done] }
      )
    ).toMatchObject({ kind: "refused", reason: "missing" });
    expect(
      planStatusRetry(
        completed,
        { statusId: doing.id, previousStatusId: todo.id },
        { ...global, enabled: false }
      )
    ).toMatchObject({ kind: "refused", reason: "disabled" });
    expect(
      planStatusRetry(completed, { statusId: doing.id, previousStatusId: todo.id }, null)
    ).toEqual({ kind: "unresolved" });
  });

  it("queues an open task's change without a reopen, from the status it shows now", () => {
    const open = syncTask({ status: doing, statusOptions: [todo, doing, done], revision: "4" });
    expect(
      planStatusRetry(open, { statusId: todo.id, previousStatusId: doing.id }, global)
    ).toEqual({
      kind: "queue",
      reopen: false,
      mutation: expect.objectContaining({ statusId: todo.id, previousStatusId: doing.id })
    });
    expect(
      planStatusRetry(open, { statusId: doing.id, previousStatusId: todo.id }, global)
    ).toEqual({ kind: "unchanged" });
  });
});
