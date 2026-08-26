import {
  TaskListNotFoundError,
  TaskVersionConflictError,
  type TaskRepositoryDatabase,
  type TaskView
} from "@uredan/db";
import { TASK_NOTES_MAX_LENGTH, TASK_TITLE_MAX_LENGTH } from "@uredan/application";
import { describe, expect, it, vi } from "vitest";

import {
  createListMutationSchema,
  clearTaskDue,
  filterTaskLibrary,
  mutateTask,
  queryTaskLibrary,
  quickAddTaskMutationSchema,
  reorderOrganizationMutationSchema,
  reorderPlanningMutationSchema,
  setTaskDue,
  taskLibraryQuerySchema,
  taskSystemRequestHash,
  taskSystemRouteError,
  trashTask,
  type TaskSystemContext
} from "./task-system-server";

const ownerId = "10000000-0000-4000-8000-000000000001";
const firstTaskId = "11111111-1111-4111-8111-111111111111";
const secondTaskId = "22222222-2222-4222-8222-222222222222";
const thirdTaskId = "33333333-3333-4333-8333-333333333333";

function task(id: string, values: Partial<TaskView> = {}): TaskView {
  return {
    id,
    ownerId,
    title: `Task ${id.slice(0, 4)}`,
    notes: null,
    plannedMinutes: null,
    priority: "none",
    plannedDate: null,
    backlogWeekStart: null,
    sortKey: 1024,
    completedAt: null,
    rolloverCount: 0,
    version: 1,
    listId: null,
    organizationSortKey: 1024,
    dueDate: null,
    dueTime: null,
    createdAt: new Date("2026-08-01T08:00:00.000Z"),
    updatedAt: new Date("2026-08-01T08:00:00.000Z"),
    ...values,
    plannedStartMinutes: values.plannedStartMinutes ?? null,
    positionKey: values.positionKey ?? null,
    revision: values.revision ?? null,
    originKind: values.originKind ?? null,
    originUrl: values.originUrl ?? null,
    originEventId: values.originEventId ?? null
  };
}

