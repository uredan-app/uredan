import { describe, expect, it } from "vitest";

import { createDueDateOptions, thisWeekendDate } from "./task-date-options";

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
