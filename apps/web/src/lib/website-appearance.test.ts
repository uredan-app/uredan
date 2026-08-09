import { describe, expect, it } from "vitest";

import {
  WEBSITE_APPEARANCE_STORAGE_KEY,
  getWebsiteAppearanceBootScript,
  parseWebsiteAppearance,
  serializeWebsiteAppearance
} from "./website-appearance";

describe("website appearance persistence", () => {
  it("falls back to system and neutral for absent, malformed, or unsupported values", () => {
    expect(parseWebsiteAppearance(null)).toEqual({ colorMode: "system", visualTheme: "neutral" });
    expect(parseWebsiteAppearance("not json")).toEqual({
      colorMode: "system",
      visualTheme: "neutral"
    });
    expect(parseWebsiteAppearance('{"colorMode":"sepia","visualTheme":"custom"}')).toEqual({
      colorMode: "system",
      visualTheme: "neutral"
    });
  });

  it("round-trips supported device-local choices", () => {
    const serialized = serializeWebsiteAppearance({ colorMode: "dark", visualTheme: "aurora" });
    expect(parseWebsiteAppearance(serialized)).toEqual({
      colorMode: "dark",
      visualTheme: "aurora"
    });
  });

  it("boots from the same storage key and validates every curated option", () => {
    const script = getWebsiteAppearanceBootScript();
    expect(script).toContain(WEBSITE_APPEARANCE_STORAGE_KEY);
    expect(script).toContain('"system","light","dark"');
    expect(script).toContain('"neutral","ocean","violet","aurora","ember","time"');
    expect(script).toContain('matchMedia("(prefers-color-scheme: dark)")');
    expect(script).toContain("data:image/svg+xml");
    expect(script).toContain("themeFavicons[faviconAppearance]");
  });
});
