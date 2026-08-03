import { addDays, format, parseISO } from "date-fns";

import { getDateOnly, getPlannerWeekStart } from "./planner";

export const WEEKLY_REVIEW_COOKIE_NAME = "uredan_weekly_reviewed";
export const WEEKLY_REVIEW_COOKIE_MAX_AGE = 14 * 24 * 60 * 60;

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

export function shouldOfferWeeklyReview(today: string, cookieHeader: string | null): boolean {
  const reviewWeekStart = getPlannerWeekStart(today);
  if (today !== reviewWeekStart) return false;
  return (
    decodedCookie(cookieHeaderValue(cookieHeader, WEEKLY_REVIEW_COOKIE_NAME)) !== reviewWeekStart
  );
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
