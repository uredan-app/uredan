import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { TaskImportClient } from "@/components/task-import-client";
import { loadPlanner, PlannerAuthenticationError } from "@/lib/planner-server";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";

import TasksLoading from "../loading";

export const metadata: Metadata = {
  title: "Import tasks",
  description: "Preview and import a bounded Uredan or Todoist CSV."
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function firstValue(value: string | string[] | undefined): string | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  return candidate && UUID_PATTERN.test(candidate) ? candidate : null;
}

type TaskImportPageProps = {
  searchParams: Promise<{ batch?: string | string[] }>;
};

export default function TaskImportPage(props: TaskImportPageProps) {
  return (
    <Suspense fallback={<TasksLoading />}>
      <TaskImportPageContent {...props} />
    </Suspense>
  );
}

async function TaskImportPageContent({ searchParams }: TaskImportPageProps) {
  const [{ batch }, requestHeaders] = await Promise.all([searchParams, headers()]);
  await connection();
  const payload = await loadPlanner(new Headers(requestHeaders)).catch((error) => {
    if (error instanceof PlannerAuthenticationError) {
      redirect("/sign-in?returnTo=%2Ftasks%2Fimport");
    }
    throw error;
  });

  return (
    <TaskImportClient
      canWrite={payload.entitlement.canWrite}
      initialBatchId={firstValue(batch)}
      quickAdd={{
        offlineReplicaOwnerId: payload.mode === "live" ? payload.user.id : null,
        offlineReplicaSessionBinding:
          payload.mode === "live"
            ? createPlannerSyncScopeToken(payload.user.id, payload.sessionId)
            : null,
        canWrite: payload.entitlement.canWrite,
        mode: payload.mode,
        today: payload.today
      }}
    />
  );
}
