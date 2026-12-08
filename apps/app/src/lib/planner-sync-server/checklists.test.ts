import { ApplicationError } from "@uredan/application";
import { TaskConflictError, type Task } from "@uredan/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  checklistMutationSchemas,
  type ChecklistSyncMutation
} from "../planner-sync-protocol/checklists";
import { checklistMutationHandlers } from "./checklists";
import type { TaskMutationContext } from "./context";

/**
 * How the checklist family settles each outcome of its versioned capability (ADR 0034,
 * 2026-11-08 amendment). A stub application records calls or throws; the context records what
 * the handler stores. The end-to-end path through `syncPlanner` and receipts is covered once
 * the family is registered behind the mutation-kind switch.
 */

const sourceRows = new Map<string, { version: number; revision: bigint }>();

vi.mock("@uredan/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/db")>()),
  createTaskRepository: () => ({
    getById: async (_ownerId: string, taskId: string) => sourceRows.get(taskId) ?? null
  })
}));

const id = (suffix: number) => `00000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`;
const taskId = id(10);
const positionKey = "0".repeat(27) + "1024000000000";
const current = {
  id: taskId,
  title: "Parent",
  notes: null,
  plannedMinutes: null,
  plannedStartMinutes: null,
  priority: "none",
  plannedDate: null,
  backlogWeekStart: null,
  positionKey,
  sortKey: 1024,
  completedAt: null,
  rolloverCount: 0,
  createdAt: new Date("2026-12-07T10:00:00.000Z"),
  updatedAt: new Date("2026-12-07T10:00:00.000Z"),
  revision: 5n,
  version: 3
} as unknown as Task;
const serverTask = { id: taskId, title: "Parent" };

const base = {
  schemaVersion: 1,
  mutationId: id(1),
  clientId: id(2),
  clientSequence: "1",
  taskId,
  baseRevision: "5"
};

const examples: Record<ChecklistSyncMutation["kind"], Record<string, unknown>> = {
  "checklist-add": {
    items: [{ itemId: id(20), taskId: id(30), title: "First" }],
    afterId: null,
    beforeId: null,
    childListId: null,
    affectedTaskIds: [id(30)]
  },
  "checklist-reorder": {
    childTaskId: id(30),
    afterId: id(31),
    beforeId: null,
    previousAfterId: null,
    previousBeforeId: id(31),
    affectedTaskIds: []
  },
  "checklist-remove": { childTaskId: id(30), affectedTaskIds: [id(30)] },
  "checklist-restore": {
    childTaskId: id(30),
    itemId: id(20),
    itemVersion: 2,
    title: "First",
    completed: false,
    afterId: null,
    beforeId: id(31),
    affectedTaskIds: [id(30)]
  },
  "split-duration": {
    createdTaskId: id(40),
    originalPlannedMinutes: 60,
    createdPlannedMinutes: 30,
    expectedPlannedMinutes: 90,
    created: {
      title: "Source",
      notes: null,
      priority: "none",
      plannedDate: null,
      backlogWeekStart: null,
      plannedStartMinutes: null,
      positionKey,
      organizationSortKey: 2048,
      listId: null,
      dueDate: null,
      dueTime: null,
      labels: []
    },
    affectedTaskIds: [id(40)]
  },
  "group-as-checklist": {
    baseRevision: null,
    title: "Grouped",
    parent: {
      listId: null,
      plannedDate: null,
      backlogWeekStart: null,
      positionKey,
      organizationSortKey: 1024
    },
    sources: [
      {
        taskId: id(50),
        baseRevision: "3",
        itemId: id(60),
        title: "One",
        completed: false,
        listId: null,
        plannedDate: "2026-12-08",
        backlogWeekStart: null
      },
      {
        taskId: id(51),
        baseRevision: "4",
        itemId: id(61),
        title: "Two",
        completed: true,
        listId: null,
        plannedDate: "2026-12-08",
        backlogWeekStart: null
      }
    ],
    affectedTaskIds: [id(50), id(51)]
  }
};

function mutation<Kind extends ChecklistSyncMutation["kind"]>(kind: Kind) {
  const schema = checklistMutationSchemas.find((entry) => entry.shape.kind.value === kind)!;
  return schema.parse({ ...base, kind, ...examples[kind] }) as Extract<
    ChecklistSyncMutation,
    { kind: Kind }
  >;
}

