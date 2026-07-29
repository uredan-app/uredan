import { describe, expect, it } from "vitest";

import { AdvancedEntityConflictError, assertExactVersionMap, normalizeAdvancedName } from "../src";

describe("advanced task repository guards", () => {
  it("normalizes personal names before case-insensitive uniqueness", () => {
    expect(normalizeAdvancedName("  LAUNCH  ")).toBe("launch");
    expect(normalizeAdvancedName("Cafe\u0301")).toBe(normalizeAdvancedName("CAFÉ"));
  });

  it("requires the exact current resource/version union", () => {
    const current = [
      { id: "10000000-0000-4000-8000-000000000001", version: 1 },
      { id: "10000000-0000-4000-8000-000000000002", version: 3 }
    ];
    expect(() =>
      assertExactVersionMap(
        current,
        {
          "10000000-0000-4000-8000-000000000001": 1,
          "10000000-0000-4000-8000-000000000002": 3
        },
        "item"
      )
    ).not.toThrow();
    expect(() =>
      assertExactVersionMap(
        current,
        {
          "10000000-0000-4000-8000-000000000001": 1
        },
        "item"
      )
    ).toThrow(AdvancedEntityConflictError);
  });
});
