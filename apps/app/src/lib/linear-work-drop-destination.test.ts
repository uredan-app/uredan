// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  linearPlannerDropDestination as plannerDrop,
  linearTasksDropDestination as tasksDrop
} from "./linear-work-drop-destination";

const id = "00000000-0000-4000-8000-000000000001";
const day = "2026-10-09";
const task = { id, completed: false, plannedDate: day, backlogWeekStart: null };
let root: HTMLElement;

function element(html: string): HTMLElement {
  root.innerHTML = html;
  return root.querySelector<HTMLElement>("[data-hit]")!;
}

beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  // Model visibility for admission tests, not browser viewport geometry.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function (
    this: HTMLElement
  ) {
    const rect = { width: 100, height: 100 } as DOMRect;
    return this.closest('[style="display: none"]')
      ? ([] as unknown as DOMRectList)
      : ([rect] as unknown as DOMRectList);
  });
});
afterEach(() => {
  root.remove();
  vi.restoreAllMocks();
});

describe("rendered Linear Planner drop destinations", () => {
  it("admits an empty rendered day but never its unrendered placeholder", () => {
    const target = element(
      `<div data-work-source-drop-group="${day}"><span data-hit></span></div>`
    );
    expect(plannerDrop({ target, root, groups: { [day]: [] } })?.destination).toEqual({
      kind: "planner_date",
      plannedDate: day
    });
    target.parentElement!.dataset.plannerVirtualState = "placeholder";
    expect(plannerDrop({ target, root, groups: { [day]: [] } })).toBeNull();
  });
  it("uses the actual task identity despite displayed row order", () => {
    const target = element(
      `<div data-work-source-drop-group="${day}"><div data-slot="planner-task-row"><div data-task-id="${id}"><span data-hit></span></div></div></div>`
    );
    const other = { ...task, id: "00000000-0000-4000-8000-000000000002" };
    expect(plannerDrop({ target, root, groups: { [day]: [other, task] } })?.destination).toEqual({
      kind: "planner_date",
      plannedDate: day,
      beforeTaskId: id
    });
  });
  it.each([
    ["foreign identity", []],
    ["another planning group", [{ ...task, plannedDate: "2026-10-10" }]],
    ["completed task", [{ ...task, completed: true }]]
  ])("rejects a %s anchor", (_reason, tasks) => {
    const target = element(
      `<div data-work-source-drop-group="${day}"><div data-slot="planner-task-row"><div data-task-id="${id}"><span data-hit></span></div></div></div>`
    );
    expect(plannerDrop({ target, root, groups: { [day]: tasks } })).toBeNull();
  });
  it.each(["2026-02-30", "not-a-day", "backlog:2026-10-09"])(
    "rejects invalid group %s without fallback",
    (group) => {
      const target = element(
        `<div data-work-source-drop-group="${group}"><span data-hit></span></div>`
      );
      expect(plannerDrop({ target, root, groups: { [group]: [] } })).toBeNull();
    }
  );
  it("admits an exact Monday backlog", () => {
    const group = "backlog:2026-10-05";
    const target = element(
      `<div data-work-source-drop-group="${group}"><span data-hit></span></div>`
    );
    expect(plannerDrop({ target, root, groups: { [group]: [] } })?.destination).toEqual({
      kind: "weekly_backlog",
      backlogWeekStart: "2026-10-05"
    });
  });
  it("rejects unknown wrappers and rows inside the source rail", () => {
    let target = element(`<div data-task-group="${day}"><span data-hit></span></div>`);
    expect(plannerDrop({ target, root, groups: { [day]: [] } })).toBeNull();
    target = element(
      '<div data-work-source-drop-group="braindump"><aside id="planner-linear-available-work"><span data-hit></span></aside></div>'
    );
    expect(plannerDrop({ target, root, groups: { braindump: [] } })).toBeNull();
  });
  it("allows the named Braindump tab without inferring a hidden group", () => {
    const target = element(
      '<aside id="planner-linear-available-work"><button data-work-source-drop-destination="braindump"><span data-hit></span></button></aside>'
    );
    expect(plannerDrop({ target, root, groups: {} })?.destination).toEqual({ kind: "braindump" });
    target.parentElement!.setAttribute("aria-disabled", "true");
    expect(plannerDrop({ target, root, groups: {} })).toBeNull();
  });
  it.each(["hidden", 'aria-hidden="true"', 'style="display: none"'])(
    "rejects %s destinations",
    (attribute) => {
      const target = element(
        `<div ${attribute}><div data-work-source-drop-group="${day}"><span data-hit></span></div></div>`
      );
      expect(plannerDrop({ target, root, groups: { [day]: [] } })).toBeNull();
    }
  );
  it.each(["button", "input", "textarea", "a"])("does not accept a %s control as a drop", (tag) => {
    const target = element(
      `<div data-work-source-drop-group="${day}"><${tag} data-hit></${tag}></div>`
    );
    expect(plannerDrop({ target, root, groups: { [day]: [] } })).toBeNull();
  });
  it("rejects another host's DOM", () => {
    const target = element(
      `<div data-work-source-drop-group="${day}"><span data-hit></span></div>`
    );
    const foreign = document.createElement("div");
    expect(plannerDrop({ target, root: foreign, groups: { [day]: [] } })).toBeNull();
  });
  it("rejects hidden content inside an otherwise rendered destination", () => {
    const target = element(
      `<div data-work-source-drop-group="${day}"><span aria-hidden="true" data-hit></span></div>`
    );
    expect(plannerDrop({ target, root, groups: { [day]: [] } })).toBeNull();
  });
});

