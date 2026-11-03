import {
  azureDevOpsTaskSourcesVisibleForOwner,
  azureDevOpsWorkSourceAvailableForOwner
} from "@/lib/azure-devops-work-source-presentation-server";
import { dateOnlySchema } from "@uredan/db";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { PlannerClient } from "@/components/planner-client";
import { resolveCalendarIntegrationRolloutState } from "@/lib/calendar-integration-config";
import { resolveWorkSourceRolloutState } from "@/lib/work-source-config";
import { linearWorkSourceAvailableForOwner } from "@/lib/linear-work-source-presentation-server";
import { loadPlannerShell, PlannerAuthenticationError } from "@/lib/planner-server";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { getPlannerQuickLinksForBrowser } from "@/lib/planner-quick-links-application";
import { isAiTaskSuggestionsEnabled } from "@/lib/task-ai-suggestions";
import { getBillingMode } from "@/lib/runtime";
import {
  mockWeeklyReviewCompletion,
  shouldOfferWeeklyReview,
  weeklyReviewPeriod
} from "@/lib/weekly-review";
import { getWeeklyReviewStatusForPlanner } from "@/lib/weekly-review-application";
import { loadWeeklyReviewPrompt } from "@/lib/weekly-review-server";

import PlannerLoading from "./loading";

export const metadata: Metadata = {
  title: "Planner",
  description: "Plan across upcoming days and keep everything else in your Braindump."
};

type PlannerPageProps = {
  searchParams: Promise<{
    date?: string | string[];
    start?: string | string[];
    readOnly?: string | string[];
    failMutations?: string | string[];
    view?: string | string[];
  }>;
};

export default function PlannerPage(props: PlannerPageProps) {
  return (
    <Suspense fallback={<PlannerLoading />}>
      <PlannerPageContent {...props} />
    </Suspense>
  );
}

async function PlannerPageContent({ searchParams }: PlannerPageProps) {
  const resolvedSearchParams = await searchParams;
  const rawStart = resolvedSearchParams.start;
  const candidate = Array.isArray(rawStart) ? rawStart[0] : rawStart;
  const parsedStart = dateOnlySchema.safeParse(candidate);
  const startDate = parsedStart.success ? parsedStart.data : undefined;
  const rawDate = resolvedSearchParams.date;
  const candidateDate = Array.isArray(rawDate) ? rawDate[0] : rawDate;
  const parsedDate = dateOnlySchema.safeParse(candidateDate);
  const selectedDate = parsedDate.success ? parsedDate.data : undefined;

  await connection();
  const requestHeaders = new Headers(await headers());
  // The selected day anchors the visible range, while `start` keeps pinning mock Today.
  const payload = await loadPlannerShell(
    requestHeaders,
    selectedDate ?? startDate,
    startDate
  ).catch((error) => {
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
  const rawView = resolvedSearchParams.view;
  const requestedView = Array.isArray(rawView) ? rawView[0] : rawView;
  const reviewWeekStart = payload.today;
  const completedReviewWeekStart =
    payload.mode === "mock"
      ? mockWeeklyReviewCompletion(requestHeaders.get("cookie"))
      : await getWeeklyReviewStatusForPlanner(requestHeaders, payload.user.id).catch(
          () => reviewWeekStart
        );
  const initialWeeklyReview =
    requestedView !== "braindump" &&
    shouldOfferWeeklyReview(reviewWeekStart, completedReviewWeekStart)
      ? await loadWeeklyReviewPrompt({
          mode: payload.mode,
          ownerId: payload.user.id,
          reviewWeekStart,
          timeZone: payload.timezone
        }).catch(() => {
          const { periodStart, periodEnd } = weeklyReviewPeriod(reviewWeekStart);
          return {
            status: "error" as const,
            reviewWeekStart,
            periodStart,
            periodEnd
          };
        })
      : null;
  const calendarConfig = resolveCalendarIntegrationRolloutState();
  const workSourceConfig = resolveWorkSourceRolloutState(process.env, payload.user.id);
  const initialPlannerQuickLinks =
    payload.mode === "live"
      ? await getPlannerQuickLinksForBrowser(requestHeaders).catch(() => null)
      : null;

  return (
    <PlannerClient
      key={`${payload.user.id}:${payload.timezone}:${payload.today}:${payload.appearance.colorMode}:${payload.appearance.visualTheme}`}
      initialTasks={payload.tasks}
      aiTaskSuggestionsEnabled={payload.mode === "live" && isAiTaskSuggestionsEnabled()}
      automaticDurationEnabled={payload.automaticDurationEnabled}
      calendarEventsEnabled={calendarConfig.enabled}
      workSourcesEnabled={payload.mode === "live" && workSourceConfig.available}
      linearWorkSourcesEnabled={
        payload.mode === "live" && linearWorkSourceAvailableForOwner(payload.user.id)
      }
      azureDevOpsWorkSourcesEnabled={
        payload.mode === "live" && azureDevOpsWorkSourceAvailableForOwner(payload.user.id)
      }
      azureDevOpsTaskSourcesEnabled={
        payload.mode === "live" && (await azureDevOpsTaskSourcesVisibleForOwner(payload.user.id))
      }
      initialNextCursor={payload.nextCursor}
      initialStartDate={payload.startDate}
      initialSelectedDate={selectedDate}
      initialToday={payload.today}
      initialWeeklyReview={initialWeeklyReview}
      initialPlannerQuickLinks={initialPlannerQuickLinks}
      appearance={payload.appearance}
      offlineAccessEndsAt={payload.offlineAccessEndsAt}
      syncScopeToken={
        payload.mode === "live"
          ? createPlannerSyncScopeToken(payload.user.id, payload.sessionId)
          : null
      }
      mode={payload.mode}
      previewMutationFailures={previewMutationFailures}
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
