import { beforeEach, describe, expect, it, vi } from "vitest";

const { groupTasksAsChecklistTasksV3, principal } = vi.hoisted(() => ({
  groupTasksAsChecklistTasksV3: vi.fn(),
  principal: { ownerId: "11111111-1111-4111-8111-111111111111" }
}));

vi.mock("@/lib/task-server", () => ({
  advancedTaskSystemRouteError: vi.fn((error: Error) =>
    Response.json({ error: error.message }, { status: 400 })
  ),
  prepareAdvancedBrowserTaskApplicationMutation: vi.fn().mockResolvedValue({
    application: { groupTasksAsChecklistTasksV3 },
    principal
  }),
  readAdvancedTaskJsonObject: vi.fn(async (request: Request) => request.json())
}));

import { POST } from "./route";

describe("POST /api/task-system/tasks/group-as-checklist-tasks-v3", () => {
  beforeEach(() => groupTasksAsChecklistTasksV3.mockReset());

  it("dispatches placement-transferring grouping through the canonical application capability", async () => {
    const body = {
      idempotencyKey: "22222222-2222-4222-8222-222222222222",
      parentTaskId: "33333333-3333-4333-8333-333333333333",
      title: "Prepare launch",
      sourceTaskIds: [
        "44444444-4444-4444-8444-444444444444",
        "55555555-5555-4555-8555-555555555555"
      ],
      expectedVersions: {
        "44444444-4444-4444-8444-444444444444": 2,
        "55555555-5555-4555-8555-555555555555": 4
      }
    };
    groupTasksAsChecklistTasksV3.mockResolvedValue({
      parentTaskId: body.parentTaskId,
      parentTaskVersion: 2,
      parentListId: null,
      items: [],
      sourceTaskVersions: {
        "44444444-4444-4444-8444-444444444444": 3,
        "55555555-5555-4555-8555-555555555555": 5
      }
    });

    const response = await POST(
      new Request("https://app.uredan.test/api/task-system/tasks/group-as-checklist-tasks-v3", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      })
    );

    expect(response.status).toBe(201);
    expect(groupTasksAsChecklistTasksV3).toHaveBeenCalledWith(principal, body);
    await expect(response.json()).resolves.toMatchObject({ parentTaskId: body.parentTaskId });
  });
});
