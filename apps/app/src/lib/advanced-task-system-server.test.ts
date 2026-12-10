import { describe, expect, it, vi } from "vitest";

import type {
  AdvancedTaskApplicationDependencies,
  AdvancedTaskApplicationPort
} from "@uredan/application";

import {
  createAdvancedBrowserTaskApplication,
  parseAdvancedArchivedQuery
} from "./advanced-task-system-server";
import {
  advancedMutationResources,
  replayAdvancedTaskMutation,
  resolveReminderLocalDateTime,
  UnreplayableAdvancedTaskMutationError,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "99999999-9999-4999-8999-999999999999";
const context = {
  ownerId,
  today: "2026-08-10",
  timezone: "Europe/Zagreb",
  now: "2026-08-10T05:42:00.000Z"
};

function fakePort(methods: Partial<AdvancedTaskApplicationPort>): AdvancedTaskApplicationPort {
  return methods as AdvancedTaskApplicationPort;
}

describe("advanced browser task application", () => {
  it.each([
    ["statuses.assign_v2", "getTaskStatusesV2"],
    ["statuses.assign_v3", "getTaskStatusesV3"],
    ["statuses.assign_v4", "getTaskStatusesV3"],
    ["statuses.update_v2", "listStatusesV2"],
    ["statuses.update_v3", "listStatusesV3"]
  ] as const)("replays %s using its matching versioned read", async (operation, readMethod) => {
    const taskId = "11111111-1111-4111-8111-111111111111";
    const isAssignment = operation.startsWith("statuses.assign");
    const value = { taskId, status: null, catalog: { enabled: false } };
    const read = vi.fn().mockResolvedValue(isAssignment ? [value] : value);
    const result = await replayAdvancedTaskMutation({
      operation,
      ownerId,
      payload: isAssignment ? { taskId } : { command: { listId: null } },
      repositories: {} as AdvancedRepositories,
      port: fakePort({ [readMethod]: read })
    });
    expect(result).toEqual(isAssignment ? { selection: value } : { catalog: value });
    expect(read).toHaveBeenCalledExactlyOnceWith(
      ownerId,
      isAssignment ? { taskIds: [taskId] } : { listId: null }
    );
  });

  it("binds reads to the server-derived owner and canonical application schema", async () => {
    const listLabels = vi.fn().mockResolvedValue([
      {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Focus",
        normalizedName: "focus",
        colorToken: "blue",
        icon: null,
        archived: false,
        version: 1
      }
    ]);
    const executeIdempotently: AdvancedTaskApplicationDependencies["executeIdempotently"] = async (
      _input,
      mutation
    ) => mutation();
    const browser = createAdvancedBrowserTaskApplication(context, {
      port: fakePort({ listLabels }),
      executeIdempotently
    });

    await expect(
      browser.application.listLabels(browser.principal, { archived: false })
    ).resolves.toEqual({
      labels: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          name: "Focus",
          normalizedName: "focus",
          colorToken: "blue",
          icon: null,
          archived: false,
          version: 1
        }
      ]
    });
    expect(listLabels).toHaveBeenCalledWith(ownerId, { archived: false });
  });

  it("runs writes through the advanced idempotency boundary", async () => {
    const applyLabel = vi.fn().mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      name: "Focus",
      normalizedName: "focus",
      colorToken: "blue",
      archived: false,
      version: 1
    });
    const executeSpy = vi.fn();
    const executeIdempotently: AdvancedTaskApplicationDependencies["executeIdempotently"] = async (
      input,
      mutation
    ) => {
      executeSpy(input, mutation);
      return mutation();
    };
    const browser = createAdvancedBrowserTaskApplication(context, {
      port: fakePort({ applyLabel }),
      executeIdempotently
    });
    const command = {
      kind: "create" as const,
      idempotencyKey: "label-create-command-0001",
      expectedCount: 0,
      id: "11111111-1111-4111-8111-111111111111",
      name: "Focus",
      colorToken: "blue" as const
    };
    const parsedCommand = { ...command, icon: null };

    await browser.application.applyLabel(browser.principal, { command });

    expect(executeSpy).toHaveBeenCalledWith(
      {
        ownerId,
        idempotencyKey: command.idempotencyKey,
        operation: "labels.apply",
        payload: { command: parsedCommand }
      },
      expect.any(Function)
    );
    expect(applyLabel).toHaveBeenCalledWith(ownerId, parsedCommand);
  });

  it("records and replays permanent label deletion without requiring the deleted row", async () => {
    const labelId = "11111111-1111-4111-8111-111111111111";
    const output = {
      labelId,
      removed: true as const,
      version: 3
    };
    expect(advancedMutationResources("labels.remove", output)).toEqual([
      { kind: "label_removed", id: labelId, version: 3 }
    ]);
    await expect(
      replayAdvancedTaskMutation({
        operation: "labels.remove",
        ownerId,
        payload: {
          idempotencyKey: "label-remove-command-0001",
          labelId,
          expectedVersion: 3
        },
        repositories: {} as AdvancedRepositories,
        port: {} as AdvancedTaskApplicationPort
      })
    ).resolves.toEqual(output);
  });

  it.each([
    "reminders.set_v2",
    "reminders.set_v3",
    "reminders.cancel_v2",
    "reminders.snooze",
    "reminders.snooze_v2",
    "reminders.dismiss",
    "reminders.dismiss_v2"
  ] as const)(
    "replays %s from the authoritative reminder state, without a task version",
    async (operation) => {
      const taskId = "11111111-1111-4111-8111-111111111111";
      const reminder = {
        id: "22222222-2222-4222-8222-222222222222",
        version: 3
      };
      const getReminder = vi.fn().mockResolvedValue(reminder);

      await expect(
        replayAdvancedTaskMutation({
          operation,
          ownerId,
          payload: {
            taskId,
            idempotencyKey: `${operation}-command-0001`
          },
          repositories: {} as AdvancedRepositories,
          port: fakePort({ getReminder })
        })
      ).resolves.toEqual({ reminder });
      expect(getReminder).toHaveBeenCalledWith(ownerId, taskId);
    }
  );

  it("fails loudly for an operation it cannot replay", async () => {
    await expect(
      replayAdvancedTaskMutation({
        operation: "reminders.unknown" as never,
        ownerId,
        payload: {},
        repositories: {} as AdvancedRepositories,
        port: {} as AdvancedTaskApplicationPort
      })
    ).rejects.toBeInstanceOf(UnreplayableAdvancedTaskMutationError);
  });

  describe("a retried reminder or recurrence write that already committed", () => {
    const taskId = "11111111-1111-4111-8111-111111111111";
    const reminderId = "22222222-2222-4222-8222-222222222222";
    const seriesId = "33333333-3333-4333-8333-333333333333";
    const nextTaskId = "44444444-4444-4444-8444-444444444444";
    const idempotencyKey = "55555555-5555-4555-8555-555555555555";
    const template = {
      title: "Morning review",
      notes: null,
      plannedMinutes: null,
      priority: "none" as const,
      organization: { kind: "braindump" as const },
      labelIds: [],
      checklistTitles: [],
      reminder: null
    };
    const series = {
      id: seriesId,
      version: 2,
      status: "active" as const,
      timezone: "Europe/Zagreb",
      anchorKind: "planned_date" as const,
      rule: { kind: "daily" as const, interval: 1, endsOn: null, occurrenceCount: null },
      template,
      currentOccurrence: { id: taskId, sequence: 1, anchorDate: "2026-08-10" }
    };
    const reminder = {
      id: reminderId,
      taskId,
      version: 2,
      localDate: "2026-08-11",
      localTime: "09:30",
      timezone: "Europe/Zagreb",
      schedule: { kind: "exact" as const },
      resolved: { instant: "2026-08-11T07:30:00.000Z", resolution: "exact" as const },
      status: "scheduled" as const,
      deliveryKey: `${reminderId}:v2`,
      deliveredAt: null,
      suspensionReason: null,
      cancellationReason: null
    };
    const reminderWrite = { idempotencyKey, reminderId, taskId, expectedVersion: 1 };
    const recurrenceCreate = {
      idempotencyKey,
      seriesId,
      taskId,
      anchorDate: "2026-08-10",
      anchorKind: "planned_date",
      rule: { kind: "daily", interval: 1, endsOn: null },
      template
    };
    const recurrenceApply = {
      seriesId,
      command: {
        kind: "complete",
        expectedVersion: 1,
        idempotencyKey,
        occurrenceId: taskId,
        nextOccurrenceId: nextTaskId
      }
    };
    const schedule = { kind: "exact", localDate: "2026-08-11", localTime: "09:30" };

    /** The browser application with a receipt that always replays, as a retry after commit. */
    function retried(port: AdvancedTaskApplicationPort) {
      const executeIdempotently: AdvancedTaskApplicationDependencies["executeIdempotently"] =
        async (input) =>
          (await replayAdvancedTaskMutation({
            operation: input.operation,
            ownerId: input.ownerId,
            payload: input.payload,
            localToday: context.today,
            repositories: {} as AdvancedRepositories,
            port
          })) as never;
      return createAdvancedBrowserTaskApplication(context, { port, executeIdempotently });
    }

    it.each([
      ["createRecurrence", recurrenceCreate],
      ["createRecurrenceV2", recurrenceCreate],
      ["applyRecurrence", recurrenceApply],
      ["applyRecurrenceV2", recurrenceApply]
    ] as const)("answers %s with the stored series and its preview", async (method, input) => {
      const getRecurrence = vi.fn().mockResolvedValue(series);
      const listRecurrenceExceptionDates = vi.fn().mockResolvedValue(["2026-08-12"]);
      const browser = retried(fakePort({ getRecurrence, listRecurrenceExceptionDates }));
      const result = await browser.application[method](browser.principal, input);
      expect(result.series).toEqual(series);
      expect(result.futureDates.length).toBeGreaterThan(0);
      expect(result.futureDates).not.toContain("2026-08-12");
      // The task may have changed since: a replay never reports a version.
      expect(result).not.toHaveProperty("taskVersions");
      expect(getRecurrence).toHaveBeenCalledWith(ownerId, { seriesId });
    });

    it.each([
      ["setReminder", { ...reminderWrite, schedule }],
      ["setReminderV2", { ...reminderWrite, schedule }],
      ["setReminderV3", { ...reminderWrite, schedule }],
      ["cancelReminder", reminderWrite],
      ["cancelReminderV2", reminderWrite],
      ["snoozeReminder", { ...reminderWrite, localDate: "2026-08-11", localTime: "10:00" }],
      ["snoozeReminderV2", { ...reminderWrite, localDate: "2026-08-11", localTime: "10:00" }],
      ["dismissReminder", reminderWrite],
      ["dismissReminderV2", reminderWrite]
    ] as const)("answers %s with the stored reminder", async (method, input) => {
      const getReminder = vi.fn().mockResolvedValue(reminder);
      const browser = retried(fakePort({ getReminder }));
      await expect(browser.application[method](browser.principal, input)).resolves.toEqual({
        reminder
      });
      expect(getReminder).toHaveBeenCalledWith(ownerId, taskId);
    });
  });

  it("replays canonical checklist task writes from the authoritative relationship state", async () => {
    const taskId = "11111111-1111-4111-8111-111111111111";
    const checklist = {
      taskId,
      taskVersion: 4,
      items: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          taskId: "22222222-2222-4222-8222-222222222222",
          title: "Draft announcement",
          completed: false,
          version: 1
        }
      ]
    };
    const getChecklistTasks = vi.fn().mockResolvedValue(checklist);

    await expect(
      replayAdvancedTaskMutation({
        operation: "checklists.apply_v2",
        ownerId,
        payload: {
          taskId,
          command: { idempotencyKey: "checklist-apply-command-0001" }
        },
        repositories: {} as AdvancedRepositories,
        port: fakePort({ getChecklistTasks })
      })
    ).resolves.toEqual({ ...checklist, undo: null });
    expect(getChecklistTasks).toHaveBeenCalledWith(ownerId, taskId);
  });

  it("replays grouped checklist tasks from the authoritative parent and source tasks", async () => {
    const parentTaskId = "11111111-1111-4111-8111-111111111111";
    const firstTaskId = "22222222-2222-4222-8222-222222222222";
    const secondTaskId = "33333333-3333-4333-8333-333333333333";
    const listId = "44444444-4444-4444-8444-444444444444";
    const checklist = {
      taskId: parentTaskId,
      taskVersion: 4,
      items: [
        {
          id: "55555555-5555-4555-8555-555555555555",
          taskId: firstTaskId,
          title: "Draft announcement",
          completed: false,
          version: 1
        },
        {
          id: "66666666-6666-4666-8666-666666666666",
          taskId: secondTaskId,
          title: "Share announcement",
          completed: false,
          version: 1
        }
      ]
    };
    const getChecklistTasks = vi.fn().mockResolvedValue(checklist);
    const getById = vi.fn(async (_ownerId: string, taskId: string) => {
      if (taskId === parentTaskId) return { id: parentTaskId, listId };
      if (taskId === firstTaskId) return { id: firstTaskId, version: 3 };
      if (taskId === secondTaskId) return { id: secondTaskId, version: 5 };
      return null;
    });

    await expect(
      replayAdvancedTaskMutation({
        operation: "tasks.group_as_checklist_v2",
        ownerId,
        payload: {
          idempotencyKey: "group-selected-tasks-v2-0001",
          parentTaskId,
          title: "Prepare announcement",
          sourceTaskIds: [firstTaskId, secondTaskId],
          expectedVersions: { [firstTaskId]: 2, [secondTaskId]: 4 }
        },
        repositories: { tasks: { getById } } as unknown as AdvancedRepositories,
        port: fakePort({ getChecklistTasks })
      })
    ).resolves.toEqual({
      parentTaskId,
      parentTaskVersion: 4,
      parentListId: listId,
      items: checklist.items,
      sourceTaskVersions: { [firstTaskId]: 3, [secondTaskId]: 5 }
    });
    expect(getChecklistTasks).toHaveBeenCalledWith(ownerId, parentTaskId);
    expect(getById).toHaveBeenCalledTimes(3);
  });

  it("uses the request instant instead of a fabricated local-noon reminder clock", async () => {
    const setReminder = vi.fn().mockRejectedValue(new Error("stop after observing input"));
    const executeIdempotently: AdvancedTaskApplicationDependencies["executeIdempotently"] = async (
      _input,
      mutation
    ) => mutation();
    const browser = createAdvancedBrowserTaskApplication(context, {
      port: fakePort({ setReminder }),
      executeIdempotently
    });

    await expect(
      browser.application.setReminder(browser.principal, {
        taskId: "11111111-1111-4111-8111-111111111111",
        reminderId: "22222222-2222-4222-8222-222222222222",
        expectedVersion: null,
        idempotencyKey: "reminder-set-command-0001",
        schedule: {
          kind: "exact",
          localDate: "2026-08-10",
          localTime: "09:00"
        }
      })
    ).rejects.toThrow("stop after observing input");
    expect(setReminder).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        timezone: "Europe/Zagreb",
        now: context.now
      })
    );
  });

  it("advances the receipt key when edited-task rollback confirmation changes the payload", async () => {
    const batchId = "11111111-1111-4111-8111-111111111112";
    const importedTaskId = "22222222-2222-4222-8222-222222222222";
    const committedBatch = {
      id: batchId,
      source: "uredan_csv" as const,
      sourceFingerprint: "source-fingerprint-0000000000000001",
      mappingVersion: "v1" as const,
      previewVersion: 1,
      previewFingerprint: "preview-fingerprint-000000000000001",
      taskCount: 1,
      blockingErrorCount: 0,
      status: "committed" as const,
      commitAttempt: {
        idempotencyKey: "import-commit-key-0001",
        fingerprint: "commit-fingerprint-0000000000000001"
      },
      committed: {
        tasks: [{ taskId: importedTaskId, initialVersion: 1 }],
        createdListIds: [],
        createdLabelIds: []
      },
      rollbackAttempt: null
    };
    const rolledBackBatch = {
      ...committedBatch,
      status: "rolled_back" as const,
      rollbackAttempt: {
        idempotencyKey: "rollback-confirmed-key",
        fingerprint: "rollback-fingerprint-00000000000001"
      }
    };
    const rollbackImport = vi.fn(
      async (_ownerId: string, input: { confirmEditedTasks: boolean }) =>
        input.confirmEditedTasks
          ? {
              kind: "rolled_back" as const,
              batch: rolledBackBatch,
              replayed: false
            }
          : {
              kind: "needs_confirmation" as const,
              batch: committedBatch,
              editedTaskIds: [importedTaskId]
            }
    );
    const receipts = new Map<string, { fingerprint: string; value: unknown }>();
    const executeIdempotently: AdvancedTaskApplicationDependencies["executeIdempotently"] = async (
      input,
      mutation
    ) => {
      const receiptKey = `${input.operation}:${input.idempotencyKey}`;
      const fingerprint = JSON.stringify(input.payload);
      const receipt = receipts.get(receiptKey);
      if (receipt) {
        if (receipt.fingerprint !== fingerprint) {
          throw new Error("idempotency key reused for a different payload");
        }
        return receipt.value as Awaited<ReturnType<typeof mutation>>;
      }
      const value = await mutation();
      receipts.set(receiptKey, { fingerprint, value });
      return value;
    };
    const browser = createAdvancedBrowserTaskApplication(context, {
      port: fakePort({ rollbackImport }),
      executeIdempotently
    });

    await expect(
      browser.application.rollbackImport(browser.principal, {
        batchId,
        idempotencyKey: "rollback-probe-key",
        confirmEditedTasks: false
      })
    ).resolves.toMatchObject({
      result: {
        kind: "needs_confirmation",
        editedTaskIds: [importedTaskId]
      }
    });
    await expect(
      browser.application.rollbackImport(browser.principal, {
        batchId,
        idempotencyKey: "rollback-confirmed-key",
        confirmEditedTasks: true
      })
    ).resolves.toMatchObject({
      result: {
        kind: "rolled_back",
        batch: { status: "rolled_back" }
      }
    });
    await expect(
      browser.application.rollbackImport(browser.principal, {
        batchId,
        idempotencyKey: "rollback-confirmed-key",
        confirmEditedTasks: true
      })
    ).resolves.toMatchObject({
      result: {
        kind: "rolled_back",
        batch: { status: "rolled_back" }
      }
    });

    expect(rollbackImport).toHaveBeenCalledTimes(2);
    expect(rollbackImport).toHaveBeenNthCalledWith(
      1,
      ownerId,
      expect.objectContaining({
        idempotencyKey: "rollback-probe-key",
        confirmEditedTasks: false
      })
    );
    expect(rollbackImport).toHaveBeenNthCalledWith(
      2,
      ownerId,
      expect.objectContaining({
        idempotencyKey: "rollback-confirmed-key",
        confirmEditedTasks: true
      })
    );
  });
});

