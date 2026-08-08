import { describe, expect, it } from "vitest";

import {
  getLogoGradientStops,
  getThemeFaviconDataUrl,
  resolveThemeLogoAppearance,
  themeLogoAppearances
} from "./theme-identity";

describe("theme identity", () => {
  it("keeps Neutral and Time phase-aware and maps named themes directly", () => {
    expect(resolveThemeLogoAppearance("neutral", "dawn")).toBe("dawn");
    expect(resolveThemeLogoAppearance("time", "night")).toBe("night");
    for (const appearance of themeLogoAppearances) {
      expect(resolveThemeLogoAppearance(appearance, "sunset")).toBe(appearance);
      expect(getLogoGradientStops(appearance).length).toBe(4);
    }
  });

  it("creates a self-contained SVG favicon with the resolved gradient", () => {
    const favicon = getThemeFaviconDataUrl("aurora", "night");
    expect(favicon).toMatch(/^data:image\/svg\+xml,/);
    const svg = decodeURIComponent(favicon.slice(favicon.indexOf(",") + 1));
    expect(svg).toContain('data-uredan-gradient="aurora"');
    expect(svg).toContain('stop-color="#0f766e"');
    expect(svg).toContain('fill="url(#g)"');
  });
});
