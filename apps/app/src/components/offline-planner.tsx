"use client";

import { OFFLINE_SHELL_SIGN_IN_PATH, checkOfflineShellSession } from "@/lib/offline-shell-session";
import { dateInTimeZone } from "@/lib/zoned-date";
import {
  loadLatestPlannerReplicaBootstrap,
  type PlannerReplicaBootstrapSnapshot
} from "@/lib/planner-replica";
import { useEffect, useState, type ReactNode } from "react";

import {
  OfflineShellAppearanceScript,
  OfflineShellStatus,
  useOfflineShellAppearance,
  useOfflineShellRecovery
} from "./offline-shell";
import { PlannerClient } from "./planner-client";
import { PlannerLoadingSkeleton } from "./planner-loading-skeleton";

type OfflinePlannerState =
  | { phase: "loading" }
  | { phase: "unavailable" }
  | { phase: "ready"; snapshot: PlannerReplicaBootstrapSnapshot };

function requestedStartDate(today: string): string {
  const candidate = new URLSearchParams(window.location.search).get("start");
  if (!candidate || !/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return today;
  const parsed = new Date(`${candidate}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === candidate
    ? candidate
    : today;
}

export function OfflinePlanner() {
  const [state, setState] = useState<OfflinePlannerState>({ phase: "loading" });
  const logoAppearance = useOfflineShellAppearance();
  useOfflineShellRecovery();

  useEffect(() => {
    let cancelled = false;
    void loadLatestPlannerReplicaBootstrap()
      .then(async (snapshot) => {
        if (!snapshot) {
          if (!cancelled) setState({ phase: "unavailable" });
          return;
        }
        // Online, the replica owner must still be the signed-in account.
        if ((await checkOfflineShellSession(snapshot.ownerId)) === "signed-out") {
          if (!cancelled) window.location.replace(OFFLINE_SHELL_SIGN_IN_PATH);
          return;
        }
        if (!cancelled) setState({ phase: "ready", snapshot });
      })
      .catch(() => {
        if (!cancelled) setState({ phase: "unavailable" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  let content: ReactNode;
  if (state.phase === "loading") {
    content = <PlannerLoadingSkeleton />;
  } else if (state.phase === "unavailable") {
    content = (
      <OfflineShellStatus
        title="Your saved planner isn’t available."
        description="Connect once and open the planner before using Uredan offline on this device."
        logoAppearance={logoAppearance}
        retryHref="/planner"
      />
    );
  } else {
    const { bootstrap, entitlement, ownerId } = state.snapshot;
    const today = dateInTimeZone(new Date(), bootstrap.user.timeZone);
    const startDate = requestedStartDate(today);
    content = (
      <PlannerClient
        key={`${ownerId}:${bootstrap.user.timeZone}:${today}:offline`}
        initialTasks={[]}
        initialStartDate={startDate}
        initialToday={today}
        initialSelectedDate={startDate}
        offlineAccessEndsAt={bootstrap.offlineAccessEndsAt}
        mode={bootstrap.mode}
        offlineEnabled
        offlineRestore
        entitlement={entitlement}
        user={bootstrap.user}
      />
    );
  }
  return (
    <>
      <OfflineShellAppearanceScript />
      {content}
    </>
  );
}
