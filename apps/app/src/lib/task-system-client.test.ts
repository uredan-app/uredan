import { describe, expect, it, vi } from "vitest";

import {
  setRecurrencePreviewVisibility,
  taskSystemTaskToPlannerTask,
  transitionRecurringTask,
  RecurringTaskTransitionError,
  type TaskSystemTaskPayload
} from "./task-system-client";
import { TaskSystemRequestError } from "./task-system-request";

const task: TaskSystemTaskPayload = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Prepare release",
  notes: null,
  plannedMinutes: null,
  plannedStartMinutes: null,
  priority: "none",
  plannedDate: null,
  backlogWeekStart: null,
  completedAt: null,
  rolloverCount: 0,
  sortKey: 1024,
  createdAt: "2026-08-01T08:00:00.000Z",
  version: 3,
  listId: null,
  organizationSortKey: 1024,
  dueDate: null,
  dueTime: null,
  checklistProgress: { completed: 2, total: 3 },
  labels: [{ id: "22222222-2222-4222-8222-222222222222", name: "Release" }],
  recurrenceStatus: "paused"
};

describe("task-system client mapping", () => {
  it("preserves quiet checklist, label, and recurrence metadata from canonical query payloads", () => {
    expect(taskSystemTaskToPlannerTask(task)).toMatchObject({
      id: task.id,
      createdAt: "2026-08-01T08:00:00.000Z",
      checklistProgress: { completed: 2, total: 3 },
      labels: ["Release"],
      labelIds: ["22222222-2222-4222-8222-222222222222"],
      recurrenceStatus: "paused"
    });
  });

  it("preserves Status metadata across canonical query and refresh payloads", () => {
    const status = {
      id: "33333333-3333-4333-8333-333333333333",
      name: "Doing",
      colorToken: "amber" as const,
      category: "in_progress" as const,
      isDefault: false,
      position: 2
    };

    expect(taskSystemTaskToPlannerTask({ ...task, status, statusOptions: [status] })).toMatchObject(
      { status, statusOptions: [status] }
    );
  });

  it("maps absent checklist metadata to the explicit empty state", () => {
    expect(
      taskSystemTaskToPlannerTask({
        ...task,
        checklistProgress: undefined
      }).checklistProgress
    ).toBeNull();
  });

  it("preserves a Google Calendar origin across canonical task responses", () => {
    const origin = {
      kind: "google_calendar" as const,
      externalHref: "https://calendar.google.com/calendar/event?eid=release"
    };

    expect(taskSystemTaskToPlannerTask({ ...task, origin })).toMatchObject({ origin });
  });

  it("does not clear card metadata when a mutation payload omits query-only fields", () => {
    const mutationPayload = { ...task };
    delete mutationPayload.checklistProgress;
    delete mutationPayload.labels;
    delete mutationPayload.recurrenceStatus;

    expect(taskSystemTaskToPlannerTask(mutationPayload)).not.toHaveProperty("checklistProgress");
    expect(taskSystemTaskToPlannerTask(mutationPayload)).not.toHaveProperty("labels");
    expect(taskSystemTaskToPlannerTask(mutationPayload)).not.toHaveProperty("labelIds");
    expect(taskSystemTaskToPlannerTask(mutationPayload)).not.toHaveProperty("recurrenceStatus");
  });

  it("sends a fresh idempotent command when dismissing one planned repeat date", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({ futureDates: ["2026-08-12", "2026-08-13"] })
    );
    vi.stubGlobal("fetch", fetchMock);

    try {
      await expect(setRecurrencePreviewVisibility(task.id, "2026-08-11", false)).resolves.toEqual({
        futureDates: ["2026-08-12", "2026-08-13"]
      });
      expect(fetchMock).toHaveBeenCalledOnce();
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe("/api/task-system/recurrence/preview");
      expect(init).toMatchObject({ method: "PATCH" });
      expect(JSON.parse(String(init?.body))).toEqual({
        taskId: task.id,
        date: "2026-08-11",
        visible: false,
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/)
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("prepares replica state before requesting a recurring completion", async () => {
    let prepared = false;
    const fetchMock = vi.fn<typeof fetch>(async () => {
      expect(prepared).toBe(true);
      return Response.json({ series: null });
    });
    const prepareTask = vi.fn(async (candidate: ReturnType<typeof taskSystemTaskToPlannerTask>) => {
      prepared = true;
      return { ...candidate, plannedDate: "2026-08-10", version: 4 };
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const result = await transitionRecurringTask(
        taskSystemTaskToPlannerTask({ ...task, recurrenceStatus: "active" }),
        "complete",
        { prepareTask }
      );

      expect(prepareTask).toHaveBeenCalledOnce();
      expect(result).toMatchObject({
        handled: false,
        closedTask: {
          plannedDate: "2026-08-10",
          version: 4
        }
      });
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/task-system/recurrence?taskId=${encodeURIComponent(task.id)}`,
        { cache: "no-store" }
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns the prepared task when the series was detached before completion", async () => {
    const preparedTask = taskSystemTaskToPlannerTask({
      ...task,
      plannedDate: "2026-08-10",
      version: 4,
      recurrenceStatus: "active"
    });
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        Response.json({
          series: {
            id: "44444444-4444-4444-8444-444444444444",
            version: 5,
            status: "stopped",
            currentOccurrence: null
          }
        })
      )
    );

    try {
      await expect(
        transitionRecurringTask(taskSystemTaskToPlannerTask(task), "complete", {
          prepareTask: async () => preparedTask
        })
      ).resolves.toEqual({ handled: false, closedTask: preparedTask, nextTask: null });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(["complete", "trash"] as const)(
    "marks the authoritative next occurrence as repeating after %s without another query",
    async (kind) => {
      const nextTaskId = "33333333-3333-4333-8333-333333333333";
      const seriesId = "44444444-4444-4444-8444-444444444444";
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          Response.json({
            series: {
              id: seriesId,
              version: 1,
              status: "active",
              currentOccurrence: { id: task.id, sequence: 1, anchorDate: "2026-07-29" }
            }
          })
        )
        .mockResolvedValueOnce(
          Response.json({
            series: {
              id: seriesId,
              version: 2,
              status: "active",
              timezone: "Europe/Zagreb",
              template: {
                title: task.title,
                notes: task.notes,
                plannedMinutes: 45,
                priority: "high",
                organization: { kind: "list", listId: "55555555-5555-4555-8555-555555555555" },
                labelIds: ["22222222-2222-4222-8222-222222222222"],
                checklistTitles: ["Review", "Ship"],
                reminder: { dayOffsetFromAnchor: -1, localTime: "09:30" }
              },
              currentOccurrence: { id: nextTaskId, sequence: 2, anchorDate: "2026-07-30" }
            },
            futureDates: ["2026-07-31"]
          })
        )
        .mockResolvedValueOnce(
          Response.json({
            task: {
              ...task,
              id: nextTaskId,
              version: 1,
              recurrenceStatus: undefined
            }
          })
        );
      vi.stubGlobal("fetch", fetchMock);

      try {
        const result = await transitionRecurringTask(
          taskSystemTaskToPlannerTask({ ...task, recurrenceStatus: "active" }),
          kind
        );

        expect(result).toMatchObject({
          handled: true,
          closedTask: { completed: kind === "complete" },
          nextTask: {
            id: nextTaskId,
            recurrenceStatus: "active",
            recurrencePreviewTemplate: {
              title: task.title,
              notes: task.notes,
              plannedMinutes: 45,
              priority: "high",
              listId: "55555555-5555-4555-8555-555555555555",
              labelIds: ["22222222-2222-4222-8222-222222222222"],
              checklistTotal: 2,
              reminder: {
                dayOffsetFromAnchor: -1,
                localTime: "09:30",
                timezone: "Europe/Zagreb"
              }
            }
          }
        });
        expect(fetchMock).toHaveBeenCalledTimes(3);
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );

  it.each([
    ["the version the server committed", { [task.id]: 7 }, 7],
    ["an estimate when a replayed result carries no versions", undefined, 2]
  ] as const)("gives the closed occurrence %s", async (_case, taskVersions, expected) => {
    const seriesId = "44444444-4444-4444-8444-444444444444";
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          series: {
            id: seriesId,
            version: 1,
            status: "active",
            currentOccurrence: { id: task.id, sequence: 1, anchorDate: "2026-07-29" }
          }
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          series: { id: seriesId, version: 2, status: "stopped", currentOccurrence: null },
          futureDates: [],
          ...(taskVersions ? { taskVersions } : {})
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    try {
      const result = await transitionRecurringTask(
        taskSystemTaskToPlannerTask({ ...task, version: 1, recurrenceStatus: "active" }),
        "complete"
      );

      expect(result).toMatchObject({
        handled: true,
        closedTask: { id: task.id, completed: true, version: expected },
        nextTask: null
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("explains paused Trash recovery using authoritative series state without a mutation", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({
        series: {
          id: "44444444-4444-4444-8444-444444444444",
          version: 4,
          status: "paused",
          currentOccurrence: { id: task.id, sequence: 1, anchorDate: "2026-07-29" }
        }
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    try {
      const error = await transitionRecurringTask(
        taskSystemTaskToPlannerTask({ ...task, recurrenceStatus: "active" }),
        "trash"
      ).catch((failure: unknown) => failure);

      expect(error).toBeInstanceOf(RecurringTaskTransitionError);
      expect(error).toMatchObject({
        message:
          "This repeating task is paused and cannot be moved to Trash. Open Edit repeat and choose Stop repeating, or Resume if you want the next occurrence to be created."
      });
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/task-system/recurrence?taskId=${encodeURIComponent(task.id)}`,
        { cache: "no-store" }
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(["active", "paused"])(
    "explains historical Trash rejection in a %s series without a mutation",
    async (status) => {
      const fetchMock = vi.fn<typeof fetch>(async () =>
        Response.json({
          series: {
            id: "44444444-4444-4444-8444-444444444444",
            version: 4,
            status,
            currentOccurrence: {
              id: "33333333-3333-4333-8333-333333333333",
              sequence: 2,
              anchorDate: "2026-08-05"
            }
          }
        })
      );
      vi.stubGlobal("fetch", fetchMock);

      try {
        await expect(
          transitionRecurringTask(taskSystemTaskToPlannerTask(task), "trash")
        ).rejects.toThrow(
          "This is a past occurrence of a repeating task. It cannot be moved to Trash after the series has moved on."
        );
        expect(fetchMock).toHaveBeenCalledOnce();
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );

  it("allows the ordinary Trash path after repeating is stopped", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({
        series: {
          id: "44444444-4444-4444-8444-444444444444",
          version: 5,
          status: "stopped",
          currentOccurrence: null
        }
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    try {
      const plannerTask = taskSystemTaskToPlannerTask(task);
      await expect(transitionRecurringTask(plannerTask, "trash")).resolves.toEqual({
        handled: false,
        closedTask: plannerTask,
        nextTask: null
      });
      expect(fetchMock).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps recurrence conflicts structured for the caller to reconcile", async () => {
    const seriesId = "44444444-4444-4444-8444-444444444444";
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          series: {
            id: seriesId,
            version: 4,
            status: "active",
            currentOccurrence: { id: task.id, sequence: 1, anchorDate: "2026-07-29" }
          }
        })
      )
      .mockResolvedValueOnce(
        Response.json(
          {
            error: "The requested item changed.",
            code: "version_conflict",
            expectedVersion: 4,
            currentVersion: 5
          },
          { status: 409 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);

    try {
      const error = await transitionRecurringTask(
        taskSystemTaskToPlannerTask(task),
        "complete"
      ).catch((failure: unknown) => failure);

      expect(error).toBeInstanceOf(TaskSystemRequestError);
      expect(error).toMatchObject({
        status: 409,
        code: "version_conflict",
        expectedVersion: 4,
        currentVersion: 5
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
