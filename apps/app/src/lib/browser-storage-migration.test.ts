import { describe, expect, it } from "vitest";

import { readAndMigrateStorageValue } from "./browser-storage-migration";

function storage(values: Record<string, string>, failWrite = false) {
  const state = new Map(Object.entries(values));
  return {
    state,
    adapter: {
      getItem: (key: string) => state.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (failWrite) throw new Error("storage unavailable");
        state.set(key, value);
      },
      removeItem: (key: string) => {
        if (failWrite) throw new Error("storage unavailable");
        state.delete(key);
      }
    }
  };
}

describe("browser storage namespace migration", () => {
  it("copies transitional data before deleting its former key", () => {
    const fixture = storage({ "nunc:planner:v1:owner": "saved tasks" });

    expect(
      readAndMigrateStorageValue(
        fixture.adapter,
        "uredan:planner:v1:owner",
        "nunc:planner:v1:owner"
      )
    ).toEqual({ value: "saved tasks", migrationFailed: false });
    expect(fixture.state).toEqual(new Map([["uredan:planner:v1:owner", "saved tasks"]]));
  });

  it("keeps canonical data authoritative while cleaning the transitional copy", () => {
    const fixture = storage({
      "uredan:planner:v1:owner": "current",
      "nunc:planner:v1:owner": "stale"
    });

    expect(
      readAndMigrateStorageValue(
        fixture.adapter,
        "uredan:planner:v1:owner",
        "nunc:planner:v1:owner"
      )
    ).toEqual({ value: "current", migrationFailed: false });
    expect(fixture.state).toEqual(new Map([["uredan:planner:v1:owner", "current"]]));
  });

  it("returns recoverable source data when copy-before-delete cannot complete", () => {
    const fixture = storage({ "nunc:planner:v1:owner": "saved tasks" }, true);

    expect(
      readAndMigrateStorageValue(
        fixture.adapter,
        "uredan:planner:v1:owner",
        "nunc:planner:v1:owner"
      )
    ).toEqual({ value: "saved tasks", migrationFailed: true });
    expect(fixture.state.has("nunc:planner:v1:owner")).toBe(true);
  });
});
