import { createDemoTasks, getPlannerDates, getPlannerWeekStart, groupTasks } from "@/lib/planner";
import { describe, expect, it } from "vitest";

import {
  plannerWeekBacklogHasIncompleteTasks,
  plannerWeekBacklogStartsExpanded,
  plannerTodayEntryGroup,
  plannerWeekEntryGroup
} from "./planner-navigation-controller";

describe("planner week entry", () => {
  it("anchors a non-empty week at its standard Backlog boundary", () => {
    const weekStart = "2026-07-27";
    const groups = groupTasks(createDemoTasks(weekStart), getPlannerDates(weekStart, 28));

    expect(plannerWeekBacklogHasIncompleteTasks(groups, weekStart)).toBe(true);
    expect(plannerWeekEntryGroup(groups, weekStart)).toBe("backlog:2026-07-27");
    expect(plannerWeekBacklogStartsExpanded(groups, weekStart, weekStart)).toBe(true);
    expect(plannerWeekBacklogStartsExpanded(groups, "2026-07-31", weekStart)).toBe(false);
  });

  it("anchors an empty week at Monday", () => {
    const weekStart = "2026-08-03";
    const groups = groupTasks(createDemoTasks("2026-07-27"), getPlannerDates("2026-07-27", 28));

    expect(plannerWeekBacklogHasIncompleteTasks(groups, weekStart)).toBe(false);
    expect(plannerWeekEntryGroup(groups, weekStart)).toBe(weekStart);
    expect(plannerWeekBacklogStartsExpanded(groups, weekStart, weekStart)).toBe(false);
  });

  it("anchors Today recovery at Today when the current Backlog is empty", () => {
    const today = "2026-08-05";
    const groups = groupTasks(createDemoTasks("2026-07-27"), getPlannerDates("2026-07-27", 28));

    expect(plannerTodayEntryGroup(groups, today)).toBe(today);
  });

  it("anchors a late-week current visit at Today when the Backlog has no incomplete work", () => {
    const today = "2026-08-02";
    const groups = groupTasks(
      createDemoTasks(today).map((task) =>
        task.id === "demo-week" ? { ...task, completed: true } : task
      ),
      getPlannerDates(getPlannerWeekStart(today), 28)
    );

    expect(plannerWeekEntryGroup(groups, getPlannerWeekStart(today))).toBe("2026-07-27");
    expect(plannerTodayEntryGroup(groups, today)).toBe(today);
  });

  it("keeps a non-empty current Backlog first during Today recovery", () => {
    const today = "2026-07-29";
    const groups = groupTasks(createDemoTasks("2026-07-27"), getPlannerDates("2026-07-27", 28));

    expect(plannerTodayEntryGroup(groups, today)).toBe("backlog:2026-07-27");
  });

  it("treats a completed-only Backlog as empty for entry and expansion", () => {
    const weekStart = "2026-07-27";
    const groups = groupTasks(
      createDemoTasks(weekStart).map((task) =>
        task.id === "demo-week" ? { ...task, completed: true } : task
      ),
      getPlannerDates(weekStart, 28)
    );

    expect(plannerWeekBacklogHasIncompleteTasks(groups, weekStart)).toBe(false);
    expect(plannerWeekEntryGroup(groups, weekStart)).toBe(weekStart);
    expect(plannerTodayEntryGroup(groups, "2026-07-29")).toBe("2026-07-29");
    expect(plannerWeekBacklogStartsExpanded(groups, weekStart, weekStart)).toBe(false);
  });
});
