import { describe, expect, it } from "vitest";

import type { PlannerTask } from "@/lib/planner";

import {
  placeTaskBlockInGroup,
  placeTaskInGroup,
  taskContextLabelGroups,
  visiblePlannerTaskPlacement
} from "./planner-client";

function task(id: string, title: string, plannedDate: string | null): PlannerTask {
  return {
    id,
    title,
    priority: "none",
    completed: false,
    rolloverCount: 0,
    sortKey: 1024,
    plannedDate,
    backlogWeekStart: null,
    version: 1
  };
}

describe("Planner selected-task placement", () => {
  it("moves selected tasks as one stable block across groups", () => {
    const first = task("11111111-1111-4111-8111-111111111111", "First", null);
    const second = task("22222222-2222-4222-8222-222222222222", "Second", "2026-08-10");
    const third = task("33333333-3333-4333-8333-333333333333", "Third", "2026-08-10");
    const retained = task("44444444-4444-4444-8444-444444444444", "Retained", "2026-08-11");

    const moved = placeTaskBlockInGroup(
      {
        braindump: [first],
        "2026-08-10": [second, third],
        "2026-08-11": [retained]
      },
      [first.id, third.id],
      "2026-08-11",
      0
    );

    expect(moved.braindump).toEqual([]);
    expect(moved["2026-08-10"]?.map(({ id }) => id)).toEqual([second.id]);
    expect(moved["2026-08-11"]?.map(({ id }) => id)).toEqual([first.id, third.id, retained.id]);
    expect(moved["2026-08-11"]?.slice(0, 2)).toEqual([
      expect.objectContaining({ id: first.id, plannedDate: "2026-08-11" }),
      expect.objectContaining({ id: third.id, plannedDate: "2026-08-11" })
    ]);
  });

  it("does not mutate groups when one selected task is not loaded", () => {
    const first = task("11111111-1111-4111-8111-111111111111", "First", null);
    const groups = { braindump: [first] };

    expect(
      placeTaskBlockInGroup(
        groups,
        [first.id, "22222222-2222-4222-8222-222222222222"],
        "2026-08-11"
      )
    ).toBe(groups);
  });

  it("does not let a drag invert scheduled-time order", () => {
    const later = {
      ...task("11111111-1111-4111-8111-111111111111", "13:00", "2026-08-11"),
      plannedStartMinutes: 780
    };
    const flexible = task("22222222-2222-4222-8222-222222222222", "Flexible", "2026-08-11");
    const earlier = {
      ...task("33333333-3333-4333-8333-333333333333", "11:00", "2026-08-11"),
      plannedStartMinutes: 660
    };

    const moved = placeTaskBlockInGroup(
      { "2026-08-11": [later, flexible, earlier] },
      [earlier.id],
      "2026-08-11",
      3
    );

    expect(moved["2026-08-11"]?.map(({ id }) => id)).toEqual([earlier.id, flexible.id, later.id]);
  });
});

describe("Planner filtered card placement", () => {
  it("maps visible cards onto canonical indices and the unfiltered terminal slot", () => {
    const visible = ["focus", "later"].map((id) => ({ id }));
    const canonical = [{ id: "focus" }, { id: "hidden" }, { id: "later" }];

    expect(visiblePlannerTaskPlacement(canonical, visible[0]!.id, 0, visible.length)).toEqual({
      index: 0
    });
    expect(visiblePlannerTaskPlacement(canonical, visible[1]!.id, 1, visible.length)).toEqual({
      index: 2,
      terminalIndex: 3
    });
  });

  it("inserts a filtered card before another visible card without moving hidden neighbors", () => {
    const focus = task("focus", "Focus", "2026-07-27");
    const hidden = task("hidden", "Hidden", "2026-07-27");
    const later = task("later", "Later", "2026-07-27");

    const moved = placeTaskInGroup(
      { "2026-07-27": [focus, hidden, later] },
      later,
      "2026-07-27",
      0
    );

    expect(moved["2026-07-27"]?.map(({ id }) => id)).toEqual([later.id, focus.id, hidden.id]);
  });

  it("appends a filtered card after the last visible card while keeping hidden tasks ahead", () => {
    const focus = task("focus", "Focus", "2026-07-27");
    const hidden = task("hidden", "Hidden", "2026-07-27");
    const later = task("later", "Later", "2026-07-27");

    const moved = placeTaskInGroup(
      { "2026-07-27": [focus, hidden, later] },
      focus,
      "2026-07-27",
      3
    );

    expect(moved["2026-07-27"]?.map(({ id }) => id)).toEqual([hidden.id, later.id, focus.id]);
  });

  it("appends a filtered card onto a day whose visible list is empty", () => {
    const hidden = task("hidden", "Hidden", "2026-07-28");
    const focus = task("focus", "Focus", "2026-07-27");

    const moved = placeTaskInGroup(
      { "2026-07-27": [focus], "2026-07-28": [hidden] },
      focus,
      "2026-07-28",
      1
    );

    expect(moved["2026-07-27"]).toEqual([]);
    expect(moved["2026-07-28"]?.map(({ id }) => id)).toEqual([hidden.id, focus.id]);
    expect(moved["2026-07-28"]?.[1]).toEqual(
      expect.objectContaining({ id: focus.id, plannedDate: "2026-07-28" })
    );
  });
});

describe("Planner task context labels", () => {
  const labels = [
    {
      id: "global",
      name: "Global",
      version: 1,
      archived: false,
      colorToken: "stone" as const
    },
    {
      id: "planning",
      name: "Planning",
      version: 1,
      archived: false,
      colorToken: "blue" as const,
      listId: "list-planning"
    },
    {
      id: "personal",
      name: "Personal",
      version: 1,
      archived: false,
      colorToken: "green" as const,
      listId: "list-personal"
    },
    {
      id: "archived",
      name: "Archived",
      version: 1,
      archived: true,
      colorToken: "stone" as const
    }
  ];

  it("shows only active global labels when the task has no List", () => {
    expect(taskContextLabelGroups(labels, null)).toEqual({
      globalLabels: [labels[0]],
      listLabels: []
    });
  });

  it("groups global labels with labels from the task's List only", () => {
    expect(taskContextLabelGroups(labels, "list-planning")).toEqual({
      globalLabels: [labels[0]],
      listLabels: [labels[1]]
    });
  });
});
