import { describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

import {
  runTaskTransaction,
  taskViewSelection,
  type TaskRepositoryDatabase
} from "../src/repositories/task-helpers";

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

  it("keeps the singular compatibility origin active-only and deterministic", () => {
    const query = new PgDialect().sqlToQuery(taskViewSelection.externalWorkOrigin);

    expect(query.sql).toContain(
      `coalesce("task_external_work_links"."state", 'active') = 'active'`
    );
    expect(query.sql).toContain(
      `case coalesce("task_external_work_links"."relationship_mode", 'created_from')`
    );
    expect(query.sql).toContain(
      `"task_external_work_links"."created_at" asc,\n      "task_external_work_links"."id" asc`
    );
  });
});
