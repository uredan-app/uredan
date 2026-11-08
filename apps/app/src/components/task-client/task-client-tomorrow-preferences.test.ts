import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_TOMORROW_INSERTION_PREFERENCES,
  loadTomorrowInsertionPreferences
} from "./task-client-tomorrow-preferences";

function request(responses: Record<string, Response>) {
  return vi.fn(async (input: RequestInfo | URL) => responses[String(input)]!) as typeof fetch;
}

describe("tomorrow insertion preferences", () => {
  it("reads the saved working-hours start and planning increment", async () => {
    await expect(
      loadTomorrowInsertionPreferences(
        undefined,
        request({
          "/api/preferences/working-hours": Response.json({ workingHours: { startMinutes: 480 } }),
          "/api/preferences/planning-increment": Response.json({ planningIncrementMinutes: 15 })
        })
      )
    ).resolves.toEqual({ workdayStartMinutes: 480, planningIncrementMinutes: 15 });
  });

  it("falls back to defaults for invalid values and returns null for a failed read", async () => {
    await expect(
      loadTomorrowInsertionPreferences(
        undefined,
        request({
          "/api/preferences/working-hours": Response.json({ workingHours: {} }),
          "/api/preferences/planning-increment": Response.json({ planningIncrementMinutes: 7 })
        })
      )
    ).resolves.toEqual(DEFAULT_TOMORROW_INSERTION_PREFERENCES);
    await expect(
      loadTomorrowInsertionPreferences(
        undefined,
        request({
          "/api/preferences/working-hours": new Response(null, { status: 503 }),
          "/api/preferences/planning-increment": Response.json({ planningIncrementMinutes: 15 })
        })
      )
    ).resolves.toBeNull();
  });
});
