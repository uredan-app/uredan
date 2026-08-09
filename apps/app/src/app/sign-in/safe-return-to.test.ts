import { describe, expect, it } from "vitest";

import { safeSignInReturnTo } from "./safe-return-to";

describe("safeSignInReturnTo", () => {
  it.each([
    [undefined, "/planner"],
    ["https://example.test/offline/planner", "/planner"],
    ["//example.test/offline/planner", "/planner"],
    ["/offline/planner", "/planner"],
    ["/api/sync", "/planner"],
    ["/planner/../offline/planner", "/planner"],
    ["/planner", "/planner"],
    ["/planner?date=2026-07-28", "/planner?date=2026-07-28"],
    ["/settings", "/settings"],
    ["/settings/appearance", "/settings/appearance"],
    ["/settings/ai-access?resumeMcp=1", "/settings/ai-access?resumeMcp=1"],
    ["/settings/unknown", "/planner"]
  ])("maps %j to %s", (value, expected) => {
    expect(safeSignInReturnTo(value)).toBe(expected);
  });

  it("uses only the first value when the query parameter is repeated", () => {
    expect(safeSignInReturnTo(["/settings", "/offline/planner"])).toBe("/settings");
  });
});
