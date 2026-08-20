import { describe, expect, it } from "vitest";

import { instantForLocalDateMinutes } from "../src";

describe("saved-local Timeline instants", () => {
  it("resolves an ordinary completion end and local midnight", () => {
    expect(instantForLocalDateMinutes("2026-07-29", 11 * 60, "Europe/Zagreb").toISOString()).toBe(
      "2026-07-29T09:00:00.000Z"
    );
    expect(instantForLocalDateMinutes("2026-07-29", 1440, "Europe/Zagreb").toISOString()).toBe(
      "2026-07-29T22:00:00.000Z"
    );
  });

  it("uses the first valid minute after a daylight-saving gap", () => {
    expect(
      instantForLocalDateMinutes("2026-03-29", 2 * 60 + 30, "Europe/Zagreb").toISOString()
    ).toBe("2026-03-29T01:00:00.000Z");
  });

  it("uses the earlier instant for a repeated wall clock", () => {
    expect(
      instantForLocalDateMinutes("2026-10-25", 2 * 60 + 30, "Europe/Zagreb").toISOString()
    ).toBe("2026-10-25T00:30:00.000Z");
  });
});
