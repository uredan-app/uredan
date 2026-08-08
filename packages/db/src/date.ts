const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_IN_MS = 86_400_000;

export function parseDateOnly(value: string): Date {
  if (!DATE_ONLY.test(value)) {
    throw new RangeError(`Invalid date-only value: ${value}`);
  }

  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year!, month! - 1, day));

  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month! - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new RangeError(`Invalid calendar date: ${value}`);
  }

  return parsed;
}

export function toDateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function addCalendarDays(value: string, days: number): string {
  if (!Number.isInteger(days)) {
    throw new RangeError("Calendar day offsets must be integers.");
  }

  return toDateOnly(new Date(parseDateOnly(value).getTime() + days * DAY_IN_MS));
}

export function calendarDayDistance(from: string, to: string): number {
  return Math.floor((parseDateOnly(to).getTime() - parseDateOnly(from).getTime()) / DAY_IN_MS);
}

export function calendarWeekStart(value: string): string {
  const date = parseDateOnly(value);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return addCalendarDays(value, -daysSinceMonday);
}

export function shouldRolloverTask(
  plannedDate: string | null,
  today: string,
  completedAt: Date | null
): boolean {
  return (
    completedAt === null && plannedDate !== null && calendarDayDistance(plannedDate, today) > 0
  );
}
