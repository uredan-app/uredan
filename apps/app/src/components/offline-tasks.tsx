"use client";

import { OFFLINE_SHELL_SIGN_IN_PATH, checkOfflineShellSession } from "@/lib/offline-shell-session";
import type { PlannerTask } from "@/lib/planner";
import { dateInTimeZone } from "@/lib/zoned-date";
import {
  createPlannerReplica,
  loadLatestPlannerReplicaBootstrap,
  type PlannerReplicaBootstrapSnapshot
} from "@/lib/planner-replica";
import { parseTaskLibraryView, type TaskLibraryView } from "@/lib/task-library-views";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import {
  OfflineShellAppearanceScript,
  OfflineShellStatus,
  useOfflineShellAppearance,
  useOfflineShellRecovery
} from "./offline-shell";
import { TasksClient } from "./tasks-client";
import { TasksLoadingSkeleton } from "./tasks-loading-skeleton";

type OfflineTasksState =
  | { phase: "loading" }
  | { phase: "unavailable" }
  | { phase: "signed-out" }
  | { phase: "ready"; snapshot: PlannerReplicaBootstrapSnapshot; initialTasks: PlannerTask[] };

async function loadOfflineTasksState(): Promise<OfflineTasksState> {
  const snapshot = await loadLatestPlannerReplicaBootstrap();
  if (!snapshot) return { phase: "unavailable" };
  // Online, the replica owner must still be the signed-in account.
  if ((await checkOfflineShellSession(snapshot.ownerId)) === "signed-out") {
    return { phase: "signed-out" };
  }
  // Live Tasks project the shared replica themselves. The mock client reads only
  // its initial tasks, so seed it from the same device-local replica.
  if (snapshot.bootstrap.mode !== "mock") return { phase: "ready", snapshot, initialTasks: [] };
  const replica = createPlannerReplica({
    ownerId: snapshot.ownerId,
    mode: "mock",
    entitlement: snapshot.entitlement
  });
  try {
    const local = await replica.initialize();
    return { phase: "ready", snapshot, initialTasks: local.tasks };
  } finally {
    replica.close();
  }
}

/**
 * Resolves the view for a `/tasks/*` URL served by the cached Tasks shell.
 * Reminder targets (`/tasks/reminder/<id>`) and unknown views open Today.
 */
export function offlineTasksView(pathname: string): TaskLibraryView {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] !== "tasks" || segments.length !== 2) return "today";
  return parseTaskLibraryView(segments[1]!) ?? "today";
}

export function OfflineTasks() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [state, setState] = useState<OfflineTasksState>({ phase: "loading" });
  const logoAppearance = useOfflineShellAppearance();
  useOfflineShellRecovery();

  useEffect(() => {
    let cancelled = false;
    void loadOfflineTasksState()
      .then((next) => {
        if (cancelled) return;
        if (next.phase === "signed-out") {
          window.location.replace(OFFLINE_SHELL_SIGN_IN_PATH);
          return;
        }
        setState(next);
      })
      .catch(() => {
        if (!cancelled) setState({ phase: "unavailable" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Reconnection hard-loads the authenticated page before any upload (ADR 0010).
  useEffect(() => {
    const reconnect = () => window.location.assign(window.location.href);
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, []);

  const offlineAccessEndsAt =
    state.phase === "ready" ? state.snapshot.bootstrap.offlineAccessEndsAt : null;
  useEffect(() => {
    if (!offlineAccessEndsAt) return;
    let timeoutId = 0;
    const enforceLease = () => {
      const remaining = new Date(offlineAccessEndsAt).getTime() - Date.now();
      if (!(remaining > 0)) {
        window.location.replace("/offline");
        return;
      }
      timeoutId = window.setTimeout(enforceLease, Math.min(remaining + 50, 2_147_000_000));
    };
    enforceLease();
    return () => window.clearTimeout(timeoutId);
  }, [offlineAccessEndsAt]);

  let content: ReactNode;
  if (state.phase === "loading" || state.phase === "signed-out") {
    content = <TasksLoadingSkeleton />;
  } else if (state.phase === "unavailable") {
    content = (
      <OfflineShellStatus
        title="Your saved tasks aren’t available."
        description="Connect once and open Uredan before using your tasks offline on this device."
        logoAppearance={logoAppearance}
        retryHref="/tasks/today"
      />
    );
  } else {
    const { bootstrap, entitlement, ownerId } = state.snapshot;
    const view = offlineTasksView(pathname);
    const today = dateInTimeZone(new Date(), bootstrap.user.timeZone);
    const query = searchParams.get("query")?.trim().slice(0, 200) ?? "";
    content = (
      <TasksClient
        key={`${ownerId}:${bootstrap.user.timeZone}:${today}:${view}:offline`}
        initialTasks={state.initialTasks}
        initialView={view}
        initialQuery={query}
        today={today}
        timeZone={bootstrap.user.timeZone}
        mode={bootstrap.mode}
        entitlement={entitlement}
        user={{
          id: bootstrap.user.id,
          name: bootstrap.user.name,
          email: bootstrap.user.email
        }}
        offlineReplicaOwnerId={ownerId}
        offlineRestore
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
