import { describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "@/lib/planner";

import {
  applyLocalTaskDetails,
  createLocallyOrOnServer,
  LocalTaskCreateUnavailableError,
  localTaskDetailFailureMessage
} from "./task-client-local-details";

const task: PlannerTask = {
  id: "task",
  title: "Capture",
  priority: "none",
  plannedDate: null,
  backlogWeekStart: null,
  completed: false,
  rolloverCount: 0,
  sortKey: 1024,
  version: 1
};

describe("local task details after a create", () => {
  it("retries only the failed step, on the same task, with a refreshed List version", async () => {
    let listVersion: number | null = null;
    const replica = {
      assignList: vi.fn(async (taskId: string, listId: string | null, version?: number) => ({
        ...task,
        id: taskId,
        listId,
        version: version ?? 0
      })),
      setLabels: vi.fn(async (taskId: string) => ({ ...task, id: taskId, version: 2 }))
    };
    const first = await applyLocalTaskDetails(replica, "task", {
      listId: "work",
      listVersion: () => listVersion,
      globalLabels: [{ id: "focus", name: "Focus" }]
    });
    expect(first.failures).toEqual(["List"]);
    expect(replica.assignList).not.toHaveBeenCalled();
    expect(replica.setLabels).toHaveBeenCalledOnce();
    expect(localTaskDetailFailureMessage("Capture", first.failures)).toBe(
      "Capture was created, but its List still needs to be applied."
    );

    listVersion = 4;
    const retried = await first.retry!();
    expect(replica.assignList).toHaveBeenCalledWith("task", "work", 4);
    expect(replica.setLabels).toHaveBeenCalledOnce();
    expect(retried).toMatchObject({ failures: [], retry: null, task: { id: "task" } });
  });

  it("reports both details when both local steps fail", async () => {
    const replica = {
      assignList: vi.fn().mockRejectedValue(new Error("Storage failed")),
      setLabels: vi.fn().mockRejectedValue(new Error("Storage failed"))
    };
    const result = await applyLocalTaskDetails(replica, "task", {
      listId: "work",
      listVersion: () => 3,
      globalLabels: [{ id: "focus", name: "Focus" }]
    });
    expect(result).toMatchObject({ task: null, failures: ["List", "labels"] });
    expect(localTaskDetailFailureMessage("Copy", result.failures, "duplicated")).toBe(
      "Copy was duplicated, but its List and labels still need to be applied."
    );
  });
});

describe("local-first create with a server fallback", () => {
  it("uses the server only when the replica could not create the task and the browser is online", async () => {
    const createOnServer = vi.fn(async () => "server");
    const unavailable = async () => {
      throw new LocalTaskCreateUnavailableError(new Error("IndexedDB is unavailable."));
    };
    await expect(
      createLocallyOrOnServer({ createLocally: unavailable, createOnServer, online: () => true })
    ).resolves.toBe("server");
    await expect(
      createLocallyOrOnServer({ createLocally: unavailable, createOnServer, online: () => false })
    ).rejects.toThrow("IndexedDB is unavailable.");
    expect(createOnServer).toHaveBeenCalledOnce();

    // A failure after anything was written locally never creates a second task on the server.
    await expect(
      createLocallyOrOnServer({
        createLocally: async () => {
          throw new Error("The selected List is no longer available.");
        },
        createOnServer,
        online: () => true
      })
    ).rejects.toThrow("The selected List is no longer available.");
    await expect(
      createLocallyOrOnServer({
        createLocally: async () => "local",
        createOnServer,
        online: () => true
      })
    ).resolves.toBe("local");
    expect(createOnServer).toHaveBeenCalledOnce();
  });
});
