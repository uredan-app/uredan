import { describe, expect, it } from "vitest";

import {
  BRAINDUMP_GROUP,
  createDemoTasks,
  effectivePlannerTaskStatus,
  flattenTaskGroups,
  getPlannerDayLabel,
  getPlannerDates,
  getPlannerWeekDates,
  getPlannerWeekLabel,
  getPlannerWeekStart,
  groupTasks,
  moveTaskToGroup,
  PLANNER_WINDOW_DAYS,
  taskGroup,
  taskProjectionGroups,
  weeklyBacklogGroup
} from "./planner";

describe("planner view helpers", () => {
  it("builds a seven-day date-only range", () => {
    expect(getPlannerDates("2026-07-27")).toEqual([
      "2026-07-27",
      "2026-07-28",
      "2026-07-29",
      "2026-07-30",
      "2026-07-31",
      "2026-08-01",
      "2026-08-02"
    ]);
  });

  it("keeps the continuous planner window bounded to four weeks", () => {
    const dates = getPlannerDates("2026-07-27", PLANNER_WINDOW_DAYS);

    expect(dates).toHaveLength(28);
    expect(dates.at(0)).toBe("2026-07-27");
    expect(dates.at(-1)).toBe("2026-08-23");
  });

  it("anchors planner weeks to Monday through Sunday", () => {
    expect(getPlannerWeekStart("2026-07-30")).toBe("2026-07-27");
    expect(getPlannerWeekDates("2026-07-30")).toEqual([
      "2026-07-27",
      "2026-07-28",
      "2026-07-29",
      "2026-07-30",
      "2026-07-31",
      "2026-08-01",
      "2026-08-02"
    ]);
  });

  it("uses relative week and day labels without losing the weekly structure", () => {
    expect(getPlannerWeekLabel("2026-07-27", "2026-07-29")).toBe("This week");
    expect(getPlannerWeekLabel("2026-07-20", "2026-07-29")).toBe("Last week");
    expect(getPlannerWeekLabel("2026-08-03", "2026-07-29")).toBe("Next week");
    expect(getPlannerWeekLabel("2026-07-13", "2026-07-29")).toBe("2 weeks ago");
    expect(getPlannerWeekLabel("2026-08-10", "2026-07-29")).toBe("In 2 weeks");

    expect(getPlannerDayLabel("2026-07-29", "2026-07-29")).toBe("Today");
    expect(getPlannerDayLabel("2026-07-30", "2026-07-29")).toBe("Tomorrow");
    expect(getPlannerDayLabel("2026-07-31", "2026-07-29")).toBe("Friday");
  });

  it("groups and flattens dated, weekly backlog, and Braindump tasks", () => {
    const tasks = createDemoTasks("2026-07-27");
    const groups = groupTasks(tasks, getPlannerDates("2026-07-27"));
    expect(groups[BRAINDUMP_GROUP]).toHaveLength(2);
    expect(groups[weeklyBacklogGroup("2026-07-27")]).toHaveLength(1);

    const flattened = flattenTaskGroups(groups);
    expect(flattened).toHaveLength(tasks.length);
    expect(flattened.find((task) => task.id === "demo-book")?.plannedDate).toBeNull();
    expect(flattened.find((task) => task.id === "demo-week")).toMatchObject({
      plannedDate: null,
      backlogWeekStart: "2026-07-27"
    });
  });

  it("keeps completion and Status as one lifecycle truth", () => {
    const task = createDemoTasks("2026-07-27")[0]!;
    const doing = task.statusOptions!.find(({ name }) => name === "Doing")!;
    expect(effectivePlannerTaskStatus({ ...task, status: doing })?.name).toBe("Doing");
    expect(effectivePlannerTaskStatus({ ...task, status: doing, completed: true })?.name).toBe(
      "Done"
    );
    expect(
      effectivePlannerTaskStatus({
        ...task,
        status: task.statusOptions!.find(({ name }) => name === "Done"),
        completed: false
      })?.name
    ).toBe("New");
  });

  it("projects every task into exactly one Planner placement", () => {
    const [planned] = createDemoTasks("2026-07-27");
    expect(planned).toBeDefined();
    const unassigned = { ...planned!, listId: null };
    expect(taskProjectionGroups(unassigned)).toEqual(["2026-07-27"]);

    const assigned = { ...planned!, listId: "personal-list" };
    expect(taskProjectionGroups(assigned)).toEqual(["2026-07-27"]);

    const unplannedInAList = {
      ...planned!,
      listId: "personal-list",
      plannedDate: null,
      backlogWeekStart: null
    };
    expect(taskProjectionGroups(unplannedInAList)).toEqual([BRAINDUMP_GROUP]);
  });

  it("moves a task to a day without changing other tasks", () => {
    const tasks = createDemoTasks("2026-07-27");
    const moved = moveTaskToGroup(tasks, "demo-book", "2026-07-28");
    expect(moved.find((task) => task.id === "demo-book")?.plannedDate).toBe("2026-07-28");
    expect(moved.find((task) => task.id === "demo-focus")?.plannedDate).toBe("2026-07-27");
  });

  it("moves a task into one week backlog without turning it into Braindump", () => {
    const tasks = createDemoTasks("2026-07-27");
    const backlogGroup = weeklyBacklogGroup("2026-07-27");
    const moved = moveTaskToGroup(tasks, "demo-book", backlogGroup);
    const movedTask = moved.find((task) => task.id === "demo-book")!;

    expect(movedTask).toMatchObject({
      plannedDate: null,
      backlogWeekStart: "2026-07-27"
    });
    expect(taskGroup(movedTask)).toBe(backlogGroup);
  });
});
