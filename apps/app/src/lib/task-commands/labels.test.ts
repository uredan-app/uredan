import { describe, expect, it } from "vitest";

import type { PlannerReplicaWrite } from "../planner-replica";
import { applyListLabelAssignment } from "../planner-replica/task-materialization";
import { task as syncTask } from "../planner-replica-test-support";
import type { SyncMutation, SyncTask } from "../planner-sync-protocol";
import type { ListLabelRecord } from "../planner-sync-protocol/list-labels";
import { TaskCommandNeedsConnectionError, type TaskCommandContext } from "./context";
import {
  assignTaskListLabels,
  captureListLabelsNeedConnection,
  LIST_LABEL_REFUSALS,
  listLabelsNeedConnection,
  TaskListLabelsChoiceError
} from "./labels";

const instant = "2026-12-13T10:00:00.000Z";
const TASK = "00000000-0000-4000-8000-000000000001";
const LAUNCH = "00000000-0000-4000-8000-0000000000b1";
const ERRANDS = "00000000-0000-4000-8000-0000000000b2";

function label(
  id: string,
  listId: string | null,
  name: string,
  archivedAt: string | null = null
): ListLabelRecord {
  return {
    id,
    entity: {
      id,
      listId,
      name,
      normalizedName: name.toLowerCase(),
      icon: null,
      colorToken: "stone",
      sortKey: null,
      archivedAt,
      hasCustomIcon: false,
      version: 1,
      createdAt: instant,
      updatedAt: instant
    }
  };
}

const urgent = label("00000000-0000-4000-8000-0000000000c1", null, "Urgent");
const design = label("00000000-0000-4000-8000-0000000000c2", LAUNCH, "Design");
const copy = label("00000000-0000-4000-8000-0000000000c3", LAUNCH, "Copy");
const legal = label("00000000-0000-4000-8000-0000000000c4", LAUNCH, "Legal", instant);
const shop = label("00000000-0000-4000-8000-0000000000c5", ERRANDS, "Shop");
const labels = [urgent, design, copy, legal, shop];

const named = ({ id, entity }: ListLabelRecord) => ({ id, name: entity.name });

function harness(input: {
  online?: boolean;
  advertised?: boolean;
  labels?: ListLabelRecord[] | null;
  task?: Partial<SyncTask>;
}) {
  let current: SyncTask = syncTask({ id: TASK, listId: LAUNCH, revision: "7", ...input.task });
  const appended: SyncMutation[] = [];
  const write = {
    at: instant,
    get: async (taskId: string) => (taskId === current.id ? current : null),
    append: async (mutation: SyncMutation) => {
      appended.push(mutation);
      // The replica materializes the change on the row, as `applyMutation` does.
      if (mutation.kind === "set-list-labels") {
        current = applyListLabelAssignment(current, mutation, instant);
      }
      return mutation;
    }
  } as unknown as PlannerReplicaWrite;
  const context = {
    online: input.online ?? true,
    replica: {
      getSnapshot: () => ({
        syncFeatures: {
          entityKinds: ["label"],
          mutationKinds: input.advertised === false ? [] : ["set-list-labels"]
        },
        queuedChanges: [],
        pendingCreates: []
      }),
      readProjectedEntities: async () => (input.labels === undefined ? labels : input.labels),
      write: async <T>(scope: (write: PlannerReplicaWrite) => Promise<T>) => {
        const before = appended.length;
        const result = await scope(write);
        // The projection of every task the write changed.
        const tasks = new Map(
          appended.length > before ? [[current.id, { id: current.id, labels: current.labels }]] : []
        );
        return { result, tasks };
      }
    }
  } as unknown as TaskCommandContext;
  return { context, appended, current: () => current };
}