describe("task-system command contracts", () => {
  it("accepts explicit List identity and order only with the paired removal proof", () => {
    const mutationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const restoreMutationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const listId = "44444444-4444-4444-8444-444444444444";

    expect(createListMutationSchema.safeParse({ mutationId, name: "Work" }).success).toBe(true);
    expect(
      createListMutationSchema.safeParse({
        mutationId,
        name: "Work",
        parentListId: listId
      }).success
    ).toBe(true);
    expect(
      createListMutationSchema.safeParse({
        mutationId,
        name: "Work",
        listId,
        restoreMutationId,
        sortKey: 2048
      }).success
    ).toBe(true);
    expect(createListMutationSchema.safeParse({ mutationId, name: "Work", listId }).success).toBe(
      false
    );
    expect(
      createListMutationSchema.safeParse({
        mutationId,
        name: "Work",
        restoreMutationId
      }).success
    ).toBe(false);
    expect(
      createListMutationSchema.safeParse({ mutationId, name: "Work", sortKey: 2048 }).success
    ).toBe(false);
  });

  it("requires the exact organization reorder version union", () => {
    const input = {
      mutationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      listId: null,
      taskIds: [firstTaskId, secondTaskId],
      expectedVersions: {
        [firstTaskId]: 0,
        [secondTaskId]: 2
      }
    };

    expect(reorderOrganizationMutationSchema.parse(input)).toEqual(input);
    expect(
      reorderOrganizationMutationSchema.safeParse({
        ...input,
        expectedVersions: { [firstTaskId]: 0 }
      }).success
    ).toBe(false);
    expect(
      reorderOrganizationMutationSchema.safeParse({
        ...input,
        expectedVersions: {
          ...input.expectedVersions,
          [thirdTaskId]: 1
        }
      }).success
    ).toBe(false);
  });

  it("requires the exact planning reorder version union", () => {
    const input = {
      mutationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      lists: [
        {
          plannedDate: "2026-08-10",
          backlogWeekStart: null,
          taskIds: [firstTaskId, secondTaskId]
        }
      ],
      expectedVersions: {
        [firstTaskId]: 0,
        [secondTaskId]: 2
      }
    };

    expect(reorderPlanningMutationSchema.parse(input)).toEqual(input);
    expect(
      reorderPlanningMutationSchema.safeParse({
        ...input,
        expectedVersions: { [firstTaskId]: 0 }
      }).success
    ).toBe(false);
    expect(
      reorderPlanningMutationSchema.safeParse({
        ...input,
        expectedVersions: {
          ...input.expectedVersions,
          [thirdTaskId]: 1
        }
      }).success
    ).toBe(false);
  });

  it("keeps Quick Add strict across placement and due axes", () => {
    const valid = {
      mutationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      title: "Plan launch",
      priority: "high" as const,
      listId: null,
      plannedDate: "2026-08-10",
      backlogWeekStart: null,
      dueDate: "2026-08-12",
      dueTime: "09:30"
    };

    expect(quickAddTaskMutationSchema.parse(valid)).toMatchObject(valid);
    expect(
      quickAddTaskMutationSchema.safeParse({
        ...valid,
        backlogWeekStart: "2026-08-10"
      }).success
    ).toBe(false);
    expect(
      quickAddTaskMutationSchema.safeParse({
        ...valid,
        dueDate: null,
        dueTime: "09:30"
      }).success
    ).toBe(false);
    expect(
      quickAddTaskMutationSchema.safeParse({
        ...valid,
        title: "x".repeat(TASK_TITLE_MAX_LENGTH + 1)
      }).success
    ).toBe(false);
    expect(
      quickAddTaskMutationSchema.safeParse({
        ...valid,
        notes: "x".repeat(TASK_NOTES_MAX_LENGTH + 1)
      }).success
    ).toBe(false);
  });

  it("hashes canonical command content independently of object key order", () => {
    expect(
      taskSystemRequestHash("tasks.update", {
        taskId: firstTaskId,
        values: { title: "Launch", priority: "high" }
      })
    ).toBe(
      taskSystemRequestHash("tasks.update", {
        values: { priority: "high", title: "Launch" },
        taskId: firstTaskId
      })
    );
    expect(
      taskSystemRequestHash("tasks.update", {
        taskId: firstTaskId,
        values: { title: "Different" }
      })
    ).not.toBe(
      taskSystemRequestHash("tasks.update", {
        taskId: firstTaskId,
        values: { title: "Launch" }
      })
    );
  });
});

function dueMutationHarness() {
  const database = {} as TaskRepositoryDatabase;
  const currentReminder = {
    id: "44444444-4444-4444-8444-444444444444",
    ownerId,
    taskId: firstTaskId,
    version: 1,
    scheduleVersion: 1,
    localDate: "2026-08-11",
    localTime: "09:00",
    timezone: "Europe/Zagreb",
    scheduleKind: "relative_to_due" as const,
    dueOffsetMinutes: 60,
    resolvedAt: new Date("2026-08-11T07:00:00.000Z"),
    resolution: "exact" as const,
    status: "scheduled" as const,
    deliveryKey: "44444444-4444-4444-8444-444444444444:v1",
    deliveredAt: null,
    suspensionReason: null,
    cancellationReason: null,
    deliveryClaimedAt: null,
    deliveryClaimToken: null,
    deliveryAttempts: 0,
    nextDeliveryAttemptAt: null,
    createdAt: new Date("2026-08-01T08:00:00.000Z"),
    updatedAt: new Date("2026-08-01T08:00:00.000Z")
  };
  const save = vi.fn().mockImplementation(async (_ownerId, value) => value);
  const reminderRepository = {
    getForTask: vi.fn().mockResolvedValue(currentReminder),
    save
  };
  const setDue = vi.fn(
    async (
      _ownerId: string,
      _taskId: string,
      input: { dueDate: string; dueTime: string | null },
      _options: unknown,
      afterChange?: (transaction: TaskRepositoryDatabase, updatedTask: TaskView) => Promise<void>
    ) => {
      const updated = task(firstTaskId, {
        dueDate: input.dueDate,
        dueTime: input.dueTime,
        version: 2
      });
      await afterChange?.(database, updated);
      return updated;
    }
  );
  const clearDue = vi.fn(
    async (
      _ownerId: string,
      _taskId: string,
      _options: unknown,
      afterChange?: (transaction: TaskRepositoryDatabase, updatedTask: TaskView) => Promise<void>
    ) => {
      const updated = task(firstTaskId, { version: 2 });
      await afterChange?.(database, updated);
      return updated;
    }
  );
  const repositories = {
    taskRepository: { setDue, clearDue },
    taskReminderRepository: reminderRepository
  };
  const repositoriesFor = vi.fn().mockReturnValue(repositories);
  const context = {
    ownerId,
    now: new Date("2026-08-10T08:00:00.000Z"),
    repositoriesFor,
    mutationReceiptRepository: {
      executeOnce: vi.fn(async (_ownerId, _input, execute) => ({
        replayed: false,
        result: await execute(database)
      }))
    }
  } as unknown as TaskSystemContext;
  return { clearDue, context, repositoriesFor, save, setDue };
}

