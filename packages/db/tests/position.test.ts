import { describe, expect, it } from "vitest";

import {
  legacySortKeyFromPositionKey,
  POSITION_KEY_PATTERN,
  positionKeyFromLegacySortKey
} from "../src/position";

describe("task position compatibility", () => {
  it("uses the protocol's fixed-width legacy mapping", () => {
    const positionKey = positionKeyFromLegacySortKey(1024);

    expect(positionKey).toBe("0000000000000000000000001024000000000000");
    expect(positionKey).toMatch(POSITION_KEY_PATTERN);
    expect(legacySortKeyFromPositionKey(positionKey)).toBe(1024);
  });

  it("preserves numeric ordering lexicographically", () => {
    expect(positionKeyFromLegacySortKey(-2048) < positionKeyFromLegacySortKey(-1024)).toBe(true);
    expect(positionKeyFromLegacySortKey(-1024) < positionKeyFromLegacySortKey(0)).toBe(true);
    expect(positionKeyFromLegacySortKey(1024) < positionKeyFromLegacySortKey(2048)).toBe(true);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects unsupported legacy sort key %s",
    (sortKey) => {
      expect(() => positionKeyFromLegacySortKey(sortKey)).toThrow(
        "Legacy task sort keys must be finite."
      );
    }
  );

  it("rejects malformed position keys before converting them for old clients", () => {
    expect(() => legacySortKeyFromPositionKey("1024")).toThrow(
      "Task position keys must contain exactly 40 decimal digits."
    );
  });
});
