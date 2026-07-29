import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createProfileRepository } from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";

import {
  createAdvancedRepositories,
  createAdvancedTaskPersistencePort
} from "./advanced-task-persistence";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "10000000-0000-4000-8000-000000000001";
const otherOwnerId = "10000000-0000-4000-8000-000000000002";
const batchId = "88000000-0000-4000-8000-000000000001";
const taskCount = 1_000;
const now = new Date("2026-08-10T08:00:00.000Z");

let harness: PostgresTestHarness;

describePostgres("large production task-import path with disposable PostgreSQL", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  afterAll(async () => {
    if (!harness) return;
    try {
      await harness.reset();
    } finally {
      await harness.close();
    }
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    for (const userId of [ownerId, otherOwnerId]) {
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        now
      });
    }
  });

  it("previews, atomically commits, and idempotently replays 1,000 real imported tasks", async () => {
    const repositories = createAdvancedRepositories(harness.database);
    const port = createAdvancedTaskPersistencePort({
      repositories,
      repositoriesFor: (database) => createAdvancedRepositories(database)
    });
    const previewed = await port.previewImport(ownerId, {
      idempotencyKey: "large-import-preview-0001",
      batchId,
      source: "generic_csv",
      sourceFingerprint: "a".repeat(64),
      mappingVersion: "v2",
      timezone: "Europe/Zagreb",
      fileSizeBytes: 128_000,
      rows: Array.from({ length: taskCount }, (_, index) => ({
        sourceRow: index + 1,
        sourceId: `synthetic-${index + 1}`,
        title: `Synthetic imported task ${index + 1}`
      }))
    });
    expect(previewed).toMatchObject({
      preview: {
        totals: {
          tasks: taskCount,
          invalidRows: 0
        },
        hasBlockingErrors: false
      },
      batch: {
        id: batchId,
        status: "preview_ready",
        taskCount
      }
    });

    const committed = await port.commitImport(ownerId, {
      batchId,
      expectedPreviewVersion: 1,
      idempotencyKey: "large-import-commit-0001"
    });
    expect(committed).toMatchObject({
      id: batchId,
      status: "committed",
      taskCount
    });
    expect(committed.committed?.tasks).toHaveLength(taskCount);

    const [counts] = await harness.queryRows<{
      tasks: number;
      organizations: number;
      provenance: number;
      stagedRows: number;
    }>(
      `select
          (select count(*)::integer from tasks where owner_id = $1) as tasks,
          (select count(*)::integer from task_organization where owner_id = $1) as organizations,
          (select count(*)::integer from task_import_tasks where owner_id = $1 and batch_id = $2) as provenance,
          (select count(*)::integer from task_import_rows where owner_id = $1 and batch_id = $2) as "stagedRows"`,
      [ownerId, batchId]
    );
    expect(counts).toEqual({
      tasks: taskCount,
      organizations: taskCount,
      provenance: taskCount,
      stagedRows: 0
    });
    await expect(
      port.commitImport(ownerId, {
        batchId,
        expectedPreviewVersion: 1,
        idempotencyKey: "large-import-commit-0001"
      })
    ).resolves.toMatchObject({
      id: batchId,
      status: "committed",
      taskCount
    });
    await expect(port.getImportStatus(otherOwnerId, batchId)).resolves.toBeNull();
  }, 180_000);
});
