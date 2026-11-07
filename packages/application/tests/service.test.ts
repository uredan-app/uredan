import { describe, expect, it, vi } from "vitest";

import {
  ApplicationError,
  alphaAccountAccess,
  createApplicationService,
  createTrustedApplicationPrincipal,
  type ApplicationPorts,
  type ApplicationTaskRecord,
  type ExactTaskList,
  type TaskPlacement
} from "../src";

const ownerId = "11111111-1111-4111-8111-111111111111";
const taskA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const taskB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const taskC = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const taskD = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const now = new Date("2026-07-29T23:30:00.000Z");

const braindump = { kind: "braindump" } as const;
const todayPlacement = { kind: "date", plannedDate: "2026-07-30" } as const;

function task(
  id: string,
  placement: TaskPlacement = braindump,
  title = `Task ${id.slice(0, 1)}`
): ApplicationTaskRecord {
  return {
    id,
    title,
    notes: null,
    plannedMinutes: null,
    priority: "none",
    placement,
    completedAt: null,
    rolloverCount: 0,
    createdAt: new Date("2026-07-20T10:00:00.000Z"),
    updatedAt: new Date("2026-07-20T10:00:00.000Z")
  };
}

function access(canWrite: boolean) {
  return {
    timezone: "Pacific/Auckland",
    canRead: true,
    canWrite,
    entitlementState: canWrite ? ("active" as const) : ("read_only" as const),
    entitlementReason: canWrite ? ("paid" as const) : ("trial_expired" as const),
    expiresAt: null
  };
}

function ports(overrides: Partial<ApplicationPorts> = {}): ApplicationPorts {
  return {
    accounts:
      overrides.accounts ??
      ({
        getAccess: vi.fn(async () => access(true)),
        rollover: vi.fn(async () => 0),
        getPreferences: vi.fn(async () => ({
          timezone: "Pacific/Auckland",
          colorMode: null,
          visualTheme: null
        })),
        updatePreferences: vi.fn(async (_subject, input) => ({
          timezone: input.timezone ?? "Pacific/Auckland",
          colorMode: input.colorMode ?? null,
          visualTheme: input.visualTheme ?? null
        })),
        getWeeklyReviewCompletion: vi.fn(async () => null),
        completeWeeklyReview: vi.fn(async (_subject, weekStart) => weekStart)
      } satisfies ApplicationPorts["accounts"]),
    tasks:
      overrides.tasks ??
      ({
        list: vi.fn(async () => ({ tasks: [], nextCursor: null })),
        get: vi.fn(async () => null),
        listPlacement: vi.fn(async () => []),
        create: vi.fn(async (_subject, input) => task(taskA, input.placement, input.title)),
        update: vi.fn(async () => task(taskA)),
        setCompleted: vi.fn(async () => ({ ...task(taskA), completedAt: now })),
        reorderExact: vi.fn(async () => []),
        delete: vi.fn(async () => undefined)
      } satisfies ApplicationPorts["tasks"])
  };
}

function principal(scopes: Parameters<typeof createTrustedApplicationPrincipal>[0]["scopes"]) {
  return createTrustedApplicationPrincipal({
    subject: ownerId,
    transport: "mcp",
    clientId: "client_123",
    scopes
  });
}

