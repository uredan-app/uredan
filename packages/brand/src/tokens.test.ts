import { describe, expect, it } from "vitest";

import { brandTokens } from "./tokens";

function luminance(hex: string): number {
  const channels = hex
    .slice(1)
    .match(/../g)
    ?.map((channel) => Number.parseInt(channel, 16) / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  if (!channels || channels.length !== 3) throw new Error(`Expected an RGB hex color: ${hex}`);
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrast(left: string, right: string): number {
  const [lighter, darker] = [luminance(left), luminance(right)].sort((a, b) => b - a);
  return (lighter! + 0.05) / (darker! + 0.05);
}

describe("brand tokens", () => {
  it("keeps the day mark within the sky palette", () => {
    expect(brandTokens.gradient.day).toEqual([
      { offset: 0, color: "#0284c7" },
      { offset: 0.55, color: "#38bdf8" },
      { offset: 1, color: "#bae6fd" }
    ]);
  });

  it("keeps the accessible label palette bounded and named", () => {
    expect(Object.keys(brandTokens.label)).toEqual([
      "stone",
      "blue",
      "teal",
      "green",
      "amber",
      "orange",
      "rose",
      "violet"
    ]);
    expect(new Set(Object.values(brandTokens.label)).size).toBe(8);
  });

  it("keeps Neutral task selection distinct in paired color modes", () => {
    expect(brandTokens.color.light).toMatchObject({
      selectionSurface: "#e7e5e4",
      selectionBorder: "#57534e"
    });
    expect(brandTokens.color.dark).toMatchObject({
      selectionSurface: "#57534e",
      selectionBorder: "#d6d3d1"
    });
  });

  it("defines an AA selection pair for every theme and Time phase", () => {
    const pairs = [
      brandTokens.selection.neutral,
      brandTokens.selection.ocean,
      brandTokens.selection.violet,
      brandTokens.selection.aurora,
      brandTokens.selection.ember,
      ...Object.values(brandTokens.selection.time)
    ];

    for (const pair of pairs) {
      expect(
        contrast(pair.light.surface, brandTokens.color.light.textPrimary)
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrast(pair.light.border, brandTokens.color.light.onStrong)).toBeGreaterThanOrEqual(
        4.5
      );
      expect(
        contrast(pair.dark.surface, brandTokens.color.dark.textPrimary)
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrast(pair.dark.border, brandTokens.color.dark.onStrong)).toBeGreaterThanOrEqual(
        4.5
      );
    }
  });
});
