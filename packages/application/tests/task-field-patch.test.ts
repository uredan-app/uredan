import { describe, expect, it } from "vitest";

import { compareTaskDuePatch, compareTaskFieldPatch } from "../src/index";

const task = {
  title: "Draft final",
  notes: null,
  plannedMinutes: 45,
  plannedStartMinutes: 540,
  priority: "high"
};

describe("task field patch comparison (ADR 0055)", () => {
  it("applies a patch whose every base is the current value", () => {
    expect(
      compareTaskFieldPatch(task, {
        values: { title: "Renamed", priority: "low" },
        expected: { title: "Draft final", priority: "high" }
      })
    ).toEqual({ conflictingFields: [], alreadyApplied: false });
  });

  it("needs no write when the task already has every wanted value, whatever the base", () => {
    expect(
      compareTaskFieldPatch(task, {
        values: { title: "Draft final", notes: null },
        expected: { title: "Something else", notes: "Old" }
      })
    ).toEqual({ conflictingFields: [], alreadyApplied: true });
  });

  it("refuses the fields that are neither their base nor the wanted value, in field order", () => {
    expect(
      compareTaskFieldPatch(task, {
        values: { priority: "none", title: "Never written", plannedMinutes: 30 },
        expected: { priority: "low", title: "Draft final", plannedMinutes: 15 }
      })
    ).toEqual({ conflictingFields: ["plannedMinutes", "priority"], alreadyApplied: false });
  });

  it("compares only the fields a patch changes, by strict equality", () => {
    // `notes` is null now: an expected undefined is a different value, so it conflicts.
    expect(compareTaskFieldPatch(task, { values: { notes: "Mine" }, expected: {} })).toEqual({
      conflictingFields: ["notes"],
      alreadyApplied: false
    });
    expect(
      compareTaskFieldPatch(task, {
        values: { plannedStartMinutes: 600 },
        expected: { plannedStartMinutes: 540 }
      })
    ).toEqual({ conflictingFields: [], alreadyApplied: false });
  });

  it("sets, keeps, and refuses a due date and time as one pair", () => {
    const due = { dueDate: "2026-12-02", dueTime: "10:00" };

    expect(
      compareTaskDuePatch(due, {
        values: { dueDate: null, dueTime: null },
        expected: { dueDate: "2026-12-02", dueTime: "10:00" }
      })
    ).toEqual({ conflictingFields: [], alreadyApplied: false });
    expect(
      compareTaskDuePatch(due, {
        values: { dueDate: "2026-12-02", dueTime: "10:00" },
        expected: { dueDate: "2026-11-01", dueTime: null }
      })
    ).toEqual({ conflictingFields: [], alreadyApplied: true });
    // A matching date with another time changed elsewhere, so both fields conflict.
    expect(
      compareTaskDuePatch(due, {
        values: { dueDate: "2026-12-06", dueTime: null },
        expected: { dueDate: "2026-12-02", dueTime: "11:00" }
      })
    ).toEqual({ conflictingFields: ["dueDate", "dueTime"], alreadyApplied: false });
  });

  it("compares a title like every other field", () => {
    expect(
      compareTaskFieldPatch(task, { values: { title: "Mine" }, expected: { title: "Theirs" } })
    ).toEqual({ conflictingFields: ["title"], alreadyApplied: false });
    expect(
      compareTaskFieldPatch(task, { values: { title: "Mine" }, expected: { title: "Draft final" } })
    ).toEqual({ conflictingFields: [], alreadyApplied: false });
  });

  it("compares the due time on the same date, not only the date", () => {
    const due = { dueDate: "2026-12-10", dueTime: "10:00" };

    expect(
      compareTaskDuePatch(due, {
        values: { dueDate: "2026-12-10", dueTime: "11:00" },
        expected: { dueDate: "2026-12-10", dueTime: "10:00" }
      })
    ).toEqual({ conflictingFields: [], alreadyApplied: false });
    expect(
      compareTaskDuePatch(due, {
        values: { dueDate: "2026-12-10", dueTime: "10:00" },
        expected: { dueDate: "2026-12-10", dueTime: "08:00" }
      })
    ).toEqual({ conflictingFields: [], alreadyApplied: true });
    expect(
      compareTaskDuePatch(due, {
        values: { dueDate: "2026-12-10", dueTime: "11:00" },
        expected: { dueDate: "2026-12-10", dueTime: "09:00" }
      })
    ).toEqual({ conflictingFields: ["dueDate", "dueTime"], alreadyApplied: false });
  });

  it("leaves a due patch to the write when the task's due date cannot be read", () => {
    expect(
      compareTaskDuePatch(null, {
        values: { dueDate: "2026-12-02", dueTime: null },
        expected: { dueDate: "2026-11-01", dueTime: null }
      })
    ).toEqual({ conflictingFields: [], alreadyApplied: false });
  });
});
