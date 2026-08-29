import { describe, expect, it } from "vitest";

import {
  DEFAULT_PLANNER_QUICK_LINK_IDS,
  parsePlannerQuickLinkIds,
  plannerQuickLinkMatchesTask,
  serializePlannerQuickLinkIds
} from "./planner-quick-links";

const task = {
  completed: false,
  dueDate: "2026-08-30",
  listId: "list-a",
  plannedDate: "2026-08-31",
  priority: "high" as const
};

describe("Planner quick links", () => {
  it("uses defaults for invalid storage and preserves an intentional empty selection", () => {
    expect(parsePlannerQuickLinkIds(null)).toEqual(DEFAULT_PLANNER_QUICK_LINK_IDS);
    expect(parsePlannerQuickLinkIds("not-json")).toEqual(DEFAULT_PLANNER_QUICK_LINK_IDS);
    expect(parsePlannerQuickLinkIds('{"version":1,"ids":[]}')).toEqual([]);
  });

  it("deduplicates and bounds valid configured IDs", () => {
    const ids = Array.from({ length: 40 }, (_, index) => `list:${index}`);
    const parsed = parsePlannerQuickLinkIds(
      JSON.stringify({ version: 1, ids: ["smart:today", "smart:today", "unknown", ...ids] })
    );

    expect(parsed[0]).toBe("smart:today");
    expect(parsed).toHaveLength(32);
    expect(parsePlannerQuickLinkIds(serializePlannerQuickLinkIds(parsed))).toEqual(parsed);
  });

  it("matches smart views, priorities, and exact Lists without changing task data", () => {
    expect(plannerQuickLinkMatchesTask(task, "smart:all", "2026-08-30")).toBe(true);
    expect(plannerQuickLinkMatchesTask(task, "smart:today", "2026-08-30")).toBe(true);
    expect(plannerQuickLinkMatchesTask(task, "smart:upcoming", "2026-08-30")).toBe(true);
    expect(plannerQuickLinkMatchesTask(task, "smart:important", "2026-08-30")).toBe(true);
    expect(plannerQuickLinkMatchesTask(task, "smart:overdue", "2026-08-30")).toBe(false);
    expect(plannerQuickLinkMatchesTask(task, "priority:high", "2026-08-30")).toBe(true);
    expect(plannerQuickLinkMatchesTask(task, "priority:medium", "2026-08-30")).toBe(false);
    expect(plannerQuickLinkMatchesTask(task, "list:list-a", "2026-08-30")).toBe(true);
    expect(plannerQuickLinkMatchesTask(task, "list:list-b", "2026-08-30")).toBe(false);
  });

  it("keeps completed work exclusive to the completed smart view", () => {
    const completed = { ...task, completed: true };
    expect(plannerQuickLinkMatchesTask(completed, "smart:completed", "2026-08-30")).toBe(true);
    expect(plannerQuickLinkMatchesTask(completed, "smart:important", "2026-08-30")).toBe(false);
    expect(plannerQuickLinkMatchesTask(completed, "priority:high", "2026-08-30")).toBe(true);
  });
});
