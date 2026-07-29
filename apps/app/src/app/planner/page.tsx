import { dateOnlySchema } from "@nunc/db";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { PlannerClient } from "@/components/planner-client";
import { loadPlanner, PlannerAuthenticationError } from "@/lib/planner-server";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { getBillingMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Planner",
  description: "Plan one week at a time and keep everything else in your Braindump."
};

export default async function PlannerPage({
  searchParams
}: {
  searchParams: Promise<{
    start?: string | string[];
    readOnly?: string | string[];
    failMutations?: string | string[];
    view?: string | string[];
  }>;
}) {
  const resolvedSearchParams = await searchParams;
  const rawStart = resolvedSearchParams.start;
  const candidate = Array.isArray(rawStart) ? rawStart[0] : rawStart;
  const parsedStart = dateOnlySchema.safeParse(candidate);
  const startDate = parsedStart.success ? parsedStart.data : undefined;

  const payload = await loadPlanner(new Headers(await headers()), startDate).catch((error) => {
    if (error instanceof PlannerAuthenticationError) {
      redirect("/sign-in?returnTo=/planner");
    }
    throw error;
  });
  const rawReadOnly = resolvedSearchParams.readOnly;
  const previewReadOnly =
    payload.mode === "mock" && (Array.isArray(rawReadOnly) ? rawReadOnly[0] : rawReadOnly) === "1";
  const rawFailMutations = resolvedSearchParams.failMutations;
  const previewMutationFailures =
    payload.mode === "mock" &&
    (Array.isArray(rawFailMutations) ? rawFailMutations[0] : rawFailMutations) === "1";
  // Explicit mock-only fixture: use the real HTTP mutation path, whose
  // mock-auth guards reject writes, so browser tests can prove rollback.
  const plannerMode = previewMutationFailures ? "live" : payload.mode;
  const rawView = resolvedSearchParams.view;
  const requestedView = Array.isArray(rawView) ? rawView[0] : rawView;

  return (
    <PlannerClient
      key={`${payload.user.id}:${payload.timezone}:${payload.today}:${payload.appearance.colorMode}:${payload.appearance.visualTheme}`}
      initialTasks={payload.tasks}
      initialNextCursor={payload.nextCursor}
      initialStartDate={payload.startDate}
      initialToday={payload.today}
      appearance={payload.appearance}
      offlineAccessEndsAt={payload.offlineAccessEndsAt}
      syncScopeToken={
        payload.mode === "live"
          ? createPlannerSyncScopeToken(payload.user.id, payload.sessionId)
          : null
      }
      mode={plannerMode}
      offlineEnabled={!previewMutationFailures}
      initialMobileView={requestedView === "braindump" ? "braindump" : "planner"}
      billingMode={getBillingMode()}
      entitlement={
        previewReadOnly
          ? {
              ...payload.entitlement,
              state: "read_only",
              canWrite: false
            }
          : payload.entitlement
      }
      user={{
        id: payload.user.id,
        name: payload.user.name,
        email: payload.user.email,
        avatarUrl: payload.user.image,
        timeZone: payload.timezone
      }}
    />
  );
}
