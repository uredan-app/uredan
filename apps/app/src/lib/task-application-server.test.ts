import { ApplicationError } from "@uredan/application";
import {
  TaskListConflictError,
  TaskListNotFoundError,
  type TaskList,
  type TaskRecurrenceSeriesView,
  type TaskView
} from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  canonicalDue,
  canonicalOrganization,
  canonicalPlacement,
  createBrowserTaskApplication,
  nativePlacement
} from "./task-application-server";
import { taskSystemRouteError, type TaskSystemContext } from "./task-system-server";

const ownerId = "99999999-9999-4999-8999-999999999999";
const taskId = "11111111-1111-4111-8111-111111111111";
const secondTaskId = "55555555-5555-4555-8555-555555555555";
const listId = "22222222-2222-4222-8222-222222222222";
const seriesId = "33333333-3333-4333-8333-333333333333";
const reminderId = "44444444-4444-4444-8444-444444444444";
const mutationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const restoreMutationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function task(values: Partial<TaskView> = {}): TaskView {
  return {
    id: taskId,
    ownerId,
    title: "Plan launch",
    notes: "Prepare the brief",
    plannedMinutes: 45,
    priority: "high",
    plannedDate: "2026-08-10",
    backlogWeekStart: null,
    sortKey: 2048,
    completedAt: null,
    rolloverCount: 1,
    version: 2,
    listId,
    organizationSortKey: 3072,
    dueDate: "2026-08-12",
    dueTime: "09:30",
    createdAt: new Date("2026-08-01T08:00:00.000Z"),
    updatedAt: new Date("2026-08-02T09:00:00.000Z"),
    ...values,
    plannedStartMinutes: values.plannedStartMinutes ?? null,
    positionKey: values.positionKey ?? null,
    revision: values.revision ?? null,
    originKind: values.originKind ?? null,
    originUrl: values.originUrl ?? null,
    originEventId: values.originEventId ?? null
  };
}

function list(values: Partial<TaskList> = {}): TaskList {
  return {
    id: listId,
    ownerId,
    name: "Work",
    icon: null,
    colorToken: null,
    parentListId: values.parentListId ?? null,
    sortKey: 4096,
    archivedAt: null,
    version: 3,
    createdAt: new Date("2026-08-01T08:00:00.000Z"),
    updatedAt: new Date("2026-08-02T09:00:00.000Z"),
    ...values
  };
}

type ExecuteOnce = TaskSystemContext["mutationReceiptRepository"]["executeOnce"];

function receiptExecutor() {
  return vi.fn<ExecuteOnce>(async (_owner, _input, mutation) => ({
    replayed: false,
    result: await mutation({} as never)
  }));
}

function contextWith(
  options: {
    baseTaskRepository?: Record<string, unknown>;
    baseListRepository?: Record<string, unknown>;
    baseChecklistRepository?: Record<string, unknown>;
    baseLabelRepository?: Record<string, unknown>;
    baseRecurrenceRepository?: Record<string, unknown>;
    baseReminderRepository?: Record<string, unknown>;
    baseAttachmentRepository?: Record<string, unknown>;
    transactionTaskRepository?: Record<string, unknown>;
    transactionListRepository?: Record<string, unknown>;
    transactionChecklistRepository?: Record<string, unknown>;
    transactionLabelRepository?: Record<string, unknown>;
    transactionRecurrenceRepository?: Record<string, unknown>;
    transactionReminderRepository?: Record<string, unknown>;
    transactionAttachmentRepository?: Record<string, unknown>;
    executeOnce?: ReturnType<typeof receiptExecutor>;
    getReceipt?: TaskSystemContext["mutationReceiptRepository"]["get"];
  } = {}
) {
  const suppliedBaseTaskRepository = options.baseTaskRepository ?? {};
  const baseTaskRepository = {
    getByIdIncludingTrash: vi.fn(async (...args: unknown[]) => {
      const getById = suppliedBaseTaskRepository.getById;
      return typeof getById === "function" ? getById(...args) : null;
    }),
    getTrashPage: vi.fn().mockResolvedValue({ tasks: [], nextCursor: null }),
    ...suppliedBaseTaskRepository
  };
  const baseListRepository = options.baseListRepository ?? {};
  const baseChecklistRepository = {
    getParentForLinkedTask: vi.fn().mockResolvedValue(null),
    getParentsForLinkedTasks: vi.fn().mockResolvedValue([]),
    listProgressForTasks: vi.fn().mockResolvedValue([]),
    ...(options.baseChecklistRepository ?? {})
  };
  const baseLabelRepository = options.baseLabelRepository ?? {};
  const baseRecurrenceRepository = options.baseRecurrenceRepository ?? {};
  const baseReminderRepository = {
    listForTasks: vi.fn().mockResolvedValue([]),
    ...(options.baseReminderRepository ?? {})
  };
  const baseAttachmentRepository = {
    listPreviewsForTasks: vi.fn().mockResolvedValue([]),
    ...(options.baseAttachmentRepository ?? {})
  };
  const transactionTaskRepository = options.transactionTaskRepository
    ? {
        getByIdIncludingTrash: baseTaskRepository.getByIdIncludingTrash,
        getTrashPage: baseTaskRepository.getTrashPage,
        ...options.transactionTaskRepository
      }
    : baseTaskRepository;
  const transactionListRepository = options.transactionListRepository ?? baseListRepository;
  const transactionChecklistRepository = options.transactionChecklistRepository
    ? { ...baseChecklistRepository, ...options.transactionChecklistRepository }
    : baseChecklistRepository;
  const transactionLabelRepository = options.transactionLabelRepository ?? baseLabelRepository;
  const transactionRecurrenceRepository =
    options.transactionRecurrenceRepository ?? baseRecurrenceRepository;
  const transactionReminderRepository = options.transactionReminderRepository
    ? {
        listForTasks: baseReminderRepository.listForTasks,
        ...options.transactionReminderRepository
      }
    : baseReminderRepository;
  const transactionAttachmentRepository =
    options.transactionAttachmentRepository ?? baseAttachmentRepository;
  const executeOnce = options.executeOnce ?? receiptExecutor();
  const repositoriesFor = vi.fn(() => ({
    taskRepository: transactionTaskRepository,
    taskListRepository: transactionListRepository,
    taskChecklistRepository: transactionChecklistRepository,
    taskLabelRepository: transactionLabelRepository,
    taskRecurrenceRepository: transactionRecurrenceRepository,
    taskReminderRepository: transactionReminderRepository,
    taskAttachmentRepository: transactionAttachmentRepository
  }));
  const context = {
    ownerId,
    today: "2026-08-10",
    taskRepository: baseTaskRepository,
    taskListRepository: baseListRepository,
    taskChecklistRepository: baseChecklistRepository,
    taskLabelRepository: baseLabelRepository,
    taskRecurrenceRepository: baseRecurrenceRepository,
    taskReminderRepository: baseReminderRepository,
    taskAttachmentRepository: baseAttachmentRepository,
    mutationReceiptRepository: {
      executeOnce,
      get: options.getReceipt ?? vi.fn().mockResolvedValue(null)
    },
    repositoriesFor
  } as unknown as TaskSystemContext;

  return {
    context,
    executeOnce,
    repositoriesFor
  };
}