describe("assignTaskListLabels", () => {
  it("keeps the online path while the kind is not advertised, and needs a connection offline", async () => {
    const online = harness({ advertised: false });
    const input = { taskId: TASK, listId: LAUNCH, labels: [named(design)] };
    expect(await assignTaskListLabels(online.context, input)).toEqual({ route: "online" });
    const offline = harness({ advertised: false, online: false });
    await expect(assignTaskListLabels(offline.context, input)).rejects.toBeInstanceOf(
      TaskCommandNeedsConnectionError
    );
    expect([...online.appended, ...offline.appended]).toEqual([]);
  });

  it("queues the List's labels with the assignments they replace, offline too", async () => {
    const { context, appended } = harness({
      online: false,
      task: { labels: [named(urgent), named(design)] }
    });
    const result = await assignTaskListLabels(context, {
      taskId: TASK,
      listId: LAUNCH,
      labels: [named(design), named(copy)]
    });
    expect(appended).toEqual([
      {
        schemaVersion: 1,
        taskId: TASK,
        baseRevision: "7",
        kind: "set-list-labels",
        listId: LAUNCH,
        labels: [named(design), named(copy)],
        // Only the List's labels: the global one is not part of this partition.
        previousLabelIds: [design.id]
      }
    ]);
    expect(result).toEqual({
      route: "outbox",
      task: { id: TASK, labels: [named(urgent), named(design), named(copy)] }
    });
  });

  it("expects a queued change's result when a second change follows it", async () => {
    const { context, appended, current } = harness({ task: { labels: [named(urgent)] } });
    await assignTaskListLabels(context, { taskId: TASK, listId: LAUNCH, labels: [named(design)] });
    await assignTaskListLabels(context, {
      taskId: TASK,
      listId: LAUNCH,
      labels: [named(design), named(copy)]
    });
    expect(
      appended.map((mutation) =>
        mutation.kind === "set-list-labels"
          ? { labels: mutation.labels.map(({ id }) => id), previous: mutation.previousLabelIds }
          : null
      )
    ).toEqual([
      { labels: [design.id], previous: [] },
      { labels: [design.id, copy.id], previous: [design.id] }
    ]);
    expect(current().labels).toEqual([named(urgent), named(design), named(copy)]);
  });

  it("names the chosen labels as the cache does now", async () => {
    const { context, appended } = harness({});
    await assignTaskListLabels(context, {
      taskId: TASK,
      listId: LAUNCH,
      labels: [{ id: design.id, name: "Old name" }]
    });
    expect(appended).toEqual([expect.objectContaining({ labels: [named(design)] })]);
  });

  it("queues nothing when the task already has exactly those labels from the List", async () => {
    const { context, appended } = harness({ task: { labels: [named(copy), named(design)] } });
    expect(
      await assignTaskListLabels(context, {
        taskId: TASK,
        listId: LAUNCH,
        labels: [named(design), named(copy)]
      })
    ).toEqual({ route: "outbox", task: null });
    expect(appended).toEqual([]);
  });

  it("removes the last label from the List", async () => {
    const { context, appended } = harness({ task: { labels: [named(urgent), named(design)] } });
    await assignTaskListLabels(context, { taskId: TASK, listId: LAUNCH, labels: [] });
    expect(appended).toEqual([
      expect.objectContaining({ labels: [], previousLabelIds: [design.id] })
    ]);
  });

  it("refuses what the server would refuse, before queuing", async () => {
    const moved = harness({ task: { listId: ERRANDS } });
    await expect(
      assignTaskListLabels(moved.context, { taskId: TASK, listId: LAUNCH, labels: [named(design)] })
    ).rejects.toThrow(new TaskListLabelsChoiceError("The task belongs to another List."));
    const other = harness({});
    await expect(
      assignTaskListLabels(other.context, { taskId: TASK, listId: LAUNCH, labels: [named(shop)] })
    ).rejects.toThrow("A label was removed from the List.");
    const global = harness({});
    await expect(
      assignTaskListLabels(global.context, {
        taskId: TASK,
        listId: LAUNCH,
        labels: [named(urgent)]
      })
    ).rejects.toThrow("A label was removed from the List.");
    const archived = harness({});
    await expect(
      assignTaskListLabels(archived.context, {
        taskId: TASK,
        listId: LAUNCH,
        labels: [named(legal)]
      })
    ).rejects.toThrow("Restore the archived label before assigning it.");
    // The server checks every label's List before any archived one, whatever the order chosen.
    const both = harness({});
    await expect(
      assignTaskListLabels(both.context, {
        taskId: TASK,
        listId: LAUNCH,
        labels: [named(legal), named(shop)]
      })
    ).rejects.toThrow(LIST_LABEL_REFUSALS.labelMissing);
    expect([
      ...moved.appended,
      ...other.appended,
      ...global.appended,
      ...archived.appended,
      ...both.appended
    ]).toEqual([]);
  });

  it("keeps an archived label the task already has", async () => {
    const { context, appended } = harness({ task: { labels: [named(legal)] } });
    await assignTaskListLabels(context, {
      taskId: TASK,
      listId: LAUNCH,
      labels: [named(legal), named(copy)]
    });
    expect(appended).toEqual([
      expect.objectContaining({
        labels: [named(legal), named(copy)],
        previousLabelIds: [legal.id]
      })
    ]);
  });

  it("queues a label the cache does not hold yet, for the server to settle", async () => {
    const unknown = { id: "00000000-0000-4000-8000-0000000000c9", name: "New" };
    const { context, appended } = harness({});
    await assignTaskListLabels(context, { taskId: TASK, listId: LAUNCH, labels: [unknown] });
    expect(appended).toEqual([expect.objectContaining({ labels: [unknown] })]);
  });

  it("falls back to the online path until the labels are cached", async () => {
    const input = { taskId: TASK, listId: LAUNCH, labels: [named(design)] };
    const online = harness({ labels: null });
    expect(await assignTaskListLabels(online.context, input)).toEqual({ route: "online" });
    const offline = harness({ labels: null, online: false });
    await expect(assignTaskListLabels(offline.context, input)).rejects.toBeInstanceOf(
      TaskCommandNeedsConnectionError
    );
    expect([...online.appended, ...offline.appended]).toEqual([]);
  });
});

