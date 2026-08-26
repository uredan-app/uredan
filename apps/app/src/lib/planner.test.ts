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
  orderScheduledTasksChronologically,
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

  it("orders scheduled tasks chronologically without moving flexible task slots", () => {
    const base = createDemoTasks("2026-07-27")[0]!;
    const ordered = orderScheduledTasksChronologically([
      { ...base, id: "scheduled-13", plannedStartMinutes: 780 },
      { ...base, id: "scheduled-11", plannedStartMinutes: 660 },
      { ...base, id: "flexible-one", plannedStartMinutes: null },
      { ...base, id: "scheduled-22", plannedStartMinutes: 1320 },
      { ...base, id: "flexible-two", plannedStartMinutes: null }
    ]);

    expect(ordered.map(({ id }) => id)).toEqual([
      "scheduled-11",
      "scheduled-13",
      "flexible-one",
      "scheduled-22",
      "flexible-two"
    ]);
  });

  it("keeps equal scheduled times stable without rewriting completed order", () => {
    const base = createDemoTasks("2026-07-27")[0]!;
    const ordered = orderScheduledTasksChronologically([
      { ...base, id: "active-first", plannedStartMinutes: 660 },
      { ...base, id: "completed-late", plannedStartMinutes: 780, completed: true },
      { ...base, id: "active-second", plannedStartMinutes: 660 },
      { ...base, id: "completed-early", plannedStartMinutes: 600, completed: true }
    ]);

    expect(ordered.map(({ id }) => id)).toEqual([
      "active-first",
      "completed-late",
      "active-second",
      "completed-early"
    ]);
  });

  it("keeps a manual completed rail order instead of snapping to start time", () => {
    const base = createDemoTasks("2026-07-27")[0]!;
    const ordered = orderScheduledTasksChronologically([
      { ...base, id: "completed-late", plannedStartMinutes: 780, completed: true, sortKey: 1024 },
      { ...base, id: "completed-early", plannedStartMinutes: 600, completed: true, sortKey: 2048 },
      { ...base, id: "active-scheduled", plannedStartMinutes: 660, sortKey: 3072 }
    ]);

    expect(ordered.map(({ id }) => id)).toEqual([
      "completed-late",
      "completed-early",
      "active-scheduled"
    ]);
  });

  it("applies scheduled-time order when grouping a planned day", () => {
    const base = createDemoTasks("2026-07-27")[0]!;
    const groups = groupTasks(
      [
        { ...base, id: "scheduled-13", sortKey: 1024, plannedStartMinutes: 780 },
        { ...base, id: "scheduled-11", sortKey: 2048, plannedStartMinutes: 660 }
      ],
      ["2026-07-27"]
    );

    expect(groups["2026-07-27"]?.map(({ id }) => id)).toEqual(["scheduled-11", "scheduled-13"]);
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

  it("projects ordinary tasks once and linked children only after planning", () => {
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

    const unplannedChecklistTask = {
      ...unplannedInAList,
      parentTaskId: "parent-task"
    };
    expect(taskProjectionGroups(unplannedChecklistTask)).toEqual([]);
    expect(taskProjectionGroups({ ...unplannedChecklistTask, plannedDate: "2026-07-28" })).toEqual([
      "2026-07-28"
    ]);
  });

  it("shows a grouped parent without duplicating its newly unplaced children", () => {
    const [base] = createDemoTasks("2026-07-27");
    expect(base).toBeDefined();
    const parent = { ...base!, id: "group-parent", title: "Prepare launch" };
    const children = ["draft", "review"].map((id) => ({
      ...base!,
      id,
      parentTaskId: parent.id,
      plannedDate: null,
      backlogWeekStart: null,
      plannedStartMinutes: null
    }));

    const groups = groupTasks([parent, ...children], ["2026-07-27"]);

    expect(groups["2026-07-27"]?.map(({ id }) => id)).toEqual([parent.id]);
    expect(groups[BRAINDUMP_GROUP]).toEqual([]);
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
