export const logoPhases = ["dawn", "day", "sunset", "night"] as const;

export type LogoPhase = (typeof logoPhases)[number];

export const phaseRanges = {
  dawn: { startHour: 5, endHour: 9 },
  day: { startHour: 9, endHour: 17 },
  sunset: { startHour: 17, endHour: 21 },
  night: { startHour: 21, endHour: 5 }
} as const satisfies Record<LogoPhase, { readonly startHour: number; readonly endHour: number }>;

export function getLogoPhaseForHour(hour: number): LogoPhase {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new RangeError("hour must be an integer from 0 through 23");
  }

  if (hour >= phaseRanges.dawn.startHour && hour < phaseRanges.dawn.endHour) {
    return "dawn";
  }

  if (hour >= phaseRanges.day.startHour && hour < phaseRanges.day.endHour) {
    return "day";
  }

  if (hour >= phaseRanges.sunset.startHour && hour < phaseRanges.sunset.endHour) {
    return "sunset";
  }

  return "night";
}

export function getLocalHour(date: Date, timeZone: string): number {
  if (Number.isNaN(date.getTime())) {
    throw new RangeError("date must be valid");
  }

  let parts: Intl.DateTimeFormatPart[];

  try {
    parts = new Intl.DateTimeFormat("en-US", {
      hour: "2-digit",
      hourCycle: "h23",
      timeZone
    }).formatToParts(date);
  } catch {
    throw new RangeError(`invalid IANA timezone: ${timeZone}`);
  }

  const hour = parts.find((part) => part.type === "hour")?.value;

  if (hour === undefined) {
    throw new RangeError(`could not resolve a local hour for ${timeZone}`);
  }

  return Number.parseInt(hour, 10);
}

export function getLogoPhase(
  date: Date = new Date(),
  timeZone: string = getSystemTimeZone()
): LogoPhase {
  return getLogoPhaseForHour(getLocalHour(date, timeZone));
}

export function getSystemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
