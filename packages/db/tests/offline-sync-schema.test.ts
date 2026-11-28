import { describe, expect, it } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";

import { ownerEntityChanges, syncMutationReceipts, taskChanges, tasks } from "../src/schema";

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

  it("keeps entity changes in their own log with the task log's key shape (ADR 0055)", () => {
    const config = getTableConfig(ownerEntityChanges);
    expect(config.name).toBe("owner_entity_changes");
    expect(config.columns.map((column) => [column.name, column.notNull])).toEqual([
      ["owner_id", true],
      ["revision", true],
      ["entity_kind", true],
      ["entity_id", true],
      ["change_kind", true],
      ["changed_at", true]
    ]);
    expect(ownerEntityChanges.revision.mapFromDriverValue("21")).toBe(21n);
    expect(
      config.primaryKeys.map((key) => [key.getName(), key.columns.map(({ name }) => name)])
    ).toEqual([
      [
        "owner_entity_changes_owner_revision_pk",
        ["owner_id", "revision", "entity_kind", "entity_id"]
      ]
    ]);
    expect(
      config.indexes.map((index) => [
        index.config.name,
        index.config.columns.map((column) => ("name" in column ? column.name : null))
      ])
    ).toEqual([
      [
        "owner_entity_changes_owner_entity_revision_idx",
        ["owner_id", "entity_kind", "entity_id", "revision"]
      ]
    ]);
    // A later entity kind must not need a constraint change.
    expect(config.checks.map((check) => check.name).sort()).toEqual([
      "owner_entity_changes_kind_valid",
      "owner_entity_changes_revision_valid"
    ]);
    expect(config.foreignKeys).toHaveLength(1);
    expect(config.foreignKeys[0]!.onDelete).toBe("cascade");
    expect(Object.keys(ownerEntityChanges)).not.toEqual(
      expect.arrayContaining(["name", "title", "definition"])
    );
  });

  it("marks entity receipts with a nullable kind and no constraint", () => {
    expect(syncMutationReceipts.entityKind.name).toBe("entity_kind");
    expect(syncMutationReceipts.entityKind.notNull).toBe(false);
    expect(syncMutationReceipts.entityKind.hasDefault).toBe(false);
    expect(getTableConfig(syncMutationReceipts).checks.map((check) => check.name)).not.toContain(
      "sync_mutation_receipts_entity_kind_valid"
    );
  });
});
