import { addDays, format, isValid, parseISO } from "date-fns";

import { getDateOnly, getPlannerWeekStart } from "./planner";

export const WEEKLY_REVIEW_MOCK_COOKIE_NAME = "uredan_mock_weekly_reviewed";
export const WEEKLY_REVIEW_MOCK_COOKIE_MAX_AGE = 14 * 24 * 60 * 60;

export type WeeklyReviewItem = {
  id: string;
  title: string;
  plannedMinutes: number | null;
  completedDate: string;
};

export type WeeklyReviewSummary = {
  periodStart: string;
  periodEnd: string;
  completedCount: number;
  estimatedTaskCount: number;
  plannedMinutes: number;
  items: WeeklyReviewItem[];
  truncated: boolean;
};

export type WeeklyReviewPrompt =
  | {
      status: "ready";
      reviewWeekStart: string;
      summary: WeeklyReviewSummary;
    }
  | {
      status: "error";
      reviewWeekStart: string;
      periodStart: string;
      periodEnd: string;
    };

function decodedCookie(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function cookieHeaderValue(cookieHeader: string | null, name: string): string | undefined {
  return cookieHeader
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

export function weeklyReviewPeriod(reviewWeekStart: string): {
  periodStart: string;
  periodEnd: string;
} {
  const currentMonday = parseISO(getPlannerWeekStart(reviewWeekStart));
  return {
    periodStart: getDateOnly(addDays(currentMonday, -7)),
    periodEnd: getDateOnly(addDays(currentMonday, -1))
  };
}

export function mockWeeklyReviewCompletion(cookieHeader: string | null): string | null {
  const value = decodedCookie(cookieHeaderValue(cookieHeader, WEEKLY_REVIEW_MOCK_COOKIE_NAME));
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = parseISO(value);
  return isValid(date) && getDateOnly(date) === value && getPlannerWeekStart(value) === value
    ? value
    : null;
}

export function shouldOfferWeeklyReview(today: string, completedWeekStart: string | null): boolean {
  const reviewWeekStart = getPlannerWeekStart(today);
  if (today !== reviewWeekStart) return false;
  return completedWeekStart !== reviewWeekStart;
}

export function createWeeklyReviewSummary(
  reviewWeekStart: string,
  items: WeeklyReviewItem[],
  truncated = false
): WeeklyReviewSummary {
  const { periodStart, periodEnd } = weeklyReviewPeriod(reviewWeekStart);
  return {
    periodStart,
    periodEnd,
    completedCount: items.length,
    estimatedTaskCount: items.filter(({ plannedMinutes }) => plannedMinutes !== null).length,
    plannedMinutes: items.reduce((total, { plannedMinutes }) => total + (plannedMinutes ?? 0), 0),
    items,
    truncated
  };
}

export function formatWeeklyReviewPeriod(periodStart: string, periodEnd: string): string {
  const start = parseISO(periodStart);
  const end = parseISO(periodEnd);
  if (start.getFullYear() !== end.getFullYear()) {
    return `${format(start, "MMMM d, yyyy")}–${format(end, "MMMM d, yyyy")}`;
  }
  if (start.getMonth() !== end.getMonth()) {
    return `${format(start, "MMMM d")}–${format(end, "MMMM d, yyyy")}`;
  }
  return `${format(start, "MMMM d")}–${format(end, "d, yyyy")}`;
}

export function formatPlannedMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder === 0 ? `${hours}h` : `${hours}h ${remainder}m`;
}
