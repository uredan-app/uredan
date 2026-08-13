import { describe, expect, it } from "vitest";

import type { PlannerTask } from "@/lib/planner";

import { duplicateCanonicalTask, duplicateTaskProjection } from "./task-client-duplication";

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
});