describe("due-relative reminder mutation parity", () => {
  it.each([
    {
      path: "dedicated due command",
      run: (context: TaskSystemContext) =>
        setTaskDue(context, firstTaskId, {
          mutationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          expectedVersion: 1,
          dueDate: "2026-08-12",
          dueTime: "10:00"
        })
    },
    {
      path: "generic task action",
      run: (context: TaskSystemContext) =>
        mutateTask(context, firstTaskId, {
          action: "set_due",
          mutationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          expectedVersion: 1,
          dueDate: "2026-08-12",
          dueTime: "10:00"
        })
    }
  ])("reschedules through the same transaction on the $path", async ({ run }) => {
    const { context, repositoriesFor, save, setDue } = dueMutationHarness();

    await run(context);

    expect(setDue).toHaveBeenCalledWith(
      ownerId,
      firstTaskId,
      { dueDate: "2026-08-12", dueTime: "10:00" },
      { expectedVersion: 1 },
      expect.any(Function)
    );
    expect(repositoriesFor).toHaveBeenCalledWith(expect.anything());
    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        version: 2,
        localDate: "2026-08-12",
        localTime: "09:00",
        scheduleKind: "relative_to_due",
        dueOffsetMinutes: 60
      }),
      1
    );
  });

  it.each([
    {
      path: "dedicated due command",
      run: (context: TaskSystemContext) =>
        clearTaskDue(context, firstTaskId, {
          mutationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          expectedVersion: 1
        })
    },
    {
      path: "generic task action",
      run: (context: TaskSystemContext) =>
        mutateTask(context, firstTaskId, {
          action: "clear_due",
          mutationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          expectedVersion: 1
        })
    }
  ])("cancels through the same transaction on the $path", async ({ run }) => {
    const { clearDue, context, save } = dueMutationHarness();

    await run(context);

    expect(clearDue).toHaveBeenCalledWith(
      ownerId,
      firstTaskId,
      { expectedVersion: 1 },
      expect.any(Function)
    );
    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        version: 2,
        status: "cancelled",
        cancellationReason: "due_removed"
      }),
      1
    );
  });
});

