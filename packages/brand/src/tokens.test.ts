import { describe, expect, it } from "vitest";

import { brandTokens } from "./tokens";

describe("brand tokens", () => {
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
});