describe("listLabelsNeedConnection", () => {
  function pickerContext(input: { online: boolean; advertised: boolean; held?: boolean }) {
    return {
      online: input.online,
      replica: {
        getSnapshot: () => ({
          syncFeatures: {
            entityKinds: ["label"],
            mutationKinds: input.advertised ? ["set-list-labels"] : []
          },
          tasks: input.held === false ? [] : [{ id: TASK }]
        })
      }
    } as unknown as Parameters<typeof listLabelsNeedConnection>[0];
  }

  it("is the connection itself while set-list-labels is not advertised, as before", () => {
    for (const served of [true, false]) {
      expect(
        listLabelsNeedConnection(pickerContext({ online: true, advertised: false }), TASK, served)
      ).toBe(false);
      expect(
        listLabelsNeedConnection(pickerContext({ online: false, advertised: false }), TASK, served)
      ).toBe(true);
    }
  });

  it("needs no connection offline once the labels are cached", () => {
    const offline = pickerContext({ online: false, advertised: true });
    expect(listLabelsNeedConnection(offline, TASK, true)).toBe(false);
    expect(listLabelsNeedConnection(offline, TASK, false)).toBe(true);
    // Online, the command's online path takes any choice the cache cannot.
    expect(
      listLabelsNeedConnection(pickerContext({ online: true, advertised: true }), TASK, false)
    ).toBe(false);
  });

  it("needs a connection offline for a task the replica does not hold, which keeps the online request", () => {
    expect(
      listLabelsNeedConnection(
        pickerContext({ online: false, advertised: true, held: false }),
        TASK,
        true
      )
    ).toBe(true);
    expect(
      listLabelsNeedConnection(
        pickerContext({ online: true, advertised: true, held: false }),
        TASK,
        true
      )
    ).toBe(false);
  });

  it("agrees with the command for a task the replica holds", async () => {
    const input = { taskId: TASK, listId: LAUNCH, labels: [named(design)] };
    for (const online of [true, false]) {
      for (const advertised of [true, false]) {
        for (const served of [true, false]) {
          const { context } = harness({ online, advertised, labels: served ? labels : null });
          const needsConnection = await assignTaskListLabels(context, input).then(
            () => false,
            (error: unknown) => error instanceof TaskCommandNeedsConnectionError
          );
          expect(
            listLabelsNeedConnection(pickerContext({ online, advertised }), TASK, served),
            JSON.stringify({ online, advertised, served })
          ).toBe(needsConnection);
        }
      }
    }
  });
});

describe("captureListLabelsNeedConnection", () => {
  function composerContext(input: { online: boolean; advertised: boolean }) {
    return {
      online: input.online,
      replica: {
        getSnapshot: () => ({
          syncFeatures: {
            entityKinds: ["label"],
            mutationKinds: input.advertised ? ["set-list-labels"] : []
          },
          tasks: []
        })
      }
    } as unknown as Parameters<typeof captureListLabelsNeedConnection>[0];
  }

  it("is the connection itself while set-list-labels is not advertised, as before", () => {
    for (const served of [true, false]) {
      expect(
        captureListLabelsNeedConnection(
          composerContext({ online: true, advertised: false }),
          served
        )
      ).toBe(false);
      expect(
        captureListLabelsNeedConnection(
          composerContext({ online: false, advertised: false }),
          served
        )
      ).toBe(true);
    }
  });

  it("needs no connection offline once the labels are cached, when a capture queues them", () => {
    const offline = composerContext({ online: false, advertised: true });
    expect(captureListLabelsNeedConnection(offline, true)).toBe(false);
    expect(captureListLabelsNeedConnection(offline, false)).toBe(true);
    expect(
      captureListLabelsNeedConnection(composerContext({ online: true, advertised: true }), false)
    ).toBe(false);
  });
});
