const MINUTE_MILLISECONDS = 60_000;

function nextDate(date: string): string {
  const value = new Date(`${date}T12:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}

function localWall(instant: Date, formatter: Intl.DateTimeFormat): string {
  const parts = formatter.formatToParts(instant);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  if (!values.year || !values.month || !values.day || !values.hour || !values.minute) {
    throw new RangeError("Unable to resolve local time.");
  }
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

/**
 * Resolves a saved-local wall-clock minute to an instant. Repeated times use
 * the earlier occurrence, and daylight-saving gaps use the first valid minute
 * after the requested wall clock.
 */
export function instantForLocalDateMinutes(date: string, minutes: number, timeZone: string): Date {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) {
    throw new RangeError("Local minutes must be between 0 and 1440.");
  }
  const targetDate = minutes === 1440 ? nextDate(date) : date;
  const targetMinutes = minutes === 1440 ? 0 : minutes;
  const targetTime = `${String(Math.floor(targetMinutes / 60)).padStart(2, "0")}:${String(targetMinutes % 60).padStart(2, "0")}`;
  const targetWall = `${targetDate}T${targetTime}`;
  const naive = Date.parse(`${targetWall}:00.000Z`);
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  });
  const offsets = new Set<number>();
  for (let hours = -48; hours <= 48; hours += 6) {
    const sample = new Date(naive + hours * 60 * MINUTE_MILLISECONDS);
    const wallAsUtc = Date.parse(`${localWall(sample, formatter)}:00.000Z`);
    offsets.add(wallAsUtc - sample.getTime());
  }

  const candidatesFor = (wall: string, wallAsUtc: number) =>
    [...offsets]
      .map((offset) => new Date(wallAsUtc - offset))
      .filter((candidate) => localWall(candidate, formatter) === wall)
      .sort((left, right) => left.getTime() - right.getTime());

  const [exact] = candidatesFor(targetWall, naive);
  if (exact) return exact;

  for (let offsetMinutes = 1; offsetMinutes <= 36 * 60; offsetMinutes += 1) {
    const shiftedNaive = naive + offsetMinutes * MINUTE_MILLISECONDS;
    const shiftedWall = new Date(shiftedNaive).toISOString().slice(0, 16);
    const [firstValidAfterGap] = candidatesFor(shiftedWall, shiftedNaive);
    if (firstValidAfterGap) return firstValidAfterGap;
  }
  throw new RangeError(`Unable to resolve ${targetDate} in ${timeZone}.`);
}
