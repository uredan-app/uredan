import { describe, expect, it } from "vitest";

import {
  decodePlannerListCursor,
  encodePlannerListCursor,
  PlannerListCursorError
} from "./planner-list-cursor";

const range = {
  startDate: "2026-08-10",
  days: 7
};

describe("planner list cursor", () => {
  it("round-trips an owner-opaque stable checkpoint", () => {
    const cursor = encodePlannerListCursor({
      ...range,
      offset: 100,
      taskId: "01980000-0000-7000-8000-000000000101",
      version: 4
    });

    expect(decodePlannerListCursor(cursor, range)).toEqual({
      offset: 100,
      taskId: "01980000-0000-7000-8000-000000000101",
      version: 4
    });
  });

  it("accepts legacy offset cursors while enforcing their planner range", () => {
    const legacy = Buffer.from(JSON.stringify({ ...range, offset: 50 }), "utf8").toString(
      "base64url"
    );

    expect(decodePlannerListCursor(legacy, range)).toEqual({ offset: 50 });
    expect(() => decodePlannerListCursor(legacy, { startDate: "2026-08-17", days: 7 })).toThrow(
      PlannerListCursorError
    );
  });

  it("rejects malformed checkpoint pairs", () => {
    const malformed = Buffer.from(
      JSON.stringify({
        ...range,
        offset: 100,
        taskId: "01980000-0000-7000-8000-000000000101"
      }),
      "utf8"
    ).toString("base64url");

    expect(() => decodePlannerListCursor(malformed, range)).toThrow(PlannerListCursorError);
  });
});
