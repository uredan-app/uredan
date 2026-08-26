import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  application: {
    archiveListV4: vi.fn(),
    assignOrganization: vi.fn(),
    createListV4: vi.fn(),
    listListsV4: vi.fn(),
    removeList: vi.fn(),
    reorderListsV4: vi.fn(),
    restoreListV4: vi.fn(),
    updateListV4: vi.fn()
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
    routeMocks.application.listListsV4.mockResolvedValue({
      lists: [
        {
          id: listId,
          name: "Work",
          icon: "briefcase",
          colorToken: "blue",
          parentListId: null,
          version: 2
        }
      ]
    });
    routeMocks.application.createListV4.mockResolvedValue({
      list: {
        id: listId,
        name: "Work",
        icon: null,
        colorToken: "teal",
        parentListId: null,
        version: 1
      }
    });
    routeMocks.application.updateListV4.mockResolvedValue({
      list: {
        id: listId,
        name: "Renamed",
        icon: "plane",
        colorToken: "rose",
        parentListId: null,
        version: 3
      }
    });
    routeMocks.application.archiveListV4.mockResolvedValue({
      list: {
        id: listId,
        name: "Work",
        icon: "briefcase",
        colorToken: "blue",
        parentListId: null,
        version: 3
      }
    });
    routeMocks.application.restoreListV4.mockResolvedValue({
      list: {
        id: listId,
        name: "Work",
        icon: "briefcase",
        colorToken: "blue",
        parentListId: null,
        version: 3
      }
    });
    routeMocks.application.removeList.mockResolvedValue({
      removed: true,
      listId,
      version: 2,
      unassignedTaskCount: 1
    });
    routeMocks.application.reorderListsV4.mockResolvedValue({
      lists: [
        {
          id: listId,
          name: "Work",
          icon: "briefcase",
          colorToken: "blue",
          parentListId: null,
          version: 3
        }
      ]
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
    expect(routeMocks.application.listListsV4).toHaveBeenCalledTimes(1);
    expect(routeMocks.application.listListsV4).toHaveBeenCalledWith(principal, {
      archived: true
    });
    await expect(readResponse.json()).resolves.toEqual({
      lists: [
        {
          id: listId,
          name: "Work",
          icon: "briefcase",
          colorToken: "blue",
          parentListId: null,
          version: 2
        }
      ]
    });

    const createResponse = await createList(
      request("lists", "POST", {
        mutationId,
        name: "Work",
        icon: null,
        colorToken: "teal"
      })
    );
    expect(createResponse.status).toBe(201);
    expect(routeMocks.application.createListV4).toHaveBeenCalledTimes(1);
    expect(routeMocks.application.createListV4).toHaveBeenCalledWith(principal, {
      mutationId,
      name: "Work",
      icon: null,
      colorToken: "teal",
      parentListId: null
    });
  });

  it.each([
    {
      body: {
        action: "rename",
        name: "Renamed",
        icon: "plane",
        colorToken: "rose",
        parentListId: null
      },
      method: "updateListV4",
      mapped: { name: "Renamed", icon: "plane", colorToken: "rose", parentListId: null }
    },
    { body: { action: "archive" }, method: "archiveListV4", mapped: {} },
    { body: { action: "restore" }, method: "restoreListV4", mapped: {} }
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
        parentByListId: { [listId]: null },
        expectedVersions
      })
    );

    expect(response.status).toBe(200);
    expect(routeMocks.application.reorderListsV4).toHaveBeenCalledTimes(1);
    expect(routeMocks.application.reorderListsV4).toHaveBeenCalledWith(principal, {
      mutationId,
      listIds: [listId],
      parentByListId: { [listId]: null },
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
