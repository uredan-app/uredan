import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StageImportBatchInput, TaskImportBatchView, TaskImportRepository } from "@uredan/db";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "10000000-0000-4000-8000-000000000001";
const batchId = "80000000-0000-4000-8000-000000000001";
const now = new Date("2026-08-10T08:00:00.000Z");

function importView(
  input: StageImportBatchInput,
  options: { status?: "preview_ready" | "cancelled"; version?: number; rows?: boolean } = {}
): TaskImportBatchView {
  const status = options.status ?? "preview_ready";
  const includeRows = options.rows ?? status === "preview_ready";
  return {
    batch: {
      id: input.id,
      ownerId,
      source: input.source,
      sourceFingerprint: input.sourceFingerprint,
      mappingVersion: input.mappingVersion,
      timezone: input.timezone,
      previewVersion: input.previewVersion,
      previewFingerprint: input.previewFingerprint,
      taskCount: input.taskCount,
      blockingErrorCount: input.blockingErrorCount,
      status,
      version: options.version ?? 1,
      commitIdempotencyKey: null,
      commitFingerprint: null,
      rollbackIdempotencyKey: null,
      rollbackFingerprint: null,
      committedAt: null,
      cancelledAt: status === "cancelled" ? now : null,
      rolledBackAt: null,
      stagingPurgedAt: status === "cancelled" ? now : null,
      expiresAt: input.expiresAt,
      createdAt: now,
      updatedAt: now
    },
    rows: includeRows
      ? input.rows.map((row) => ({
          id: "81000000-0000-4000-8000-000000000001",
          ownerId,
          batchId: input.id,
          sourceRow: row.sourceRow,
          sourceId: row.sourceId,
          status: row.status,
          payload: row.payload,
          version: 1,
          createdAt: now
        }))
      : [],
    importedTasks: [],
    createdEntities: []
  };
}

function repositoriesWithImports(
  imports: Partial<TaskImportRepository>,
  options: {
    listLists?: () => Promise<unknown[]>;
    listLabels?: () => Promise<unknown[]>;
  } = {}
): AdvancedRepositories {
  return {
    imports,
    lists: { list: options.listLists ?? (async () => []) },
    labels: { list: options.listLabels ?? (async () => []) }
  } as unknown as AdvancedRepositories;
}

describe("import staging expiry observation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("purges owner staging before building and staging a new preview", async () => {
    const calls: string[] = [];
    const purgeExpiredPreviewsForOwner = vi.fn(async () => {
      calls.push("purge");
      return { purged: 0, hasMore: false };
    });
    const listLists = vi.fn(async () => {
      calls.push("lists");
      return [];
    });
    const listLabels = vi.fn(async () => {
      calls.push("labels");
      return [];
    });
    const stagePreview = vi.fn(async (stagingOwnerId: string, input: StageImportBatchInput) => {
      calls.push("stage");
      return { batch: importView(input), replayed: false };
    });
    const port = createAdvancedTaskPersistencePort({
      repositories: repositoriesWithImports(
        { purgeExpiredPreviewsForOwner, stagePreview },
        { listLists, listLabels }
      )
    });

    const result = await port.previewImport(ownerId, {
      idempotencyKey: "import-preview-command-0001",
      batchId,
      source: "uredan_csv",
      sourceFingerprint: "sourceFingerprint0000000000000000000000000000000000000000",
      mappingVersion: "v1",
      timezone: "Europe/Zagreb",
      fileSizeBytes: 128,
      rows: [{ sourceRow: 1, title: "Imported task" }]
    });

    expect(calls[0]).toBe("purge");
    expect(purgeExpiredPreviewsForOwner).toHaveBeenCalledWith(ownerId, {
      limit: 25,
      now
    });
    expect(stagePreview).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        id: batchId,
        expiresAt: new Date("2026-08-11T07:00:00.000Z")
      })
    );
    expect(result.batch).toMatchObject({ id: batchId, status: "preview_ready" });
  });

  it("purges the requested owner batch before returning status", async () => {
    const calls: string[] = [];
    const input: StageImportBatchInput = {
      id: batchId,
      source: "uredan_csv",
      sourceFingerprint: "sourceFingerprint0000000000000000000000000000000000000000",
      mappingVersion: "v1",
      timezone: "Europe/Zagreb",
      previewVersion: 1,
      previewFingerprint: "previewFingerprint000000000000000000000000000000000000000",
      taskCount: 1,
      blockingErrorCount: 0,
      expiresAt: new Date("2026-08-10T07:00:00.000Z"),
      rows: [
        {
          sourceRow: 1,
          sourceId: "source-row-1",
          status: "valid",
          payload: { status: "valid", sourceRow: 1 }
        }
      ]
    };
    const purgeExpiredPreviewsForOwner = vi.fn(async () => {
      calls.push("purge");
      return { purged: 1, hasMore: false };
    });
    const getById = vi.fn(async () => {
      calls.push("get");
      return importView(input, { status: "cancelled", version: 2, rows: false });
    });
    const port = createAdvancedTaskPersistencePort({
      repositories: repositoriesWithImports({ purgeExpiredPreviewsForOwner, getById })
    });

    await expect(port.getImportStatus(ownerId, batchId)).resolves.toMatchObject({
      id: batchId,
      status: "cancelled"
    });
    expect(calls).toEqual(["purge", "get"]);
    expect(purgeExpiredPreviewsForOwner).toHaveBeenCalledWith(ownerId, {
      batchId,
      limit: 1
    });
  });

  it.each([
    ["terminal", { status: "cancelled" as const, version: 2, rows: false }],
    ["empty", { status: "preview_ready" as const, version: 1, rows: false }]
  ])("rejects a replayed %s staged preview before reconstructing it", async (_case, options) => {
    const purgeExpiredPreviewsForOwner = vi.fn(async () => ({
      purged: 0,
      hasMore: false
    }));
    const stagePreview = vi.fn(async (_ownerId: string, input: StageImportBatchInput) => ({
      batch: importView(input, options),
      replayed: true
    }));
    const port = createAdvancedTaskPersistencePort({
      repositories: repositoriesWithImports({
        purgeExpiredPreviewsForOwner,
        stagePreview
      })
    });

    await expect(
      port.previewImport(ownerId, {
        idempotencyKey: "import-preview-command-0002",
        batchId,
        source: "uredan_csv",
        sourceFingerprint: "sourceFingerprint0000000000000000000000000000000000000000",
        mappingVersion: "v1",
        timezone: "Europe/Zagreb",
        fileSizeBytes: 128,
        rows: [{ sourceRow: 1, title: "Imported task" }]
      })
    ).rejects.toMatchObject({
      name: "ApplicationError",
      code: "CONFLICT"
    });
  });
});
