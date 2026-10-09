import type { PlannerTask } from "../../src/lib/planner";

export const syntheticSeedId = "d0000000-0000-4000-8000-000000000001";
export const syntheticListId = "d0000000-0000-4000-8000-000000000002";
export function linearHostSeed(kind: string | null): PlannerTask | null {
  if (kind !== "row" && kind !== "backlog" && kind !== "review") return null;
  return {
    id: syntheticSeedId,
    title: "Existing synthetic task",
    priority: "none",
    completed: false,
    plannedDate: kind === "row" ? "2026-10-09" : null,
    ...(kind === "review" ? { notes: "Private synthetic task notes" } : {}),
    backlogWeekStart: kind === "backlog" ? "2026-10-05" : null,
    sortKey: 1024,
    rolloverCount: 0,
    version: 1
  };
}
