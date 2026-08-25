import { describe, expect, it } from "vitest";

import { taskListIdentityProps } from "./task-list-presentation";

describe("task List presentation", () => {
  it("keeps the uploaded image beside the curated fallback identity", () => {
    expect(
      taskListIdentityProps({
        name: "Gredice",
        icon: "leaf",
        colorToken: "green",
        customIconUrl: "/api/task-system/lists/gredice/custom-icon?v=4"
      })
    ).toEqual({
      listName: "Gredice",
      listIcon: "leaf",
      listColorToken: "green",
      listCustomIconUrl: "/api/task-system/lists/gredice/custom-icon?v=4"
    });
  });

  it("keeps the ordinary fallback values when no uploaded image exists", () => {
    expect(taskListIdentityProps({ name: "Uredan", icon: "calendar-days" })).toEqual({
      listName: "Uredan",
      listIcon: "calendar-days",
      listColorToken: null,
      listCustomIconUrl: null
    });
    expect(taskListIdentityProps(null)).toEqual({
      listName: null,
      listIcon: null,
      listColorToken: null,
      listCustomIconUrl: null
    });
  });
});
