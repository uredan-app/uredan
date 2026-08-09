import { describe, expect, it } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";

import { syncMutationReceipts, taskChanges, tasks } from "../src/schema";

describe("offline sync schema contract", () => {
  it("exposes task and change revisions with bigint application values", () => {
    expect(tasks.revision.name).toBe("revision");
    expect(tasks.revision.notNull).toBe(false);
    expect(tasks.revision.hasDefault).toBe(false);
    expect(tasks.revision.mapFromDriverValue("18")).toBe(18n);
    expect(taskChanges.revision.mapFromDriverValue("19")).toBe(19n);
    expect(tasks.positionKey.name).toBe("position_key");
    expect(tasks.positionKey.notNull).toBe(false);
    expect(tasks.positionKey.hasDefault).toBe(false);

    const taskConfig = getTableConfig(tasks);
    expect(taskConfig.indexes.map((index) => index.config.name)).not.toEqual(
      expect.arrayContaining(["tasks_owner_date_position_idx", "tasks_owner_revision_idx"])
    );
    expect(taskConfig.checks.map((check) => check.name)).not.toEqual(
      expect.arrayContaining(["tasks_position_key_valid", "tasks_revision_valid"])
    );
  });

  it("exposes privacy-minimal receipt and change-log columns", () => {
    expect(Object.keys(syncMutationReceipts)).toEqual(
      expect.arrayContaining([
        "ownerId",
        "mutationId",
        "clientId",
        "clientSequence",
        "taskId",
        "mutationKind",
        "protocolMutationKind",
        "requestHash",
        "status",
        "reason",
        "conflictFields",
        "appliedRevision",
        "createdAt"
      ])
    );
    expect(Object.keys(taskChanges)).toEqual(
      expect.arrayContaining(["ownerId", "revision", "taskId", "changeKind", "changedAt"])
    );
    expect(Object.keys(syncMutationReceipts)).not.toContain("taskTitle");
    expect(Object.keys(syncMutationReceipts)).not.toContain("taskNotes");
    expect(Object.keys(taskChanges)).not.toContain("taskTitle");
    expect(Object.keys(taskChanges)).not.toContain("taskNotes");
  });
});
