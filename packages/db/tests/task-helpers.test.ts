import { describe, expect, it, vi } from "vitest";

import { runTaskTransaction, type TaskRepositoryDatabase } from "../src/repositories/task-helpers";

describe("task repository transaction boundary", () => {
  it("uses a fresh snapshot after waiting for the owner advisory lock", async () => {
    const transaction = vi.fn(
      async (callback: (database: TaskRepositoryDatabase) => Promise<string>, _options: unknown) =>
        callback({} as TaskRepositoryDatabase)
    );
    const database = { transaction } as unknown as TaskRepositoryDatabase;

    await expect(runTaskTransaction(database, async () => "ok")).resolves.toBe("ok");
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "read committed",
      accessMode: "read write"
    });
  });
});
