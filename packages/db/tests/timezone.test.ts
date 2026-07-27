import { describe, expect, it } from "vitest";

import { ianaTimezoneSchema, isIanaTimezone } from "../src/timezone";

describe("IANA timezone validation", () => {
  it.each(["UTC", "Europe/Zagreb", "America/Argentina/Buenos_Aires", "Pacific/Chatham"])(
    "accepts %s",
    (timezone) => {
      expect(isIanaTimezone(timezone)).toBe(true);
      expect(ianaTimezoneSchema.safeParse(timezone).success).toBe(true);
    }
  );

  it("trims and canonicalizes valid aliases", () => {
    expect(ianaTimezoneSchema.parse("  Etc/UTC  ")).toBe("UTC");
    expect(ianaTimezoneSchema.parse("US/Eastern")).toBe("America/New_York");
  });

  it.each(["", "GMT", "+02:00", "Europe", "Europe/Not_A_Real_City", "Europe/Zagreb<script>"])(
    "rejects %s",
    (timezone) => {
      expect(ianaTimezoneSchema.safeParse(timezone).success).toBe(false);
    }
  );
});