function lifecycleMutationHarness() {
  const database = {} as TaskRepositoryDatabase;
  const currentReminder = {
    id: "44444444-4444-4444-8444-444444444444",
    ownerId,
    taskId: firstTaskId,
    version: 1,
    scheduleVersion: 1,
    localDate: "2026-08-11",
    localTime: "09:00",
    timezone: "Europe/Zagreb",
    scheduleKind: "exact" as const,
    dueOffsetMinutes: null,
    resolvedAt: new Date("2026-08-11T07:00:00.000Z"),
    resolution: "exact" as const,
    status: "scheduled" as const,
    deliveryKey: "44444444-4444-4444-8444-444444444444:v1",
    deliveredAt: null,
    suspensionReason: null,
    cancellationReason: null,
    deliveryClaimedAt: null,
    deliveryClaimToken: null,
    deliveryAttempts: 0,
    nextDeliveryAttemptAt: null,
    createdAt: new Date("2026-08-01T08:00:00.000Z"),
    updatedAt: new Date("2026-08-01T08:00:00.000Z")
  };
  const save = vi.fn().mockImplementation(async (_ownerId, value) => value);
  const reminderRepository = {
    getForTask: vi.fn().mockResolvedValue(currentReminder),
    save
  };
  const setCompletion = vi.fn(
    async (
      _ownerId: string,
      _taskId: string,
      _completed: boolean,
      _now: Date,
      _options: unknown,
      afterChange?: (transaction: TaskRepositoryDatabase, updatedTask: TaskView) => Promise<void>
    ) => {
      const updated = task(firstTaskId, {
        completedAt: new Date("2026-08-10T08:00:00.000Z"),
        version: 3
      });
      await afterChange?.(database, updated);
      return updated;
    }
  );
  const trash = vi.fn(
    async (
      _ownerId: string,
      _taskId: string,
      _options: unknown,
      afterChange?: (transaction: TaskRepositoryDatabase, updatedTask: TaskView) => Promise<void>
    ) => {
      const updated = task(firstTaskId, { version: 3 });
      await afterChange?.(database, updated);
      return updated;
    }
  );
  const repositories = {
    taskRepository: { setCompletion, trash },
    taskReminderRepository: reminderRepository
  };
  const repositoriesFor = vi.fn().mockReturnValue(repositories);
  const context = {
    ownerId,
    now: new Date("2026-08-10T08:00:00.000Z"),
    repositoriesFor,
    mutationReceiptRepository: {
      executeOnce: vi.fn(async (_ownerId, _input, execute) => ({
        replayed: false,
        result: await execute(database)
      }))
    }
  } as unknown as TaskSystemContext;
  return { context, repositoriesFor, save, setCompletion, trash };
}

describe("task lifecycle reminder mutation parity", () => {
  it("cancels completion reminders through the generic action transaction", async () => {
    const { context, repositoriesFor, save, setCompletion } = lifecycleMutationHarness();

    await mutateTask(context, firstTaskId, {
      action: "complete",
      mutationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      expectedVersion: 2,
      completed: true
    });

    expect(setCompletion).toHaveBeenCalledWith(
      ownerId,
      firstTaskId,
      true,
      expect.any(Date),
      { expectedVersion: 2 },
      expect.any(Function)
    );
    expect(repositoriesFor).toHaveBeenCalledWith(expect.anything());
    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        version: 2,
        status: "cancelled",
        cancellationReason: "task_completed"
      }),
      1
    );
  });

  it.each([
    {
      path: "dedicated Trash command",
      run: (context: TaskSystemContext) =>
        trashTask(context, firstTaskId, {
          mutationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          expectedVersion: 2
        })
    },
    {
      path: "generic task action",
      run: (context: TaskSystemContext) =>
        mutateTask(context, firstTaskId, {
          action: "trash",
          mutationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          expectedVersion: 2
        })
    }
  ])("cancels Trash reminders through the same transaction on the $path", async ({ run }) => {
    const { context, repositoriesFor, save, trash } = lifecycleMutationHarness();

    await run(context);

    expect(trash).toHaveBeenCalledWith(
      ownerId,
      firstTaskId,
      { expectedVersion: 2 },
      expect.any(Function)
    );
    expect(repositoriesFor).toHaveBeenCalledWith(expect.anything());
    expect(save).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        version: 2,
        status: "cancelled",
        cancellationReason: "task_trashed"
      }),
      1
    );
  });
});

