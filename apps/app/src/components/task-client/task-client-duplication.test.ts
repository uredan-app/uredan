import { describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "@/lib/planner";

import {
  copyDuplicateServerDetails,
  duplicateCanonicalTask,
  duplicateNeedsServerDetails,
  duplicateTaskLocally,
  duplicateTaskProjection,
  partitionDuplicateLabels
} from "./task-client-duplication";

const source: PlannerTask = {
  id: "source",
  title: "Prepare launch",
  notes: "Keep the context",
  plannedMinutes: 45,
  priority: "high",
  plannedDate: "2026-08-14",
  backlogWeekStart: null,
  listId: "work",
  dueDate: "2026-08-15",
  completed: false,
  rolloverCount: 0,
  sortKey: 1024,
  version: 3
};

describe("shared task duplication", () => {
  it("creates a lifecycle-clean local projection with only incomplete checklist items", () => {
    let id = 0;
    const duplicate = duplicateTaskProjection(
      {
        ...source,
        completed: true,
        completedAt: "2026-08-14T12:00:00.000Z",
        plannedStartMinutes: 600,
        recurrenceStatus: "active",
        reminder: {
          localDate: "2026-08-14",
          localTime: "09:00",
          timezone: "Europe/Zagreb",
          status: "scheduled"
        },
        checklistItems: [
          { id: "keep", title: "Keep", completed: false, version: 2 },
          { id: "done", title: "Done", completed: true, version: 2 }
        ]
      },
      () => `copy-${(id += 1)}`
    );

    expect(duplicate).toMatchObject({
      id: "copy-2",
      completed: false,
      completedAt: null,
      plannedStartMinutes: null,
      recurrenceStatus: null,
      reminder: null,
      checklistItems: [{ id: "copy-1", title: "Keep", completed: false, version: 1 }],
      checklistProgress: { completed: 0, total: 1 }
    });
  });

  it("reuses one canonical flow for global labels, List labels, and active checklist items", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const request = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.endsWith("/source/checklist")) {
        return Response.json({
          taskVersion: 3,
          items: [
            { id: "keep", title: "Keep", completed: false, version: 1 },
            { id: "done", title: "Done", completed: true, version: 1 }
          ]
        });
      }
      if (url === "/api/task-system/tasks") {
        return Response.json({ task: { ...source, id: "copy", version: 1, labelIds: [] } });
      }
      if (url.endsWith("/copy/labels")) {
        return Response.json({
          taskId: "copy",
          taskVersion: 2,
          labels: [
            { id: "global", name: "Focus", normalizedName: "focus", archived: false, version: 1 }
          ]
        });
      }
      if (url.endsWith("/copy/list-labels")) {
        return Response.json({
          taskId: "copy",
          taskVersion: 3,
          labels: [
            { id: "local", name: "Review", normalizedName: "review", archived: false, version: 1 }
          ]
        });
      }
      return Response.json({
        taskVersion: 4,
        items: [{ id: "item-copy", title: "Keep", completed: false, version: 1 }]
      });
    };
    let id = 0;
    const result = await duplicateCanonicalTask({
      source,
      globalLabelIds: ["global"],
      listLabelIds: ["local"],
      createId: () => `id-${(id += 1)}`,
      request: request as typeof fetch
    });

    expect(result).toMatchObject({
      task: {
        id: "copy",
        version: 4,
        labelIds: ["global", "local"],
        labels: ["Focus", "Review"],
        checklistProgress: { completed: 0, total: 1 }
      },
      metadataFailures: []
    });
    const checklistPatch = requests.find(
      ({ url, init }) => url.endsWith("/copy/checklist") && init?.method === "PATCH"
    );
    expect(JSON.parse(String(checklistPatch?.init?.body))).toMatchObject({
      command: { items: [{ title: "Keep" }] }
    });
  });

  it("returns a usable duplicate when optional metadata cannot be copied", async () => {
    const request = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/source/checklist")) return Response.json({ taskVersion: 3, items: [] });
      if (url === "/api/task-system/tasks") {
        return Response.json({ task: { ...source, id: "copy", version: 1, labelIds: [] } });
      }
      return Response.json({ error: "Unavailable" }, { status: 503 });
    };
    const result = await duplicateCanonicalTask({
      source,
      globalLabelIds: ["global"],
      listLabelIds: ["local"],
      createId: () => "id",
      request: request as typeof fetch
    });

    expect(result.task.id).toBe("copy");
    expect(result.metadataFailures).toEqual(["global labels", "List labels"]);
  });

  it("commits the copy, its List, and its global labels as local replica commands", async () => {
    const replica = {
      create: vi.fn(async (input: { id?: string; title: string }) => ({
        ...source,
        id: input.id!,
        version: 1,
        listId: null,
        labelIds: []
      })),
      assignList: vi.fn(async (taskId: string, listId: string | null) => ({
        ...source,
        id: taskId,
        listId,
        version: 2
      })),
      setLabels: vi.fn(async (taskId: string, labels: readonly { id: string; name: string }[]) => ({
        ...source,
        id: taskId,
        version: 3,
        labelIds: labels.map(({ id }) => id),
        labels: labels.map(({ name }) => name)
      }))
    };
    const result = await duplicateTaskLocally({
      source: { ...source, dueTime: "09:30" },
      replica,
      id: "copy",
      globalLabels: [{ id: "global", name: "Focus" }],
      listVersion: () => 7
    });

    expect(replica.create).toHaveBeenCalledWith({
      id: "copy",
      title: "Prepare launch",
      notes: "Keep the context",
      plannedMinutes: 45,
      priority: "high",
      plannedDate: "2026-08-14",
      backlogWeekStart: null,
      dueDate: "2026-08-15",
      dueTime: "09:30"
    });
    expect(replica.assignList).toHaveBeenCalledWith("copy", "work", 7);
    expect(replica.setLabels).toHaveBeenCalledWith("copy", [{ id: "global", name: "Focus" }]);
    expect(result).toMatchObject({
      task: { id: "copy", version: 3, labelIds: ["global"] },
      metadataFailures: []
    });
  });

  it("keeps the local copy and reports the List when its version is unknown", async () => {
    const replica = {
      create: vi.fn(async () => ({ ...source, id: "copy", listId: null })),
      assignList: vi.fn(),
      setLabels: vi.fn()
    };
    const result = await duplicateTaskLocally({
      source,
      replica,
      id: "copy",
      globalLabels: [],
      listVersion: () => null
    });
    expect(replica.assignList).not.toHaveBeenCalled();
    expect(replica.setLabels).not.toHaveBeenCalled();
    expect(result.metadataFailures).toEqual(["List"]);
    expect(result.retryDetails).not.toBeNull();
  });

  it("keeps a committed copy when a later local step fails and retries only that step on it", async () => {
    const replica = {
      create: vi.fn(async (input: { id?: string }) => ({ ...source, id: input.id!, version: 1 })),
      assignList: vi.fn(async (taskId: string, listId: string | null) => ({
        ...source,
        id: taskId,
        listId,
        version: 2
      })),
      setLabels: vi
        .fn()
        .mockRejectedValueOnce(new Error("Storage failed"))
        .mockImplementation(async (taskId: string) => ({ ...source, id: taskId, version: 3 }))
    };
    const result = await duplicateTaskLocally({
      source,
      replica,
      id: "copy",
      globalLabels: [{ id: "global", name: "Focus" }],
      listVersion: () => 7
    });
    expect(result.task).toMatchObject({ id: "copy", version: 2 });
    expect(result.metadataFailures).toEqual(["global labels"]);

    const retried = await result.retryDetails!();
    expect(replica.create).toHaveBeenCalledOnce();
    expect(replica.assignList).toHaveBeenCalledOnce();
    expect(replica.setLabels).toHaveBeenLastCalledWith("copy", [{ id: "global", name: "Focus" }]);
    expect(retried).toMatchObject({ task: { id: "copy", version: 3 }, failures: [], retry: null });
  });

  it("keeps List-scoped and unclassified labels out of the replica's global label write", () => {
    const labelsById = new Map([
      ["global", { name: "Focus", listId: null }],
      ["local", { name: "Review", listId: "work" }]
    ]);
    const labeled = { ...source, labelIds: ["global", "local"], labels: ["Focus", "Review"] };
    // Replica rows hold both scopes, so scope comes from the catalog, never from the row.
    expect(partitionDuplicateLabels(labeled, labeled, labelsById)).toEqual({
      globalLabels: [{ id: "global", name: "Focus" }],
      listLabelIds: ["local"],
      unknownLabelIds: []
    });
    expect(
      partitionDuplicateLabels(
        labeled,
        { ...labeled, labelIds: ["global", "local", "uncached"] },
        labelsById
      )
    ).toEqual({
      globalLabels: [{ id: "global", name: "Focus" }],
      listLabelIds: ["local"],
      unknownLabelIds: ["uncached"]
    });
  });

  it("knows which details only the online routes can copy", () => {
    expect(duplicateNeedsServerDetails({ ...source, checklistProgress: null }, [])).toBe(false);
    expect(
      duplicateNeedsServerDetails({ ...source, checklistProgress: { completed: 2, total: 2 } }, [])
    ).toBe(false);
    expect(
      duplicateNeedsServerDetails({ ...source, checklistProgress: { completed: 1, total: 2 } }, [])
    ).toBe(true);
    expect(duplicateNeedsServerDetails({ ...source, checklistProgress: null }, ["local"])).toBe(
      true
    );
  });

  it("copies the checklist and List labels after the local copy is acknowledged", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const request = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.endsWith("/copy/list-labels")) {
        return Response.json({ taskId: "copy", taskVersion: 5, labels: [] });
      }
      if (url.endsWith("/source/checklist")) {
        return Response.json({
          taskVersion: 3,
          items: [{ id: "keep", title: "Keep", completed: false, version: 1 }]
        });
      }
      return Response.json({ taskVersion: 6, items: [] });
    };
    const prepareDuplicate = vi.fn(async () => ({ ...source, id: "copy", version: 4 }));
    const failures = await copyDuplicateServerDetails({
      source: { ...source, checklistProgress: { completed: 0, total: 1 } },
      listId: "work",
      listLabelIds: ["local"],
      prepareDuplicate,
      createId: () => "id",
      request: request as typeof fetch
    });

    expect(failures).toEqual([]);
    expect(prepareDuplicate).toHaveBeenCalledOnce();
    const listLabels = requests.find(({ url }) => url.endsWith("/copy/list-labels"));
    expect(JSON.parse(String(listLabels?.init?.body))).toMatchObject({
      expectedTaskVersion: 4,
      listId: "work",
      labelIds: ["local"]
    });
    const checklist = requests.find(
      ({ url, init }) => url.endsWith("/copy/checklist") && init?.method === "PATCH"
    );
    expect(JSON.parse(String(checklist?.init?.body))).toMatchObject({
      expectedTaskVersion: 5,
      command: { kind: "add_many", items: [{ title: "Keep" }] }
    });
  });

  it("skips the network when there is nothing to copy and reports an unacknowledged copy", async () => {
    const request = vi.fn();
    await expect(
      copyDuplicateServerDetails({
        source: { ...source, checklistProgress: null },
        listId: "work",
        listLabelIds: [],
        prepareDuplicate: vi.fn(),
        createId: () => "id",
        request: request as unknown as typeof fetch
      })
    ).resolves.toEqual([]);
    expect(request).not.toHaveBeenCalled();

    await expect(
      copyDuplicateServerDetails({
        source: { ...source, checklistProgress: { completed: 0, total: 2 } },
        listId: "work",
        listLabelIds: ["local"],
        prepareDuplicate: async () => {
          throw new Error("This task is still being saved.");
        },
        createId: () => "id",
        request: request as unknown as typeof fetch
      })
    ).resolves.toEqual(["List labels", "checklist"]);
    expect(request).not.toHaveBeenCalled();
  });
});
