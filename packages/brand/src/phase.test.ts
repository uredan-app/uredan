import { describe, expect, it } from "vitest";

import { getLocalHour, getLogoPhase, getLogoPhaseForHour } from "./phase";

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
