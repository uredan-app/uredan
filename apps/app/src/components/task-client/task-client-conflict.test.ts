import { describe, expect, it } from "vitest";

import { readTaskSystemJson } from "@/lib/task-system-request";

import { taskClientConflict } from "./task-client-conflict";

describe("shared task conflict reconciliation", () => {
  it("returns the same authoritative task projection and draft-preserving message for clients", async () => {
    const error = await readTaskSystemJson(
      Response.json(
        {
          error: "The task version changed.",
          code: "version_conflict",
          task: {
            id: "task-1",
            title: "Authoritative title",
            notes: null,
            plannedMinutes: null,
            plannedStartMinutes: null,
            priority: "none",
            plannedDate: null,
            backlogWeekStart: null,
            completedAt: null,
            rolloverCount: 0,
            sortKey: 1024,
            version: 7,
            listId: null,
            organizationSortKey: 1024,
            dueDate: null,
            dueTime: null
          }
        },
        { status: 409 }
      )
    ).catch((failure: unknown) => failure);

    expect(taskClientConflict(error, { draftPreserved: true })).toMatchObject({
      task: {
        id: "task-1",
        title: "Authoritative title",
        version: 7,
        completed: false
      },
      message:
        "This task changed elsewhere. The latest version is now loaded; your draft is still here. Review it and save again."
    });
  });

  it("does not reinterpret non-conflict failures", () => {
    expect(taskClientConflict(new Error("Offline"))).toBeNull();
  });
});