describe("browser TaskApplication composition", () => {
  it("maps native dimensions explicitly and emits a compatibility payload without owner data", async () => {
    expect(canonicalOrganization(null)).toEqual({ kind: "braindump" });
    expect(canonicalOrganization(listId)).toEqual({ kind: "list", listId });
    expect(canonicalPlacement("2026-08-10", null)).toEqual({
      kind: "planned_day",
      date: "2026-08-10"
    });
    expect(canonicalPlacement(null, "2026-08-10")).toEqual({
      kind: "weekly_backlog",
      weekStart: "2026-08-10"
    });
    expect(nativePlacement({ kind: "none" })).toEqual({
      plannedDate: null,
      backlogWeekStart: null
    });
    expect(canonicalDue("2026-08-12", null)).toEqual({
      date: "2026-08-12",
      time: null
    });

    const getById = vi.fn().mockResolvedValue(task());
    const { context } = contextWith({
      baseTaskRepository: { getById }
    });
    const browser = createBrowserTaskApplication(context);
    const result = await browser.application.get(browser.principal, { taskId });
    const payload = browser.serializeTask(result.task);

    expect(getById).toHaveBeenCalledWith(ownerId, taskId);
    // This read resolves checklist progress, so an absent checklist is reported as null.
    expect(payload.checklistPlannedMinutes).toBeNull();
    expect(payload).toMatchObject({
      id: taskId,
      listId,
      plannedDate: "2026-08-10",
      backlogWeekStart: null,
      dueDate: "2026-08-12",
      dueTime: "09:30",
      sortKey: 2048,
      organizationSortKey: 3072,
      createdAt: "2026-08-01T08:00:00.000Z",
      updatedAt: "2026-08-02T09:00:00.000Z"
    });
    expect(payload).not.toHaveProperty("ownerId");
  });

  it("keeps Google Calendar provenance in browser task payloads without changing task semantics", async () => {
    const sourceUrl = "https://calendar.google.com/calendar/event?eid=launch";
    const getById = vi
      .fn()
      .mockResolvedValue(task({ originKind: "google_calendar", originUrl: sourceUrl }));
    const { context } = contextWith({ baseTaskRepository: { getById } });
    const browser = createBrowserTaskApplication(context);
    const result = await browser.application.get(browser.principal, { taskId });

    expect(browser.serializeTask(result.task).origin).toEqual({
      kind: "google_calendar",
      externalHref: sourceUrl
    });
  });

  it("serializes a checklist parent for linked canonical tasks", async () => {
    const getById = vi.fn().mockResolvedValue(task());
    const getParentsForLinkedTasks = vi
      .fn()
      .mockResolvedValue([{ linkedTaskId: taskId, parentTaskId: secondTaskId, itemId: taskId }]);
    const { context } = contextWith({
      baseTaskRepository: { getById },
      baseChecklistRepository: { getParentsForLinkedTasks }
    });
    const browser = createBrowserTaskApplication(context);

    const result = await browser.application.get(browser.principal, { taskId });

    expect(browser.serializeTask(result.task)).toMatchObject({
      id: taskId,
      parentTaskId: secondTaskId
    });
  });

  it("keeps checklist title parity when a linked task is edited", async () => {
    const update = vi.fn().mockResolvedValue(task({ title: "Updated child", version: 3 }));
    const replace = vi.fn().mockResolvedValue({ items: [], taskVersion: 8 });
    const checklistItem = {
      id: taskId,
      ownerId,
      taskId: secondTaskId,
      linkedTaskId: taskId,
      title: "Plan launch",
      completed: false,
      sortKey: 1,
      version: 4,
      createdAt: new Date("2026-08-01T08:00:00.000Z"),
      updatedAt: new Date("2026-08-02T09:00:00.000Z")
    };
    const { context } = contextWith({
      transactionTaskRepository: {
        update,
        getById: vi.fn(async (_ownerId: string, requestedTaskId: string) =>
          requestedTaskId === secondTaskId ? task({ id: secondTaskId, version: 7 }) : task()
        )
      },
      transactionChecklistRepository: {
        getParentForLinkedTask: vi
          .fn()
          .mockResolvedValue({ parentTaskId: secondTaskId, itemId: taskId }),
        listForTask: vi.fn().mockResolvedValue([checklistItem]),
        replace
      },
      transactionRecurrenceRepository: { getOccurrencesByTasks: vi.fn().mockResolvedValue([]) }
    });
    const browser = createBrowserTaskApplication(context);

    const updated = await browser.application.update(browser.principal, {
      mutationId,
      taskId,
      expectedVersion: 2,
      changes: { title: "Updated child" }
    });

    expect(browser.serializeTask(updated.task)).not.toHaveProperty("checklistPlannedMinutes");
    expect(replace).toHaveBeenCalledWith(ownerId, secondTaskId, {
      expectedTaskVersion: 7,
      expectedItemVersions: { [taskId]: 4 },
      items: [
        {
          id: taskId,
          linkedTaskId: taskId,
          title: "Updated child",
          completed: false,
          version: 5
        }
      ]
    });
  });

  it("keeps checklist completion parity without leaking database row fields", async () => {
    const completedAt = new Date("2026-08-10T08:00:00.000Z");
    const setCompletion = vi.fn().mockResolvedValue(task({ completedAt, version: 3 }));
    const replace = vi.fn().mockResolvedValue({ items: [], taskVersion: 8 });
    const checklistItem = {
      id: taskId,
      ownerId,
      taskId: secondTaskId,
      linkedTaskId: taskId,
      title: "Plan launch",
      completed: false,
      sortKey: 1,
      version: 4,
      createdAt: new Date("2026-08-01T08:00:00.000Z"),
      updatedAt: new Date("2026-08-02T09:00:00.000Z")
    };
    const { context } = contextWith({
      transactionTaskRepository: {
        setCompletion,
        getById: vi.fn(async (_ownerId: string, requestedTaskId: string) =>
          requestedTaskId === secondTaskId ? task({ id: secondTaskId, version: 7 }) : task()
        )
      },
      transactionChecklistRepository: {
        getParentForLinkedTask: vi
          .fn()
          .mockResolvedValue({ parentTaskId: secondTaskId, itemId: taskId }),
        listForTask: vi.fn().mockResolvedValue([checklistItem]),
        replace
      },
      transactionRecurrenceRepository: { getOccurrenceByTask: vi.fn().mockResolvedValue(null) },
      transactionReminderRepository: { getForTask: vi.fn().mockResolvedValue(null) }
    });
    const browser = createBrowserTaskApplication(context);

    await browser.application.setCompleted(browser.principal, {
      mutationId,
      taskId,
      expectedVersion: 2,
      completed: true
    });

    expect(replace).toHaveBeenCalledWith(ownerId, secondTaskId, {
      expectedTaskVersion: 7,
      expectedItemVersions: { [taskId]: 4 },
      items: [
        {
          id: taskId,
          linkedTaskId: taskId,
          title: "Plan launch",
          completed: true,
          version: 5
        }
      ]
    });
  });

  it("reopens the previous recurring occurrence and moves its incomplete follower to Trash", async () => {
    let previous = task({
      completedAt: new Date("2026-08-10T08:00:00.000Z"),
      version: 2
    });
    const generated = task({
      id: secondTaskId,
      completedAt: null,
      plannedDate: "2026-08-11",
      version: 5
    });
    let generatedTrashed = false;
    const previousOccurrence = {
      taskId,
      ownerId,
      seriesId,
      sequence: 1,
      anchorDate: "2026-08-10",
      status: "completed" as const,
      version: 2,
      closedAt: new Date("2026-08-10T08:00:00.000Z"),
      createdAt: new Date("2026-08-09T08:00:00.000Z"),
      updatedAt: new Date("2026-08-10T08:00:00.000Z")
    };
    const currentSeries: TaskRecurrenceSeriesView = {
      id: seriesId,
      ownerId,
      status: "active",
      timezone: "Europe/Zagreb",
      anchorKind: "planned_date",
      rule: { kind: "daily", interval: 1, endsOn: null, occurrenceCount: null },
      template: {
        title: generated.title,
        notes: generated.notes,
        plannedMinutes: generated.plannedMinutes,
        plannedStartMinutes: null,
        priority: generated.priority,
        organization: { kind: "list", listId },
        labelIds: [],
        checklistTitles: [],
        reminder: null
      },
      version: 7,
      createdAt: new Date("2026-08-09T08:00:00.000Z"),
      updatedAt: new Date("2026-08-10T08:00:00.000Z"),
      exceptionDates: [],
      currentOccurrence: {
        ...previousOccurrence,
        taskId: secondTaskId,
        sequence: 2,
        anchorDate: "2026-08-11",
        status: "active",
        version: 1,
        closedAt: null
      }
    };
    const getTask = vi.fn(async (_ownerId: string, requestedTaskId: string) => {
      if (requestedTaskId === taskId) return previous;
      if (requestedTaskId === secondTaskId && !generatedTrashed) return generated;
      return null;
    });
    const trash = vi.fn(
      async (
        _ownerId: string,
        requestedTaskId: string,
        _options: unknown,
        afterChange?: (database: unknown) => Promise<void>
      ) => {
        expect(requestedTaskId).toBe(secondTaskId);
        generatedTrashed = true;
        await afterChange?.({});
        return { ...generated, version: 6, deletedAt: new Date("2026-08-10T09:00:00.000Z") };
      }
    );
    const setCompletion = vi.fn(
      async (_ownerId: string, requestedTaskId: string, completed: boolean) => {
        expect(requestedTaskId).toBe(taskId);
        expect(completed).toBe(false);
        previous = { ...previous, completedAt: null, version: 3 };
        return previous;
      }
    );
    const persistTransition = vi.fn(
      async (
        _ownerId: string,
        _seriesId: string,
        input: { occurrence: { kind: string; generatedTaskId: string } },
        applyEffects?: (database: unknown) => Promise<void>
      ) => {
        expect(input.occurrence).toMatchObject({
          kind: "reopen_completed",
          generatedTaskId: secondTaskId,
          previous: { taskId, sequence: 1, anchorDate: "2026-08-10" }
        });
        await applyEffects?.({});
        return {
          ...currentSeries,
          version: 8,
          currentOccurrence: {
            ...previousOccurrence,
            status: "active" as const,
            closedAt: null,
            version: 3
          }
        };
      }
    );
    const { context } = contextWith({
      transactionTaskRepository: { getById: getTask, trash, setCompletion },
      transactionRecurrenceRepository: {
        getOccurrenceByTask: vi.fn().mockResolvedValue(previousOccurrence),
        getById: vi.fn().mockResolvedValue(currentSeries),
        persistTransition
      },
      transactionReminderRepository: { getForTask: vi.fn().mockResolvedValue(null) }
    });
    const browser = createBrowserTaskApplication(context);

    await expect(
      browser.application.setCompleted(browser.principal, {
        mutationId,
        taskId,
        expectedVersion: 2,
        completed: false
      })
    ).resolves.toMatchObject({
      task: {
        id: taskId,
        version: 3,
        lifecycle: { state: "active" }
      }
    });

    expect(trash).toHaveBeenCalledWith(
      ownerId,
      secondTaskId,
      { expectedVersion: 5 },
      expect.any(Function)
    );
    expect(generatedTrashed).toBe(true);
    expect(setCompletion).toHaveBeenCalledWith(ownerId, taskId, false, expect.any(Date), {
      expectedVersion: 2
    });
  });

  it("cascades a parent List assignment to linked checklist tasks", async () => {
    const parent = task({ id: secondTaskId, version: 3, listId: null });
    const child = task({ id: taskId, version: 5, listId: listId });
    const assignTasks = vi.fn().mockResolvedValueOnce([parent]).mockResolvedValueOnce([child]);
    const { context } = contextWith({
      transactionTaskRepository: { getById: vi.fn().mockResolvedValue(child) },
      transactionListRepository: { assignTasks },
      transactionChecklistRepository: {
        getParentsForLinkedTasks: vi.fn().mockResolvedValue([]),
        listForTask: vi.fn().mockResolvedValue([{ linkedTaskId: taskId }])
      },
      transactionRecurrenceRepository: { getOccurrencesByTasks: vi.fn().mockResolvedValue([]) }
    });
    const browser = createBrowserTaskApplication(context);

    await browser.application.assignOrganization(browser.principal, {
      mutationId,
      taskIds: [secondTaskId],
      organization: { kind: "braindump" },
      expectedVersions: { [secondTaskId]: 2 }
    });

    expect(assignTasks).toHaveBeenNthCalledWith(
      2,
      ownerId,
      { taskIds: [taskId], listId: null },
      { expectedVersions: { [taskId]: 5 } }
    );
  });

  it("settles List assignment to an archived List as a conflict, and to a missing List as not found", async () => {
    // ADR 0055: a List archived elsewhere is a conflict on `listId` whatever version the caller
    // last read (409 in REST); only a List that no longer exists is missing (404).
    const assignTasks = vi.fn();
    const getById = vi
      .fn()
      .mockResolvedValueOnce(list({ archivedAt: new Date("2026-08-09T10:00:00.000Z") }))
      .mockResolvedValueOnce(null);
    const { context } = contextWith({
      baseListRepository: { getById, assignTasks },
      transactionListRepository: { getById, assignTasks },
      transactionRecurrenceRepository: { getOccurrencesByTasks: vi.fn().mockResolvedValue([]) }
    });
    const browser = createBrowserTaskApplication(context);
    const assign = () =>
      browser.application.assignOrganization(browser.principal, {
        mutationId,
        taskIds: [taskId],
        organization: { kind: "list", listId },
        // The version the caller read is current: the archive alone makes it a conflict.
        expectedListVersion: 3,
        expectedVersions: { [taskId]: 2 }
      });

    const archived = await assign().catch((error: unknown) => error);
    expect(archived).toBeInstanceOf(TaskListConflictError);
    const archivedResponse = taskSystemRouteError(archived);
    expect(archivedResponse.status).toBe(409);
    await expect(archivedResponse.json()).resolves.toMatchObject({ code: "list_conflict" });

    const missing = await assign().catch((error: unknown) => error);
    expect(missing).toBeInstanceOf(TaskListNotFoundError);
    expect(taskSystemRouteError(missing).status).toBe(404);
    expect(assignTasks).not.toHaveBeenCalled();
  });

  it("serializes batched checklist and recurrence metadata for canonical task queries", async () => {
    const getTasks = vi.fn().mockResolvedValue([task()]);
    const listProgressForTasks = vi
      .fn()
      .mockResolvedValue([{ taskId, completed: 1, total: 2, plannedMinutes: 65 }]);
    const getStatusesByTasks = vi.fn().mockResolvedValue([{ taskId, status: "paused" as const }]);
    const { context } = contextWith({
      baseListRepository: {
        list: vi.fn().mockResolvedValue([]),
        getTasks
      },
      baseChecklistRepository: {
        listProgressForTasks
      },
      baseLabelRepository: {
        listForTasks: vi.fn().mockResolvedValue([])
      },
      baseRecurrenceRepository: {
        getStatusesByTasks
      }
    });
    const browser = createBrowserTaskApplication(context);

    const result = await browser.application.query(browser.principal, {
      view: "all",
      query: "",
      limit: 50
    });

    expect(listProgressForTasks).toHaveBeenCalledWith(ownerId, [taskId]);
    expect(getStatusesByTasks).toHaveBeenCalledWith(ownerId, [taskId]);
    expect(result.tasks[0]).toMatchObject({
      id: taskId,
      checklistProgress: { completed: 1, total: 2 },
      recurrenceStatus: "paused"
    });
    expect(browser.serializeTask(result.tasks[0]!)).toMatchObject({
      id: taskId,
      checklistProgress: { completed: 1, total: 2 },
      checklistPlannedMinutes: 65,
      recurrenceStatus: "paused"
    });
  });

  it("pages planner reads and batches card metadata for each returned slice", async () => {
    const getPlannerRangePage = vi
      .fn()
      .mockResolvedValueOnce({
        tasks: [task()],
        nextCursor: { offset: 1, taskId, version: 2 }
      })
      .mockResolvedValueOnce({
        tasks: [task({ id: secondTaskId, title: "Second task" })],
        nextCursor: null
      });
    const listProgressForTasks = vi
      .fn()
      .mockResolvedValue([{ taskId, completed: 1, total: 2, plannedMinutes: 65 }]);
    const listForTasks = vi.fn().mockResolvedValue([
      {
        taskId,
        label: {
          id: "66666666-6666-4666-8666-666666666666",
          name: "Focus"
        }
      }
    ]);
    const getStatusesByTasks = vi.fn().mockResolvedValue([{ taskId, status: "active" as const }]);
    const { context } = contextWith({
      baseTaskRepository: { getPlannerRangePage },
      baseChecklistRepository: { listProgressForTasks },
      baseLabelRepository: { listForTasks },
      baseRecurrenceRepository: { getStatusesByTasks }
    });
    const browser = createBrowserTaskApplication(context);

    const first = await browser.application.list(browser.principal, {
      startDate: "2026-08-10",
      days: 7,
      limit: 1
    });

    expect(first.tasks).toHaveLength(1);
    expect(first.tasks[0]).toMatchObject({
      id: taskId,
      checklistProgress: { completed: 1, total: 2 },
      labels: [{ name: "Focus" }],
      recurrenceStatus: "active"
    });
    expect(first.nextCursor).toEqual(expect.any(String));
    expect(getPlannerRangePage).toHaveBeenNthCalledWith(1, ownerId, {
      startDate: "2026-08-10",
      days: 7,
      limit: 1
    });
    expect(listProgressForTasks).toHaveBeenCalledWith(ownerId, [taskId]);

    listProgressForTasks.mockResolvedValueOnce([]);
    listForTasks.mockResolvedValueOnce([]);
    getStatusesByTasks.mockResolvedValueOnce([]);
    const second = await browser.application.list(browser.principal, {
      startDate: "2026-08-10",
      days: 7,
      limit: 1,
      cursor: first.nextCursor!
    });

    expect(second.tasks.map(({ id }) => id)).toEqual([secondTaskId]);
    expect(second.nextCursor).toBeNull();
    expect(getPlannerRangePage).toHaveBeenNthCalledWith(2, ownerId, {
      startDate: "2026-08-10",
      days: 7,
      limit: 1,
      cursor: {
        offset: 1,
        taskId,
        version: 2
      }
    });
    expect(listProgressForTasks).toHaveBeenLastCalledWith(ownerId, [secondTaskId]);
  });

  it("executes a canonical command exactly once inside the receipt transaction", async () => {
    const baseCreate = vi.fn();
    const transactionCreate = vi.fn().mockResolvedValue(task({ version: 1 }));
    const executeOnce = receiptExecutor();
    const { context, repositoriesFor } = contextWith({
      baseTaskRepository: { createWithTaskSystemMetadata: baseCreate },
      transactionTaskRepository: {
        createWithTaskSystemMetadata: transactionCreate
      },
      executeOnce
    });
    const browser = createBrowserTaskApplication(context);

    const result = await browser.application.create(browser.principal, {
      mutationId,
      taskId,
      title: "Plan launch",
      notes: "Prepare the brief",
      plannedMinutes: 45,
      priority: "high",
      organization: { kind: "list", listId },
      placement: { kind: "planned_day", date: "2026-08-10" },
      due: { date: "2026-08-12", time: "09:30" }
    });

    expect(executeOnce).toHaveBeenCalledTimes(1);
    expect(repositoriesFor).toHaveBeenCalledTimes(1);
    expect(baseCreate).not.toHaveBeenCalled();
    expect(transactionCreate).toHaveBeenCalledTimes(1);
    expect(transactionCreate).toHaveBeenCalledWith(ownerId, {
      id: taskId,
      title: "Plan launch",
      notes: "Prepare the brief",
      plannedMinutes: 45,
      priority: "high",
      plannedDate: "2026-08-10",
      backlogWeekStart: null,
      listId,
      dueDate: "2026-08-12",
      dueTime: "09:30"
    });
    expect(executeOnce.mock.calls[0]?.[1]).toMatchObject({
      mutationId,
      operation: "tasks.create"
    });
    expect(result.task).toMatchObject({ id: taskId, version: 1 });
  });

  it("preserves an explicitly restored empty List identity and order", async () => {
    const restored = list({ version: 1 });
    const create = vi.fn().mockResolvedValue(restored);
    const getReceipt = vi.fn().mockResolvedValue({
      ownerId,
      mutationId: restoreMutationId,
      requestHash: "a".repeat(64),
      operation: "lists.remove",
      result: { resources: [{ id: restored.id, version: 3 }] },
      createdAt: new Date("2026-08-02T10:00:00.000Z")
    });
    const { context } = contextWith({
      transactionListRepository: { create },
      getReceipt
    });
    const browser = createBrowserTaskApplication(context);

    const result = await browser.application.createList(browser.principal, {
      mutationId,
      name: restored.name,
      listId: restored.id,
      restoreMutationId,
      sortKey: restored.sortKey
    });

    expect(getReceipt).toHaveBeenCalledWith(ownerId, restoreMutationId);
    expect(create).toHaveBeenCalledWith(ownerId, {
      id: restored.id,
      name: restored.name,
      sortKey: restored.sortKey
    });
    expect(result.list).toMatchObject({
      id: restored.id,
      name: restored.name,
      version: 1
    });
  });

  it.each([
    {
      invalidProof: "belongs to another owner",
      receiptOwnerId: "88888888-8888-4888-8888-888888888888",
      operation: "lists.remove",
      resources: [{ id: listId, version: 3 }]
    },
    {
      invalidProof: "belongs to another operation",
      receiptOwnerId: ownerId,
      operation: "lists.create",
      resources: [{ id: listId, version: 3 }]
    },
    {
      invalidProof: "names another List",
      receiptOwnerId: ownerId,
      operation: "lists.remove",
      resources: [{ id: secondTaskId, version: 3 }]
    },
    {
      invalidProof: "contains more than the exact removed List result",
      receiptOwnerId: ownerId,
      operation: "lists.remove",
      resources: [
        { id: listId, version: 3 },
        { id: secondTaskId, version: 2 }
      ]
    }
  ])(
    "rejects explicit List recreation when the removal proof $invalidProof",
    async ({ receiptOwnerId, operation, resources }) => {
      const create = vi.fn();
      const getReceipt = vi.fn().mockResolvedValue({
        ownerId: receiptOwnerId,
        mutationId: restoreMutationId,
        requestHash: "a".repeat(64),
        operation,
        result: { resources },
        createdAt: new Date("2026-08-02T10:00:00.000Z")
      });
      const { context } = contextWith({
        transactionListRepository: { create },
        getReceipt
      });
      const browser = createBrowserTaskApplication(context);

      await expect(
        browser.application.createList(browser.principal, {
          mutationId,
          name: "Work",
          listId,
          restoreMutationId,
          sortKey: 4096
        })
      ).rejects.toThrow("The List restore proof was invalid.");

      expect(getReceipt).toHaveBeenCalledWith(ownerId, restoreMutationId);
      expect(create).not.toHaveBeenCalled();
    }
  );

  it("returns the authoritative List removal count from the one canonical execution", async () => {
    const remove = vi.fn().mockResolvedValue({ unassignedTaskCount: 1 });
    const transactionTaskRepository = {
      getTrash: vi.fn().mockResolvedValue([])
    };
    const transactionListRepository = {
      getById: vi.fn().mockResolvedValue(list()),
      getTasks: vi.fn().mockResolvedValue([task()]),
      remove
    };
    const executeOnce = receiptExecutor();
    const { context } = contextWith({
      transactionTaskRepository,
      transactionListRepository,
      executeOnce
    });
    const browser = createBrowserTaskApplication(context);

    const result = await browser.application.removeList(browser.principal, {
      mutationId,
      listId,
      expectedVersion: 3,
      expectedTaskVersions: { [taskId]: 2 },
      unassignTasks: true
    });

    expect(executeOnce).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      listId,
      removed: true,
      version: 3,
      unassignedTaskCount: 1
    });
  });

  it.each([
    {
      operation: "lists.create_v4",
      retry: (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.createListV4(browser.principal, { mutationId, name: "Work" })
    },
    {
      operation: "lists.update_v4",
      retry: (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.updateListV4(browser.principal, {
          mutationId,
          listId,
          expectedVersion: 3,
          name: "Work",
          icon: null,
          colorToken: null,
          parentListId: null
        })
    },
    {
      operation: "lists.archive_v4",
      retry: (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.archiveListV4(browser.principal, {
          mutationId,
          listId,
          expectedVersion: 3
        })
    },
    {
      operation: "lists.restore_v4",
      retry: (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.restoreListV4(browser.principal, {
          mutationId,
          listId,
          expectedVersion: 3
        })
    }
  ])(
    "returns the committed List when a $operation retry replays its receipt",
    async ({ operation, retry }) => {
      // A client that lost the response retries with the same idempotency key: the receipt
      // replays the committed List instead of running the command again.
      const committed = list({ version: 4 });
      const getById = vi.fn().mockResolvedValue(committed);
      const executeOnce = vi.fn<ExecuteOnce>(async () => ({
        replayed: true,
        result: { resources: [{ id: listId, version: 4 }] }
      }));
      const { context } = contextWith({ baseListRepository: { getById }, executeOnce });

      const result = await retry(createBrowserTaskApplication(context));

      expect(executeOnce.mock.calls[0]?.[1]).toMatchObject({ mutationId, operation });
      expect(getById).toHaveBeenCalledWith(ownerId, listId);
      expect(result).toMatchObject({ list: { id: listId, name: "Work", version: 4 } });
    }
  );

  it("returns the committed task when a Timeline correction retry replays its receipt", async () => {
    const committed = task({ version: 3, completedAt: new Date("2026-08-10T10:00:00.000Z") });
    const getById = vi.fn().mockResolvedValue(committed);
    const executeOnce = vi.fn<ExecuteOnce>(async () => ({
      replayed: true,
      result: { resources: [{ id: taskId, version: 3 }] }
    }));
    const { context } = contextWith({ baseTaskRepository: { getById }, executeOnce });
    const browser = createBrowserTaskApplication(context);

    const result = await browser.application.correctCompletedTimeline(browser.principal, {
      mutationId,
      taskId,
      expectedVersion: 2,
      plannedStartMinutes: 540,
      plannedMinutes: 45
    });

    expect(executeOnce.mock.calls[0]?.[1]).toMatchObject({
      mutationId,
      operation: "tasks.correct_completed_timeline"
    });
    expect(result.task).toMatchObject({ id: taskId, version: 3 });
  });

  it("returns the committed Lists when a lists.reorder_v4 retry replays its receipt", async () => {
    const secondListId = "66666666-6666-4666-8666-666666666666";
    const lists = new Map([
      [listId, list({ version: 4, sortKey: 1024 })],
      [secondListId, list({ id: secondListId, name: "Home", version: 2, sortKey: 2048 })]
    ]);
    const getById = vi.fn(async (_owner: string, id: string) => lists.get(id) ?? null);
    const executeOnce = vi.fn<ExecuteOnce>(async () => ({
      replayed: true,
      result: {
        resources: [
          { id: listId, version: 4 },
          { id: secondListId, version: 2 }
        ]
      }
    }));
    const { context } = contextWith({ baseListRepository: { getById }, executeOnce });
    const browser = createBrowserTaskApplication(context);

    const result = await browser.application.reorderListsV4(browser.principal, {
      mutationId,
      listIds: [listId, secondListId],
      parentByListId: { [listId]: null, [secondListId]: null },
      expectedVersions: { [listId]: 3, [secondListId]: 1 }
    });

    expect(executeOnce.mock.calls[0]?.[1]).toMatchObject({
      mutationId,
      operation: "lists.reorder_v4"
    });
    expect(result.lists.map(({ id, version }) => ({ id, version }))).toEqual([
      { id: listId, version: 4 },
      { id: secondListId, version: 2 }
    ]);
  });

  it("restores the base repositories after a transaction failure", async () => {
    const baseGet = vi.fn().mockResolvedValue(task());
    const transactionCreate = vi.fn().mockRejectedValue(new Error("write failed"));
    const { context } = contextWith({
      baseTaskRepository: { getById: baseGet },
      transactionTaskRepository: {
        createWithTaskSystemMetadata: transactionCreate,
        getById: vi.fn()
      }
    });
    const browser = createBrowserTaskApplication(context);

    await expect(
      browser.application.create(browser.principal, {
        mutationId,
        title: "Plan launch",
        notes: null,
        plannedMinutes: null,
        priority: "none",
        organization: { kind: "braindump" },
        placement: { kind: "none" },
        due: null
      })
    ).rejects.toThrow("write failed");
    await expect(browser.application.get(browser.principal, { taskId })).resolves.toMatchObject({
      task: { id: taskId }
    });
    expect(baseGet).toHaveBeenCalledTimes(1);
  });

  it("rejects a recurrence-linked historical occurrence before a core complete", async () => {
    const setCompletion = vi.fn();
    const getOccurrenceByTask = vi.fn().mockResolvedValue({
      taskId,
      seriesId,
      status: "completed"
    });
    const { context } = contextWith({
      transactionTaskRepository: { setCompletion },
      transactionRecurrenceRepository: { getOccurrenceByTask }
    });
    const browser = createBrowserTaskApplication(context);

    await expect(
      browser.application.setCompleted(browser.principal, {
        mutationId,
        taskId,
        expectedVersion: 2,
        completed: true
      })
    ).rejects.toMatchObject({
      name: "ApplicationError",
      code: "CONFLICT",
      details: {
        requiredCapability: "recurrence.apply",
        seriesId,
        occurrenceId: taskId
      }
    });
    expect(getOccurrenceByTask).toHaveBeenCalledWith(ownerId, taskId);
    expect(setCompletion).not.toHaveBeenCalled();
  });

  it("rejects Trash for a recurrence-linked historical occurrence before the core mutation", async () => {
    const trash = vi.fn();
    const getOccurrenceByTask = vi.fn().mockResolvedValue({
      taskId,
      seriesId,
      status: "completed"
    });
    const { context } = contextWith({
      transactionTaskRepository: { trash },
      transactionRecurrenceRepository: { getOccurrenceByTask }
    });
    const browser = createBrowserTaskApplication(context);

    await expect(
      browser.application.trash(browser.principal, {
        mutationId,
        taskId,
        expectedVersion: 2
      })
    ).rejects.toMatchObject({
      name: "ApplicationError",
      code: "CONFLICT",
      details: {
        requiredCapability: "recurrence.apply",
        seriesId,
        occurrenceId: taskId
      }
    });
    expect(getOccurrenceByTask).toHaveBeenCalledWith(ownerId, taskId);
    expect(trash).not.toHaveBeenCalled();
  });

  it.each([
    {
      operation: "complete",
      mutate: async (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.setCompleted(browser.principal, {
          mutationId,
          taskId,
          expectedVersion: 2,
          completed: true
        })
    },
    {
      operation: "reopen",
      mutate: async (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.setCompleted(browser.principal, {
          mutationId,
          taskId,
          expectedVersion: 2,
          completed: false
        })
    },
    {
      operation: "Trash",
      mutate: async (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.trash(browser.principal, {
          mutationId,
          taskId,
          expectedVersion: 2
        })
    }
  ])("allows ordinary $operation after recurrence detaches the task", async ({ mutate }) => {
    const setCompletion = vi.fn().mockResolvedValue(task({ version: 3 }));
    const trash = vi.fn().mockResolvedValue({
      ...task({ version: 3 }),
      deletedAt: new Date("2026-08-10T08:00:00.000Z")
    });
    const getOccurrenceByTask = vi.fn().mockResolvedValue({
      taskId,
      seriesId,
      status: "detached"
    });
    const { context } = contextWith({
      transactionTaskRepository: { setCompletion, trash },
      transactionRecurrenceRepository: { getOccurrenceByTask },
      transactionReminderRepository: {
        getForTask: vi.fn().mockResolvedValue(null)
      }
    });
    const browser = createBrowserTaskApplication(context);

    await expect(mutate(browser)).resolves.toMatchObject({
      task: { id: taskId, version: 3 }
    });
    expect(getOccurrenceByTask).toHaveBeenCalledWith(ownerId, taskId);
    expect(setCompletion.mock.calls.length + trash.mock.calls.length).toBe(1);
  });

  it.each([
    {
      operation: "update",
      mutate: async (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.update(browser.principal, {
          mutationId,
          taskId,
          expectedVersion: 2,
          changes: { title: "Changed history" }
        })
    },
    {
      operation: "move",
      mutate: async (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.move(browser.principal, {
          mutationId,
          taskId,
          expectedVersion: 2,
          placement: { kind: "planned_day", date: "2026-08-11" }
        })
    },
    {
      operation: "set due",
      mutate: async (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.setDue(browser.principal, {
          mutationId,
          taskId,
          expectedVersion: 2,
          due: { date: "2026-08-12", time: null }
        })
    },
    {
      operation: "clear due",
      mutate: async (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.clearDue(browser.principal, {
          mutationId,
          taskId,
          expectedVersion: 2
        })
    },
    {
      operation: "restore",
      mutate: async (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.restore(browser.principal, {
          mutationId,
          taskId,
          expectedVersion: 2
        })
    },
    {
      operation: "assign organization",
      mutate: async (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.assignOrganization(browser.principal, {
          mutationId,
          taskIds: [taskId],
          organization: { kind: "braindump" },
          expectedVersions: { [taskId]: 2 }
        })
    },
    {
      operation: "reorder organization",
      mutate: async (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.reorderOrganization(browser.principal, {
          mutationId,
          taskIds: [taskId],
          organization: { kind: "braindump" },
          expectedVersions: { [taskId]: 2 }
        })
    },
    {
      operation: "reorder planning",
      mutate: async (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.reorder(browser.principal, {
          mutationId,
          lists: [{ placement: { kind: "none" }, taskIds: [taskId] }],
          expectedVersions: { [taskId]: 2 }
        })
    }
  ])("locks a closed recurrence occurrence against core $operation", async ({ mutate }) => {
    const getOccurrencesByTasks = vi.fn().mockResolvedValue([
      {
        taskId,
        seriesId,
        status: "completed"
      }
    ]);
    const { context } = contextWith({
      transactionRecurrenceRepository: { getOccurrencesByTasks }
    });
    const browser = createBrowserTaskApplication(context);

    await expect(mutate(browser)).rejects.toMatchObject({
      name: "ApplicationError",
      code: "CONFLICT",
      details: {
        conflictKind: "recurrence_history_locked",
        seriesId,
        occurrenceId: taskId,
        occurrenceStatus: "completed"
      }
    });
    expect(getOccurrencesByTasks).toHaveBeenCalledWith(ownerId, [taskId]);
  });

  it.each(["active", "detached"])(
    "keeps ordinary edits available for a recurrence occurrence in %s state",
    async (status) => {
      const update = vi.fn().mockResolvedValue(task({ title: "Current edit", version: 3 }));
      const getOccurrencesByTasks = vi.fn().mockResolvedValue([
        {
          taskId,
          seriesId,
          status
        }
      ]);
      const { context } = contextWith({
        transactionTaskRepository: { update },
        transactionRecurrenceRepository: { getOccurrencesByTasks }
      });
      const browser = createBrowserTaskApplication(context);

      await expect(
        browser.application.update(browser.principal, {
          mutationId,
          taskId,
          expectedVersion: 2,
          changes: { title: "Current edit" }
        })
      ).resolves.toMatchObject({
        task: { id: taskId, title: "Current edit", version: 3 }
      });
      expect(update).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    {
      operation: "completion",
      cancellationReason: "task_completed",
      mutate: async (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.setCompleted(browser.principal, {
          mutationId,
          taskId,
          expectedVersion: 2,
          completed: true
        })
    },
    {
      operation: "Trash",
      cancellationReason: "task_trashed",
      mutate: async (browser: ReturnType<typeof createBrowserTaskApplication>) =>
        browser.application.trash(browser.principal, {
          mutationId,
          taskId,
          expectedVersion: 2
        })
    }
  ])(
    "cancels a non-recurring task reminder in the same receipt transaction as $operation",
    async ({ cancellationReason, mutate }) => {
      const completedTask = task({
        completedAt: new Date("2026-08-10T08:00:00.000Z"),
        version: 3
      });
      const trashedTask = {
        ...task({ version: 3 }),
        deletedAt: new Date("2026-08-10T08:00:00.000Z")
      };
      const setCompletion = vi.fn(async (...args: unknown[]) => {
        const afterChange = args[5] as
          ((database: never, changedTask: TaskView) => Promise<void>) | undefined;
        await afterChange?.({} as never, completedTask);
        return completedTask;
      });
      const trash = vi.fn(async (...args: unknown[]) => {
        const afterChange = args[3] as
          ((database: never, changedTask: TaskView) => Promise<void>) | undefined;
        await afterChange?.({} as never, trashedTask);
        return trashedTask;
      });
      const getForTask = vi.fn().mockResolvedValue({
        id: reminderId,
        taskId,
        ownerId,
        version: 1,
        scheduleVersion: 1,
        localDate: "2026-08-10",
        localTime: "09:30",
        timezone: "Europe/Zagreb",
        resolvedAt: new Date("2026-08-10T07:30:00.000Z"),
        resolution: "exact",
        status: "scheduled",
        deliveryKey: `${reminderId}:v1`,
        deliveredAt: null,
        suspensionReason: null,
        cancellationReason: null,
        createdAt: new Date("2026-08-01T08:00:00.000Z"),
        updatedAt: new Date("2026-08-02T09:00:00.000Z")
      });
      const save = vi.fn().mockImplementation(async (_ownerId, reminder) => reminder);
      const { context, executeOnce, repositoriesFor } = contextWith({
        transactionTaskRepository: { setCompletion, trash },
        transactionRecurrenceRepository: {
          getOccurrenceByTask: vi.fn().mockResolvedValue(null)
        },
        transactionReminderRepository: { getForTask, save }
      });
      const browser = createBrowserTaskApplication(context);

      await mutate(browser);

      expect(executeOnce).toHaveBeenCalledTimes(1);
      expect(repositoriesFor).toHaveBeenCalledTimes(2);
      expect(getForTask).toHaveBeenCalledWith(ownerId, taskId, { forUpdate: true });
      expect(save).toHaveBeenCalledWith(
        ownerId,
        expect.objectContaining({
          id: reminderId,
          taskId,
          version: 2,
          scheduleVersion: 2,
          status: "cancelled",
          cancellationReason
        }),
        1
      );
      expect(
        Math.min(
          setCompletion.mock.invocationCallOrder[0] ?? Infinity,
          trash.mock.invocationCallOrder[0] ?? Infinity
        )
      ).toBeLessThan(save.mock.invocationCallOrder[0] ?? 0);
    }
  );

  it("serializes a recurrence lifecycle conflict as a stable browser error", async () => {
    const response = taskSystemRouteError(
      new ApplicationError(
        "CONFLICT",
        "This recurring task must be changed through its recurrence series.",
        {
          requiredCapability: "recurrence.apply",
          seriesId,
          occurrenceId: taskId
        }
      )
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "This recurring task must be changed through its recurrence series.",
      code: "recurrence_transition_required",
      requiredCapability: "recurrence.apply",
      seriesId,
      occurrenceId: taskId
    });
  });

  it("serializes a closed recurrence history conflict as a stable browser error", async () => {
    const response = taskSystemRouteError(
      new ApplicationError("CONFLICT", "A closed recurring occurrence cannot be changed.", {
        conflictKind: "recurrence_history_locked",
        seriesId,
        occurrenceId: taskId,
        occurrenceStatus: "completed"
      })
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "A closed recurring occurrence cannot be changed.",
      code: "recurrence_history_locked",
      seriesId,
      occurrenceId: taskId,
      occurrenceStatus: "completed"
    });
  });

  it("serializes a changed generated occurrence as a stable recurrence Undo conflict", async () => {
    const response = taskSystemRouteError(
      new ApplicationError(
        "CONFLICT",
        "Undo is no longer available because the generated occurrence changed.",
        {
          conflictKind: "recurrence_undo_generated_occurrence_changed",
          seriesId,
          occurrenceId: taskId
        }
      )
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "Undo is no longer available because the generated occurrence changed.",
      code: "recurrence_undo_conflict",
      seriesId,
      occurrenceId: taskId
    });
  });
});
