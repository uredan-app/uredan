import { describe, expect, it } from "vitest";

import {
  addCalendarDays,
  calendarDayDistance,
  calendarWeekStart,
  shouldRolloverTask
} from "../src/date";

describe("date-only helpers", () => {
  it("adds days across month and year boundaries without a timezone", () => {
    expect(addCalendarDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addCalendarDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("measures elapsed local calendar days", () => {
    expect(calendarDayDistance("2026-03-28", "2026-03-30")).toBe(2);
  });

  it("resolves the Monday that owns a local date", () => {
    expect(calendarWeekStart("2026-08-03")).toBe("2026-08-03");
    expect(calendarWeekStart("2026-08-09")).toBe("2026-08-03");
  });

  it("rolls only overdue incomplete tasks", () => {
    expect(shouldRolloverTask("2026-07-26", "2026-07-27", null)).toBe(true);
    expect(shouldRolloverTask("2026-07-26", "2026-07-27", new Date("2026-07-26T20:00:00Z"))).toBe(
      false
    );
    expect(shouldRolloverTask(null, "2026-07-27", null)).toBe(false);
    expect(shouldRolloverTask("2026-07-27", "2026-07-27", null)).toBe(false);
  });
});
