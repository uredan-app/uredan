import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  application: {
    reorder: vi.fn()
  },
  prepareBrowserTaskApplicationMutation: vi.fn(),
  serializeTask: vi.fn((task: unknown) => task)
}));

vi.mock("@/lib/task-application-server", () => {
  return {
    canonicalPlacement: (plannedDate: string | null, backlogWeekStart: string | null) =>
      plannedDate !== null
        ? { kind: "planned_day", date: plannedDate }
        : backlogWeekStart !== null
          ? { kind: "weekly_backlog", weekStart: backlogWeekStart }
          : { kind: "none" },
    prepareBrowserTaskApplicationMutation: routeMocks.prepareBrowserTaskApplicationMutation
  };
});

import { PUT } from "./route";

const mutationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ownerId = "99999999-9999-4999-8999-999999999999";
const firstTaskId = "11111111-1111-4111-8111-111111111111";
const secondTaskId = "22222222-2222-4222-8222-222222222222";
const principal = {
  ownerId,
  source: "browser" as const,
  scopes: new Set<string>()
};
const browser = {
  application: routeMocks.application,
  principal,
  serializeList: vi.fn(),
  serializeTask: routeMocks.serializeTask
};

function request(body: unknown): Request {
  return new Request("https://app.uredan.example/api/task-system/planning/reorder", {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      origin: "https://app.uredan.example"
    },
    body: JSON.stringify(body)
  });
}

describe("strict task planning reorder route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.prepareBrowserTaskApplicationMutation.mockResolvedValue(browser);
    routeMocks.application.reorder.mockResolvedValue({
      tasks: [
        { id: secondTaskId, version: 3 },
        { id: firstTaskId, version: 2 }
      ]
    });
  });

  it("maps native placements and delegates exact versions once", async () => {
    const input = {
      mutationId,
      lists: [
        {
          plannedDate: "2026-08-10",
          backlogWeekStart: null,
          taskIds: [secondTaskId, firstTaskId]
        }
      ],
      expectedVersions: {
        [secondTaskId]: 2,
        [firstTaskId]: 1
      }
    };
    const response = await PUT(request(input));

    expect(response.status).toBe(200);
    expect(routeMocks.application.reorder).toHaveBeenCalledTimes(1);
    expect(routeMocks.application.reorder).toHaveBeenCalledWith(principal, {
      mutationId,
      lists: [
        {
          placement: { kind: "planned_day", date: "2026-08-10" },
          taskIds: [secondTaskId, firstTaskId]
        }
      ],
      expectedVersions: input.expectedVersions
    });
    await expect(response.json()).resolves.toEqual({
      tasks: [
        { id: secondTaskId, version: 3 },
        { id: firstTaskId, version: 2 }
      ]
    });
  });

  it("rejects partial and extra expected-version maps", async () => {
    const lists = [
      {
        plannedDate: "2026-08-10",
        backlogWeekStart: null,
        taskIds: [firstTaskId, secondTaskId]
      }
    ];
    const partial = await PUT(
      request({
        mutationId,
        lists,
        expectedVersions: { [firstTaskId]: 1 }
      })
    );
    expect(partial.status).toBe(400);

    const extra = await PUT(
      request({
        mutationId,
        lists: [{ ...lists[0], taskIds: [firstTaskId] }],
        expectedVersions: {
          [firstTaskId]: 1,
          [secondTaskId]: 2
        }
      })
    );
    expect(extra.status).toBe(400);
    expect(routeMocks.application.reorder).not.toHaveBeenCalled();
  });
});
