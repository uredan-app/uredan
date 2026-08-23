import { CALENDAR_PROJECTION_EPOCH_PATTERN, type ReplicaMetaRecord } from "./storage";

export const calendarEventRangeKey = (
  ownerId: string,
  startDate: string,
  endDate: string
): [string, string, string] => [ownerId, startDate, endDate];

function calendarDateEpoch(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("The calendar event range is not valid.");
  }
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const epoch = Date.UTC(year, month - 1, day);
  if (new Date(epoch).toISOString().slice(0, 10) !== date) {
    throw new Error("The calendar event range is not valid.");
  }
  return epoch;
}

export function assertCalendarEventRange(startDate: string, endDate: string): void {
  const start = calendarDateEpoch(startDate);
  const end = calendarDateEpoch(endDate);
  const days = Math.round((end - start) / 86_400_000) + 1;
  if (days < 1 || days > 28) {
    throw new Error("The calendar event range must contain between 1 and 28 days.");
  }
}

export function calendarProjectionEpoch(value: string): { value: string; generation: bigint } {
  if (!CALENDAR_PROJECTION_EPOCH_PATTERN.test(value)) {
    throw new Error("The calendar projection epoch is not valid.");
  }
  const normalized = value.toLowerCase();
  return {
    value: normalized,
    generation: BigInt(normalized.slice(0, normalized.indexOf(":")))
  };
}

type CalendarProjectionEpochReconciliation =
  | { status: "current"; meta: ReplicaMetaRecord }
  | { status: "changed"; meta: ReplicaMetaRecord }
  | { status: "stale"; meta: ReplicaMetaRecord };

export function reconcileCalendarProjectionEpochMeta(
  meta: ReplicaMetaRecord,
  nextEpochValue: string
): CalendarProjectionEpochReconciliation {
  const nextEpoch = calendarProjectionEpoch(nextEpochValue);
  const currentEpoch = meta.calendarProjectionEpoch
    ? calendarProjectionEpoch(meta.calendarProjectionEpoch)
    : null;
  if (currentEpoch?.value === nextEpoch.value) return { status: "current", meta };
  if (currentEpoch && nextEpoch.generation <= currentEpoch.generation) {
    return { status: "stale", meta };
  }
  return {
    status: "changed",
    meta: {
      ...meta,
      calendarProjectionEpoch: nextEpoch.value
    }
  };
}
