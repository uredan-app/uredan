import { describe, expect, it } from "vitest";
import { z } from "zod";
import { task } from "../planner-replica-test-support";
import {
  restoreAsNewTaskCopy,
  restoredCopy,
  restoredCopyOmissions,
  restoredCopyTaskId
} from "./restore-retry";

const restoreId = "00000000-0000-4000-8000-0000000000f1";

describe("restoredCopyTaskId (Track B step B4b2)", () => {
  it("derives the same ID from the same restore, every time", async () => {
    const first = await restoredCopyTaskId(restoreId);
    expect(await restoredCopyTaskId(restoreId)).toBe(first);
  });

  it("derives a different ID from each other restore, and never the restore's own", async () => {
    const ids = await Promise.all(
      Array.from({ length: 64 }, (_, index) =>
        restoredCopyTaskId(`00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`)
      )
    );
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(await restoredCopyTaskId(restoreId));
    expect(await restoredCopyTaskId(restoreId)).not.toBe(restoreId);
  });

  it("is a valid version 8 UUID with the RFC 9562 variant", async () => {
    for (const mutationId of [restoreId, "00000000-0000-4000-8000-000000000000", "x"]) {
      const id = await restoredCopyTaskId(mutationId);
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(z.uuid().safeParse(id).success).toBe(true);
    }
  });
});

describe("restoredCopy", () => {
  it("keeps the create fields, its List, labels, and completion", () => {
    const trashed = task({
      title: "Retired plan",
      notes: "Keep the outline",
      plannedMinutes: 45,
      plannedStartMinutes: 540,
      priority: "high",
      plannedDate: "2026-07-27",
      dueDate: "2026-07-30",
      dueTime: "17:00",
      listId: "00000000-0000-4000-8000-0000000000b1",
      labels: [{ id: "00000000-0000-4000-8000-0000000000c1", name: "Focus" }],
      completedAt: "2026-07-27T10:00:00.000Z"
    });
    expect(restoredCopy(trashed)).toEqual({
      create: {
        title: "Retired plan",
        notes: "Keep the outline",
        plannedMinutes: 45,
        plannedStartMinutes: 540,
        priority: "high",
        plannedDate: "2026-07-27",
        backlogWeekStart: null,
        dueDate: "2026-07-30",
        dueTime: "17:00"
      },
      listId: "00000000-0000-4000-8000-0000000000b1",
      labels: [{ id: "00000000-0000-4000-8000-0000000000c1", name: "Focus" }],
      completed: true
    });
  });

  it("keeps a backlog week, with no timeline start", () => {
    const copy = restoredCopy(
      task({ plannedDate: null, backlogWeekStart: "2026-07-27", plannedStartMinutes: 540 })
    );
    expect(copy.create).toMatchObject({
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      plannedStartMinutes: null
    });
    expect(copy.completed).toBe(false);
  });
});

describe("what Restore as new task leaves out", () => {
  const item = {
    id: "00000000-0000-4000-8000-0000000000d1",
    taskId: null,
    title: "Pack",
    completed: false,
    version: 1
  };
  const preview = {
    id: "00000000-0000-4000-8000-0000000000e1",
    filename: "brief.pdf",
    contentType: "application/pdf"
  };
  const reminder = {
    localDate: "2026-07-28",
    localTime: "09:00",
    timezone: "Europe/Zagreb",
    status: "scheduled" as const
  };
  const origin = { kind: "google_calendar" as const, externalHref: null };

  it.each([
    ["nothing", task(), [], "Restore as new task makes a copy of it."],
    [
      "files",
      task({ attachmentPreview: preview }),
      ["files"],
      "Restore as new task makes a copy without its files."
    ],
    [
      "checklist items",
      task({ checklistItems: [item], checklistProgress: { completed: 0, total: 1 } }),
      ["checklist items"],
      "Restore as new task makes a copy without its checklist items."
    ],
    [
      "a reminder and a source link",
      task({ reminder, origin }),
      ["reminder", "source link"],
      "Restore as new task makes a copy without its reminder or source link."
    ],
    [
      "all of them",
      task({
        attachmentPreview: preview,
        checklistProgress: { completed: 1, total: 2 },
        reminder,
        origin
      }),
      ["files", "checklist items", "reminder", "source link"],
      "Restore as new task makes a copy without its files, checklist items, reminder or source link."
    ]
  ])("names %s", (_case, trashed, omissions, copy) => {
    expect(restoredCopyOmissions(trashed)).toEqual(omissions);
    expect(restoreAsNewTaskCopy(trashed)).toBe(copy);
  });
});
