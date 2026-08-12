export function canReuseInitialPlannerRange(input: {
  startDate: string;
  initialWeekStart: string;
  unloadedDateCount: number;
  visibleRangeKey: string;
  paginationRangeKey: string;
}): boolean {
  return (
    input.startDate === input.initialWeekStart &&
    input.unloadedDateCount === 0 &&
    input.paginationRangeKey === input.visibleRangeKey
  );
}

export function plannerRangePlacementIsBlocked(input: {
  live: boolean;
  usesReplica: boolean;
  offlineRestore: boolean;
  visibleRangeKey: string;
  paginationRangeKey: string;
  nextCursor: string | null;
  loading: boolean;
}): boolean {
  if (!input.live || input.usesReplica || input.offlineRestore) return false;
  return (
    input.paginationRangeKey !== input.visibleRangeKey || input.nextCursor !== null || input.loading
  );
}

export function plannerRangeLoadMoreNeedsRefresh(status: number | null): boolean {
  return status === 409;
}

export function plannerRangeFailureMessage(input: {
  destination: "day" | "backlog";
  loaded: boolean;
  failed: boolean;
}): string | null {
  if (input.loaded || !input.failed) return null;
  return input.destination === "backlog"
    ? "This backlog could not be loaded. Change weeks to retry."
    : "Tasks for this day could not be loaded. Change weeks to retry.";
}

export async function collectCompletePlannerRange<T>(
  loadPage: (cursor?: string) => Promise<{ tasks: T[]; nextCursor: string | null }>,
  maximumPages = 100
): Promise<T[]> {
  const tasks: T[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  for (let pageIndex = 0; pageIndex < maximumPages; pageIndex += 1) {
    const page = await loadPage(cursor);
    tasks.push(...page.tasks);
    if (page.nextCursor === null) return tasks;
    if (seenCursors.has(page.nextCursor)) {
      throw new Error("The planner range returned a repeated pagination cursor.");
    }
    seenCursors.add(page.nextCursor);
    cursor = page.nextCursor;
  }
  throw new Error("The planner range is too large to load safely for an exact move.");
}
