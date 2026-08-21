import { describe, expect, it } from "vitest";

import {
  dateInTimeZone,
  instantForLocalDateMinutes,
  millisecondsUntilNextDateInTimeZone
} from "./zoned-date";

describe("zoned calendar dates", () => {
  it("returns date-only values on either side of UTC", () => {
    const instant = new Date("2026-07-27T12:30:00.000Z");

    expect(dateInTimeZone(instant, "Pacific/Kiritimati")).toBe("2026-07-28");
    expect(dateInTimeZone(instant, "America/Los_Angeles")).toBe("2026-07-27");
  });

  it.each([
    ["a normal UTC day", "2026-07-27T23:00:00.000Z", "UTC", 60 * 60 * 1000],
    [
      "the 23-hour spring DST day",
      "2026-03-28T23:00:00.000Z",
      "Europe/Zagreb",
      23 * 60 * 60 * 1000
    ],
    ["the 25-hour autumn DST day", "2026-10-24T22:00:00.000Z", "Europe/Zagreb", 25 * 60 * 60 * 1000]
  ])("finds the next local midnight across %s", (_label, instant, timeZone, expected) => {
    expect(millisecondsUntilNextDateInTimeZone(new Date(instant), timeZone)).toBeCloseTo(
      expected,
      -3
    );
  });
});

describe("zoned wall-clock instants", () => {
  it("uses the first valid minute after a DST gap and the earlier repeated minute", () => {
    expect(instantForLocalDateMinutes("2026-03-29", 150, "Europe/Zagreb").toISOString()).toBe(
      "2026-03-29T01:00:00.000Z"
    );
    expect(instantForLocalDateMinutes("2026-10-25", 150, "Europe/Zagreb").toISOString()).toBe(
      "2026-10-25T00:30:00.000Z"
    );
  });
});
