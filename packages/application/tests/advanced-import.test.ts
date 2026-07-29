import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  buildImportPreview,
  createImportBatchState,
  prepareImportCommit,
  prepareImportRollback,
  recordImportCommitSuccess,
  recordImportRollbackSuccess,
  TASK_IMPORT_MAX_PREVIEW_BYTES
} from "../src/tasks/advanced/imports";

const digest = {
  digest(value: string) {
    return createHash("sha256").update(value).digest("base64url");
  }
};

const batchId = "11111111-1111-4111-8111-111111111111";
const existingListId = "22222222-2222-4222-8222-222222222222";
const existingLabelId = "33333333-3333-4333-8333-333333333333";
const importedTaskId = "44444444-4444-4444-8444-444444444444";
const createdListId = "55555555-5555-4555-8555-555555555555";
const createdLabelId = "66666666-6666-4666-8666-666666666666";
const sourceFingerprint = "sourceFingerprint0000000000000000000000000000000000000000";

function previewRows(rows: readonly unknown[]) {
  return buildImportPreview(
    {
      batchId,
      source: "todoist_csv",
      sourceFingerprint,
      mappingVersion: "v1",
      timezone: "Europe/Zagreb",
      fileSizeBytes: 2048,
      rows,
      existingLists: [{ id: existingListId, name: "Work" }],
      existingLabels: [{ id: existingLabelId, name: "Errands" }]
    },
    digest
  );
}

