"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { ProjectedPlannerPreferences } from "@/hooks/use-projected-planner-preferences";

import type { PlannerMode } from "./planner-core";

type PlanningIncrement = 5 | 10 | 15 | 30 | 60;

type UsePlannerPreferencesOptions = {
  mode: "mock" | "live";
  onLoadError: (message: string) => void;
  /** Withdraws a reported failure once the replica's values replace the defaults it names. */
  onLoadErrorWithdrawn?: (message: string) => void;
  plannerMode: PlannerMode;
  timelinePanelOpen: boolean;
  /**
   * The replica's preferences (ADR 0055, Track B step B6). While they are present Planner uses
   * them and asks the server for nothing. While the replica may still answer, for at most the
   * wait limit (`waiting`), it sends nothing and reports nothing. After that it reads the server
   * as before. If the replica answers later, its values replace a failed read's defaults and a
   * reported failure is withdrawn: a failure stays reported only while neither source can answer.
   * A value the server answered before the replica's start settled stays until the replica's
   * changes (`useServerAnswerHold`).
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
  onLoadErrorWithdrawn,
  plannerMode,
  timelinePanelOpen,
  projected
}: UsePlannerPreferencesOptions) {
  const [workingHours, setWorkingHours] = useState({ startMinutes: 540, endMinutes: 1020 });
  const [planningIncrementMinutes, setPlanningIncrementMinutes] = useState<PlanningIncrement>(5);
  const [workingHoursLoaded, setWorkingHoursLoaded] = useState(mode !== "live");
  const [dailyCapacityMinutes, setDailyCapacityMinutes] = useState(360);
  const [dailyCapacityLoaded, setDailyCapacityLoaded] = useState(mode !== "live");
  const [failedLoads, setFailedLoads] = useState<readonly string[]>([]);
  const [reportedLoads, setReportedLoads] = useState<readonly string[]>([]);
  const replicaPreferences = projected?.preferences ?? null;
  const replicaAnswers = replicaPreferences !== null;
  const replicaWaiting = projected?.waiting ?? false;
  const capacityHold = useServerAnswerHold(
    replicaPreferences ? String(replicaPreferences.dailyCapacityMinutes) : null
  );
  const planningHold = useServerAnswerHold(
    replicaPreferences
      ? [
          replicaPreferences.workingHours.startMinutes,
          replicaPreferences.workingHours.endMinutes,
          replicaPreferences.planningIncrementMinutes
        ].join(" ")
      : null
  );
  // Read when a server answer arrives: whether the replica's later values may be older.
  const replicaStartedRef = useRef(projected?.started ?? true);
  useEffect(() => {
    replicaStartedRef.current = projected?.started ?? true;
  }, [projected?.started]);
  const holdServerCapacity = capacityHold.hold;
  const holdServerPlanning = planningHold.hold;

  // A failed server read is reported only while the replica cannot answer: not while Planner
  // still waits for it, and not at all once it holds the values, which replace the defaults the
  // notice names.
  useEffect(() => {
    if (failedLoads.length === 0 || replicaWaiting) return;
    setFailedLoads([]);
    if (replicaAnswers) return;
    for (const message of failedLoads) onLoadError(message);
    setReportedLoads((current) => [...current, ...failedLoads]);
  }, [failedLoads, onLoadError, replicaAnswers, replicaWaiting]);

  // The replica answered after the wait ran out and a failure was reported: its values replace
  // the defaults the notice names, so the notice is withdrawn.
  useEffect(() => {
    if (!replicaAnswers || reportedLoads.length === 0) return;
    setReportedLoads([]);
    for (const message of reportedLoads) onLoadErrorWithdrawn?.(message);
  }, [onLoadErrorWithdrawn, replicaAnswers, reportedLoads]);

  useEffect(() => {
    if (mode !== "live" || dailyCapacityLoaded || replicaAnswers || replicaWaiting) return;
    let cancelled = false;
    void fetch("/api/preferences/daily-capacity", { headers: { accept: "application/json" } })
      .then(async (response) => {
        const payload = (await response.json()) as { dailyCapacityMinutes?: number };
        if (!response.ok || payload.dailyCapacityMinutes === undefined) throw new Error();
        if (cancelled) return;
        setDailyCapacityMinutes(payload.dailyCapacityMinutes);
        if (!replicaStartedRef.current) holdServerCapacity();
      })
      .catch(() => {
        if (!cancelled) setFailedLoads((current) => [...current, DAILY_CAPACITY_LOAD_ERROR]);
      })
      .finally(() => {
        if (!cancelled) setDailyCapacityLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [dailyCapacityLoaded, holdServerCapacity, mode, replicaAnswers, replicaWaiting]);

  useEffect(() => {
    if (
      (plannerMode !== "timeline" && !timelinePanelOpen) ||
      workingHoursLoaded ||
      mode !== "live" ||
      replicaAnswers ||
      replicaWaiting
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
        if (cancelled) return;
        setWorkingHours(workingHoursPayload.workingHours);
        setPlanningIncrementMinutes(planningIncrementPayload.planningIncrementMinutes);
        if (!replicaStartedRef.current) holdServerPlanning();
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
  }, [
    holdServerPlanning,
    mode,
    plannerMode,
    replicaAnswers,
    replicaWaiting,
    timelinePanelOpen,
    workingHoursLoaded
  ]);

  const capacityFromReplica = replicaPreferences !== null && !capacityHold.held;
  const planningFromReplica = replicaPreferences !== null && !planningHold.held;
  return {
    dailyCapacityMinutes: capacityFromReplica
      ? replicaPreferences.dailyCapacityMinutes
      : dailyCapacityMinutes,
    planningIncrementMinutes: planningFromReplica
      ? replicaPreferences.planningIncrementMinutes
      : planningIncrementMinutes,
    workingHours: planningFromReplica ? replicaPreferences.workingHours : workingHours
  };
}

/**
 * Keeps a value the server answered over the replica's (ADR 0055, Track B step B7, from the B6
 * review). Planner calls `hold` when the server answers before the replica's start settled, as
 * after the wait ran out: the replica then first shows its stored copy, from its last sync, which
 * may be older. So the server's value stays while the replica shows what it first showed. A
 * different value means a later sync brought a newer one: from then on the replica's value shows,
 * as it does when the server never answered. A server answer after the start settled is not held:
 * the replica can then show only what a sync brings, which is newer. `replicaKey` is the replica's
 * value as a string, or null while it cannot answer.
 */
function useServerAnswerHold(replicaKey: string | null): { held: boolean; hold(): void } {
  // null: nothing held. `seen` null: held, and the replica has shown nothing since.
  const [heldOver, setHeldOver] = useState<{ seen: string | null } | null>(null);
  useEffect(() => {
    if (!heldOver || replicaKey === null) return;
    if (heldOver.seen === null) setHeldOver({ seen: replicaKey });
    else if (heldOver.seen !== replicaKey) setHeldOver(null);
  }, [heldOver, replicaKey]);
  const hold = useCallback(() => setHeldOver({ seen: null }), []);
  return {
    held:
      heldOver !== null &&
      (replicaKey === null || heldOver.seen === null || heldOver.seen === replicaKey),
    hold
  };
}
