"use client";

import { dateInTimeZone } from "@/lib/zoned-date";
import {
  loadLatestPlannerReplicaBootstrap,
  type PlannerReplicaBootstrapSnapshot
} from "@/lib/planner-replica";
import { parseTaskLibraryView } from "@/lib/task-library-views";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { TasksClient } from "./tasks-client";
import { TasksLoadingSkeleton } from "./tasks-loading-skeleton";

type OfflineTasksState =
  | { phase: "loading" }
  | { phase: "unavailable" }
  | { phase: "ready"; snapshot: PlannerReplicaBootstrapSnapshot };

export function OfflineTasks() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [state, setState] = useState<OfflineTasksState>({ phase: "loading" });

  useEffect(() => {
    let cancelled = false;
    void loadLatestPlannerReplicaBootstrap()
      .then((snapshot) => {
        if (!cancelled)
          setState(snapshot ? { phase: "ready", snapshot } : { phase: "unavailable" });
      })
      .catch(() => {
        if (!cancelled) setState({ phase: "unavailable" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.phase !== "ready") return <TasksLoadingSkeleton />;

  const { bootstrap, entitlement, ownerId } = state.snapshot;
  const rawView = pathname.split("/").filter(Boolean).at(-1) ?? "today";
  const view = parseTaskLibraryView(rawView) ?? "today";
  const today = dateInTimeZone(new Date(), bootstrap.user.timeZone);
  const query = searchParams.get("query")?.trim().slice(0, 200) ?? "";

  return (
    <TasksClient
      key={`${ownerId}:${bootstrap.user.timeZone}:${today}:${view}:offline`}
      initialTasks={[]}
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
