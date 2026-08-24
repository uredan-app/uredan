"use client";

import { useEffect, useState } from "react";

import type { PlannerMode } from "./planner-core";

type PlanningIncrement = 5 | 10 | 15 | 30 | 60;

type UsePlannerPreferencesOptions = {
  mode: "mock" | "live";
  onLoadError: (message: string) => void;
  plannerMode: PlannerMode;
  timelinePanelOpen: boolean;
};

export function usePlannerPreferences({
  mode,
  onLoadError,
  plannerMode,
  timelinePanelOpen
}: UsePlannerPreferencesOptions) {
  const [workingHours, setWorkingHours] = useState({ startMinutes: 540, endMinutes: 1020 });
  const [planningIncrementMinutes, setPlanningIncrementMinutes] = useState<PlanningIncrement>(5);
  const [workingHoursLoaded, setWorkingHoursLoaded] = useState(mode !== "live");
  const [dailyCapacityMinutes, setDailyCapacityMinutes] = useState(360);

  useEffect(() => {
    if (mode !== "live") return;
    let cancelled = false;
    void fetch("/api/preferences/daily-capacity", { headers: { accept: "application/json" } })
      .then(async (response) => {
        const payload = (await response.json()) as { dailyCapacityMinutes?: number };
        if (!response.ok || payload.dailyCapacityMinutes === undefined) throw new Error();
        if (!cancelled) setDailyCapacityMinutes(payload.dailyCapacityMinutes);
      })
      .catch(() => {
        if (!cancelled) {
          onLoadError(
            "Daily capacity could not be loaded. Planner is showing the default 6 hours."
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mode, onLoadError]);

  useEffect(() => {
    if (
      (plannerMode !== "timeline" && !timelinePanelOpen) ||
      workingHoursLoaded ||
      mode !== "live"
    ) {
      return;
    }
    let cancelled = false;
    void Promise.all([
      fetch("/api/preferences/working-hours", { headers: { accept: "application/json" } }),
      fetch("/api/preferences/planning-increment", { headers: { accept: "application/json" } })
    ])
      .then(async ([workingHoursResponse, planningIncrementResponse]) => {
        const [workingHoursPayload, planningIncrementPayload] = (await Promise.all([
          workingHoursResponse.json(),
          planningIncrementResponse.json()
        ])) as [
          { workingHours?: { startMinutes: number; endMinutes: number } },
          { planningIncrementMinutes?: PlanningIncrement }
        ];
        if (
          !workingHoursResponse.ok ||
          !workingHoursPayload.workingHours ||
          !planningIncrementResponse.ok ||
          planningIncrementPayload.planningIncrementMinutes === undefined
        ) {
          throw new Error();
        }
        if (!cancelled) {
          setWorkingHours(workingHoursPayload.workingHours);
          setPlanningIncrementMinutes(planningIncrementPayload.planningIncrementMinutes);
        }
      })
      .catch(() => {
        if (!cancelled) {
          onLoadError(
            "Planning preferences could not be loaded. Plan is using 09:00–17:00 and 5-minute increments."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setWorkingHoursLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, onLoadError, plannerMode, timelinePanelOpen, workingHoursLoaded]);

  return { dailyCapacityMinutes, planningIncrementMinutes, workingHours };
}
