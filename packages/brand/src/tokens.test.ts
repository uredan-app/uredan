import { describe, expect, it } from "vitest";

import { brandTokens } from "./tokens";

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

  it("keeps task selection distinct in paired color modes", () => {
    expect(brandTokens.color.light).toMatchObject({
      selectionSurface: "#bae6fd",
      selectionBorder: "#0369a1"
    });
    expect(brandTokens.color.dark).toMatchObject({
      selectionSurface: "#0369a1",
      selectionBorder: "#7dd3fc"
    });
  });
});
