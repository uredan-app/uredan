import type { ProjectedEntityRecord } from "@/lib/planner-replica/entity-projection";

export type PlanningIncrementMinutes = 5 | 10 | 15 | 30 | 60;

/** The three planning preferences Planner and Tasks read (ADR 0055, decision D4). */
export type PlannerPreferenceValues = {
  dailyCapacityMinutes: number;
  workingHours: { startMinutes: number; endMinutes: number };
  planningIncrementMinutes: PlanningIncrementMinutes;
};

/** The values the server reads for a preference the owner never saved. */
export const DEFAULT_PLANNER_PREFERENCES: PlannerPreferenceValues = {
  dailyCapacityMinutes: 360,
  workingHours: { startMinutes: 540, endMinutes: 1020 },
  planningIncrementMinutes: 5
};

const PLANNING_INCREMENTS: ReadonlySet<number> = new Set([5, 10, 15, 30, 60]);

/**
 * The owner's planning preferences from the replica's `planner-preferences` row (ADR 0055,
 * Track B step B6). Each unset value takes the default the server reads for it, as the
 * preference routes do, and an increment Planner cannot place on takes the default too. No row
 * means nothing was saved, so every value is a default.
 */
export function plannerPreferenceValues(
  records: readonly ProjectedEntityRecord<"planner-preferences">[]
): PlannerPreferenceValues {
  const entity = records[0]?.entity;
  if (!entity) return DEFAULT_PLANNER_PREFERENCES;
  const defaults = DEFAULT_PLANNER_PREFERENCES;
  const increment = entity.planningIncrementMinutes;
  return {
    dailyCapacityMinutes: entity.dailyCapacityMinutes ?? defaults.dailyCapacityMinutes,
    workingHours: {
      startMinutes: entity.workingHoursStartMinutes ?? defaults.workingHours.startMinutes,
      endMinutes: entity.workingHoursEndMinutes ?? defaults.workingHours.endMinutes
    },
    planningIncrementMinutes:
      increment !== null && PLANNING_INCREMENTS.has(increment)
        ? (increment as PlanningIncrementMinutes)
        : defaults.planningIncrementMinutes
  };
}

/** Whether two reads hold the same values, so a surface can keep the earlier object. */
export function samePlannerPreferences(
  left: PlannerPreferenceValues | null,
  right: PlannerPreferenceValues | null
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.dailyCapacityMinutes === right.dailyCapacityMinutes &&
    left.workingHours.startMinutes === right.workingHours.startMinutes &&
    left.workingHours.endMinutes === right.workingHours.endMinutes &&
    left.planningIncrementMinutes === right.planningIncrementMinutes
  );
}