function contextFor(outcome: { error?: unknown } = {}) {
  const calls: { method: string; input: Record<string, unknown> }[] = [];
  const application = new Proxy(
    {},
    {
      get:
        (_target, method: string) =>
        async (_principal: unknown, input: Record<string, unknown>) => {
          calls.push({ method, input });
          if (outcome.error) throw outcome.error;
          return {};
        }
    }
  );
  const canonicalConflict = vi.fn<TaskMutationContext["canonicalConflict"]>(async () => ({
    mutationId: "mapped",
    status: "rejected",
    reason: "invalid"
  }));
  const storeResult = vi.fn<TaskMutationContext["storeResult"]>(async (result) => result);
  const context = {
    transaction: {},
    ownerId: id(3),
    canonical: { application, principal: {} },
    advanced: { application, principal: {} },
    loadTask: vi.fn(async () => null),
    latestTaskChange: vi.fn(async () => null),
    currentTaskView: vi.fn(async () => ({ ...current, revision: 6n })),
    currentSyncTask: vi.fn(async () => serverTask),
    canonicalConflict,
    storeResult
  } as unknown as TaskMutationContext;
  return { context, calls, canonicalConflict };
}

async function apply(kind: ChecklistSyncMutation["kind"], context: TaskMutationContext) {
  const handler = checklistMutationHandlers[kind] as {
    apply(context: TaskMutationContext, mutation: unknown, current?: Task): Promise<unknown>;
  };
  return handler.apply(context, mutation(kind), current);
}

const conflict = (code: "CONFLICT" | "NOT_FOUND", details?: Record<string, unknown>) =>
  new ApplicationError(code, "Refused.", details ? { details } : undefined);

beforeEach(() => {
  sourceRows.clear();
  sourceRows.set(id(50), { version: 7, revision: 3n });
  sourceRows.set(id(51), { version: 8, revision: 4n });
});

