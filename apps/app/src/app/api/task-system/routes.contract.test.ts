import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  application: {
    archiveListV2: vi.fn(),
    assignOrganization: vi.fn(),
    createListV2: vi.fn(),
    listListsV2: vi.fn(),
    removeList: vi.fn(),
    reorderListsV2: vi.fn(),
    restoreListV2: vi.fn(),
    updateListV2: vi.fn()
  },
  getReadableBrowserTaskApplication: vi.fn(),
  prepareBrowserTaskApplicationMutation: vi.fn(),
  serializeList: vi.fn((list: unknown) => list),
  serializeTask: vi.fn((task: unknown) => task)
}));

vi.mock("@/lib/task-application-server", () => {
  return {
    canonicalOrganization: (listId: string | null) =>
      listId === null ? { kind: "braindump" } : { kind: "list", listId },
    getReadableBrowserTaskApplication: routeMocks.getReadableBrowserTaskApplication,
    prepareBrowserTaskApplicationMutation: routeMocks.prepareBrowserTaskApplicationMutation
  };
});

import { DELETE as removeList, PATCH as mutateList } from "./lists/[listId]/route";
import { PUT as reorderLists } from "./lists/reorder/route";
import { GET as listLists, POST as createList } from "./lists/route";
import { PUT as assignOrganization } from "./organization/assign/route";

const mutationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ownerId = "99999999-9999-4999-8999-999999999999";
const listId = "22222222-2222-4222-8222-222222222222";
const taskId = "11111111-1111-4111-8111-111111111111";
const principal = {
  ownerId,
  source: "browser" as const,
  scopes: new Set<string>()
};
const browser = {
  application: routeMocks.application,
  principal,
  serializeList: routeMocks.serializeList,
  serializeTask: routeMocks.serializeTask
};
const listContext = { params: Promise.resolve({ listId }) };

function request(path: string, method: "DELETE" | "PATCH" | "POST" | "PUT", body: unknown) {
  return new Request(`https://app.uredan.example/api/task-system/${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: "https://app.uredan.example"
    },
    body: JSON.stringify(body)
  });
}

describe("remaining strict task-system route contracts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.getReadableBrowserTaskApplication.mockResolvedValue(browser);
    routeMocks.prepareBrowserTaskApplicationMutation.mockResolvedValue(browser);
    routeMocks.application.listListsV2.mockResolvedValue({
      lists: [{ id: listId, name: "Work", icon: "briefcase", version: 2 }]
    });
    routeMocks.application.createListV2.mockResolvedValue({
      list: { id: listId, name: "Work", icon: null, version: 1 }
    });
    routeMocks.application.updateListV2.mockResolvedValue({
      list: { id: listId, name: "Renamed", icon: "plane", version: 3 }
    });
    routeMocks.application.archiveListV2.mockResolvedValue({
      list: { id: listId, name: "Work", icon: "briefcase", version: 3 }
    });
    routeMocks.application.restoreListV2.mockResolvedValue({
      list: { id: listId, name: "Work", icon: "briefcase", version: 3 }
    });
    routeMocks.application.removeList.mockResolvedValue({
      removed: true,
      listId,
      version: 2,
      unassignedTaskCount: 1
    });
    routeMocks.application.reorderListsV2.mockResolvedValue({
      lists: [{ id: listId, name: "Work", icon: "briefcase", version: 3 }]
    });
    routeMocks.application.assignOrganization.mockResolvedValue({
      tasks: [{ id: taskId, version: 3 }]
    });
  });

  it("delegates List reads and creation to the canonical application", async () => {
    const readResponse = await listLists(
      new Request("https://app.uredan.example/api/task-system/lists?archived=true")
    );
    expect(readResponse.status).toBe(200);
    expect(routeMocks.application.listListsV2).toHaveBeenCalledTimes(1);
    expect(routeMocks.application.listListsV2).toHaveBeenCalledWith(principal, {
      archived: true
    });
    await expect(readResponse.json()).resolves.toEqual({
      lists: [{ id: listId, name: "Work", icon: "briefcase", version: 2 }]
    });

    const createResponse = await createList(
      request("lists", "POST", { mutationId, name: "Work", icon: null })
    );
    expect(createResponse.status).toBe(201);
    expect(routeMocks.application.createListV2).toHaveBeenCalledTimes(1);
    expect(routeMocks.application.createListV2).toHaveBeenCalledWith(principal, {
      mutationId,
      name: "Work",
      icon: null
    });
  });

  it.each([
    {
      body: { action: "rename", name: "Renamed", icon: "plane" },
      method: "updateListV2",
      mapped: { name: "Renamed", icon: "plane" }
    },
    { body: { action: "archive" }, method: "archiveListV2", mapped: {} },
    { body: { action: "restore" }, method: "restoreListV2", mapped: {} }
  ])(
    "maps List $body.action through the canonical application",
    async ({ body, method, mapped }) => {
      const response = await mutateList(
        request("lists/ignored", "PATCH", {
          mutationId,
          expectedVersion: 2,
          ...body
        }),
        listContext
      );

      expect(response.status).toBe(200);
      const applicationMethod = routeMocks.application[
        method as keyof typeof routeMocks.application
      ] as ReturnType<typeof vi.fn>;
      expect(applicationMethod).toHaveBeenCalledTimes(1);
      expect(applicationMethod).toHaveBeenCalledWith(principal, {
        mutationId,
        listId,
        expectedVersion: 2,
        ...mapped
      });
    }
  );

  it("returns the canonical List removal count without a second execution", async () => {
    const expectedTaskVersions = { [taskId]: 2 };
    const response = await removeList(
      request("lists/ignored", "DELETE", {
        mutationId,
        expectedVersion: 2,
        expectedTaskVersions,
        unassignTasks: true
      }),
      listContext
    );

    expect(response.status).toBe(200);
    expect(routeMocks.application.removeList).toHaveBeenCalledTimes(1);
    expect(routeMocks.application.removeList).toHaveBeenCalledWith(principal, {
      mutationId,
      listId,
      expectedVersion: 2,
      expectedTaskVersions,
      unassignTasks: true
    });
    await expect(response.json()).resolves.toEqual({
      removed: true,
      listId,
      version: 2,
      unassignedTaskCount: 1
    });
  });

  it("delegates exact List reorder versions once", async () => {
    const expectedVersions = { [listId]: 2 };
    const response = await reorderLists(
      request("lists/reorder", "PUT", {
        mutationId,
        listIds: [listId],
        expectedVersions
      })
    );

    expect(response.status).toBe(200);
    expect(routeMocks.application.reorderListsV2).toHaveBeenCalledTimes(1);
    expect(routeMocks.application.reorderListsV2).toHaveBeenCalledWith(principal, {
      mutationId,
      listIds: [listId],
      expectedVersions
    });
  });

  it("maps List assignment to the provider-neutral organization contract", async () => {
    const expectedVersions = { [taskId]: 2 };
    const response = await assignOrganization(
      request("organization/assign", "PUT", {
        mutationId,
        taskIds: [taskId],
        listId,
        expectedVersions,
        expectedListVersion: 4
      })
    );

    expect(response.status).toBe(200);
    expect(routeMocks.application.assignOrganization).toHaveBeenCalledTimes(1);
    expect(routeMocks.application.assignOrganization).toHaveBeenCalledWith(principal, {
      mutationId,
      taskIds: [taskId],
      organization: { kind: "list", listId },
      expectedVersions,
      expectedListVersion: 4
    });
    await expect(response.json()).resolves.toEqual({
      tasks: [{ id: taskId, version: 3 }]
    });
  });
});
