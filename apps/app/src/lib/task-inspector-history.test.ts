import { describe, expect, it } from "vitest";

import {
  taskInspectorHistoryTaskId,
  withTaskInspectorHistory,
  withoutTaskInspectorHistory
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

  it("reads and removes the pre-rebrand marker without writing it back", () => {
    const legacyState = {
      __nuncTaskInspector: { taskId: "task-one" },
      index: 3
    };

    expect(taskInspectorHistoryTaskId(legacyState)).toBe("task-one");
    expect(withTaskInspectorHistory(legacyState, "task-two")).toEqual({
      __uredanTaskInspector: { taskId: "task-two" },
      index: 3
    });
    expect(withoutTaskInspectorHistory(legacyState)).toEqual({ index: 3 });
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
