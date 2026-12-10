import { ApplicationError } from "@uredan/application";
import {
  positionKeyFromLegacySortKey,
  TaskConflictError,
  TaskLabelReferenceArchivedError,
  TaskLabelReferenceNotFoundError,
  TaskListNotFoundError,
  type Task
} from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import { syncMutationSchema, type SyncMutation } from "../planner-sync-protocol";
import type { TaskMutationContext } from "./context";
import { SYNC_MUTATION_HANDLERS } from "./registry";

/**
 * Each handler's mapping of a canonical capability failure (offline coverage
 * plan, step A2). A stub canonical application throws `ApplicationError`
 * CONFLICT, NOT_FOUND, and INVALID_INPUT; every mapping must pass the error,
 * its field list, and its metadata flag to `canonicalConflict` unchanged, and
 * rethrow when that maps nothing. `create` maps its errors itself.
 */

const taskId = "22222222-2222-4222-8222-222222222222";
const listId = "33333333-3333-4333-8333-333333333333";
const labelId = "44444444-4444-4444-8444-444444444444";
const childIdA = "77777777-7777-4777-8777-777777777777";
const itemIdA = "88888888-8888-4888-8888-888888888888";
const instant = "2026-11-27T10:00:00.000Z";
const positionKey = positionKeyFromLegacySortKey(1024);
const CODES = ["CONFLICT", "NOT_FOUND", "INVALID_INPUT"] as const;

const current = {
  id: taskId,
  title: "Old",
  notes: null,
  plannedMinutes: null,
  plannedStartMinutes: null,
  priority: "none",
  plannedDate: "2026-11-28",
  backlogWeekStart: null,
  positionKey,
  sortKey: 1024,
  completedAt: null,
  revision: 5n,
  version: 3
} as unknown as Task;

function mutation(kind: string, fields: Record<string, unknown>): SyncMutation {
  return syncMutationSchema.parse({
    schemaVersion: 1,
    mutationId: "11111111-1111-4111-8111-111111111111",
    clientId: "55555555-5555-4555-8555-555555555555",
    clientSequence: "1",
    taskId,
    baseRevision: kind === "create" ? null : "5",
    kind,
    ...fields
  });
}

/** A context whose every canonical capability throws `error`. */
function contextFor(error: unknown, syncTask: Record<string, unknown> = {}) {
  const throwing = vi.fn(async () => {
    throw error;
  });
  const settled = {
    mutationId: "settled",
    status: "rejected" as const,
    reason: "invalid" as const
  };
  const canonicalConflict = vi.fn<TaskMutationContext["canonicalConflict"]>(async () => settled);
  const storeResult = vi.fn<TaskMutationContext["storeResult"]>(async (result) => result);
  const application = new Proxy({}, { get: () => throwing });
  const context = {
    transaction: {},
    ownerId: "66666666-6666-4666-8666-666666666666",
    canonical: { application, principal: {} },
    advanced: { application, principal: {} },
    loadTask: vi.fn(async () => null),
    latestTaskChange: vi.fn(async () => null),
    currentTaskView: vi.fn(async () => null),
    currentSyncTask: vi.fn(async () => ({
      listId: null,
      labels: [],
      dueDate: null,
      dueTime: null,
      ...syncTask
    })),
    canonicalConflict,
    storeResult
  } as unknown as TaskMutationContext;
  return { context, canonicalConflict, storeResult, throwing, settled };
}

async function apply(context: TaskMutationContext, value: SyncMutation, task: Task = current) {
  const handler = SYNC_MUTATION_HANDLERS[value.kind] as {
    target: "new-task" | "active-task";
    apply(context: TaskMutationContext, mutation: SyncMutation, current?: Task): Promise<unknown>;
  };
  return handler.target === "new-task"
    ? handler.apply(context, value)
    : handler.apply(context, value, task);
}

type Case = {
  name: string;
  mutation: SyncMutation;
  task?: Task;
  syncTask?: Record<string, unknown>;
  capability: string;
  fields: string[];
  /** The third `canonicalConflict` argument; undefined means the default, false. */
  includeMetadata: boolean | undefined;
};

