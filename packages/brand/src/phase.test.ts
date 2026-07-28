import { describe, expect, it } from "vitest";

import {
  getLocalHour,
  getLogoPhase,
  getLogoPhaseForHour,
  millisecondsUntilNextLogoPhase
} from "./phase";

describe("getLogoPhaseForHour", () => {
  it.each([
    [0, "night"],
    [4, "night"],
    [5, "dawn"],
    [8, "dawn"],
    [9, "day"],
    [16, "day"],
    [17, "sunset"],
    [20, "sunset"],
    [21, "night"],
    [23, "night"]
  ] as const)("maps local hour %i to %s", (hour, phase) => {
    expect(getLogoPhaseForHour(hour)).toBe(phase);
  });

  it.each([-1, 24, 2.5, Number.NaN])("rejects invalid hour %s", (hour) => {
    expect(() => getLogoPhaseForHour(hour)).toThrow(RangeError);
  });
});

describe("getLogoPhase", () => {
  it("uses the supplied IANA timezone rather than the process timezone", () => {
    const instant = new Date("2026-07-27T03:00:00.000Z");

    expect(getLogoPhase(instant, "UTC")).toBe("night");
    expect(getLogoPhase(instant, "Europe/Zagreb")).toBe("dawn");
    expect(getLogoPhase(instant, "Asia/Tokyo")).toBe("day");
  });

  it("keeps the boundary correct across Zagreb daylight saving time", () => {
    expect(getLogoPhase(new Date("2026-03-29T02:59:59.000Z"), "Europe/Zagreb")).toBe("night");
    expect(getLogoPhase(new Date("2026-03-29T03:00:00.000Z"), "Europe/Zagreb")).toBe("dawn");
    expect(getLogoPhase(new Date("2026-03-29T07:00:00.000Z"), "Europe/Zagreb")).toBe("day");
  });

  it("rejects an invalid timezone", () => {
    expect(() => getLocalHour(new Date("2026-07-27T00:00:00.000Z"), "Mars/Olympus")).toThrow(
      "invalid IANA timezone"
    );
  });
});

describe("millisecondsUntilNextLogoPhase", () => {
  it("finds the exact next boundary from an arbitrary millisecond", () => {
    expect(millisecondsUntilNextLogoPhase(new Date("2026-07-28T04:59:59.250Z"), "UTC")).toBe(750);
    expect(millisecondsUntilNextLogoPhase(new Date("2026-07-28T05:00:00.000Z"), "UTC")).toBe(
      4 * 60 * 60 * 1000
    );
  });

  it("uses real elapsed time across Zagreb daylight-saving transitions", () => {
    expect(
      millisecondsUntilNextLogoPhase(new Date("2026-03-29T00:30:00.000Z"), "Europe/Zagreb")
    ).toBe(2.5 * 60 * 60 * 1000);
    expect(
      millisecondsUntilNextLogoPhase(new Date("2026-10-25T00:30:00.000Z"), "Europe/Zagreb")
    ).toBe(3.5 * 60 * 60 * 1000);
  });

  it("rejects invalid inputs", () => {
    expect(() => millisecondsUntilNextLogoPhase(new Date("invalid"), "Europe/Zagreb")).toThrow(
      "date must be valid"
    );
    expect(() =>
      millisecondsUntilNextLogoPhase(new Date("2026-07-28T00:00:00.000Z"), "Mars/Olympus")
    ).toThrow("invalid IANA timezone");
  });
});
