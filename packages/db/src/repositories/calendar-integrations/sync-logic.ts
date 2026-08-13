import { z } from "zod";

import { ianaTimezoneSchema } from "../../timezone";
import type { CalendarObservationInput } from "./core";
import { safeGoogleCalendarEventUrl } from "./projection-logic";

const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export function normalizeObservation(input: CalendarObservationInput): Required<
  Omit<CalendarObservationInput, "interval">
> & {
  interval: CalendarObservationInput["interval"];
} {
  const status = z.enum(["confirmed", "cancelled"]).parse(input.status);
  if ((status === "confirmed") !== (input.interval !== null)) {
    throw new RangeError("A confirmed event requires an interval; an unknown tombstone does not.");
  }
  let interval = input.interval;
  if (interval?.kind === "timed") {
    const startsAt = z.date().parse(interval.startsAt);
    const endsAt = z.date().parse(interval.endsAt);
    if (endsAt <= startsAt) throw new RangeError("A timed event must end after it starts.");
    interval = {
      kind: "timed",
      startsAt,
      endsAt,
      sourceTimezone: interval.sourceTimezone
        ? ianaTimezoneSchema.parse(interval.sourceTimezone)
        : null
    };
  } else if (interval?.kind === "all_day") {
    const startDate = dateOnlySchema.parse(interval.startDate);
    const endDateExclusive = dateOnlySchema.parse(interval.endDateExclusive);
    if (endDateExclusive <= startDate) {
      throw new RangeError("An all-day event must have a later exclusive end.");
    }
    interval = { kind: "all_day", startDate, endDateExclusive };
  }
  const visibility = z.enum(["details", "busy"]).parse(input.visibility);
  const availability = z.enum(["busy", "free"]).parse(input.availability ?? "busy");
  return {
    externalEventId: z.string().min(1).max(2_048).parse(input.externalEventId),
    instanceKey: z.string().min(1).max(1_024).parse(input.instanceKey),
    recurrenceSeriesId: input.recurrenceSeriesId
      ? z.string().max(2_048).parse(input.recurrenceSeriesId)
      : null,
    originalStart: input.originalStart ? z.string().max(1_024).parse(input.originalStart) : null,
    title: visibility === "busy" ? "Busy" : z.string().trim().min(1).max(500).parse(input.title),
    visibility,
    availability,
    interval,
    externalUrl: input.externalUrl ? safeGoogleCalendarEventUrl(input.externalUrl) : null,
    status,
    stale: input.stale ?? false,
    providerEtag: input.providerEtag ? z.string().max(1_024).parse(input.providerEtag) : null,
    providerUpdatedAt: input.providerUpdatedAt ? z.date().parse(input.providerUpdatedAt) : null,
    lastConfirmedAt: z.date().parse(input.lastConfirmedAt),
    tombstoneExpiresAt:
      status === "cancelled"
        ? z
            .date()
            .parse(
              input.tombstoneExpiresAt ?? new Date(input.lastConfirmedAt.getTime() + 7 * 86_400_000)
            )
        : null
  };
}
