import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  application: {
    create: vi.fn(),
    query: vi.fn()
  },
  getReadableBrowserTaskApplication: vi.fn(),
  prepareBrowserTaskApplicationMutation: vi.fn(),
  serializeTask: vi.fn((task: unknown) => task)
}));

vi.mock("@/lib/task-application-server", () => {
  return {
    canonicalDue: (date: string | null, time: string | null) =>
      date === null ? null : { date, time },
    canonicalOrganization: (listId: string | null) =>
      listId === null ? { kind: "braindump" } : { kind: "list", listId },
    canonicalPlacement: (plannedDate: string | null, backlogWeekStart: string | null) =>
      plannedDate !== null
        ? { kind: "planned_day", date: plannedDate }
        : backlogWeekStart !== null
          ? { kind: "weekly_backlog", weekStart: backlogWeekStart }
          : { kind: "none" },
    getReadableBrowserTaskApplication: routeMocks.getReadableBrowserTaskApplication,
    prepareBrowserTaskApplicationMutation: routeMocks.prepareBrowserTaskApplicationMutation
  };
});

import { GET, POST } from "./route";

const mutationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ownerId = "99999999-9999-4999-8999-999999999999";
const taskId = "11111111-1111-4111-8111-111111111111";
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

function postRequest(body: unknown): Request {
  return new Request("https://app.uredan.example/api/task-system/tasks", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://app.uredan.example"
    },
    body: JSON.stringify(body)
  });
}

describe("task-system task collection route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.getReadableBrowserTaskApplication.mockResolvedValue(browser);
    routeMocks.prepareBrowserTaskApplicationMutation.mockResolvedValue(browser);
    routeMocks.application.query.mockResolvedValue({
      tasks: [{ id: taskId, version: 2 }],
      nextCursor: "next",
      total: 3
    });
    routeMocks.application.create.mockResolvedValue({
      task: {
        id: taskId,
        version: 1,
        organization: { kind: "braindump" },
        placement: { kind: "planned_day", date: "2026-08-10" },
        due: { date: "2026-08-12", time: "09:30" }
      }
    });
  });

  it("delegates a deterministic task-library query to the canonical application", async () => {
    const response = await GET(
      new Request(
        "https://app.uredan.example/api/task-system/tasks?view=list&listId=22222222-2222-4222-8222-222222222222&query=launch&priority=high&priority=medium&list=55555555-5555-4555-8555-555555555555&placement=planned&due=upcoming&plannedOp=between&plannedDate=2026-08-01&plannedThrough=2026-08-07&dueDateOp=after&dueDate=2026-08-03&completion=completed&label=33333333-3333-4333-8333-333333333333&label=44444444-4444-4444-8444-444444444444&labelMatch=all&sort=due_asc&limit=25"
      )
    );

    expect(response.status).toBe(200);
    expect(routeMocks.application.query).toHaveBeenCalledTimes(1);
    expect(routeMocks.application.query).toHaveBeenCalledWith(principal, {
      view: "list",
      listId: "22222222-2222-4222-8222-222222222222",
      savedViewId: undefined,
      query: "",
      includeDescendants: false,
      labelMatch: "any",
      filters: [
        { field: "search", query: "launch" },
        {
          field: "list",
          operator: "is_any_of",
          ids: ["55555555-5555-4555-8555-555555555555"]
        },
        { field: "priority", values: ["high", "medium"] },
        { field: "placement", value: "planned" },
        { field: "due_state", value: "upcoming" },
        {
          field: "label",
          operator: "has_all",
          ids: ["33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"]
        },
        {
          field: "planned_date",
          operator: "between",
          date: "2026-08-01",
          through: "2026-08-07"
        },
        { field: "due_date", operator: "after", date: "2026-08-03" },
        { field: "completion", value: "completed" }
      ],
      sort: "due_asc",
      cursor: undefined,
      limit: 25
    });
    await expect(response.json()).resolves.toEqual({
      tasks: [{ id: taskId, version: 2 }],
      nextCursor: "next",
      total: 3
    });
  });

  it("forwards List descendant expansion only on the List view", async () => {
    const response = await GET(
      new Request(
        "https://app.uredan.example/api/task-system/tasks?view=list&listId=22222222-2222-4222-8222-222222222222&includeDescendants=1"
      )
    );

    expect(response.status).toBe(200);
    expect(routeMocks.application.query).toHaveBeenCalledWith(
      principal,
      expect.objectContaining({
        view: "list",
        listId: "22222222-2222-4222-8222-222222222222",
        includeDescendants: true
      })
    );
  });

  it("maps one strict atomic Quick Add command to the canonical application", async () => {
    const input = {
      mutationId,
      title: "Plan launch",
      priority: "high",
      listId: null,
      plannedDate: "2026-08-10",
      backlogWeekStart: null,
      dueDate: "2026-08-12",
      dueTime: "09:30"
    };
    const response = await POST(postRequest(input));

    expect(response.status).toBe(201);
    expect(routeMocks.application.create).toHaveBeenCalledTimes(1);
    expect(routeMocks.application.create).toHaveBeenCalledWith(principal, {
      mutationId,
      title: "Plan launch",
      notes: null,
      plannedMinutes: null,
      priority: "high",
      organization: { kind: "braindump" },
      placement: { kind: "planned_day", date: "2026-08-10" },
      due: { date: "2026-08-12", time: "09:30" }
    });
    await expect(response.json()).resolves.toEqual({
      task: {
        id: taskId,
        version: 1,
        organization: { kind: "braindump" },
        placement: { kind: "planned_day", date: "2026-08-10" },
        due: { date: "2026-08-12", time: "09:30" }
      }
    });
  });

  it("rejects owner identity from request input before application delegation", async () => {
    const response = await POST(
      postRequest({
        mutationId,
        ownerId: "11111111-1111-4111-8111-111111111111",
        title: "Injected owner",
        priority: "none",
        listId: null,
        plannedDate: null,
        backlogWeekStart: null,
        dueDate: null,
        dueTime: null
      })
    );

    expect(response.status).toBe(400);
    expect(routeMocks.application.create).not.toHaveBeenCalled();
  });

  it("rejects partial due and ambiguous placement before mutation", async () => {
    const response = await POST(
      postRequest({
        mutationId,
        title: "Invalid",
        priority: "none",
        listId: null,
        plannedDate: "2026-08-10",
        backlogWeekStart: "2026-08-10",
        dueDate: null,
        dueTime: "09:30"
      })
    );

    expect(response.status).toBe(400);
    expect(routeMocks.application.create).not.toHaveBeenCalled();
  });
});
