import { describe, expect, it } from "vitest";

import {
  taskInspectorHistoryTaskId,
  taskInspectorUrlHasTask,
  taskInspectorUrlTaskId,
  withTaskInspectorHistory,
  withoutTaskInspectorHistory,
  withTaskInspectorUrl
} from "./task-inspector-history";

describe("task inspector history state", () => {
  it("adds and reads a namespaced task marker without replaying private router state", () => {
    const state = withTaskInspectorHistory(
      {
        __NA: true,
        __PRIVATE_NEXTJS_INTERNALS_TREE: { tree: [] },
        index: 3
      },
      "task-one"
    );

    expect(state).toEqual({
      __uredanTaskInspector: { taskId: "task-one" },
      index: 3
    });
    expect(taskInspectorHistoryTaskId(state)).toBe("task-one");
  });

  it("replaces the inspected task without stacking marker data", () => {
    const first = withTaskInspectorHistory(null, "task-one");
    const second = withTaskInspectorHistory(first, "task-two");

    expect(taskInspectorHistoryTaskId(second)).toBe("task-two");
    expect(Object.keys(second)).toEqual(["__uredanTaskInspector"]);
  });

  it("removes only the inspector marker and ignores malformed state", () => {
    const state = {
      __NA: true,
      __uredanTaskInspector: { taskId: "task-one" }
    };

    expect(withoutTaskInspectorHistory(state)).toEqual({ __NA: true });
    expect(taskInspectorHistoryTaskId({ __uredanTaskInspector: { taskId: "" } })).toBeNull();
    expect(taskInspectorHistoryTaskId("invalid")).toBeNull();
  });
});

describe("task inspector URL state", () => {
  it("adds, reads, replaces, and removes the selected task while preserving route context", () => {
    const plannerUrl = "https://app.uredan.com/planner?start=2026-08-15&view=planner#today";
    const first = withTaskInspectorUrl(plannerUrl, "task-one");
    const second = withTaskInspectorUrl(first, "task-two");

    expect(first).toBe(
      "https://app.uredan.com/planner?start=2026-08-15&view=planner&task=task-one#today"
    );
    expect(taskInspectorUrlTaskId(first)).toBe("task-one");
    expect(taskInspectorUrlHasTask(first)).toBe(true);
    expect(taskInspectorUrlTaskId(second)).toBe("task-two");
    const cleared = withTaskInspectorUrl(second, null);
    expect(cleared).toBe(plannerUrl);
    expect(taskInspectorUrlHasTask(cleared)).toBe(false);
  });

  it("rejects ambiguous or malformed task parameters", () => {
    expect(taskInspectorUrlTaskId("https://app.uredan.com/tasks/all")).toBeNull();
    expect(taskInspectorUrlTaskId("https://app.uredan.com/tasks/all?task=")).toBeNull();
    expect(taskInspectorUrlHasTask("https://app.uredan.com/tasks/all?task=")).toBe(true);
    expect(taskInspectorUrlTaskId("https://app.uredan.com/tasks/all?task=task%20one")).toBeNull();
    expect(
      taskInspectorUrlTaskId("https://app.uredan.com/tasks/all?task=task-one&task=task-two")
    ).toBeNull();
  });
});
