import type { TomorrowTaskOrderOptions } from "@/lib/tomorrow-task-order";

export type TomorrowInsertionPreferences = TomorrowTaskOrderOptions;

/** The accepted defaults used until the saved preferences have been read. */
export const DEFAULT_TOMORROW_INSERTION_PREFERENCES: TomorrowInsertionPreferences = {
  workdayStartMinutes: 9 * 60,
  planningIncrementMinutes: 5
};

const PLANNING_INCREMENTS = new Set([5, 10, 15, 30, 60]);

/**
 * Read the working-hours start and planning increment that position a task moved to tomorrow.
 * The read is advisory and runs in the background: a local move uses the last values read, or
 * the defaults, and never waits for this request. Returns null when either read fails.
 */
export async function loadTomorrowInsertionPreferences(
  signal?: AbortSignal,
  request: typeof fetch = fetch
): Promise<TomorrowInsertionPreferences | null> {
  const [workingHoursResponse, incrementResponse] = await Promise.all([
    request("/api/preferences/working-hours", {
      headers: { accept: "application/json" },
      signal
    }),
    request("/api/preferences/planning-increment", {
      headers: { accept: "application/json" },
      signal
    })
  ]);
  if (!workingHoursResponse.ok || !incrementResponse.ok) return null;
  const [workingHoursPayload, incrementPayload] = (await Promise.all([
    workingHoursResponse.json(),
    incrementResponse.json()
  ])) as [{ workingHours?: { startMinutes?: unknown } }, { planningIncrementMinutes?: unknown }];
  const startMinutes = workingHoursPayload.workingHours?.startMinutes;
  const increment = incrementPayload.planningIncrementMinutes;
  return {
    workdayStartMinutes:
      typeof startMinutes === "number" && Number.isInteger(startMinutes)
        ? startMinutes
        : DEFAULT_TOMORROW_INSERTION_PREFERENCES.workdayStartMinutes,
    planningIncrementMinutes:
      typeof increment === "number" && PLANNING_INCREMENTS.has(increment)
        ? (increment as TomorrowInsertionPreferences["planningIncrementMinutes"])
        : DEFAULT_TOMORROW_INSERTION_PREFERENCES.planningIncrementMinutes
  };
}
