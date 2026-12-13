import { describe, expect, it, vi } from "vitest";

import {
  addTaskAttachmentOutputSchema,
  addTaskAttachmentV2OutputSchema,
  ApplicationError,
  AUTOMATIC_DURATION_FALLBACK_MINUTES,
  removeTaskAttachmentOutputSchema,
  removeTaskAttachmentV2OutputSchema,
  TASK_TITLE_MAX_LENGTH,
  createBrowserPrincipal,
  createMcpPrincipal,
  createTaskApplication,
  type PersonalTask as Task,
  type TaskApplicationPorts,
  type TaskIdempotencyPort,
  type TaskListV4
} from "../src";

const ownerId = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const secondTaskId = "22222222-2222-4222-8222-222222222223";
const listId = "33333333-3333-4333-8333-333333333333";
const mutationId = "44444444-4444-4444-8444-444444444444";
const attachmentId = "55555555-5555-4555-8555-555555555555";
const now = new Date("2026-07-28T22:30:00.000Z");

const task: Task = {
  id: taskId,
  version: 3,
  title: "Review the day",
  notes: null,
  plannedMinutes: 20,
  priority: "medium",
  organization: { kind: "braindump" },
  placement: { kind: "planned_day", date: "2026-07-29" },
  due: { date: "2026-07-30", time: null },
  lifecycle: {
    state: "active",
    completedAt: null,
    trashedAt: null
  },
  rolloverCount: 0,
  createdAt: "2026-07-28T08:00:00.000Z",
  updatedAt: "2026-07-29T08:00:00.000Z"
};

const list: TaskListV4 = {
  id: listId,
  name: "Launch",
  icon: "briefcase",
  colorToken: "blue",
  parentListId: null,
  version: 2,
  archivedAt: null,
  createdAt: "2026-07-28T08:00:00.000Z",
  updatedAt: "2026-07-29T08:00:00.000Z"
};

const executeIdempotently: TaskIdempotencyPort["execute"] = async (_input, mutation) => mutation();

function createPorts(overrides: Partial<TaskApplicationPorts> = {}): TaskApplicationPorts {
  return {
    profiles: {
      ensure: vi.fn().mockResolvedValue({ timezone: "Europe/Zagreb" })
    },
    entitlements: {
      evaluate: vi.fn().mockResolvedValue({ canWrite: true })
    },
    rollover: {
      run: vi.fn().mockResolvedValue(undefined)
    },
    idempotency: {
      execute: vi.fn(executeIdempotently) as unknown as TaskIdempotencyPort["execute"]
    },
    attachments: {
      list: vi.fn().mockResolvedValue({
        attachments: [],
        nextCursor: null,
        total: 0
      }),
      add: vi.fn().mockResolvedValue({
        id: attachmentId,
        taskId,
        taskTitle: task.title,
        taskCompleted: false,
        taskTrashed: false,
        filename: "garden.jpg",
        contentType: "image/jpeg",
        sizeBytes: 1024,
        createdAt: "2026-07-29T08:00:00.000Z"
      }),
      remove: vi.fn().mockResolvedValue(true)
    },
    tasks: {
      list: vi.fn().mockResolvedValue({
        tasks: [
          {
            ...task,
            checklistProgress: null,
            labels: [],
            recurrenceStatus: null,
            reminder: null
          }
        ],
        nextCursor: null
      }),
      query: vi.fn().mockResolvedValue({
        tasks: [
          {
            ...task,
            checklistProgress: null,
            labels: [],
            recurrenceStatus: "active",
            reminder: null
          }
        ],
        nextCursor: null,
        total: 1
      }),
      get: vi.fn().mockResolvedValue(task),
      listRecentDurationExamples: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue(task),
      update: vi.fn().mockResolvedValue(task),
      unlinkCalendarOrigin: vi.fn().mockResolvedValue({ ...task, version: 4 }),
      setCompleted: vi.fn().mockResolvedValue({
        ...task,
        version: 4,
        lifecycle: {
          state: "completed",
          completedAt: "2026-07-29T08:00:00.000Z",
          trashedAt: null
        }
      }),
      move: vi.fn().mockResolvedValue(task),
      reorder: vi.fn().mockResolvedValue([task]),
      assignOrganization: vi.fn().mockResolvedValue([task]),
      reorderOrganization: vi.fn().mockResolvedValue([task]),
      setDue: vi.fn().mockResolvedValue(task),
      clearDue: vi.fn().mockResolvedValue({ ...task, due: null }),
      getTimeline: vi.fn().mockResolvedValue({
        date: "2026-07-29",
        entries: [
          {
            taskId,
            taskVersion: 3,
            plannedDate: "2026-07-29",
            plannedStartMinutes: 540,
            plannedMinutes: 20,
            dueTime: null
          }
        ]
      }),
      setTimeline: vi.fn().mockResolvedValue({
        entry: {
          taskId,
          taskVersion: 4,
          plannedDate: "2026-07-29",
          plannedStartMinutes: 555,
          plannedMinutes: 20,
          dueTime: null
        }
      }),
      correctCompletedTimeline: vi.fn().mockResolvedValue({
        ...task,
        version: 4,
        plannedMinutes: 30,
        lifecycle: {
          state: "completed",
          completedAt: "2026-07-29T09:30:00.000Z",
          trashedAt: null
        }
      }),
      trash: vi.fn().mockResolvedValue({
        ...task,
        version: 4,
        lifecycle: {
          state: "trashed",
          completedAt: null,
          trashedAt: "2026-07-29T08:00:00.000Z"
        }
      }),
      restore: vi.fn().mockResolvedValue(task),
      delete: vi.fn().mockResolvedValue(true)
    },
    lists: {
      list: vi.fn().mockResolvedValue([list]),
      create: vi.fn().mockResolvedValue(list),
      update: vi.fn().mockResolvedValue(list),
      archive: vi.fn().mockResolvedValue({
        ...list,
        version: 3,
        archivedAt: "2026-07-29T08:00:00.000Z"
      }),
      restore: vi.fn().mockResolvedValue(list),
      reorder: vi.fn().mockResolvedValue([list]),
      createWithId: vi.fn().mockResolvedValue(list),
      updateFields: vi.fn().mockResolvedValue(list),
      move: vi.fn().mockResolvedValue(list),
      remove: vi.fn().mockResolvedValue({
        listId,
        removed: true,
        version: 2,
        unassignedTaskCount: 0
      })
    },
    clock: () => now,
    ...overrides
  };
}

