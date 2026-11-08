import { describe, expect, it, vi } from "vitest";

import type { PlannerReplicaSnapshot } from "@/lib/planner-replica";

import { afterReplicaSync, partialBulkChangeMessage } from "./task-client-sync";

const snapshot = {} as PlannerReplicaSnapshot;

describe("work that needs a real sync", () => {
  it("runs only after a sync that reached the server", async () => {
    for (const status of ["deferred", "offline", "local", "unavailable"] as const) {
      const onSynced = vi.fn();
      await expect(
        afterReplicaSync(
          {
            attemptSync: async () =>
              status === "deferred" ? { status, snapshot, retryInMs: 1_000 } : { status, snapshot }
          },
          onSynced
        )
      ).resolves.toBe(false);
      expect(onSynced).not.toHaveBeenCalled();
    }
    const onSynced = vi.fn();
    await expect(
      afterReplicaSync({ attemptSync: async () => ({ status: "synced", snapshot }) }, onSynced)
    ).resolves.toBe(true);
    expect(onSynced).toHaveBeenCalledOnce();
  });

  it("describes a bulk change that committed for only some tasks", () => {
    expect(
      partialBulkChangeMessage(
        2,
        3,
        (count) => `Moved ${count} to Work.`,
        "Browser storage failed."
      )
    ).toBe("Moved 2 of 3 tasks to Work. Browser storage failed. The other task was not changed.");
    expect(
      partialBulkChangeMessage(1, 4, (count) => `Added Focus to ${count}.`, "Storage failed.")
    ).toBe("Added Focus to 1 of 4 tasks. Storage failed. The other 3 tasks were not changed.");
  });
});