describe("advanced import domain", () => {
  it("rejects a mapped preview that would exceed the bounded response before staging", () => {
    const repeatedWarning = {
      code: "source_warning",
      message: "x".repeat(500)
    };
    const rows = Array.from({ length: 4_000 }, (_, index) => ({
      sourceRow: index + 1,
      title: `Imported task ${index + 1}`,
      warnings: [repeatedWarning]
    }));

    expect(new TextEncoder().encode(JSON.stringify(rows)).byteLength).toBeLessThan(
      TASK_IMPORT_MAX_PREVIEW_BYTES
    );
    expect(() => previewRows(rows)).toThrowError(
      "The mapped import preview exceeds the secure 4 MiB response limit."
    );
  });

  it("builds a complete staged preview with row errors and stable mappings", () => {
    const preview = previewRows([
      {
        sourceRow: 1,
        sourceId: "todoist:1",
        title: "Prepare proposal",
        listName: "Work",
        labelNames: ["Errands", "Deep work"],
        checklistTitles: ["Outline", "Review"],
        completed: true,
        dueDate: "2026-08-01"
      },
      {
        sourceRow: 2,
        sourceId: "todoist:2",
        title: "   ",
        unsupportedSecretField: "must not pass"
      }
    ]);

    expect(preview).toMatchObject({
      totals: {
        tasks: 1,
        invalidRows: 1,
        completedTasks: 1,
        checklistItems: 2,
        newLists: 0,
        matchedLists: 1,
        newLabels: 1,
        matchedLabels: 1
      },
      hasBlockingErrors: true,
      rows: [
        {
          status: "valid",
          list: { kind: "matched", id: existingListId },
          labels: [
            { kind: "matched", id: existingLabelId },
            { kind: "new", name: "Deep work" }
          ]
        },
        {
          status: "invalid",
          sourceRow: 2
        }
      ]
    });
    expect(preview.previewFingerprint).toHaveLength(43);
    expect(
      prepareImportCommit(
        createImportBatchState(preview),
        {
          expectedPreviewVersion: 1,
          idempotencyKey: "import-commit-key-0001"
        },
        digest
      )
    ).toMatchObject({ ok: false, error: { code: "INVALID_STATE" } });
  });

  it("blocks a completed recurring row before commit can create an invalid active occurrence", () => {
    const preview = previewRows([
      {
        sourceRow: 1,
        sourceId: "todoist:completed-recurring",
        title: "Submit weekly report",
        placement: { kind: "planned_day", date: "2026-08-01" },
        completed: true,
        recurrence: {
          kind: "weekly",
          interval: 1,
          weekdays: [5],
          endsOn: null
        }
      }
    ]);

    expect(preview).toMatchObject({
      totals: {
        tasks: 0,
        invalidRows: 1,
        completedTasks: 0
      },
      hasBlockingErrors: true,
      rows: [
        {
          status: "invalid",
          sourceRow: 1,
          issues: [
            {
              path: "recurrence",
              message:
                "A completed imported task cannot also start an active recurrence. Import it as incomplete or remove the recurrence rule."
            }
          ]
        }
      ]
    });
  });

  it("prepares one atomic commit, replays its key, and previews edited rollback exceptions", () => {
    const preview = previewRows([
      {
        sourceRow: 1,
        sourceId: "todoist:1",
        title: "Prepare proposal",
        listName: "New list",
        labelNames: ["New label"]
      }
    ]);
    const batch = createImportBatchState(preview);
    const prepared = prepareImportCommit(
      batch,
      {
        expectedPreviewVersion: 1,
        idempotencyKey: "import-commit-key-0002"
      },
      digest
    );
    expect(prepared).toMatchObject({
      ok: true,
      value: {
        replayed: false,
        plan: {
          taskCount: 1,
          visibility: "publish_atomically"
        },
        batch: {
          status: "committing"
        }
      }
    });
    if (!prepared.ok) throw new Error("Expected import commit preparation success.");

    expect(
      prepareImportCommit(
        prepared.value.batch,
        {
          expectedPreviewVersion: 1,
          idempotencyKey: "import-commit-key-0002"
        },
        digest
      )
    ).toMatchObject({ ok: true, value: { replayed: true } });
    expect(
      prepareImportCommit(
        prepared.value.batch,
        {
          expectedPreviewVersion: 1,
          idempotencyKey: "import-commit-key-other"
        },
        digest
      )
    ).toMatchObject({ ok: false, error: { code: "REPLAY_CONFLICT" } });

    const committed = recordImportCommitSuccess(prepared.value.batch, {
      idempotencyKey: "import-commit-key-0002",
      committed: {
        tasks: [{ taskId: importedTaskId, initialVersion: 1 }],
        createdListIds: [createdListId],
        createdLabelIds: [createdLabelId]
      }
    });
    if (!committed.ok) throw new Error("Expected import commit recording success.");

    expect(
      prepareImportRollback(
        committed.value.batch,
        {
          idempotencyKey: "import-rollback-key-001",
          confirmEditedTasks: false,
          currentTaskVersions: [{ taskId: importedTaskId, initialVersion: 2 }]
        },
        digest
      )
    ).toMatchObject({
      ok: true,
      value: {
        kind: "needs_confirmation",
        editedTaskIds: [importedTaskId]
      }
    });

    const rollback = prepareImportRollback(
      committed.value.batch,
      {
        idempotencyKey: "import-rollback-key-001",
        confirmEditedTasks: true,
        currentTaskVersions: [{ taskId: importedTaskId, initialVersion: 2 }]
      },
      digest
    );
    expect(rollback).toMatchObject({
      ok: true,
      value: {
        kind: "prepared",
        plan: {
          taskIdsToTrash: [importedTaskId],
          editedTaskIds: [importedTaskId],
          createdListIdsToArchiveIfUnused: [createdListId],
          createdLabelIdsToArchiveIfUnused: [createdLabelId]
        }
      }
    });
    if (!rollback.ok || rollback.value.kind !== "prepared") {
      throw new Error("Expected rollback preparation success.");
    }
    expect(
      recordImportRollbackSuccess(rollback.value.batch, "import-rollback-key-001")
    ).toMatchObject({
      ok: true,
      value: {
        replayed: false,
        batch: { status: "rolled_back" }
      }
    });
  });
});