const cases: Case[] = [
  {
    name: "patch: task fields",
    mutation: mutation("patch", { values: { title: "New" }, expected: { title: "Old" } }),
    capability: "update",
    fields: ["task"],
    includeMetadata: false
  },
  {
    name: "patch: Timeline start",
    mutation: mutation("patch", {
      values: { plannedStartMinutes: 600 },
      expected: { plannedStartMinutes: null }
    }),
    capability: "setTimeline",
    fields: ["task"],
    includeMetadata: false
  },
  {
    name: "patch: set due date",
    mutation: mutation("patch", {
      values: { dueDate: "2026-12-01", dueTime: null },
      expected: { dueDate: null, dueTime: null }
    }),
    capability: "setDue",
    fields: ["task"],
    includeMetadata: true
  },
  {
    name: "patch: clear due date",
    mutation: mutation("patch", {
      values: { dueDate: null, dueTime: null },
      expected: { dueDate: "2026-12-01", dueTime: "09:00" }
    }),
    syncTask: { dueDate: "2026-12-01", dueTime: "09:00" },
    capability: "clearDue",
    fields: ["task"],
    includeMetadata: true
  },
  {
    name: "set-completion",
    mutation: mutation("set-completion", { completed: true }),
    capability: "setCompleted",
    fields: ["completion"],
    includeMetadata: undefined
  },
  {
    name: "correct-completed-timeline",
    mutation: mutation("correct-completed-timeline", {
      plannedStartMinutes: 540,
      plannedMinutes: 30,
      completedAt: instant,
      previousPlannedStartMinutes: null,
      previousPlannedMinutes: null,
      previousCompletedAt: instant
    }),
    task: { ...current, completedAt: new Date(instant) } as Task,
    capability: "correctCompletedTimeline",
    fields: ["plannedStartMinutes", "plannedMinutes", "completion"],
    includeMetadata: undefined
  },
  {
    name: "place",
    mutation: mutation("place", {
      plannedDate: "2026-11-29",
      backlogWeekStart: null,
      positionKey,
      previousPlannedDate: "2026-11-28",
      previousBacklogWeekStart: null,
      previousPositionKey: positionKey,
      beforeId: null,
      afterId: null
    }),
    capability: "move",
    fields: ["placement"],
    includeMetadata: undefined
  },
  {
    name: "assign-list: List",
    mutation: mutation("assign-list", { listId, previousListId: null, expectedListVersion: 2 }),
    capability: "assignOrganization",
    fields: ["listId"],
    includeMetadata: true
  },
  {
    name: "assign-list: Braindump",
    mutation: mutation("assign-list", { listId: null, previousListId: listId }),
    syncTask: { listId },
    capability: "assignOrganization",
    fields: ["listId"],
    includeMetadata: true
  },
  {
    name: "set-labels",
    mutation: mutation("set-labels", {
      labels: [{ id: labelId, name: "Calls" }],
      previousLabelIds: []
    }),
    capability: "assignLabels",
    fields: ["labels"],
    includeMetadata: true
  },
  {
    name: "delete",
    mutation: mutation("delete", {}),
    capability: "trash",
    fields: ["lifecycle"],
    includeMetadata: undefined
  },
  {
    name: "checklist-add",
    mutation: mutation("checklist-add", {
      items: [{ itemId: itemIdA, taskId: childIdA, title: "Pack" }],
      afterId: null,
      beforeId: null,
      childListId: null,
      affectedTaskIds: [childIdA]
    }),
    capability: "applyChecklistTasksV3",
    fields: ["checklist"],
    includeMetadata: true
  },
  {
    name: "checklist-remove",
    mutation: mutation("checklist-remove", {
      childTaskId: childIdA,
      affectedTaskIds: [childIdA]
    }),
    capability: "applyChecklistTasksV3",
    fields: ["checklist"],
    includeMetadata: true
  }
];

/**
 * Kinds that settle some of these codes themselves, before `canonicalConflict`: a reorder of a
 * child that left is applied, a restore of a child deleted forever is `deleted`, and a split or
 * group refusal names its rule. `planner-sync-server/checklists.test.ts` covers their mapping.
 */
const SELF_MAPPING_KINDS = new Set([
  "create",
  "checklist-reorder",
  "checklist-restore",
  "split-duration",
  "group-as-checklist"
]);

