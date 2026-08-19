const PLANNER_DATE_HISTORY_KEY = "__uredanPlannerDateEntry";
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function dateOnly(value: string | null): string | null {
  if (!value || !DATE_ONLY_PATTERN.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month! - 1 &&
    date.getUTCDate() === day
    ? value
    : null;
}

function stateRecord(state: unknown): Record<string, unknown> {
  return typeof state === "object" && state !== null && !Array.isArray(state)
    ? { ...(state as Record<string, unknown>) }
    : {};
}

export function plannerDateFromUrl(href: string, fallbackDate: string): string {
  return dateOnly(new URL(href).searchParams.get("date")) ?? fallbackDate;
}

export function isPlannerDateHistoryEntry(state: unknown): boolean {
  return stateRecord(state)[PLANNER_DATE_HISTORY_KEY] === true;
}

export function withPlannerDateHistoryState(state: unknown): Record<string, unknown> {
  return { ...stateRecord(state), [PLANNER_DATE_HISTORY_KEY]: true };
}

export function plannerDateHistoryUpdate(input: {
  href: string;
  state: unknown;
  selectedDate: string;
  today: string;
}): { mode: "push" | "replace"; state: Record<string, unknown>; url: string } {
  const url = new URL(input.href);
  if (input.selectedDate === input.today) url.searchParams.delete("date");
  else url.searchParams.set("date", input.selectedDate);
  url.searchParams.delete("start");
  return {
    mode: isPlannerDateHistoryEntry(input.state) ? "replace" : "push",
    state: withPlannerDateHistoryState(input.state),
    url: url.toString()
  };
}
