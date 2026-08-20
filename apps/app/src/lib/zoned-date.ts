const MAX_LOCAL_DAY_MILLISECONDS = 36 * 60 * 60 * 1000;
const BOUNDARY_RESOLUTION_MILLISECONDS = 250;

export function dateInTimeZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));

  if (!values.year || !values.month || !values.day) {
    throw new Error(`Unable to calculate a calendar date for ${timeZone}.`);
  }

  return `${values.year}-${values.month}-${values.day}`;
}

function nextDate(date: string): string {
  const value = new Date(`${date}T12:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}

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
  const wallFor = (instant: Date) => {
    const parts = formatter.formatToParts(instant);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    if (!values.year || !values.month || !values.day || !values.hour || !values.minute) {
      throw new RangeError(`Unable to resolve local time in ${timeZone}.`);
    }
    return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
  };
  const offsets = new Set<number>();
  for (let hours = -48; hours <= 48; hours += 6) {
    const sample = new Date(naive + hours * 60 * 60_000);
    offsets.add(Date.parse(`${wallFor(sample)}:00.000Z`) - sample.getTime());
  }

  const candidatesFor = (wall: string, wallAsUtc: number) =>
    [...offsets]
      .map((offset) => new Date(wallAsUtc - offset))
      .filter((candidate) => wallFor(candidate) === wall)
      .sort((left, right) => left.getTime() - right.getTime());

  const [exact] = candidatesFor(targetWall, naive);
  if (exact) return exact;

  for (let offsetMinutes = 1; offsetMinutes <= 36 * 60; offsetMinutes += 1) {
    const shiftedNaive = naive + offsetMinutes * 60_000;
    const shiftedWall = new Date(shiftedNaive).toISOString().slice(0, 16);
    const [firstValidAfterGap] = candidatesFor(shiftedWall, shiftedNaive);
    if (firstValidAfterGap) return firstValidAfterGap;
  }
  throw new RangeError(`Unable to resolve ${targetDate} in ${timeZone}.`);
}

export function millisecondsUntilNextDateInTimeZone(instant: Date, timeZone: string): number {
  const currentDate = dateInTimeZone(instant, timeZone);
  const start = instant.getTime();
  let lowerBound = start;
  let upperBound = start + MAX_LOCAL_DAY_MILLISECONDS;

  if (dateInTimeZone(new Date(upperBound), timeZone) === currentDate) {
    throw new Error(`Unable to find the next calendar day for ${timeZone}.`);
  }

  while (upperBound - lowerBound > BOUNDARY_RESOLUTION_MILLISECONDS) {
    const midpoint = Math.floor((lowerBound + upperBound) / 2);
    if (dateInTimeZone(new Date(midpoint), timeZone) === currentDate) {
      lowerBound = midpoint;
    } else {
      upperBound = midpoint;
    }
  }

  return Math.max(1, upperBound - start);
}
