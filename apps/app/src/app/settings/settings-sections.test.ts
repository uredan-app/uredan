import { describe, expect, it } from "vitest";

import { isSettingsSectionId, settingsSectionIds, settingsSectionPath } from "./settings-sections";

describe("settings routes", () => {
  it("keeps every settings section on its own canonical path", () => {
    expect(settingsSectionIds.map(settingsSectionPath)).toEqual([
      "/settings/profile",
      "/settings/planning",
      "/settings/statuses",
      "/settings/appearance",
      "/settings/notifications",
      "/settings/integrations",
      "/settings/subscription",
      "/settings/ai-access",
      "/settings/account"
    ]);
  });

  it("rejects unknown settings route segments", () => {
    expect(isSettingsSectionId("planning")).toBe(true);
    expect(isSettingsSectionId("unknown")).toBe(false);
  });
});