describe("task-library filtering", () => {
  const today = "2026-08-10";
  const candidates = [
    task(firstTaskId, {
      title: "Overdue launch",
      dueDate: "2026-08-09",
      plannedDate: today
    }),
    task(secondTaskId, {
      title: "Due today",
      dueDate: today,
      plannedDate: today,
      organizationSortKey: 2048
    }),
    task(thirdTaskId, {
      title: "Planned today",
      plannedDate: today,
      organizationSortKey: 3072
    }),
    task("44444444-4444-4444-8444-444444444444", {
      title: "Completed today",
      plannedDate: today,
      completedAt: new Date("2026-08-10T09:00:00.000Z")
    })
  ];

  it("de-duplicates Today by canonical task and applies group precedence", () => {
    const query = taskLibraryQuerySchema.parse({
      view: "today",
      query: "",
      limit: 50
    });
    const page = filterTaskLibrary(candidates, query, today);

    expect(page.tasks.map(({ id }) => id)).toEqual([firstTaskId, secondTaskId, thirdTaskId]);
    expect(page.total).toBe(3);
    expect(page.nextCursor).toBeNull();
  });

  it("uses deterministic cursor pagination and search", () => {
    const firstPage = filterTaskLibrary(
      candidates,
      taskLibraryQuerySchema.parse({
        view: "today",
        query: "",
        limit: 2
      }),
      today
    );
    expect(firstPage.tasks).toHaveLength(2);
    expect(firstPage.nextCursor).not.toBeNull();

    const secondPage = filterTaskLibrary(
      candidates,
      taskLibraryQuerySchema.parse({
        view: "today",
        query: "",
        limit: 2,
        cursor: firstPage.nextCursor
      }),
      today
    );
    expect(secondPage.tasks.map(({ id }) => id)).toEqual([thirdTaskId]);
    expect(secondPage.total).toBe(3);
    expect(() =>
      filterTaskLibrary(
        candidates,
        taskLibraryQuerySchema.parse({
          view: "all",
          query: "",
          limit: 2,
          cursor: firstPage.nextCursor
        }),
        today
      )
    ).toThrow();

    const search = filterTaskLibrary(
      candidates,
      taskLibraryQuerySchema.parse({
        view: "all",
        query: "overdue",
        limit: 50
      }),
      today
    );
    expect(search.tasks.map(({ id }) => id)).toEqual([firstTaskId]);

    const listNameSearch = filterTaskLibrary(
      [task(firstTaskId, { listId: "55555555-5555-4555-8555-555555555555" })],
      taskLibraryQuerySchema.parse({
        view: "all",
        query: "launch list",
        limit: 50
      }),
      today,
      new Set(["55555555-5555-4555-8555-555555555555"])
    );
    expect(listNameSearch.tasks.map(({ id }) => id)).toEqual([firstTaskId]);
  });

  it("filters independent placement and due axes and validates sort keys", () => {
    const filtered = filterTaskLibrary(
      candidates,
      taskLibraryQuerySchema.parse({
        view: "all",
        query: "",
        placement: "planned",
        due: "overdue",
        sort: "due_asc",
        limit: 50
      }),
      today
    );
    expect(filtered.tasks.map(({ id }) => id)).toEqual([firstTaskId]);

    const prioritySorted = filterTaskLibrary(
      [
        task(firstTaskId, { priority: "low" }),
        task(secondTaskId, { priority: "high" }),
        task(thirdTaskId, { priority: "medium" })
      ],
      taskLibraryQuerySchema.parse({
        view: "all",
        query: "",
        sort: "priority_desc",
        limit: 50
      }),
      today
    );
    expect(prioritySorted.tasks.map(({ id }) => id)).toEqual([
      secondTaskId,
      thirdTaskId,
      firstTaskId
    ]);
    expect(
      taskLibraryQuerySchema.safeParse({
        view: "all",
        query: "",
        sort: "arbitrary_column",
        limit: 50
      }).success
    ).toBe(false);
  });

  it("executes structured List, date, multi-priority, and completion criteria", () => {
    const listId = "55555555-5555-4555-8555-555555555555";
    const completed = task(firstTaskId, {
      listId,
      priority: "high",
      plannedDate: "2026-08-06",
      dueDate: "2026-08-12",
      completedAt: new Date("2026-08-10T09:00:00.000Z")
    });
    const outsideDateRange = task(secondTaskId, {
      listId,
      priority: "medium",
      plannedDate: "2026-08-01",
      dueDate: "2026-08-12",
      completedAt: new Date("2026-08-10T10:00:00.000Z")
    });
    const active = task(thirdTaskId, {
      listId,
      priority: "high",
      plannedDate: "2026-08-06",
      dueDate: "2026-08-12"
    });

    const allBase = filterTaskLibrary(
      [completed, outsideDateRange, active],
      taskLibraryQuerySchema.parse({
        view: "all",
        filters: [
          { field: "list", operator: "is_any_of", ids: [listId] },
          {
            field: "planned_date",
            operator: "between",
            date: "2026-08-05",
            through: "2026-08-09"
          },
          { field: "due_date", operator: "after", date: "2026-08-10" },
          { field: "priority", values: ["medium", "high"] },
          { field: "completion", value: "completed" }
        ],
        limit: 50
      }),
      today
    );
    expect(allBase.tasks.map(({ id }) => id)).toEqual([firstTaskId]);

    const completedBase = filterTaskLibrary(
      [completed, outsideDateRange, active],
      taskLibraryQuerySchema.parse({
        view: "completed",
        filters: [
          { field: "list", operator: "is_any_of", ids: [listId] },
          { field: "planned_date", operator: "on", date: "2026-08-06" },
          { field: "completion", value: "completed" }
        ],
        limit: 50
      }),
      today
    );
    expect(completedBase.tasks.map(({ id }) => id)).toEqual([firstTaskId]);
  });

  it("applies owner-scoped label matches before cursor pagination", () => {
    const filtered = filterTaskLibrary(
      candidates,
      taskLibraryQuerySchema.parse({
        view: "all",
        labelIds: ["55555555-5555-4555-8555-555555555555", "66666666-6666-4666-8666-666666666666"],
        labelMatch: "all",
        limit: 1
      }),
      today,
      new Set(),
      new Set([secondTaskId, thirdTaskId])
    );

    expect(filtered.tasks).toHaveLength(1);
    expect(filtered.total).toBe(2);
    expect(filtered.nextCursor).not.toBeNull();
  });

  it("loads matching IDs before paging and task labels in one page-sized batch", async () => {
    const findMatchingTaskIds = vi.fn().mockResolvedValue([secondTaskId]);
    const listForTasks = vi.fn().mockResolvedValue([
      {
        taskId: secondTaskId,
        label: {
          id: "55555555-5555-4555-8555-555555555555",
          name: "Focus"
        }
      }
    ]);
    const getStatusesByTasks = vi
      .fn()
      .mockResolvedValue([{ taskId: secondTaskId, status: "paused" }]);
    const context = {
      ownerId,
      today,
      taskRepository: {},
      taskListRepository: {
        list: vi.fn().mockResolvedValue([]),
        getTasks: vi.fn().mockResolvedValue(candidates)
      },
      taskLabelRepository: {
        findMatchingTaskIds,
        listForTasks
      },
      taskChecklistRepository: {
        listProgressForTasks: vi
          .fn()
          .mockResolvedValue([{ taskId: secondTaskId, completed: 1, total: 3 }])
      },
      taskRecurrenceRepository: {
        getStatusesByTasks
      },
      taskReminderRepository: {
        listForTasks: vi.fn().mockResolvedValue([])
      }
    } as unknown as TaskSystemContext;

    const page = await queryTaskLibrary(
      context,
      taskLibraryQuerySchema.parse({
        view: "all",
        labelIds: ["55555555-5555-4555-8555-555555555555"],
        limit: 1
      })
    );

    expect(findMatchingTaskIds).toHaveBeenCalledWith(ownerId, {
      labelIds: ["55555555-5555-4555-8555-555555555555"],
      match: "any"
    });
    expect(listForTasks).toHaveBeenCalledWith(ownerId, [secondTaskId]);
    expect(getStatusesByTasks).toHaveBeenCalledWith(ownerId, [secondTaskId]);
    expect(page).toMatchObject({
      total: 1,
      nextCursor: null,
      labelsByTask: {
        [secondTaskId]: [{ id: "55555555-5555-4555-8555-555555555555", name: "Focus" }]
      },
      checklistProgressByTask: {
        [secondTaskId]: { completed: 1, total: 3 }
      },
      recurrenceStatusByTask: {
        [secondTaskId]: "paused"
      }
    });
  });

  it("searches assigned label names and checklist titles by owner before one page metadata read", async () => {
    const candidates = [task(firstTaskId), task(secondTaskId)];
    const findTaskIdsByName = vi.fn().mockResolvedValue([firstTaskId]);
    const findTaskIdsByTitle = vi.fn().mockResolvedValue([secondTaskId]);
    const listForTasks = vi.fn().mockResolvedValue([]);
    const listProgressForTasks = vi.fn().mockResolvedValue([
      { taskId: firstTaskId, completed: 2, total: 2, plannedMinutes: 30 },
      { taskId: secondTaskId, completed: 1, total: 4, plannedMinutes: 0 }
    ]);
    const getStatusesByTasks = vi
      .fn()
      .mockResolvedValue([{ taskId: firstTaskId, status: "active" }]);
    const context = {
      ownerId,
      today,
      taskRepository: {},
      taskListRepository: {
        list: vi.fn().mockResolvedValue([]),
        getTasks: vi.fn().mockResolvedValue(candidates)
      },
      taskLabelRepository: {
        findTaskIdsByName,
        listForTasks
      },
      taskChecklistRepository: {
        findTaskIdsByTitle,
        listProgressForTasks
      },
      taskRecurrenceRepository: {
        getStatusesByTasks
      },
      taskReminderRepository: {
        listForTasks: vi.fn().mockResolvedValue([])
      }
    } as unknown as TaskSystemContext;

    const page = await queryTaskLibrary(
      context,
      taskLibraryQuerySchema.parse({
        view: "all",
        query: "release signal",
        limit: 50
      })
    );

    expect(findTaskIdsByName).toHaveBeenCalledWith(ownerId, "release signal");
    expect(findTaskIdsByTitle).toHaveBeenCalledWith(ownerId, "release signal");
    expect(listForTasks).toHaveBeenCalledWith(ownerId, [firstTaskId, secondTaskId]);
    expect(listProgressForTasks).toHaveBeenCalledWith(ownerId, [firstTaskId, secondTaskId]);
    expect(getStatusesByTasks).toHaveBeenCalledWith(ownerId, [firstTaskId, secondTaskId]);
    expect(page.tasks.map(({ id }) => id)).toEqual([firstTaskId, secondTaskId]);
    expect(page.checklistProgressByTask).toEqual({
      [firstTaskId]: { completed: 2, total: 2, plannedMinutes: 30 },
      [secondTaskId]: { completed: 1, total: 4, plannedMinutes: 0 }
    });
    expect(page.recurrenceStatusByTask).toEqual({
      [firstTaskId]: "active"
    });
  });

  it("uses the repository-bounded query without materializing List task collections", async () => {
    const queryLibraryPage = vi.fn().mockResolvedValue({
      tasks: [task(firstTaskId)],
      total: 2,
      nextOffset: 1
    });
    const getTasks = vi.fn();
    const context = {
      ownerId,
      today,
      taskRepository: { queryLibraryPage },
      taskListRepository: {
        list: vi.fn(),
        getTasks
      },
      taskLabelRepository: {
        listForTasks: vi.fn().mockResolvedValue([])
      },
      taskChecklistRepository: {
        listProgressForTasks: vi.fn().mockResolvedValue([])
      },
      taskRecurrenceRepository: {
        getStatusesByTasks: vi.fn().mockResolvedValue([])
      },
      taskReminderRepository: {
        listForTasks: vi.fn().mockResolvedValue([])
      }
    } as unknown as TaskSystemContext;

    const page = await queryTaskLibrary(
      context,
      taskLibraryQuerySchema.parse({
        view: "all",
        query: "launch",
        priority: "high",
        sort: "created_desc",
        limit: 1
      })
    );

    expect(queryLibraryPage).toHaveBeenCalledWith(ownerId, {
      view: "all",
      query: "launch",
      priorities: ["high"],
      labelMatch: "any",
      sort: "created_desc",
      today,
      limit: 1
    });
    expect(getTasks).not.toHaveBeenCalled();
    expect(page.tasks.map(({ id }) => id)).toEqual([firstTaskId]);
    expect(page.total).toBe(2);
    expect(page.nextCursor).not.toBeNull();
  });

  it("returns active and completed List sections in deterministic order", () => {
    const page = filterTaskLibrary(
      [
        task(firstTaskId, { organizationSortKey: 2048 }),
        task(secondTaskId, { organizationSortKey: 1024 }),
        task(thirdTaskId, {
          completedAt: new Date("2026-08-09T09:00:00.000Z")
        }),
        task("44444444-4444-4444-8444-444444444444", {
          completedAt: new Date("2026-08-10T09:00:00.000Z")
        })
      ],
      taskLibraryQuerySchema.parse({
        view: "list",
        listId: "55555555-5555-4555-8555-555555555555",
        query: "",
        limit: 50
      }),
      today
    );

    expect(page.tasks.map(({ id }) => id)).toEqual([
      secondTaskId,
      firstTaskId,
      "44444444-4444-4444-8444-444444444444",
      thirdTaskId
    ]);
  });

  it("treats an unrestricted label view as active and completed", () => {
    const labelId = "55555555-5555-4555-8555-555555555555";
    const candidates = [
      task(firstTaskId),
      task(secondTaskId, { completedAt: new Date("2026-08-10T09:00:00.000Z") }),
      task(thirdTaskId)
    ];
    const matchingLabelTaskIds = new Set([firstTaskId, secondTaskId]);
    const query = (completion?: "active" | "completed") =>
      taskLibraryQuerySchema.parse({
        view: "all",
        filters: [
          { field: "label", operator: "has_any", ids: [labelId] },
          ...(completion ? [{ field: "completion", value: completion }] : [])
        ],
        limit: 50
      });

    expect(
      filterTaskLibrary(candidates, query(), today, new Set(), matchingLabelTaskIds).tasks.map(
        ({ id }) => id
      )
    ).toEqual([firstTaskId, secondTaskId]);
    expect(
      filterTaskLibrary(
        candidates,
        query("active"),
        today,
        new Set(),
        matchingLabelTaskIds
      ).tasks.map(({ id }) => id)
    ).toEqual([firstTaskId]);
    expect(
      filterTaskLibrary(
        candidates,
        query("completed"),
        today,
        new Set(),
        matchingLabelTaskIds
      ).tasks.map(({ id }) => id)
    ).toEqual([secondTaskId]);
  });

  it("sorts titles A–Z with a deterministic ID tie-breaker", () => {
    const page = filterTaskLibrary(
      [
        task(firstTaskId, { title: "zebra" }),
        task(secondTaskId, { title: "Alpha" }),
        task(thirdTaskId, { title: "alpha" })
      ],
      taskLibraryQuerySchema.parse({
        view: "all",
        query: "",
        sort: "title_asc",
        limit: 50
      }),
      today
    );

    expect(page.tasks.map(({ id }) => id)).toEqual([secondTaskId, thirdTaskId, firstTaskId]);
  });
});

