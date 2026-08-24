import { dailyPlanningSessionSchema, type DailyPlanningStep } from "@uredan/application";

export const DAILY_PLANNING_MOCK_COOKIE_NAME = "uredan_mock_daily_planning";
export const DAILY_PLANNING_MOCK_COOKIE_MAX_AGE = 2 * 24 * 60 * 60;

export type DailyPlanningSession = {
  localDate: string;
  currentStep: DailyPlanningStep;
  completedAt: string | null;
  version: number;
};

function cookieHeaderValue(cookieHeader: string | null, name: string): string | undefined {
  return cookieHeader
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

export function parseMockDailyPlanningSession(
  cookieHeader: string | null,
  localDate: string
): DailyPlanningSession | null {
  const encoded = cookieHeaderValue(cookieHeader, DAILY_PLANNING_MOCK_COOKIE_NAME);
  if (!encoded) return null;
  try {
    const parsed = dailyPlanningSessionSchema.safeParse(JSON.parse(decodeURIComponent(encoded)));
    return parsed.success && parsed.data.localDate === localDate ? parsed.data : null;
  } catch {
    return null;
  }
}

export function serializeMockDailyPlanningSession(session: DailyPlanningSession): string {
  return encodeURIComponent(JSON.stringify(dailyPlanningSessionSchema.parse(session)));
}
