import {
  azureDevOpsTaskSourcesVisibleForOwner,
  azureDevOpsWorkSourceAvailableForOwner
} from "@/lib/azure-devops-work-source-presentation-server";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { TasksClient } from "@/components/tasks-client";
import {
  parseTaskLibraryView,
  taskLibraryPageCount,
  type TaskLibraryDueFilter,
  type TaskLibraryPlacementFilter,
  type TaskLibraryPriorityFilter,
  type TaskLibrarySort
} from "@/lib/task-library-views";
import { loadPlannerShell, PlannerAuthenticationError } from "@/lib/planner-server";
import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { isAiTaskSuggestionsEnabled } from "@/lib/task-ai-suggestions";
import { resolveWorkSourceRolloutState } from "@/lib/work-source-config";
import { linearWorkSourceAvailableForOwner } from "@/lib/linear-work-source-presentation-server";

import TasksLoading from "../loading";

export const metadata: Metadata = {
  title: "Tasks",
  description: "Find, organize, and recover every Uredan task."
};

type TaskLibrarySearchParams = {
  query?: string | string[];
  priority?: string | string[];
  list?: string | string[];
  placement?: string | string[];
  due?: string | string[];
  plannedOp?: string | string[];
  plannedDate?: string | string[];
  plannedThrough?: string | string[];
  dueDateOp?: string | string[];
  dueDate?: string | string[];
  dueDateThrough?: string | string[];
  completion?: string | string[];
  label?: string | string[];
  labelMatch?: string | string[];
  sort?: string | string[];
  saved?: string | string[];
  includeDescendants?: string | string[];
  pages?: string | string[];
};

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function enumValue<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  fallback: T
): T {
  return value && allowed.includes(value as T) ? (value as T) : fallback;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
type Priority = Exclude<TaskLibraryPriorityFilter, "any">;
type DateCriterion = {
  operator: "before" | "on" | "after" | "between";
  date: string;
  through?: string;
};

function dateCriterion(
  parameters: TaskLibrarySearchParams,
  prefix: "planned" | "dueDate"
): DateCriterion | null {
  const operator = firstValue(prefix === "planned" ? parameters.plannedOp : parameters.dueDateOp);
  const date = firstValue(prefix === "planned" ? parameters.plannedDate : parameters.dueDate);
  const through = firstValue(
    prefix === "planned" ? parameters.plannedThrough : parameters.dueDateThrough
  );
  if (
    !date ||
    !DATE_PATTERN.test(date) ||
    !["before", "on", "after", "between"].includes(operator ?? "") ||
    (operator === "between" && (!through || !DATE_PATTERN.test(through) || through < date))
  ) {
    return null;
  }
  return {
    operator: operator as DateCriterion["operator"],
    date,
    ...(operator === "between" && through ? { through } : {})
  };
}

type TasksPageProps = {
  params: Promise<{ view: string }>;
  searchParams: Promise<TaskLibrarySearchParams>;
};

export default function TasksPage(props: TasksPageProps) {
  return (
    <Suspense fallback={<TasksLoading />}>
      <TasksPageContent {...props} />
    </Suspense>
  );
}

async function TasksPageContent({ params, searchParams }: TasksPageProps) {
  const [{ view: rawView }, resolvedSearchParams] = await Promise.all([params, searchParams]);
  const view = parseTaskLibraryView(rawView);
  if (!view) redirect("/tasks/today");

  const query = firstValue(resolvedSearchParams.query)?.trim().slice(0, 200) ?? "";
  const rawPriorities = Array.isArray(resolvedSearchParams.priority)
    ? resolvedSearchParams.priority
    : resolvedSearchParams.priority
      ? [resolvedSearchParams.priority]
      : [];
  const priorities = [
    ...new Set(
      rawPriorities.filter((value): value is Priority =>
        ["none", "low", "medium", "high"].includes(value)
      )
    )
  ];
  const rawListIds = Array.isArray(resolvedSearchParams.list)
    ? resolvedSearchParams.list
    : resolvedSearchParams.list
      ? [resolvedSearchParams.list]
      : [];
  const listIds = [...new Set(rawListIds.filter((value) => UUID_PATTERN.test(value)))].slice(
    0,
    100
  );
  const includeDescendants = firstValue(resolvedSearchParams.includeDescendants) === "1";
  const placement = enumValue<TaskLibraryPlacementFilter>(
    firstValue(resolvedSearchParams.placement),
    ["any", "unscheduled", "planned", "backlog"],
    "any"
  );
  const due = enumValue<TaskLibraryDueFilter>(
    firstValue(resolvedSearchParams.due),
    ["any", "none", "overdue", "today", "upcoming"],
    "any"
  );
  const plannedDate = dateCriterion(resolvedSearchParams, "planned");
  const dueDate = dateCriterion(resolvedSearchParams, "dueDate");
  const completion = enumValue<"any" | "active" | "completed">(
    firstValue(resolvedSearchParams.completion),
    ["any", "active", "completed"],
    "any"
  );
  const rawLabels = Array.isArray(resolvedSearchParams.label)
    ? resolvedSearchParams.label
    : resolvedSearchParams.label
      ? [resolvedSearchParams.label]
      : [];
  const labelIds = [...new Set(rawLabels.filter((value) => UUID_PATTERN.test(value)))].slice(
    0,
    100
  );
  const labelMatch = enumValue<"any" | "all">(
    firstValue(resolvedSearchParams.labelMatch),
    ["any", "all"],
    "any"
  );
  const sort = enumValue<TaskLibrarySort>(
    firstValue(resolvedSearchParams.sort),
    [
      "default",
      "title_asc",
      "planned_asc",
      "due_asc",
      "priority_desc",
      "status_asc",
      "completed_desc",
      "created_desc"
    ],
    "default"
  );
  const savedViewCandidate = firstValue(resolvedSearchParams.saved);
  const savedViewId =
    savedViewCandidate && UUID_PATTERN.test(savedViewCandidate) ? savedViewCandidate : undefined;
  const initialPageCount = taskLibraryPageCount(firstValue(resolvedSearchParams.pages));
  await connection();
  const payload = await loadPlannerShell(new Headers(await headers())).catch((error) => {
    if (error instanceof PlannerAuthenticationError) {
      redirect(`/sign-in?returnTo=${encodeURIComponent(`/tasks/${view}`)}`);
    }
    throw error;
  });
  const workSourceConfig = resolveWorkSourceRolloutState(process.env, payload.user.id);

  return (
    <TasksClient
      key={[
        payload.user.id,
        payload.timezone,
        payload.today,
        view,
        query,
        priorities.join(","),
        listIds.join(","),
        placement,
        due,
        plannedDate ? JSON.stringify(plannedDate) : "",
        dueDate ? JSON.stringify(dueDate) : "",
        completion,
        labelIds.join(","),
        labelMatch,
        sort,
        savedViewId,
        initialPageCount
      ].join(":")}
      initialTasks={payload.tasks}
      aiTaskSuggestionsEnabled={payload.mode === "live" && isAiTaskSuggestionsEnabled()}
      automaticDurationEnabled={payload.automaticDurationEnabled}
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
      initialView={view}
      initialQuery={query}
      initialPriorities={priorities}
      initialListIds={listIds}
      initialIncludeDescendants={includeDescendants}
      initialPlacement={placement}
      initialDue={due}
      initialPlannedDate={plannedDate}
      initialDueDate={dueDate}
      initialCompletion={completion}
      initialLabelIds={labelIds}
      initialLabelMatch={labelMatch}
      initialSort={sort}
      initialSavedViewId={savedViewId}
      initialPageCount={initialPageCount}
      today={payload.today}
      timeZone={payload.timezone}
      mode={payload.mode}
      entitlement={payload.entitlement}
      user={{
        id: payload.user.id,
        name: payload.user.name ?? payload.user.email,
        email: payload.user.email
      }}
      offlineReplicaOwnerId={payload.mode === "live" ? payload.user.id : null}
      offlineReplicaSessionBinding={
        payload.mode === "live"
          ? createPlannerSyncScopeToken(payload.user.id, payload.sessionId)
          : null
      }
    />
  );
}
