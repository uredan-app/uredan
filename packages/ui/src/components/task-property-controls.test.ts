import { describe, expect, it } from "vitest";

import { parsePlannedDurationInput } from "./task-property-controls";

describe("parsePlannedDurationInput", () => {
  it.each([
    ["1", 1],
    ["5", 5],
    ["1h30", 90],
    ["1h 30m", 90],
    ["1 30", 90],
    ["1:30", 90],
    ["90m", 90],
    ["24h", 1_440]
  ])("parses %s as %i minutes", (value, minutes) => {
    expect(parsePlannedDurationInput(value)).toEqual({ minutes, error: null });
  });

  it("treats an empty field as clearing the duration", () => {
    expect(parsePlannedDurationInput("  ")).toEqual({ minutes: null, error: null });
  });

  it.each(["0", "1h 60m", "24h 1m", "later"])("rejects %s", (value) => {
    expect(parsePlannedDurationInput(value).error).not.toBeNull();
  });
});
