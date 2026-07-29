import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  application: {
    reorderOrganization: vi.fn()
  },
  prepareBrowserTaskApplicationMutation: vi.fn(),
  serializeTask: vi.fn((task: unknown) => task)
}));

vi.mock("@/lib/task-application-server", () => {
  return {
    canonicalOrganization: (listId: string | null) =>
      listId === null ? { kind: "braindump" } : { kind: "list", listId },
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
  return new Request("https://app.uredan.example/api/task-system/organization/reorder", {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      origin: "https://app.uredan.example"
    },
    body: JSON.stringify(body)
  });
}

describe("strict task organization reorder route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.prepareBrowserTaskApplicationMutation.mockResolvedValue(browser);
    routeMocks.application.reorderOrganization.mockResolvedValue({
      tasks: [
        { id: secondTaskId, version: 3 },
        { id: firstTaskId, version: 2 }
      ]
    });
  });

  it("maps native organization and delegates exact versions once", async () => {
    const input = {
      mutationId,
      listId: null,
      taskIds: [secondTaskId, firstTaskId],
      expectedVersions: {
        [secondTaskId]: 2,
        [firstTaskId]: 1
      }
    };
    const response = await PUT(request(input));

    expect(response.status).toBe(200);
    expect(routeMocks.application.reorderOrganization).toHaveBeenCalledTimes(1);
    expect(routeMocks.application.reorderOrganization).toHaveBeenCalledWith(principal, {
      mutationId,
      organization: { kind: "braindump" },
      taskIds: input.taskIds,
      expectedVersions: input.expectedVersions
    });
    await expect(response.json()).resolves.toEqual({
      tasks: [
        { id: secondTaskId, version: 3 },
        { id: firstTaskId, version: 2 }
      ]
    });
  });

  it("rejects a partial or extra expected-version map", async () => {
    const partial = await PUT(
      request({
        mutationId,
        listId: null,
        taskIds: [firstTaskId, secondTaskId],
        expectedVersions: { [firstTaskId]: 1 }
      })
    );
    expect(partial.status).toBe(400);

    const extra = await PUT(
      request({
        mutationId,
        listId: null,
        taskIds: [firstTaskId],
        expectedVersions: {
          [firstTaskId]: 1,
          [secondTaskId]: 2
        }
      })
    );
    expect(extra.status).toBe(400);
    expect(routeMocks.application.reorderOrganization).not.toHaveBeenCalled();
  });

  it("requires a UUID mutation ID", async () => {
    const response = await PUT(
      request({
        mutationId: "local-counter-1",
        listId: null,
        taskIds: [],
        expectedVersions: {}
      })
    );

    expect(response.status).toBe(400);
    expect(routeMocks.application.reorderOrganization).not.toHaveBeenCalled();
  });
});
