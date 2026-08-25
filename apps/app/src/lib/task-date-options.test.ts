import { describe, expect, it } from "vitest";

import {
  createAvailableWorkPlanningOptions,
  createDueDateOptions,
  thisWeekendDate
} from "./task-date-options";

describe("task due-date shortcuts", () => {
  it("uses Sunday at the end of the current Monday-first local week", () => {
    expect(thisWeekendDate("2026-07-29")).toBe("2026-08-02");
    expect(createDueDateOptions("2026-07-29")).toEqual([
      { value: "2026-07-29", label: "Today" },
      { value: "2026-07-30", label: "Tomorrow" },
      { value: "2026-08-02", label: "This weekend" },
      { value: "2026-08-05", label: "In one week" },
      { value: null, label: "No due date" }
    ]);
  });

  it("keeps each date shortcut unique at the weekend boundary", () => {
    expect(createDueDateOptions("2026-08-01")).toEqual([
      { value: "2026-08-01", label: "Today" },
      { value: "2026-08-02", label: "Tomorrow" },
      { value: "2026-08-08", label: "In one week" },
      { value: null, label: "No due date" }
    ]);
    expect(createDueDateOptions("2026-08-02")).toEqual([
      { value: "2026-08-02", label: "Today" },
      { value: "2026-08-03", label: "Tomorrow" },
      { value: "2026-08-09", label: "In one week" },
      { value: null, label: "No due date" }
    ]);
  });
});

describe("Available work planning shortcuts", () => {
  it("offers semantic days, current and next Backlogs, and Braindump", () => {
    expect(createAvailableWorkPlanningOptions("2026-08-25")).toEqual([
      { value: null, label: "Braindump" },
      { value: "2026-08-25", label: "Today" },
      { value: "2026-08-26", label: "Tomorrow" },
      { value: "2026-09-01", label: "In one week" },
      { value: "backlog:2026-08-24", label: "This week’s backlog" },
      { value: "backlog:2026-08-31", label: "Next week’s backlog" }
    ]);
  });
});