describe("canonical error mapping per handler", () => {
  it("covers every kind that passes these codes through", () => {
    expect(new Set(cases.map(({ mutation: value }) => value.kind))).toEqual(
      new Set(Object.keys(SYNC_MUTATION_HANDLERS).filter((kind) => !SELF_MAPPING_KINDS.has(kind)))
    );
  });

  for (const testCase of cases) {
    for (const code of CODES) {
      it(`${testCase.name}: passes ${code} with its fields and metadata flag`, async () => {
        const error = new ApplicationError(code, "Stubbed failure.");
        const { context, canonicalConflict, throwing, settled } = contextFor(
          error,
          testCase.syncTask
        );

        await expect(apply(context, testCase.mutation, testCase.task)).resolves.toBe(settled);
        expect(throwing).toHaveBeenCalledTimes(1);
        expect(canonicalConflict).toHaveBeenCalledTimes(1);
        const [passedError, fields, includeMetadata] = canonicalConflict.mock.calls[0]!;
        expect(passedError).toBe(error);
        expect(fields).toEqual(testCase.fields);
        expect(includeMetadata).toBe(testCase.includeMetadata);
      });
    }

    it(`${testCase.name}: rethrows an error the mapping does not settle`, async () => {
      const error = new ApplicationError("UNAVAILABLE", "Stubbed failure.");
      const { context, canonicalConflict } = contextFor(error, testCase.syncTask);
      canonicalConflict.mockResolvedValueOnce(null);
      await expect(apply(context, testCase.mutation, testCase.task)).rejects.toBe(error);
    });
  }
});

describe("create error mapping", () => {
  const create = mutation("create", {
    task: {
      id: taskId,
      title: "New",
      notes: null,
      plannedMinutes: null,
      plannedStartMinutes: null,
      priority: "none",
      plannedDate: "2026-11-28",
      backlogWeekStart: null,
      dueDate: null,
      dueTime: null,
      positionKey
    }
  });

  it.each([
    ["CONFLICT", { status: "conflict", reason: "already-exists", fields: [], serverTask: null }],
    ["NOT_FOUND", { status: "conflict", reason: "already-exists", fields: [], serverTask: null }],
    ["INVALID_INPUT", { status: "rejected", reason: "invalid" }]
  ] as const)("settles ApplicationError %s", async (code, outcome) => {
    const { context, storeResult } = contextFor(new ApplicationError(code, "Stubbed failure."));
    await apply(context, create);
    expect(storeResult).toHaveBeenCalledTimes(1);
    expect(storeResult.mock.calls[0]![0]).toMatchObject({
      mutationId: create.mutationId,
      ...outcome
    });
  });

  it("settles a task conflict as already-exists and rethrows anything else", async () => {
    const conflict = contextFor(new TaskConflictError());
    await apply(conflict.context, create);
    expect(conflict.storeResult.mock.calls[0]![0]).toMatchObject({
      status: "conflict",
      reason: "already-exists"
    });

    const unavailable = new ApplicationError("UNAVAILABLE", "Stubbed failure.");
    const failing = contextFor(unavailable);
    await expect(apply(failing.context, create)).rejects.toBe(unavailable);
    expect(failing.storeResult).not.toHaveBeenCalled();
  });
});

describe("references to a List or label that changed elsewhere (ADR 0055)", () => {
  const assignment = mutation("assign-list", {
    listId,
    previousListId: null,
    expectedListVersion: 2
  });
  const labelling = mutation("set-labels", {
    labels: [{ id: labelId, name: "Calls" }],
    previousLabelIds: []
  });

  it.each([
    ["a removed List", assignment, new TaskListNotFoundError(listId), "deleted", ["listId"]],
    ["a removed label", labelling, new TaskLabelReferenceNotFoundError(), "deleted", ["labels"]],
    [
      "an archived label",
      labelling,
      new TaskLabelReferenceArchivedError(),
      "changed-field",
      ["labels"]
    ]
  ] as const)(
    "settles %s as a conflict that keeps the task",
    async (_, value, error, reason, fields) => {
      const { context, canonicalConflict, storeResult } = contextFor(error);
      await apply(context, value);
      expect(canonicalConflict).not.toHaveBeenCalled();
      expect(storeResult).toHaveBeenCalledTimes(1);
      expect(storeResult.mock.calls[0]![0]).toMatchObject({
        mutationId: value.mutationId,
        status: "conflict",
        reason,
        fields,
        serverTask: { listId: null, labels: [] }
      });
    }
  );
});