describe("task-system error contract", () => {
  it("returns structured version conflicts with the authoritative task", async () => {
    const current = task(firstTaskId, {
      positionKey: "a0",
      revision: 42n,
      version: 4,
      originKind: "google_calendar",
      originUrl: "https://calendar.google.com/calendar/event?eid=current"
    });
    const response = taskSystemRouteError(new TaskVersionConflictError(3, current));

    expect(response.status).toBe(409);
    const payload = await response.json();
    expect(payload).toMatchObject({
      code: "version_conflict",
      expectedVersion: 3,
      currentVersion: 4,
      task: {
        id: firstTaskId,
        version: 4,
        origin: {
          kind: "google_calendar",
          externalHref: "https://calendar.google.com/calendar/event?eid=current"
        }
      }
    });
    expect(payload.task).not.toHaveProperty("ownerId");
    expect(payload.task).not.toHaveProperty("positionKey");
    expect(payload.task).not.toHaveProperty("revision");
  });

  it("does not expose foreign List identifiers in 404 responses", async () => {
    const response = taskSystemRouteError(
      new TaskListNotFoundError("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      code: "list_not_found",
      error: "The List was not found."
    });
  });

  it("maps application errors without exposing domain details", async () => {
    const error = Object.assign(new Error("Secret persistence detail"), {
      name: "ApplicationError",
      code: "CONFLICT",
      details: { ownerId }
    });
    const response = taskSystemRouteError(error);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      code: "task_conflict",
      error: "The requested item changed. Refresh and try again."
    });
  });

  it("returns a safe actionable error for an oversized mapped import preview", async () => {
    const error = Object.assign(new Error("Internal transport detail"), {
      name: "ApplicationError",
      code: "INVALID_INPUT",
      details: {
        reason: "import_preview_too_large",
        ownerId
      }
    });
    const response = taskSystemRouteError(error);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      code: "import_preview_too_large",
      error: "The mapped import preview is too large. Split the import into smaller files."
    });
  });
});