describe("rendered Linear Tasks drop destinations", () => {
  it.each(["today", "all_tasks", "important"] as const)(
    "keeps %s view placement and canonical order",
    (kind) => {
      const target = element(
        `<div data-work-source-drop-view><section data-task-library-group="tasks"><div data-task-library-task="${id}" data-hit></div></section></div>`
      );
      const result = tasksDrop({
        target,
        root,
        destination: { kind },
        destinationLabel: "Current view",
        tasks: [task]
      });
      expect(result?.destination).toEqual({ kind });
      expect(result?.label).toBe("Current view");
    }
  );
  it("admits an empty writable List with its exact identity", () => {
    const target = element("<div data-work-source-drop-view><p data-hit>Empty List</p></div>");
    expect(
      tasksDrop({
        target,
        root,
        destination: { kind: "list", listId: id },
        destinationLabel: "Selected List",
        tasks: []
      })?.destination
    ).toEqual({ kind: "list", listId: id });
  });
  it("rejects an ambiguous view without a Braindump fallback", () => {
    const target = element("<div data-work-source-drop-view><p data-hit>Upcoming</p></div>");
    expect(
      tasksDrop({ target, root, destination: null, destinationLabel: "Upcoming", tasks: [] })
    ).toBeNull();
  });
  it.each(["completed", "overdue", "due-today"])("rejects derived %s groups", (group) => {
    const target = element(
      `<div data-work-source-drop-view><section data-task-library-group="${group}"><span data-hit></span></section></div>`
    );
    expect(
      tasksDrop({
        target,
        root,
        destination: { kind: "today" },
        destinationLabel: "Today",
        tasks: []
      })
    ).toBeNull();
  });
  it("rejects stale/completed row identities", () => {
    const target = element(
      `<div data-work-source-drop-view><section data-task-library-group="tasks"><div data-task-library-task="${id}" data-hit></div></section></div>`
    );
    for (const tasks of [[], [{ ...task, completed: true }]])
      expect(
        tasksDrop({
          target,
          root,
          destination: { kind: "all_tasks" },
          destinationLabel: "Tasks",
          tasks
        })
      ).toBeNull();
  });
  it("permits explicit Braindump placement from an ambiguous writable view", () => {
    const target = element(
      '<button data-work-source-drop-destination="braindump" data-hit></button>'
    );
    expect(
      tasksDrop({ target, root, destination: null, destinationLabel: "Upcoming", tasks: [] })
        ?.destination
    ).toEqual({ kind: "braindump" });
  });
});