describe("advanced browser request parsing", () => {
  it.each([
    [null, false],
    ["false", false],
    ["true", true],
    ["all", "all"]
  ])("maps archived=%s to %s", (input, expected) => {
    expect(parseAdvancedArchivedQuery(input)).toBe(expected);
  });
});

describe("reminder local-time resolution", () => {
  it("resolves exact, skipped, and repeated Europe/Zagreb wall-clock minutes", () => {
    expect(
      resolveReminderLocalDateTime({
        localDate: "2026-08-10",
        localTime: "09:30",
        timezone: "Europe/Zagreb"
      })
    ).toEqual({
      kind: "exact",
      instant: "2026-08-10T07:30:00.000Z"
    });
    expect(
      resolveReminderLocalDateTime({
        localDate: "2026-03-29",
        localTime: "02:30",
        timezone: "Europe/Zagreb"
      })
    ).toEqual({
      kind: "gap",
      firstValidInstant: "2026-03-29T01:00:00.000Z",
      adjustedLocalDate: "2026-03-29",
      adjustedLocalTime: "03:00"
    });
    expect(
      resolveReminderLocalDateTime({
        localDate: "2026-10-25",
        localTime: "02:30",
        timezone: "Europe/Zagreb"
      })
    ).toEqual({
      kind: "ambiguous",
      earlierInstant: "2026-10-25T00:30:00.000Z",
      laterInstant: "2026-10-25T01:30:00.000Z"
    });
  });
});
