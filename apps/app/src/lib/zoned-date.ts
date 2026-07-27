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
