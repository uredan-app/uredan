import { describe, expect, it } from "vitest";

import { buildTimezoneOptionGroups, timezoneSelectionLabel } from "./timezone-options";

describe("timezone picker options", () => {
  it("puts UTC first and groups supported zones by readable region", () => {
    const groups = buildTimezoneOptionGroups(
      ["Europe/Zagreb", "America/New_York", "Europe/Berlin"],
      ["Pacific/Auckland", "Europe/Zagreb"]
    );

    expect(groups.map((group) => group.label)).toEqual([
      "Universal",
      "America",
      "Europe",
      "Pacific"
    ]);
    expect(groups[0]?.options).toEqual([{ value: "UTC", label: "UTC", identifier: "UTC" }]);
    expect(groups.find((group) => group.label === "Europe")?.options).toEqual([
      { value: "Europe/Berlin", label: "Berlin", identifier: "Europe/Berlin" },
      { value: "Europe/Zagreb", label: "Zagreb", identifier: "Europe/Zagreb" }
    ]);
    expect(groups.find((group) => group.label === "Pacific")?.options).toEqual([
      { value: "Pacific/Auckland", label: "Auckland", identifier: "Pacific/Auckland" }
    ]);
  });

  it("humanizes nested locations while retaining the canonical identifier", () => {
    const groups = buildTimezoneOptionGroups(["America/Argentina/Buenos_Aires"]);

    expect(groups.find((group) => group.label === "America")?.options).toEqual([
      {
        value: "America/Argentina/Buenos_Aires",
        label: "Argentina / Buenos Aires",
        identifier: "America/Argentina/Buenos_Aires"
      }
    ]);
    expect(timezoneSelectionLabel("America/Argentina/Buenos_Aires")).toBe(
      "Argentina / Buenos Aires — America"
    );
    expect(timezoneSelectionLabel("UTC")).toBe("UTC");
  });

  it("keeps an existing non-catalog value available", () => {
    const groups = buildTimezoneOptionGroups([], ["Etc/GMT+1"]);

    expect(groups.find((group) => group.label === "Etc")?.options).toEqual([
      { value: "Etc/GMT+1", label: "GMT+1", identifier: "Etc/GMT+1" }
    ]);
  });
});
