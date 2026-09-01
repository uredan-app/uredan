import { describe, expect, it } from "vitest";

import {
  DEFAULT_PLANNER_QUICK_LINK_ITEMS,
  inheritPlannerQuickLinkTaskDefaults,
  isPlannerQuickLinkTodayOnly,
  normalizePlannerQuickLinksAccountState,
  normalizePlannerQuickLinksPreference,
  parsePlannerQuickLinkItems,
  plannerQuickLinkMatchesTask,
  serializePlannerQuickLinkItems
} from "./planner-quick-links";

const task = {
  completed: false,
  dueDate: "2026-08-30",
  listId: "list-a",
  plannedDate: "2026-08-31",
  priority: "high" as const
};

const emptyDraft = {
  title: "",
  priority: "none" as const,
  plannedMinutes: null,
  listId: null,
  dueDate: null,
  labelIds: []
};

describe("Planner quick links", () => {
  it("uses defaults for invalid storage and preserves an intentional empty selection", () => {
    expect(parsePlannerQuickLinkItems(null)).toEqual(DEFAULT_PLANNER_QUICK_LINK_ITEMS);
    expect(parsePlannerQuickLinkItems("not-json")).toEqual(DEFAULT_PLANNER_QUICK_LINK_ITEMS);
    expect(parsePlannerQuickLinkItems('{"version":2,"items":[]}')).toEqual([]);
  });

  it("migrates the v1 ID list with safe item option defaults", () => {
    expect(
      parsePlannerQuickLinkItems(
        JSON.stringify({ version: 1, ids: ["smart:today", "source:braindump"] })
      )
    ).toEqual([
      { id: "smart:today", dividerAbove: false, displayEmptyDays: true },
      { id: "source:braindump", dividerAbove: false, displayEmptyDays: true }
    ]);
  });

  it("deduplicates, bounds, and round-trips valid item options", () => {
    const items = Array.from({ length: 40 }, (_, index) => ({
      id: `list:${index}`,
      dividerAbove: index === 0,
      displayEmptyDays: index !== 0
    }));
    const parsed = parsePlannerQuickLinkItems(
      JSON.stringify({
        version: 2,
        items: [
          { id: "smart:today", dividerAbove: true, displayEmptyDays: false },
          { id: "smart:today", dividerAbove: false, displayEmptyDays: true },
          { id: "unknown" },
          ...items
        ]
      })
    );

    expect(parsed[0]).toEqual({
      id: "smart:today",
      dividerAbove: true,
      displayEmptyDays: false
    });
    expect(parsed).toHaveLength(32);
    expect(parsePlannerQuickLinkItems(serializePlannerQuickLinkItems(parsed))).toEqual(parsed);
  });

  it("accepts only complete account snapshots with unique normalized items", () => {
    const preference = {
      version: 1,
      items: [
        { id: "smart:today", dividerAbove: false, displayEmptyDays: false },
        { id: "priority:high", dividerAbove: true, displayEmptyDays: true }
      ],
      visible: true
    };

    expect(normalizePlannerQuickLinksPreference(preference)).toEqual(preference);
    expect(normalizePlannerQuickLinksAccountState({ configured: true, preference })).toEqual({
      configured: true,
      preference
    });
    expect(
      normalizePlannerQuickLinksPreference({
        ...preference,
        items: [preference.items[0], preference.items[0]]
      })
    ).toBeNull();
    expect(normalizePlannerQuickLinksPreference({ ...preference, visible: "on" })).toBeNull();
    expect(normalizePlannerQuickLinksAccountState({ configured: "yes", preference })).toBeNull();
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

  it("uses a strict Today-only date scope only on desktop when empty days are hidden", () => {
    expect(isPlannerQuickLinkTodayOnly("smart:today", false, false)).toBe(true);
    expect(isPlannerQuickLinkTodayOnly("smart:today", true, false)).toBe(false);
    expect(isPlannerQuickLinkTodayOnly("smart:today", false, true)).toBe(false);
    expect(isPlannerQuickLinkTodayOnly("smart:important", false, false)).toBe(false);
    expect(isPlannerQuickLinkTodayOnly(null, false, false)).toBe(false);
  });

  it("inherits writable List and priority filters for an untouched task draft", () => {
    const lists = new Set(["list-a"]);

    expect(inheritPlannerQuickLinkTaskDefaults(emptyDraft, "list:list-a", lists)).toEqual({
      ...emptyDraft,
      listId: "list-a"
    });
    expect(inheritPlannerQuickLinkTaskDefaults(emptyDraft, "priority:medium", lists)).toEqual({
      ...emptyDraft,
      priority: "medium"
    });
    expect(inheritPlannerQuickLinkTaskDefaults(emptyDraft, "smart:important", lists)).toEqual({
      ...emptyDraft,
      priority: "high"
    });
  });

  it("does not invent metadata or overwrite an existing task draft", () => {
    const lists = new Set(["list-a"]);
    expect(inheritPlannerQuickLinkTaskDefaults(emptyDraft, "list:missing", lists)).toBe(emptyDraft);
    expect(inheritPlannerQuickLinkTaskDefaults(emptyDraft, "smart:today", lists)).toBe(emptyDraft);

    const existingDraft = { ...emptyDraft, title: "Keep my draft", listId: "list-b" };
    expect(inheritPlannerQuickLinkTaskDefaults(existingDraft, "list:list-a", lists)).toBe(
      existingDraft
    );
  });
});
