import { z } from "zod";

import { ianaTimezoneSchema } from "../../timezone";
import type { CalendarAccessInput, CalendarConnectionStatus } from "./core";
import { calendarExternalIdHash } from "./shared";

export function aggregateSelectedCalendarHealth(
  calendars: ReadonlyArray<{
    externalCalendarHash: string;
    status: CalendarConnectionStatus;
    statusReason: string | null;
    lastConfirmedAt: Date | null;
  }>
): { status: CalendarConnectionStatus; statusReason: string | null } {
  const severity: Record<CalendarConnectionStatus, number> = {
    healthy: 0,
    syncing: 1,
    stale: 2,
    unavailable: 3,
    needs_reconnect: 4
  };
  const effective = calendars.map((calendar) => ({
    ...calendar,
    effectiveStatus:
      calendar.status === "healthy" && calendar.lastConfirmedAt === null
        ? ("syncing" as const)
        : calendar.status
  }));
  effective.sort(
    (left, right) =>
      severity[right.effectiveStatus] - severity[left.effectiveStatus] ||
      left.externalCalendarHash.localeCompare(right.externalCalendarHash)
  );
  const worst = effective[0];
  if (!worst) return { status: "healthy", statusReason: null };
  return {
    status: worst.effectiveStatus,
    statusReason:
      worst.effectiveStatus === "syncing" && worst.lastConfirmedAt === null
        ? "initial_sync"
        : worst.statusReason
  };
}

export function normalizeCalendarAccess(input: CalendarAccessInput) {
  const externalCalendarId = z.string().min(1).max(2_048).parse(input.externalCalendarId);
  return {
    externalCalendarId,
    externalCalendarHash: calendarExternalIdHash("calendar", externalCalendarId),
    label: z.string().trim().min(1).max(500).parse(input.label),
    providerColor: input.providerColor
      ? z
          .string()
          .regex(/^#[0-9A-F]{6}$/)
          .parse(input.providerColor)
      : null,
    timezone: ianaTimezoneSchema.parse(input.timezone),
    accessRole: z.enum(["freeBusyReader", "reader", "writer", "owner"]).parse(input.accessRole),
    primary: z.boolean().parse(input.primary)
  };
}