describe("application service", () => {
  it("accepts alpha access through the strict read and mutation boundary", async () => {
    const applicationPorts = ports();
    applicationPorts.accounts.getAccess = vi.fn(async () => alphaAccountAccess("Pacific/Auckland"));
    const service = createApplicationService(applicationPorts, { now: () => now });
    const owner = principal(["tasks:read", "tasks:write"]);
    await expect(service.listTasks(owner, {})).resolves.toMatchObject({
      context: { readOnly: false }
    });
    await expect(service.createTask(owner, { title: "Alpha task" })).resolves.toMatchObject({
      task: { title: "Alpha task" }
    });
    expect(applicationPorts.tasks.create).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({ title: "Alpha task" })
    );
  });

  it("defaults to the persisted local 7-day range plus Braindump", async () => {
    const list = vi.fn(async () => ({
      tasks: [task(taskA, todayPlacement)],
      nextCursor: "opaque-next"
    }));
    const rollover = vi.fn(async () => 1);
    const applicationPorts = ports({
      accounts: {
        ...ports().accounts,
        getAccess: vi.fn(async () => access(false)),
        rollover
      },
      tasks: {
        ...ports().tasks,
        list
      }
    });
    const service = createApplicationService(applicationPorts, { now: () => now });

    const result = await service.listTasks(principal(["tasks:read"]), {});

    expect(rollover).toHaveBeenCalledWith(ownerId, "2026-07-30", now);
    expect(list).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        filter: {
          kind: "range",
          startDate: "2026-07-30",
          endDate: "2026-08-05",
          includeBraindump: true
        },
        cursor: null,
        limit: 50
      })
    );
    expect(result.context).toEqual({
      today: "2026-07-30",
      timezone: "Pacific/Auckland",
      readOnly: true
    });
    expect(result.nextCursor).toBe("opaque-next");
  });

  it("rejects task mutations at the read-only entitlement boundary", async () => {
    const create = vi.fn(async () => task(taskA));
    const rollover = vi.fn(async () => 0);
    const service = createApplicationService(
      ports({
        accounts: {
          ...ports().accounts,
          getAccess: vi.fn(async () => access(false)),
          rollover
        },
        tasks: {
          ...ports().tasks,
          create
        }
      }),
      { now: () => now }
    );

    await expect(
      service.createTask(principal(["tasks:write"]), { title: "Blocked" })
    ).rejects.toMatchObject({ code: "READ_ONLY" });
    expect(create).not.toHaveBeenCalled();
    expect(rollover).not.toHaveBeenCalled();
  });

  it("applies browser content and placement changes through one atomic adapter call", async () => {
    const update = vi.fn(
      async (
        _subject: string,
        _taskId: string,
        input: Parameters<ApplicationPorts["tasks"]["update"]>[2]
      ) => ({
        ...task(taskA, input.placement ?? braindump, input.title ?? "Task a"),
        priority: input.priority ?? "none"
      })
    );
    const service = createApplicationService(
      ports({
        tasks: {
          ...ports().tasks,
          update
        }
      }),
      { now: () => now }
    );

    const result = await service.updateTaskAtomically(principal(["tasks:write"]), {
      taskId: taskA,
      title: "Moved atomically",
      priority: "high",
      placement: todayPlacement
    });

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(ownerId, taskA, {
      title: "Moved atomically",
      priority: "high",
      placement: todayPlacement
    });
    expect(result.task).toMatchObject({
      id: taskA,
      title: "Moved atomically",
      priority: "high",
      placement: todayPlacement
    });
  });

  it("keeps preference writes available when task access is read-only", async () => {
    const updatePreferences = vi.fn(async () => ({
      timezone: "Europe/Zagreb",
      colorMode: "dark",
      visualTheme: "aurora"
    }));
    const accountPorts = {
      ...ports().accounts,
      getAccess: vi.fn(async () => access(false)),
      updatePreferences
    };
    const service = createApplicationService(ports({ accounts: accountPorts }), {
      now: () => now
    });

    const result = await service.updatePreferences(principal(["preferences:write"]), {
      timezone: "Europe/Zagreb",
      colorMode: "dark",
      visualTheme: "aurora"
    });

    expect(result.preferences).toEqual({
      timezone: "Europe/Zagreb",
      colorMode: "dark",
      visualTheme: "aurora"
    });
    expect(accountPorts.getAccess).not.toHaveBeenCalled();
  });

  it("shares the current weekly review completion across application instances", async () => {
    let completedWeekStart: string | null = null;
    const getWeeklyReviewCompletion = vi.fn(async () => completedWeekStart);
    const completeWeeklyReview = vi.fn(async (_subject: string, weekStart: string) => {
      completedWeekStart = weekStart;
      return weekStart;
    });
    const accountPorts = {
      ...ports().accounts,
      getWeeklyReviewCompletion,
      completeWeeklyReview
    };
    const monday = new Date("2026-08-02T12:30:00.000Z");
    const firstDevice = createApplicationService(ports({ accounts: accountPorts }), {
      now: () => monday
    });
    const secondDevice = createApplicationService(ports({ accounts: accountPorts }), {
      now: () => monday
    });

    await expect(
      firstDevice.getWeeklyReviewStatus(principal(["preferences:read"]), {})
    ).resolves.toEqual({ currentWeekStart: "2026-08-03", completedWeekStart: null });
    await expect(
      firstDevice.completeWeeklyReview(principal(["preferences:write"]), {
        reviewWeekStart: "2026-08-03"
      })
    ).resolves.toEqual({ completedWeekStart: "2026-08-03" });
    await expect(
      secondDevice.getWeeklyReviewStatus(principal(["preferences:read"]), {})
    ).resolves.toEqual({
      currentWeekStart: "2026-08-03",
      completedWeekStart: "2026-08-03"
    });
    expect(completeWeeklyReview).toHaveBeenCalledWith(ownerId, "2026-08-03");
    expect(accountPorts.getAccess).not.toHaveBeenCalled();
  });

  it("rejects a stale weekly review completion against the saved timezone", async () => {
    const completeWeeklyReview = vi.fn(async (_subject: string, weekStart: string) => weekStart);
    const service = createApplicationService(
      ports({
        accounts: {
          ...ports().accounts,
          completeWeeklyReview
        }
      }),
      { now: () => new Date("2026-08-02T12:30:00.000Z") }
    );

    await expect(
      service.completeWeeklyReview(principal(["preferences:write"]), {
        reviewWeekStart: "2026-07-27"
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(completeWeeklyReview).not.toHaveBeenCalled();
  });

  it("enforces the capability scope before touching an adapter", async () => {
    const applicationPorts = ports();
    const service = createApplicationService(applicationPorts, { now: () => now });

    await expect(
      service.getTask(principal(["preferences:read"]), { taskId: taskA })
    ).rejects.toMatchObject({
      code: "PERMISSION_DENIED"
    });
    expect(applicationPorts.accounts.getAccess).not.toHaveBeenCalled();
  });

  it("translates a cross-list move into exact source and destination unions", async () => {
    const moved = task(taskA, todayPlacement);
    const reorderExact = vi.fn(async (_subject: string, _lists: ExactTaskList[]) => [moved]);
    const taskPorts: ApplicationPorts["tasks"] = {
      ...ports().tasks,
      get: vi.fn(async (_subject, id) => (id === taskA ? task(taskA) : null)),
      listPlacement: vi.fn(async (_subject, placement) =>
        placement.kind === "braindump"
          ? [task(taskA)]
          : [task(taskB, todayPlacement), task(taskC, todayPlacement)]
      ),
      reorderExact
    };
    const service = createApplicationService(ports({ tasks: taskPorts }), {
      now: () => now
    });

    const result = await service.moveTask(principal(["tasks:write"]), {
      taskId: taskA,
      placement: todayPlacement,
      afterId: taskB,
      beforeId: taskC
    });

    expect(reorderExact).toHaveBeenCalledWith(ownerId, [
      { placement: braindump, taskIds: [] },
      { placement: todayPlacement, taskIds: [taskB, taskA, taskC] }
    ]);
    expect(result.task.placement).toEqual(todayPlacement);
  });

  it("fails with a stable conflict when two anchors are no longer adjacent", async () => {
    const reorderExact = vi.fn(async () => []);
    const all = [task(taskA), task(taskB), task(taskC), task(taskD)];
    const service = createApplicationService(
      ports({
        tasks: {
          ...ports().tasks,
          get: vi.fn(async () => task(taskA)),
          listPlacement: vi.fn(async () => all),
          reorderExact
        }
      }),
      { now: () => now }
    );

    await expect(
      service.reorderTask(principal(["tasks:write"]), {
        taskId: taskA,
        afterId: taskB,
        beforeId: taskD
      })
    ).rejects.toMatchObject({
      code: "CONFLICT"
    });
    expect(reorderExact).not.toHaveBeenCalled();
  });

  it("does not distinguish a missing task from a foreign task", async () => {
    const service = createApplicationService(ports(), { now: () => now });
    const error = await service
      .getTask(principal(["tasks:read"]), { taskId: taskA })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApplicationError);
    expect(error).toMatchObject({
      code: "NOT_FOUND",
      message: "The task was not found."
    });
  });

  it("dispatches through the stable capability ID", async () => {
    const service = createApplicationService(ports(), { now: () => now });
    const result = await service.execute("preferences.read", principal(["preferences:read"]), {});
    expect(result.preferences).toEqual({
      timezone: "Pacific/Auckland",
      colorMode: "system",
      visualTheme: "neutral"
    });
  });
});
