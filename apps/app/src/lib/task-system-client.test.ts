import { describe, expect, it, vi } from "vitest";

import {
  taskSystemTaskToPlannerTask,
  transitionRecurringTask,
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
      checklistProgress: { completed: 2, total: 3 },
      labels: ["Release"],
      labelIds: ["22222222-2222-4222-8222-222222222222"],
      recurrenceStatus: "paused"
    });
  });

  it("maps absent checklist metadata to the explicit empty state", () => {
    expect(
      taskSystemTaskToPlannerTask({
        ...task,
        checklistProgress: undefined
      }).checklistProgress
    ).toBeNull();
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

  it("marks the authoritative next occurrence as repeating without another query", async () => {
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
            currentOccurrence: { id: nextTaskId, sequence: 2, anchorDate: "2026-07-30" }
          }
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
        "complete"
      );

      expect(result).toMatchObject({
        handled: true,
        nextTask: {
          id: nextTaskId,
          recurrenceStatus: "active"
        }
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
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