describe("checklist sync handlers", () => {
  it("passes each checklist command to checklists.apply_v3 by child task ID and item anchors", async () => {
    const { context, calls } = contextFor();
    for (const kind of [
      "checklist-add",
      "checklist-reorder",
      "checklist-remove",
      "checklist-restore"
    ] as const) {
      expect(await apply(kind, context)).toEqual({
        mutationId: base.mutationId,
        status: "applied",
        revision: "6"
      });
    }
    expect(calls.map(({ method, input }) => [method, input.command])).toEqual([
      [
        "applyChecklistTasksV3",
        {
          kind: "add",
          items: [{ itemId: id(20), taskId: id(30), title: "First" }],
          afterItemId: null,
          beforeItemId: null
        }
      ],
      [
        "applyChecklistTasksV3",
        { kind: "reorder", childTaskId: id(30), afterItemId: id(31), beforeItemId: null }
      ],
      ["applyChecklistTasksV3", { kind: "remove", childTaskId: id(30) }],
      [
        "applyChecklistTasksV3",
        {
          kind: "restore",
          childTaskId: id(30),
          itemId: id(20),
          itemVersion: 2,
          afterItemId: null,
          beforeItemId: id(31)
        }
      ]
    ]);
    expect(calls.every(({ input }) => input.idempotencyKey === base.mutationId)).toBe(true);
  });

  it("rejects an add that breaks a checklist rule, and maps other conflicts", async () => {
    const limit = contextFor({ error: conflict("CONFLICT", { rule: "item-limit" }) });
    expect(await apply("checklist-add", limit.context)).toEqual({
      mutationId: base.mutationId,
      status: "rejected",
      reason: "invalid"
    });
    expect(limit.canonicalConflict).not.toHaveBeenCalled();

    const error = conflict("CONFLICT");
    const changed = contextFor({ error });
    await apply("checklist-add", changed.context);
    expect(changed.canonicalConflict).toHaveBeenCalledWith(error, ["checklist"], true);
  });

  it("settles a reorder of a child that left the checklist as applied, without a write", async () => {
    const { context } = contextFor({ error: conflict("NOT_FOUND") });
    expect(await apply("checklist-reorder", context)).toEqual({
      mutationId: base.mutationId,
      status: "applied",
      revision: "5"
    });
  });

  it("settles a restore as deleted, changed, or invalid", async () => {
    const deleted = contextFor({ error: conflict("NOT_FOUND") });
    expect(await apply("checklist-restore", deleted.context)).toEqual({
      mutationId: base.mutationId,
      status: "conflict",
      reason: "deleted",
      fields: ["checklist"],
      serverTask
    });

    const changed = contextFor({ error: conflict("CONFLICT") });
    expect(await apply("checklist-restore", changed.context)).toMatchObject({
      status: "conflict",
      reason: "changed-field",
      fields: ["checklist"]
    });

    const invalid = contextFor({ error: conflict("CONFLICT", { rule: "item-limit" }) });
    expect(await apply("checklist-restore", invalid.context)).toMatchObject({
      status: "rejected",
      reason: "invalid"
    });
  });

  it("splits with the version read under the lock and the client's expected estimate", async () => {
    const { context, calls } = contextFor();
    await apply("split-duration", context);
    expect(calls).toEqual([
      {
        method: "splitTaskDurationV2",
        input: {
          idempotencyKey: base.mutationId,
          sourceTaskId: taskId,
          createdTaskId: id(40),
          expectedVersion: 3,
          originalPlannedMinutes: 60,
          createdPlannedMinutes: 30,
          expected: { plannedMinutes: 90 }
        }
      }
    ]);
  });

  it("settles a split refusal as a field conflict or as invalid", async () => {
    const estimate = contextFor({ error: conflict("CONFLICT", { fields: ["plannedMinutes"] }) });
    expect(await apply("split-duration", estimate.context)).toMatchObject({
      status: "conflict",
      reason: "changed-field",
      fields: ["plannedMinutes"],
      serverTask
    });

    const completed = contextFor({ error: conflict("CONFLICT", { rule: "split-completed" }) });
    expect(await apply("split-duration", completed.context)).toMatchObject({
      status: "conflict",
      fields: ["completion"]
    });

    const event = contextFor({ error: conflict("CONFLICT", { rule: "split-calendar-event" }) });
    expect(await apply("split-duration", event.context)).toMatchObject({
      status: "rejected",
      reason: "invalid"
    });
  });

  it("groups with item IDs, expected fields, and versions read under the lock", async () => {
    const { context, calls } = contextFor();
    expect(await apply("group-as-checklist", context)).toMatchObject({ status: "applied" });
    expect(calls).toEqual([
      {
        method: "groupTasksAsChecklistTasksV4",
        input: {
          idempotencyKey: base.mutationId,
          parentTaskId: taskId,
          title: "Grouped",
          sourceTaskIds: [id(50), id(51)],
          expectedVersions: { [id(50)]: 7, [id(51)]: 8 },
          itemIds: [id(60), id(61)],
          expected: {
            [id(50)]: { listId: null, plannedDate: "2026-12-08", backlogWeekStart: null },
            [id(51)]: { listId: null, plannedDate: "2026-12-08", backlogWeekStart: null }
          }
        }
      }
    ]);
  });

  it("refuses the whole group as one conflict without a server task", async () => {
    const changed = contextFor({ error: conflict("CONFLICT", { fields: ["listId", "task"] }) });
    expect(await apply("group-as-checklist", changed.context)).toEqual({
      mutationId: base.mutationId,
      status: "conflict",
      reason: "changed-field",
      fields: ["listId", "task"],
      serverTask: null
    });

    const taken = contextFor({ error: new TaskConflictError("The task ID is already in use.") });
    expect(await apply("group-as-checklist", taken.context)).toMatchObject({
      status: "conflict",
      fields: ["task"]
    });
  });

  it("rejects a group whose base revision is ahead of a source", async () => {
    sourceRows.set(id(51), { version: 8, revision: 2n });
    const { context, calls } = contextFor();
    expect(await apply("group-as-checklist", context)).toMatchObject({
      status: "rejected",
      reason: "invalid"
    });
    expect(calls).toEqual([]);
  });

  it("refuses a group whose parent ID already exists", async () => {
    const { context, calls } = contextFor();
    vi.mocked(context.loadTask).mockResolvedValueOnce(current);
    expect(await apply("group-as-checklist", context)).toMatchObject({
      status: "conflict",
      reason: "already-exists"
    });
    expect(calls).toEqual([]);
  });
});