describe("task application service", () => {
  it("shares owner-scoped attachment reads and mutations across browser and MCP adapters", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);
    const principal = createMcpPrincipal(
      ownerId,
      ["tasks:read", "tasks:write", "tasks:delete"],
      "test-client"
    );

    await expect(application.listAttachments(principal, { category: "photos" })).resolves.toEqual({
      attachments: [],
      nextCursor: null,
      total: 0
    });
    await expect(
      application.addAttachment(principal, {
        attachmentId,
        taskId,
        source: { kind: "image_url", url: "https://images.example.test/garden.jpg" }
      })
    ).resolves.toEqual({
      attachment: expect.objectContaining({ id: attachmentId, taskId, contentType: "image/jpeg" })
    });
    await expect(application.removeAttachment(principal, { attachmentId })).resolves.toEqual({
      attachmentId,
      removed: true
    });
    expect(ports.attachments?.list).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({ category: "photos", query: "", limit: 50 })
    );
    expect(ports.attachments?.add).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({ attachmentId, taskId })
    );
    expect(ports.attachments?.remove).toHaveBeenCalledWith(ownerId, { attachmentId });

    await expect(
      application.removeAttachment(
        createMcpPrincipal(ownerId, ["tasks:write"], "write-only-client"),
        { attachmentId }
      )
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });
  it("reports the task version an attachment write leaves through the v2 capabilities", async () => {
    const reportingPorts = createPorts();
    const attachments = reportingPorts.attachments!;
    const added = await attachments.add(ownerId, {
      attachmentId,
      taskId,
      source: { kind: "image_url", url: "https://images.example.test/garden.jpg" }
    });
    // A retried transaction reports again; its later report wins.
    vi.mocked(attachments.add).mockImplementation(async (_owner, _input, observer) => {
      observer?.onTaskVersion({ previousTaskVersion: 2, taskVersion: 3 });
      observer?.onTaskVersion({ previousTaskVersion: 3, taskVersion: 4 });
      return added;
    });
    vi.mocked(attachments.remove).mockImplementation(async (_owner, _input, observer) => {
      observer?.onTaskVersion({ previousTaskVersion: 5, taskVersion: 5 });
      return true;
    });
    const application = createTaskApplication(reportingPorts);
    const principal = createMcpPrincipal(ownerId, ["tasks:write", "tasks:delete"], "test-client");
    const addInput = {
      attachmentId,
      taskId,
      source: { kind: "image_url", url: "https://images.example.test/garden.jpg" }
    };

    await expect(application.addAttachmentV2(principal, addInput)).resolves.toEqual({
      attachment: expect.objectContaining({ id: attachmentId, taskId }),
      previousTaskVersion: 3,
      taskVersion: 4
    });
    await expect(application.removeAttachmentV2(principal, { attachmentId })).resolves.toEqual({
      attachmentId,
      removed: true,
      previousTaskVersion: 5,
      taskVersion: 5
    });
    expect(attachments.add).toHaveBeenLastCalledWith(
      ownerId,
      expect.objectContaining({ attachmentId, taskId }),
      { onTaskVersion: expect.any(Function) }
    );
    expect(attachments.remove).toHaveBeenLastCalledWith(
      ownerId,
      { attachmentId },
      { onTaskVersion: expect.any(Function) }
    );

    // The originals pass no observer and keep their results.
    await expect(application.addAttachment(principal, addInput)).resolves.toEqual({
      attachment: expect.objectContaining({ id: attachmentId })
    });
    expect(attachments.add).toHaveBeenLastCalledWith(
      ownerId,
      expect.objectContaining({ attachmentId })
    );
    await expect(application.removeAttachment(principal, { attachmentId })).resolves.toEqual({
      attachmentId,
      removed: true
    });
    expect(attachments.remove).toHaveBeenLastCalledWith(ownerId, { attachmentId });

    vi.mocked(attachments.remove).mockResolvedValue(false);
    await expect(application.removeAttachmentV2(principal, { attachmentId })).rejects.toMatchObject(
      { code: "NOT_FOUND" }
    );
    await expect(
      application.removeAttachmentV2(createMcpPrincipal(ownerId, ["tasks:write"], "write-only"), {
        attachmentId
      })
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("keeps the original attachment results strict and puts the version only in v2", () => {
    const attachment = {
      id: attachmentId,
      taskId,
      taskTitle: "Garden",
      taskCompleted: false,
      taskTrashed: false,
      filename: "garden.jpg",
      contentType: "image/jpeg",
      sizeBytes: 1024,
      createdAt: "2026-07-29T08:00:00.000Z"
    };
    const removed = { attachmentId, removed: true };
    const versions = { previousTaskVersion: 1, taskVersion: 2 };

    // An MCP client validating against a cached tool list keeps receiving what it expects.
    expect(addTaskAttachmentOutputSchema.safeParse({ attachment, ...versions }).success).toBe(
      false
    );
    expect(removeTaskAttachmentOutputSchema.safeParse({ ...removed, ...versions }).success).toBe(
      false
    );
    expect(addTaskAttachmentV2OutputSchema.safeParse({ attachment, ...versions }).success).toBe(
      true
    );
    expect(removeTaskAttachmentV2OutputSchema.safeParse({ ...removed, ...versions }).success).toBe(
      true
    );
    // Both versions are required: a client cannot tell whether to adopt a version alone.
    expect(addTaskAttachmentV2OutputSchema.safeParse({ attachment, taskVersion: 2 }).success).toBe(
      false
    );
    expect(
      removeTaskAttachmentV2OutputSchema.safeParse({ ...removed, taskVersion: 2 }).success
    ).toBe(false);
    expect(addTaskAttachmentV2OutputSchema.safeParse({ attachment }).success).toBe(false);
    expect(removeTaskAttachmentV2OutputSchema.safeParse(removed).success).toBe(false);
  });

  it("keeps timeline placement and planning preferences behind their canonical scopes", async () => {
    const ports = createPorts({
      profiles: {
        ensure: vi.fn().mockResolvedValue({
          timezone: "Europe/Zagreb",
          workingHoursStartMinutes: null,
          workingHoursEndMinutes: null,
          planningIncrementMinutes: null,
          dailyCapacityMinutes: null,
          automaticDurationEnabled: null,
          plannerQuickLinks: null
        }),
        updateWorkingHours: vi.fn().mockResolvedValue({
          workingHoursStartMinutes: 480,
          workingHoursEndMinutes: 960
        }),
        updatePlanningIncrement: vi.fn().mockResolvedValue({ planningIncrementMinutes: 60 }),
        updateAutomaticDuration: vi.fn().mockResolvedValue({ automaticDurationEnabled: false }),
        updateDailyCapacity: vi.fn().mockResolvedValue({ dailyCapacityMinutes: 420 }),
        updatePlannerQuickLinks: vi.fn().mockImplementation(async ({ preference }) => preference),
        getDailyPlanningSession: vi.fn().mockResolvedValue(null),
        saveDailyPlanningSession: vi.fn().mockResolvedValue({
          localDate: "2026-07-29",
          currentStep: "review" as const,
          completedAt: null,
          version: 1
        })
      }
    });
    const application = createTaskApplication(ports);
    const principal = createBrowserPrincipal(ownerId);

    await expect(application.getTimeline(principal, { date: "2026-07-29" })).resolves.toEqual({
      date: "2026-07-29",
      entries: [expect.objectContaining({ plannedStartMinutes: 540 })]
    });
    await expect(
      application.setTimeline(principal, {
        mutationId,
        taskId,
        expectedVersion: 3,
        plannedStartMinutes: 555
      })
    ).resolves.toEqual({ entry: expect.objectContaining({ taskVersion: 4 }) });
    const completedTask = {
      ...task,
      lifecycle: {
        state: "completed" as const,
        completedAt: "2026-07-29T08:00:00.000Z",
        trashedAt: null
      }
    };
    const completedPorts = createPorts({
      profiles: ports.profiles,
      tasks: {
        ...ports.tasks,
        get: vi.fn().mockResolvedValue(completedTask)
      }
    });
    const completedApplication = createTaskApplication(completedPorts);
    await expect(
      completedApplication.correctCompletedTimeline(principal, {
        mutationId,
        taskId,
        expectedVersion: 3,
        plannedStartMinutes: 630,
        plannedMinutes: 30
      })
    ).resolves.toEqual({ task: expect.objectContaining({ version: 4, plannedMinutes: 30 }) });
    expect(completedPorts.tasks.correctCompletedTimeline).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        plannedStartMinutes: 630,
        plannedMinutes: 30,
        completedAt: new Date("2026-07-29T09:00:00.000Z")
      })
    );
    await expect(application.getWorkingHours(principal, {})).resolves.toEqual({
      workingHours: { startMinutes: 540, endMinutes: 1020 }
    });
    await expect(
      application.updateWorkingHours(principal, { startMinutes: 480, endMinutes: 960 })
    ).resolves.toEqual({ workingHours: { startMinutes: 480, endMinutes: 960 } });
    await expect(application.getPlanningIncrement(principal, {})).resolves.toEqual({
      planningIncrementMinutes: 5
    });
    await expect(
      application.updatePlanningIncrement(principal, { planningIncrementMinutes: 60 })
    ).resolves.toEqual({ planningIncrementMinutes: 60 });
    await expect(application.getAutomaticDuration(principal, {})).resolves.toEqual({
      automaticDurationEnabled: true
    });
    await expect(
      application.updateAutomaticDuration(principal, { automaticDurationEnabled: false })
    ).resolves.toEqual({ automaticDurationEnabled: false });
    await expect(application.getDailyCapacity(principal, {})).resolves.toEqual({
      dailyCapacityMinutes: 360
    });
    await expect(
      application.updateDailyCapacity(principal, { dailyCapacityMinutes: 420 })
    ).resolves.toEqual({ dailyCapacityMinutes: 420 });
    await expect(application.getPlannerQuickLinks(principal, {})).resolves.toMatchObject({
      configured: false,
      preference: { visible: true }
    });
    const quickLinksPreference = {
      version: 1 as const,
      items: [
        {
          id: "smart:today" as const,
          dividerAbove: true,
          displayEmptyDays: false
        }
      ],
      visible: false
    };
    await expect(
      application.updatePlannerQuickLinks(principal, {
        preference: quickLinksPreference,
        initializeOnly: true
      })
    ).resolves.toEqual({ configured: true, preference: quickLinksPreference });
    expect(ports.profiles.updatePlannerQuickLinks).toHaveBeenCalledWith({
      ownerId,
      preference: quickLinksPreference,
      initializeOnly: true
    });
    await expect(application.getDailyPlanning(principal, {})).resolves.toEqual({
      localDate: "2026-07-29",
      session: null
    });
    await expect(
      application.updateDailyPlanning(principal, {
        currentStep: "review",
        completed: false
      })
    ).resolves.toEqual({
      session: {
        localDate: "2026-07-29",
        currentStep: "review",
        completedAt: null,
        version: 1
      }
    });
    expect(ports.profiles.saveDailyPlanningSession).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId,
        localDate: "2026-07-29",
        currentStep: "review",
        completed: false
      })
    );
  });

  it("derives the owner and local day from a validated principal before reads", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);

    await expect(application.list(createBrowserPrincipal(ownerId), {})).resolves.toEqual({
      tasks: [
        {
          ...task,
          checklistProgress: null,
          labels: [],
          recurrenceStatus: null,
          reminder: null
        }
      ],
      nextCursor: null
    });
    expect(ports.profiles.ensure).toHaveBeenCalledWith({ ownerId, now });
    expect(ports.rollover.run).toHaveBeenCalledWith({
      ownerId,
      localToday: "2026-07-29",
      now
    });
    expect(ports.tasks.list).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({ localToday: "2026-07-29", days: 7, limit: 100 })
    );
    expect(ports.entitlements.evaluate).not.toHaveBeenCalled();
  });

  it("generates bounded suggestions without exposing label IDs or mutating task data", async () => {
    const generate = vi
      .fn()
      .mockResolvedValueOnce({ kind: "duration", minutes: 35 })
      .mockResolvedValueOnce({
        kind: "labels",
        labelRefs: ["label_2", "unknown", "label_2", "label_1"]
      })
      .mockResolvedValueOnce({ kind: "grouping_title", title: "Review and publish the plan" });
    const ports = createPorts({
      profiles: {
        ensure: vi.fn().mockResolvedValue({
          timezone: "Europe/Zagreb",
          automaticDurationEnabled: false
        })
      },
      tasks: {
        ...createPorts().tasks,
        get: vi.fn(async (_ownerId, requestedTaskId) =>
          requestedTaskId === secondTaskId
            ? { ...task, id: secondTaskId, title: "Publish the plan", version: 4 }
            : task
        ),
        listRecentDurationExamples: vi.fn().mockResolvedValue([
          { title: "Review the day", plannedMinutes: 25 },
          { title: "Review the week", plannedMinutes: 45 },
          { title: "Review daily notes", plannedMinutes: 15 },
          { title: "Review the launch", plannedMinutes: 35 },
          { title: "Review the quarter", plannedMinutes: 60 }
        ])
      },
      suggestions: {
        listActiveLabels: vi.fn().mockResolvedValue([
          { id: "55555555-5555-4555-8555-555555555551", name: "Planning" },
          { id: "55555555-5555-4555-8555-555555555552", name: "Work" }
        ]),
        generate
      }
    });
    const application = createTaskApplication(ports);
    const principal = createMcpPrincipal(ownerId, ["tasks:read"], "test-client");

    await expect(
      application.suggest(principal, { kind: "duration", taskId, expectedVersion: 3 })
    ).resolves.toEqual({
      suggestion: { kind: "duration", taskId, taskVersion: 3, minutes: 35 }
    });
    expect(generate.mock.calls[0]?.[1]).toEqual({
      kind: "duration",
      task: { title: "Review the day", notes: null },
      previousDurations: [
        { title: "Review the day", minutes: 25 },
        { title: "Review the week", minutes: 45 },
        { title: "Review the launch", minutes: 35 },
        { title: "Review the quarter", minutes: 60 }
      ]
    });
    await expect(
      application.suggest(principal, { kind: "labels", taskId, expectedVersion: 3 })
    ).resolves.toEqual({
      suggestion: {
        kind: "labels",
        taskId,
        taskVersion: 3,
        labels: [
          { id: "55555555-5555-4555-8555-555555555552", name: "Work" },
          { id: "55555555-5555-4555-8555-555555555551", name: "Planning" }
        ]
      }
    });
    await expect(
      application.suggest(principal, {
        kind: "grouping_title",
        sourceTaskIds: [secondTaskId, taskId],
        expectedVersions: { [secondTaskId]: 4, [taskId]: 3 }
      })
    ).resolves.toEqual({
      suggestion: {
        kind: "grouping_title",
        sourceTaskIds: [secondTaskId, taskId],
        title: "Review and publish the plan"
      }
    });

    expect(generate.mock.calls[1]?.[1]).toEqual({
      kind: "labels",
      task: { title: "Review the day", notes: null },
      availableLabels: [
        { ref: "label_1", name: "Planning" },
        { ref: "label_2", name: "Work" }
      ]
    });
    expect(generate.mock.calls[1]?.[1]).not.toEqual(
      expect.objectContaining({ labelIds: expect.anything() })
    );
    expect(generate.mock.calls[2]?.[1]).toEqual({
      kind: "grouping_title",
      taskTitles: ["Publish the plan", "Review the day"]
    });
    expect(ports.entitlements.evaluate).not.toHaveBeenCalled();
    expect(ports.idempotency.execute).not.toHaveBeenCalled();
  });

  it("fails suggestions closed before generation when the feature or task version is unavailable", async () => {
    const principal = createBrowserPrincipal(ownerId);
    await expect(
      createTaskApplication(createPorts()).suggest(principal, {
        kind: "duration",
        taskId,
        expectedVersion: 3
      })
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });

    const generate = vi.fn();
    await expect(
      createTaskApplication(
        createPorts({
          suggestions: {
            listActiveLabels: vi.fn().mockResolvedValue([]),
            generate
          }
        })
      ).suggest(principal, { kind: "duration", taskId, expectedVersion: 2 })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(generate).not.toHaveBeenCalled();
  });

  it("passes smart-view query defaults and the local day through the shared repository port", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);

    await expect(
      application.query(createBrowserPrincipal(ownerId), {
        view: "overdue",
        query: "review",
        due: "overdue",
        sort: "due_asc"
      })
    ).resolves.toEqual({
      tasks: [
        {
          ...task,
          checklistProgress: null,
          labels: [],
          recurrenceStatus: "active",
          reminder: null
        }
      ],
      nextCursor: null,
      total: 1
    });
    expect(ports.tasks.query).toHaveBeenCalledWith(ownerId, {
      view: "overdue",
      query: "review",
      due: "overdue",
      labelMatch: "any",
      filters: [],
      sort: "due_asc",
      limit: 50,
      localToday: "2026-07-29"
    });
  });

  it("resolves a stored saved-view definition before executing tasks.query", async () => {
    const savedViewId = "55555555-5555-4555-8555-555555555555";
    const getSavedView = vi.fn().mockResolvedValue({
      id: savedViewId,
      name: "Completed launch work",
      normalizedName: "completed launch work",
      archived: false,
      version: 2,
      definition: {
        base: "completed",
        filters: [
          { field: "list", operator: "is_any_of", ids: [listId] },
          {
            field: "planned_date",
            operator: "between",
            date: "2026-07-01",
            through: "2026-07-31"
          },
          { field: "priority", values: ["medium", "high"] },
          { field: "completion", value: "completed" }
        ],
        sort: "completed_desc"
      }
    });
    const ports = createPorts({
      advanced: { getSavedView } as unknown as NonNullable<TaskApplicationPorts["advanced"]>
    });
    const application = createTaskApplication(ports);

    await application.query(createBrowserPrincipal(ownerId), {
      savedViewId,
      limit: 25
    });

    expect(getSavedView).toHaveBeenCalledWith(ownerId, savedViewId);
    expect(ports.tasks.query).toHaveBeenCalledWith(ownerId, {
      savedViewId,
      view: "completed",
      query: "",
      labelMatch: "any",
      filters: [
        { field: "list", operator: "is_any_of", ids: [listId] },
        {
          field: "planned_date",
          operator: "between",
          date: "2026-07-01",
          through: "2026-07-31"
        },
        { field: "priority", values: ["medium", "high"] },
        { field: "completion", value: "completed" }
      ],
      sort: "completed_desc",
      limit: 25,
      localToday: "2026-07-29"
    });
  });

  it("expands descendant List IDs only when includeDescendants is requested", async () => {
    const childListId = "66666666-6666-4666-8666-666666666666";
    const ports = createPorts();
    ports.lists.list = vi
      .fn()
      .mockImplementation(async (_ownerId: string, input: { archived: boolean }) => {
        if (input.archived) return [];
        return [
          list,
          {
            ...list,
            id: childListId,
            name: "Clients",
            parentListId: listId
          }
        ];
      });
    const application = createTaskApplication(ports);

    await application.query(createBrowserPrincipal(ownerId), {
      view: "list",
      listId,
      includeDescendants: true,
      limit: 25
    });
    expect(ports.tasks.query).toHaveBeenCalledWith(ownerId, {
      view: "list",
      listId,
      query: "",
      labelMatch: "any",
      filters: [],
      sort: "default",
      limit: 25,
      localToday: "2026-07-29",
      membershipListIds: [listId, childListId]
    });

    await application.query(createBrowserPrincipal(ownerId), {
      view: "all",
      filters: [{ field: "list", operator: "is_any_of", ids: [listId], includeDescendants: true }],
      limit: 25
    });
    expect(ports.tasks.query).toHaveBeenLastCalledWith(ownerId, {
      view: "all",
      query: "",
      labelMatch: "any",
      filters: [{ field: "list", operator: "is_any_of", ids: [listId, childListId] }],
      sort: "default",
      limit: 25,
      localToday: "2026-07-29"
    });
  });

  it("forwards Status sorting through the provider-neutral task query", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);

    await application.query(createBrowserPrincipal(ownerId), {
      view: "list",
      listId,
      sort: "status_asc",
      limit: 25
    });

    expect(ports.tasks.query).toHaveBeenCalledWith(ownerId, {
      view: "list",
      listId,
      query: "",
      labelMatch: "any",
      filters: [],
      sort: "status_asc",
      limit: 25,
      localToday: "2026-07-29"
    });
  });

  it("enforces MCP scopes before touching user data", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);

    await expect(
      application.create(createMcpPrincipal(ownerId, ["tasks:read"], "test-client"), {
        mutationId,
        title: "Cannot write"
      })
    ).rejects.toMatchObject({
      code: "PERMISSION_DENIED"
    });
    expect(ports.profiles.ensure).not.toHaveBeenCalled();
    expect(ports.tasks.create).not.toHaveBeenCalled();
  });

  it("passes a client-stable ID through the canonical create policy with shared defaults", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);

    await application.create(createBrowserPrincipal(ownerId), {
      mutationId,
      taskId,
      title: "  Offline capture  "
    });

    expect(ports.tasks.create).toHaveBeenCalledWith(ownerId, {
      taskId,
      title: "Offline capture",
      notes: null,
      plannedMinutes: null,
      priority: "none",
      organization: { kind: "braindump" },
      placement: { kind: "none" },
      due: null
    });
  });

  it("adds a bounded history-aware duration to a new task when the owner preference is enabled", async () => {
    const created = {
      ...task,
      version: 1,
      title: "Prepare weekly review",
      notes: "Collect decisions",
      plannedMinutes: null
    };
    const updated = { ...created, version: 2, plannedMinutes: 45 };
    const generate = vi.fn().mockResolvedValue({ kind: "duration", minutes: 45 });
    const ports = createPorts({
      profiles: {
        ensure: vi.fn().mockResolvedValue({
          timezone: "Europe/Zagreb",
          automaticDurationEnabled: true
        })
      },
      tasks: {
        ...createPorts().tasks,
        create: vi.fn().mockResolvedValue(created),
        update: vi.fn().mockResolvedValue(updated),
        listRecentDurationExamples: vi.fn().mockResolvedValue([
          { title: "Prepare monthly review", plannedMinutes: 60 },
          { title: "Buy garden soil", plannedMinutes: 20 },
          { title: "Prepare review notes", plannedMinutes: 35 },
          { title: "Prepare weekly review", plannedMinutes: 40 },
          { title: "Review weekly metrics", plannedMinutes: 50 },
          { title: "Prepare weekly review agenda", plannedMinutes: 55 }
        ])
      },
      suggestions: {
        listActiveLabels: vi.fn().mockResolvedValue([]),
        generate
      }
    });

    await expect(
      createTaskApplication(ports).create(createBrowserPrincipal(ownerId), {
        mutationId,
        title: "Prepare weekly review",
        notes: "Collect decisions"
      })
    ).resolves.toEqual({ task: updated });

    expect(ports.tasks.listRecentDurationExamples).toHaveBeenCalledWith(ownerId, 40);
    expect(generate).toHaveBeenCalledWith(ownerId, {
      kind: "duration",
      task: { title: "Prepare weekly review", notes: "Collect decisions" },
      previousDurations: [
        { title: "Prepare weekly review", minutes: 40 },
        { title: "Prepare weekly review agenda", minutes: 55 },
        { title: "Prepare monthly review", minutes: 60 },
        { title: "Prepare review notes", minutes: 35 }
      ]
    });
    expect(ports.tasks.update).toHaveBeenCalledWith(ownerId, {
      taskId,
      expectedVersion: 1,
      changes: { plannedMinutes: 45 }
    });
  });

  it("falls back to one hour when automatic duration inference is unavailable", async () => {
    const created = { ...task, version: 1, plannedMinutes: null };
    const fallback = {
      ...created,
      version: 2,
      plannedMinutes: AUTOMATIC_DURATION_FALLBACK_MINUTES
    };
    const generate = vi.fn().mockRejectedValue(new Error("provider unavailable"));
    const failurePorts = createPorts({
      tasks: {
        ...createPorts().tasks,
        create: vi.fn().mockResolvedValue(created),
        update: vi.fn().mockResolvedValue(fallback)
      },
      suggestions: { listActiveLabels: vi.fn().mockResolvedValue([]), generate }
    });
    await expect(
      createTaskApplication(failurePorts).create(createBrowserPrincipal(ownerId), {
        mutationId,
        title: created.title
      })
    ).resolves.toEqual({ task: fallback });
    expect(failurePorts.tasks.update).toHaveBeenCalledWith(ownerId, {
      taskId,
      expectedVersion: 1,
      changes: { plannedMinutes: AUTOMATIC_DURATION_FALLBACK_MINUTES }
    });

    const rejectedUpdate = vi.fn().mockRejectedValue(new Error("conflict"));
    const conflictPorts = createPorts({
      tasks: {
        ...createPorts().tasks,
        create: vi.fn().mockResolvedValue(created),
        update: rejectedUpdate
      },
      suggestions: {
        listActiveLabels: vi.fn().mockResolvedValue([]),
        generate: vi.fn().mockResolvedValue({ kind: "duration", minutes: 45 })
      }
    });
    await expect(
      createTaskApplication(conflictPorts).create(createBrowserPrincipal(ownerId), {
        mutationId,
        title: created.title
      })
    ).resolves.toEqual({ task: created });
  });

  it("preserves explicit, disabled, and v2 creation without automatic duration", async () => {
    const created = { ...task, version: 1, plannedMinutes: null };

    const disabledGenerate = vi.fn();
    const disabledPorts = createPorts({
      profiles: {
        ensure: vi.fn().mockResolvedValue({
          timezone: "Europe/Zagreb",
          automaticDurationEnabled: false
        })
      },
      tasks: { ...createPorts().tasks, create: vi.fn().mockResolvedValue(created) },
      suggestions: { listActiveLabels: vi.fn().mockResolvedValue([]), generate: disabledGenerate }
    });
    await createTaskApplication(disabledPorts).create(createBrowserPrincipal(ownerId), {
      mutationId,
      title: created.title
    });
    expect(disabledGenerate).not.toHaveBeenCalled();

    const explicitGenerate = vi.fn();
    const explicitPorts = createPorts({
      tasks: {
        ...createPorts().tasks,
        create: vi.fn().mockResolvedValue({ ...created, plannedMinutes: 25 })
      },
      suggestions: { listActiveLabels: vi.fn().mockResolvedValue([]), generate: explicitGenerate }
    });
    await createTaskApplication(explicitPorts).create(createBrowserPrincipal(ownerId), {
      mutationId,
      title: created.title,
      plannedMinutes: 25
    });
    expect(explicitGenerate).not.toHaveBeenCalled();

    const v2Generate = vi.fn();
    const v2Ports = createPorts({
      tasks: { ...createPorts().tasks, create: vi.fn().mockResolvedValue(created) },
      suggestions: { listActiveLabels: vi.fn().mockResolvedValue([]), generate: v2Generate }
    });
    await createTaskApplication(v2Ports).createV2(createBrowserPrincipal(ownerId), {
      mutationId,
      title: created.title
    });
    expect(v2Generate).not.toHaveBeenCalled();
  });

  it("preserves reads while rejecting every mutation in read-only mode", async () => {
    const ports = createPorts({
      entitlements: {
        evaluate: vi.fn().mockResolvedValue({ canWrite: false })
      }
    });
    const application = createTaskApplication(ports);
    const principal = createBrowserPrincipal(ownerId);

    await expect(application.get(principal, { taskId })).resolves.toEqual({ task });
    await expect(
      application.update(principal, {
        mutationId,
        taskId,
        expectedVersion: 3,
        changes: { title: "Blocked" }
      })
    ).rejects.toMatchObject({ code: "READ_ONLY" });
    expect(ports.tasks.update).not.toHaveBeenCalled();
    expect(ports.idempotency.execute).not.toHaveBeenCalled();
  });

  it("delegates mutation replay policy to the injected idempotency port", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);

    await expect(
      application.update(createBrowserPrincipal(ownerId), {
        mutationId,
        taskId,
        expectedVersion: 3,
        changes: { title: "Updated" }
      })
    ).resolves.toEqual({ task });

    expect(ports.idempotency.execute).toHaveBeenCalledWith(
      {
        ownerId,
        mutationId,
        operation: "tasks.update",
        payload: {
          taskId,
          expectedVersion: 3,
          changes: { title: "Updated" }
        }
      },
      expect.any(Function)
    );
    expect(ports.tasks.update).toHaveBeenCalledWith(ownerId, {
      taskId,
      expectedVersion: 3,
      changes: { title: "Updated" }
    });
  });

  it("unlinks a calendar origin through the owner-scoped versioned mutation boundary", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);

    await expect(
      application.unlinkCalendarOrigin(createBrowserPrincipal(ownerId), {
        mutationId,
        taskId,
        expectedVersion: 3
      })
    ).resolves.toEqual({ task: { ...task, version: 4 } });

    expect(ports.idempotency.execute).toHaveBeenCalledWith(
      {
        ownerId,
        mutationId,
        operation: "tasks.unlink_calendar_origin",
        payload: { taskId, expectedVersion: 3 }
      },
      expect.any(Function)
    );
    expect(ports.tasks.unlinkCalendarOrigin).toHaveBeenCalledWith(ownerId, {
      taskId,
      expectedVersion: 3
    });
  });

  it("uses the same owner, version, and idempotency policy for due, Trash, and List mutations", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);
    const principal = createBrowserPrincipal(ownerId);

    await application.setDue(principal, {
      mutationId,
      taskId,
      expectedVersion: 3,
      due: { date: "2026-07-31", time: "09:15" }
    });
    await application.trash(principal, {
      mutationId: "55555555-5555-4555-8555-555555555555",
      taskId,
      expectedVersion: 3
    });
    await application.archiveList(principal, {
      mutationId: "66666666-6666-4666-8666-666666666666",
      listId,
      expectedVersion: 2
    });

    expect(ports.tasks.setDue).toHaveBeenCalledWith(ownerId, {
      taskId,
      expectedVersion: 3,
      due: { date: "2026-07-31", time: "09:15" }
    });
    expect(ports.tasks.trash).toHaveBeenCalledWith(ownerId, {
      taskId,
      expectedVersion: 3
    });
    expect(ports.lists.archive).toHaveBeenCalledWith(ownerId, {
      listId,
      expectedVersion: 2
    });
  });

  it("passes a proven explicit List restore through the shared idempotency boundary", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);
    const restoreMutationId = "77777777-7777-4777-8777-777777777777";

    await application.createList(createBrowserPrincipal(ownerId), {
      mutationId,
      name: "Launch",
      listId,
      restoreMutationId,
      sortKey: 4096
    });

    expect(ports.idempotency.execute).toHaveBeenCalledWith(
      {
        ownerId,
        mutationId,
        operation: "lists.create",
        payload: {
          name: "Launch",
          listId,
          restoreMutationId,
          sortKey: 4096
        }
      },
      expect.any(Function)
    );
    expect(ports.lists.create).toHaveBeenCalledWith(ownerId, {
      name: "Launch",
      listId,
      restoreMutationId,
      sortKey: 4096
    });
  });

  it("routes the ADR 0055 List writes through one idempotent capability each", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);
    const principal = createMcpPrincipal(ownerId, ["tasks:write"], "test-client");
    const siblingId = "66666666-6666-4666-8666-666666666666";

    await expect(
      application.createListV5(principal, { mutationId, listId, name: "  Launch  " })
    ).resolves.toEqual({ list });
    expect(ports.lists.createWithId).toHaveBeenCalledWith(ownerId, {
      listId,
      name: "Launch",
      icon: null,
      colorToken: null,
      parentListId: null
    });

    await application.updateListV5(principal, {
      mutationId: "77777777-7777-4777-8777-777777777771",
      listId,
      values: { name: "Launch plan", icon: null },
      expected: { name: "Launch" }
    });
    expect(ports.lists.updateFields).toHaveBeenCalledWith(ownerId, {
      listId,
      values: { name: "Launch plan", icon: null },
      expected: { name: "Launch" }
    });

    await application.moveList(principal, {
      mutationId: "77777777-7777-4777-8777-777777777772",
      listId,
      parentListId: null,
      afterId: siblingId,
      beforeId: null
    });
    expect(ports.lists.move).toHaveBeenCalledWith(ownerId, {
      listId,
      parentListId: null,
      afterId: siblingId,
      beforeId: null
    });
    expect(
      vi.mocked(ports.idempotency.execute).mock.calls.map(([input]) => input.operation)
    ).toEqual(["lists.create_v5", "lists.update_v5", "lists.move"]);

    // A missing List is NOT_FOUND, whether it never existed or belongs to someone else.
    ports.lists.updateFields = vi.fn().mockResolvedValue(null);
    ports.lists.move = vi.fn().mockResolvedValue(null);
    await expect(
      application.updateListV5(principal, {
        mutationId: "77777777-7777-4777-8777-777777777773",
        listId,
        values: { name: "Gone" }
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      application.moveList(principal, {
        mutationId: "77777777-7777-4777-8777-777777777774",
        listId,
        parentListId: null,
        afterId: null,
        beforeId: null
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rejects List v5 input that cannot describe one change", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);
    const principal = createBrowserPrincipal(ownerId);
    const invalid = [
      application.updateListV5(principal, { mutationId, listId, values: {} }),
      application.updateListV5(principal, {
        mutationId,
        listId,
        values: { name: "Launch" },
        expected: { icon: "plane" }
      }),
      application.moveList(principal, {
        mutationId,
        listId,
        parentListId: listId,
        afterId: null,
        beforeId: null
      }),
      application.moveList(principal, {
        mutationId,
        listId,
        parentListId: null,
        afterId: listId,
        beforeId: null
      }),
      application.createListV5(principal, {
        mutationId,
        listId,
        name: "Launch",
        parentListId: listId
      })
    ];
    for (const attempt of invalid) {
      await expect(attempt).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    expect(ports.lists.updateFields).not.toHaveBeenCalled();
    expect(ports.lists.move).not.toHaveBeenCalled();
    expect(ports.lists.createWithId).not.toHaveBeenCalled();
  });

  it("keeps legacy List schemas stable while v3 owns icon color metadata", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);
    const principal = createMcpPrincipal(ownerId, ["tasks:read", "tasks:write"], "test-client");

    const { parentListId: _parentListId, ...listV3 } = list;
    const { colorToken: _colorToken, ...listV2 } = listV3;
    const { icon: _icon, ...listV1 } = listV2;
    await expect(application.listLists(principal, {})).resolves.toEqual({ lists: [listV1] });
    await expect(application.listListsV2(principal, {})).resolves.toEqual({ lists: [listV2] });
    await expect(application.listListsV3(principal, {})).resolves.toEqual({ lists: [listV3] });
    await expect(application.listListsV4(principal, {})).resolves.toEqual({ lists: [list] });

    await application.updateListV2(principal, {
      mutationId,
      listId,
      expectedVersion: list.version,
      name: "Launch plan",
      icon: "plane"
    });

    expect(ports.idempotency.execute).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "lists.update_v2" }),
      expect.any(Function)
    );
    expect(ports.lists.update).toHaveBeenCalledWith(ownerId, {
      listId,
      expectedVersion: list.version,
      name: "Launch plan",
      icon: "plane"
    });

    await application.updateListV3(principal, {
      mutationId: "55555555-5555-4555-8555-555555555555",
      listId,
      expectedVersion: list.version,
      name: "Launch plan",
      icon: "calendar-days",
      colorToken: "violet"
    });

    expect(ports.lists.update).toHaveBeenLastCalledWith(ownerId, {
      listId,
      expectedVersion: list.version,
      name: "Launch plan",
      icon: "calendar-days",
      colorToken: "violet"
    });
  });

  it("does not distinguish a foreign resource from a missing resource", async () => {
    const missingTaskPorts = createPorts();
    missingTaskPorts.tasks.get = vi.fn().mockResolvedValue(null);
    const missingListPorts = createPorts();
    missingListPorts.lists.update = vi.fn().mockResolvedValue(null);

    await expect(
      createTaskApplication(missingTaskPorts).get(createBrowserPrincipal(ownerId), { taskId })
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "The task was not found."
    });
    await expect(
      createTaskApplication(missingListPorts).updateList(createBrowserPrincipal(ownerId), {
        mutationId,
        listId,
        expectedVersion: 2,
        name: "Missing"
      })
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "The List was not found."
    });
  });

  it("returns stable invalid-input and invalid-adapter-output errors", async () => {
    const ports = createPorts();
    const application = createTaskApplication(ports);

    await expect(
      application.create(createBrowserPrincipal(ownerId), {
        mutationId,
        title: "t".repeat(TASK_TITLE_MAX_LENGTH + 1)
      })
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
      message: "The task request was not valid."
    });
    expect(ports.profiles.ensure).not.toHaveBeenCalled();

    const invalidOutputPorts = createPorts();
    invalidOutputPorts.tasks.get = vi.fn().mockResolvedValue({
      ...task,
      lifecycle: { state: "active", completedAt: null, trashedAt: "secret-invalid-state" }
    });
    await expect(
      createTaskApplication(invalidOutputPorts).get(createBrowserPrincipal(ownerId), { taskId })
    ).rejects.toEqual(
      new ApplicationError("UNAVAILABLE", "The task service is temporarily unavailable.")
    );
  });
});
