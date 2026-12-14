"use client";

import { useEffect, useState } from "react";

import type { ProjectedPlannerPreferences } from "@/hooks/use-projected-planner-preferences";

import type { PlannerMode } from "./planner-core";

type PlanningIncrement = 5 | 10 | 15 | 30 | 60;

type UsePlannerPreferencesOptions = {
  mode: "mock" | "live";
  onLoadError: (message: string) => void;
  plannerMode: PlannerMode;
  timelinePanelOpen: boolean;
  /**
   * The replica's preferences (ADR 0055, Track B step B6). While they are present Planner uses
   * them and asks the server for nothing; otherwise it reads the server as before. A failed
   * server read is reported only once the replica cannot answer either.
   */
  projected?: ProjectedPlannerPreferences;
};

const DAILY_CAPACITY_LOAD_ERROR =
  "Daily capacity could not be loaded. Planner is showing the default 6 hours.";
const PLANNING_LOAD_ERROR =
  "Planning preferences could not be loaded. Plan is using 09:00–17:00 and 5-minute increments.";

export function usePlannerPreferences({
  mode,
  onLoadError,
  plannerMode,
  timelinePanelOpen,
  projected
}: UsePlannerPreferencesOptions) {
  const [workingHours, setWorkingHours] = useState({ startMinutes: 540, endMinutes: 1020 });
  const [planningIncrementMinutes, setPlanningIncrementMinutes] = useState<PlanningIncrement>(5);
  const [workingHoursLoaded, setWorkingHoursLoaded] = useState(mode !== "live");
  const [dailyCapacityMinutes, setDailyCapacityMinutes] = useState(360);
  const [failedLoads, setFailedLoads] = useState<readonly string[]>([]);
  const replicaPreferences = projected?.preferences ?? null;
  const replicaAnswers = replicaPreferences !== null;
  const replicaReading = projected?.reading ?? false;

  // A failed server read is reported once the replica has answered, and not at all when it holds
  // the values; the replica's values then replace the defaults the notice would describe.
  useEffect(() => {
    if (failedLoads.length === 0 || replicaReading) return;
    setFailedLoads([]);
    if (!replicaAnswers) for (const message of failedLoads) onLoadError(message);
  }, [failedLoads, onLoadError, replicaAnswers, replicaReading]);

  useEffect(() => {
    if (mode !== "live" || replicaAnswers) return;
    let cancelled = false;
    void fetch("/api/preferences/daily-capacity", { headers: { accept: "application/json" } })
      .then(async (response) => {
        const payload = (await response.json()) as { dailyCapacityMinutes?: number };
        if (!response.ok || payload.dailyCapacityMinutes === undefined) throw new Error();
        if (!cancelled) setDailyCapacityMinutes(payload.dailyCapacityMinutes);
      })
      .catch(() => {
        if (!cancelled) setFailedLoads((current) => [...current, DAILY_CAPACITY_LOAD_ERROR]);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, replicaAnswers]);

  useEffect(() => {
    if (
      (plannerMode !== "timeline" && !timelinePanelOpen) ||
      workingHoursLoaded ||
      mode !== "live" ||
      replicaAnswers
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
        if (!cancelled) setFailedLoads((current) => [...current, PLANNING_LOAD_ERROR]);
      })
      .finally(() => {
        if (!cancelled) setWorkingHoursLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, plannerMode, replicaAnswers, timelinePanelOpen, workingHoursLoaded]);

  return replicaPreferences
    ? {
        dailyCapacityMinutes: replicaPreferences.dailyCapacityMinutes,
        planningIncrementMinutes: replicaPreferences.planningIncrementMinutes,
        workingHours: replicaPreferences.workingHours
      }
    : { dailyCapacityMinutes, planningIncrementMinutes, workingHours };
}
