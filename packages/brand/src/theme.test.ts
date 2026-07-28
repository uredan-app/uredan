import { describe, expect, it } from "vitest";

import {
  colorModes,
  defaultAppearancePreferences,
  normalizeAppearancePreferences,
  resolveColorMode,
  visualThemes
} from "./theme";

describe("appearance theme contract", () => {
  it("keeps the public color modes and curated themes stable", () => {
    expect(colorModes).toEqual(["system", "light", "dark"]);
    expect(visualThemes).toEqual(["neutral", "ocean", "violet", "aurora", "ember", "time"]);
    expect(defaultAppearancePreferences).toEqual({
      colorMode: "system",
      visualTheme: "neutral"
    });
  });

  it("normalizes absent and invalid values without discarding a valid sibling", () => {
    expect(normalizeAppearancePreferences(undefined)).toEqual(defaultAppearancePreferences);
    expect(normalizeAppearancePreferences("dark")).toEqual(defaultAppearancePreferences);
    expect(
      normalizeAppearancePreferences({
        colorMode: "sepia",
        visualTheme: "aurora"
      })
    ).toEqual({
      colorMode: "system",
      visualTheme: "aurora"
    });
    expect(
      normalizeAppearancePreferences({
        colorMode: "dark",
        visualTheme: "custom",
        ownerId: "not-an-appearance-setting"
      })
    ).toEqual({
      colorMode: "dark",
      visualTheme: "neutral"
    });
  });

  it("resolves only system mode from the device preference", () => {
    expect(resolveColorMode("system", false)).toBe("light");
    expect(resolveColorMode("system", true)).toBe("dark");
    expect(resolveColorMode("light", true)).toBe("light");
    expect(resolveColorMode("dark", false)).toBe("dark");
  });
});
