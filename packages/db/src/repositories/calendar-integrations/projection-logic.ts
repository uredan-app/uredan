const CALENDAR_FALLBACK_COLORS = [
  "#3B82F6",
  "#8B5CF6",
  "#14B8A6",
  "#22C55E",
  "#F59E0B",
  "#F97316",
  "#F43F5E",
  "#78716C"
] as const;

export function effectiveCalendarColor(
  calendarHash: string,
  displayColor: string | null,
  providerColor: string | null
): string {
  const explicit = displayColor ?? providerColor;
  if (explicit) return explicit;
  const index = Number.parseInt(calendarHash.slice(0, 8), 16) % CALENDAR_FALLBACK_COLORS.length;
  return CALENDAR_FALLBACK_COLORS[index]!;
}

export function projectionInterval(row: {
  intervalKind: "timed" | "all_day" | null;
  startsAt: Date | null;
  endsAt: Date | null;
  startDate: string | null;
  endDateExclusive: string | null;
  sourceTimezone: string | null;
}):
  | { kind: "timed"; startsAt: string; endsAt: string; sourceTimezone: string | null }
  | { kind: "all_day"; startDate: string; endDateExclusive: string }
  | null {
  if (row.intervalKind === "timed" && row.startsAt && row.endsAt) {
    return {
      kind: "timed",
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      sourceTimezone: row.sourceTimezone
    };
  }
  if (row.intervalKind === "all_day" && row.startDate && row.endDateExclusive) {
    return { kind: "all_day", startDate: row.startDate, endDateExclusive: row.endDateExclusive };
  }
  return null;
}

export function safeGoogleCalendarEventUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      ["calendar.google.com", "www.google.com"].includes(url.hostname.toLowerCase()) &&
      url.pathname === "/calendar/event"
      ? url.href
      : null;
  } catch {
    return null;
  }
}
