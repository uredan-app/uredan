import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  getReadableBrowserTaskApplication: vi.fn(),
  isMockAuthMode: vi.fn(),
  loadActivePlannerRangePage: vi.fn()
}));

vi.mock("@/lib/task-application-server", () => ({
  getReadableBrowserTaskApplication: routeMocks.getReadableBrowserTaskApplication
}));

vi.mock("@/lib/runtime", () => ({
  isMockAuthMode: routeMocks.isMockAuthMode
}));

vi.mock("@/lib/planner-server", () => ({
  loadActivePlannerRangePage: routeMocks.loadActivePlannerRangePage,
  PlannerAuthenticationError: class PlannerAuthenticationError extends Error {}
}));

import { GET } from "./route";

const taskId = "11111111-1111-4111-8111-111111111111";

describe("planner task range route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.isMockAuthMode.mockReturnValue(false);
  });

  it("delegates paging to tasks.list and maps canonical card metadata", async () => {
    const list = vi.fn().mockResolvedValue({
      tasks: [{ id: taskId }],
      nextCursor: "next-page"
    });
    const serializeTask = vi.fn().mockReturnValue({
      id: taskId,
      title: "Plan launch",
      notes: null,
      plannedMinutes: null,
      priority: "high",
      plannedDate: "2026-08-10",
      backlogWeekStart: null,
      completedAt: null,
      rolloverCount: 0,
      sortKey: 1024,
      version: 3,
      listId: "22222222-2222-4222-8222-222222222222",
      organizationSortKey: 2048,
      dueDate: "2026-08-11",
      dueTime: "09:30",
      createdAt: "2026-08-01T08:00:00.000Z",
      updatedAt: "2026-08-02T08:00:00.000Z",
      checklistProgress: { completed: 1, total: 2 },
      labels: [{ id: "33333333-3333-4333-8333-333333333333", name: "Focus" }],
      recurrenceStatus: "paused",
      origin: {
        kind: "google_calendar",
        externalHref: "https://calendar.google.com/calendar/event?eid=launch"
      }
    });
    routeMocks.getReadableBrowserTaskApplication.mockResolvedValue({
      application: { list },
      principal: { ownerId: "owner" },
      serializeTask
    });

    const response = await GET(
      new Request(
        "https://app.uredan.test/api/tasks?startDate=2026-08-10&days=7&limit=25&cursor=page"
      )
    );

    expect(list).toHaveBeenCalledWith(
      { ownerId: "owner" },
      {
        startDate: "2026-08-10",
        days: 7,
        limit: 25,
        cursor: "page"
      }
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      tasks: [
        expect.objectContaining({
          id: taskId,
          completed: false,
          createdAt: "2026-08-01T08:00:00.000Z",
          checklistProgress: { completed: 1, total: 2 },
          labels: ["Focus"],
          labelIds: ["33333333-3333-4333-8333-333333333333"],
          recurrenceStatus: "paused",
          origin: {
            kind: "google_calendar",
            externalHref: "https://calendar.google.com/calendar/event?eid=launch"
          }
        })
      ],
      nextCursor: "next-page"
    });
  });

  it("uses the active-Braindump presentation query for planner pagination", async () => {
    routeMocks.loadActivePlannerRangePage.mockResolvedValue({
      tasks: [{ id: taskId, title: "Active thought" }],
      nextCursor: "filtered-next"
    });

    const request = new Request(
      "https://app.uredan.test/api/tasks?activeBraindumpOnly=1&startDate=2026-08-10&days=28&limit=100&cursor=filtered"
    );
    const response = await GET(request);

    expect(routeMocks.loadActivePlannerRangePage).toHaveBeenCalledWith(request.headers, {
      startDate: "2026-08-10",
      days: 28,
      limit: 100,
      cursor: "filtered"
    });
    await expect(response.json()).resolves.toEqual({
      tasks: [{ id: taskId, title: "Active thought" }],
      nextCursor: "filtered-next"
    });
    expect(routeMocks.getReadableBrowserTaskApplication).not.toHaveBeenCalled();
  });
});
