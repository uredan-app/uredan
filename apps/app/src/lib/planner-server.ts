import { evaluateEntitlement, type Entitlement } from "@uredan/billing";
import { normalizeAppearancePreferences, type AppearancePreferences } from "@uredan/brand";
import {
  createProfileRepository,
  createSubscriptionRepository,
  createTaskRepository,
  positionKeyFromLegacySortKey,
  type Profile,
  type Subscription,
  type Task
} from "@uredan/db";

import { requestNow } from "./clock";
import {
  createDemoTasks,
  getPlannerWeekStart,
  type EntitlementView,
  type PlannerTask
} from "./planner";
import type { PlannerSyncResponse, SyncTask } from "./planner-sync-protocol";
import { getBillingMode, getViewerSession, isMockAuthMode } from "./runtime";
import { dateInTimeZone } from "./zoned-date";

const MAX_OFFLINE_ACCESS_MS = 30 * 24 * 60 * 60 * 1000;

export type PlannerViewer = {
  id: string;
  email: string;
  name: string;
  image: string | null;
};

export type PlannerPayload = {
  mode: "mock" | "live";
  sessionId: string;
  user: PlannerViewer;
  tasks: PlannerTask[];
  entitlement: EntitlementView;
  appearance: AppearancePreferences;
  timezone: string;
  startDate: string;
  today: string;
  offlineAccessEndsAt: string;
};

export type SyncEntitlementView = PlannerSyncResponse["entitlement"];

export class PlannerAuthenticationError extends Error {
  constructor() {
    super("Authentication is required.");
    this.name = "PlannerAuthenticationError";
  }
}

export class PlannerReadOnlyError extends Error {
  constructor() {
    super("Your planner is read-only. Choose a plan to continue making changes.");
    this.name = "PlannerReadOnlyError";
  }
}

function localDate(now: Date, timezone: string): string {
  return dateInTimeZone(now, timezone);
}

function offlineAccessEndsAt(sessionExpiresAt: Date | null, now: Date): string {
  const leaseEnd = now.getTime() + MAX_OFFLINE_ACCESS_MS;
  return new Date(Math.min(sessionExpiresAt?.getTime() ?? leaseEnd, leaseEnd)).toISOString();
}

function requestedTimezone(requestHeaders: Headers): string | undefined {
  const cookie = requestHeaders.get("cookie");
  const cookieParts = cookie?.split(";").map((part) => part.trim()) ?? [];
  const encodedValue = ["uredan_timezone", "nunc_timezone"]
    .map((name) => {
      const prefix = `${name}=`;
      return cookieParts.find((part) => part.startsWith(prefix))?.slice(prefix.length);
    })
    .find(Boolean);
  if (!encodedValue) return undefined;

  try {
    const value = decodeURIComponent(encodedValue);
    new Intl.DateTimeFormat("en", { timeZone: value }).format();
    return value;
  } catch {
    return undefined;
  }
}

function requestedAppearance(requestHeaders: Headers): AppearancePreferences {
  const cookie = requestHeaders.get("cookie");
  const cookieParts = cookie?.split(";").map((part) => part.trim()) ?? [];
  const cookieValue = (...names: string[]) => {
    const encodedValue = names
      .map((name) => {
        const prefix = `${name}=`;
        return cookieParts.find((part) => part.startsWith(prefix))?.slice(prefix.length);
      })
      .find(Boolean);
    if (!encodedValue) return undefined;

    try {
      return decodeURIComponent(encodedValue);
    } catch {
      return undefined;
    }
  };

  return normalizeAppearancePreferences({
    colorMode: cookieValue("uredan_color_mode", "nunc_color_mode"),
    visualTheme: cookieValue("uredan_visual_theme", "nunc_visual_theme")
  });
}

function serializeTask(task: Task): PlannerTask {
  return {
    id: task.id,
    title: task.title,
    notes: task.notes ?? undefined,
    plannedMinutes: task.plannedMinutes ?? undefined,
    priority: task.priority,
    plannedDate: task.plannedDate,
    backlogWeekStart: task.backlogWeekStart,
    completed: task.completedAt !== null,
    rolloverCount: task.rolloverCount,
    sortKey: task.sortKey
  };
}

function serializeSyncTask(task: Task): SyncTask {
  if (task.revision === null) {
    throw new Error("Task sync metadata was not reconciled before serialization.");
  }

  return {
    id: task.id,
    title: task.title,
    notes: task.notes,
    plannedMinutes: task.plannedMinutes,
    priority: task.priority,
    plannedDate: task.plannedDate,
    backlogWeekStart: task.backlogWeekStart,
    positionKey: task.positionKey ?? positionKeyFromLegacySortKey(task.sortKey),
    completedAt: task.completedAt?.toISOString() ?? null,
    rolloverCount: task.rolloverCount,
    revision: task.revision.toString(),
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString()
  };
}

function serializeSyncEntitlement(entitlement: Entitlement): SyncEntitlementView {
  const state =
    entitlement.state === "past_due_grace"
      ? "past_due"
      : entitlement.state === "canceling"
        ? "active"
        : entitlement.state === "read_only" && entitlement.reason === "trial_expired"
          ? "expired"
          : entitlement.state;

  return {
    state,
    canWrite: entitlement.canWrite,
    writeEndsAt: entitlement.expiresAt?.toISOString() ?? null
  };
}

function entitlementView(
  profile: Profile,
  subscription: Subscription | null,
  entitlement: Entitlement
): EntitlementView {
  const state =
    entitlement.state === "past_due_grace"
      ? "past_due"
      : entitlement.state === "canceling"
        ? "active"
        : entitlement.state === "read_only" && entitlement.reason === "trial_expired"
          ? "expired"
          : entitlement.state;

  return {
    state,
    canWrite: entitlement.canWrite,
    trialEndsAt: profile.trialEndsAt?.toISOString(),
    currentPeriodEnd: subscription?.currentPeriodEnd?.toISOString()
  };
}

async function getLiveContext(
  requestHeaders: Headers,
  now = requestNow(requestHeaders),
  rollover = true
) {
  const session = await getViewerSession(requestHeaders);
  if (!session) throw new PlannerAuthenticationError();

  const profileRepository = createProfileRepository();
  const subscriptionRepository = createSubscriptionRepository();
  const profile = await profileRepository.ensureWithTrial({
    userId: session.user.id,
    timezone: requestedTimezone(requestHeaders),
    now
  });
  const today = localDate(now, profile.timezone);
  if (rollover) {
    await profileRepository.rolloverIncompleteTasks(session.user.id, today, now);
  }

  const subscription = await subscriptionRepository.getForOwner(session.user.id);
  const entitlementSubscription = getBillingMode() === "disabled" ? null : subscription;
  const entitlement = evaluateEntitlement({
    trialEndsAt: profile.trialEndsAt,
    subscription: entitlementSubscription,
    now
  });

  return {
    now,
    session,
    profile,
    subscription,
    entitlement,
    today,
    profileRepository,
    taskRepository: createTaskRepository()
  };
}

export async function loadPlanner(
  requestHeaders: Headers,
  requestedStartDate?: string,
  now = requestNow(requestHeaders)
): Promise<PlannerPayload> {
  if (isMockAuthMode()) {
    const session = await getViewerSession(requestHeaders);
    if (!session) throw new PlannerAuthenticationError();
    const timezone =
      requestedTimezone(requestHeaders) ??
      Intl.DateTimeFormat().resolvedOptions().timeZone ??
      "UTC";
    const requestDate = localDate(now, timezone);
    const today = requestedStartDate ?? requestDate;
    const startDate = getPlannerWeekStart(today);
    const appearance = requestedAppearance(requestHeaders);

    return {
      mode: "mock",
      sessionId: session.session.id,
      user: {
        id: session.user.id,
        email: session.user.email,
        name: session.user.name ?? session.user.email,
        image: session.user.image
      },
      tasks: createDemoTasks(today),
      entitlement: {
        state: "trialing",
        canWrite: true,
        trialEndsAt: new Date(now.getTime() + 72 * 60 * 60 * 1000).toISOString()
      },
      appearance,
      timezone,
      startDate,
      today,
      offlineAccessEndsAt: offlineAccessEndsAt(session.session.expiresAt, now)
    };
  }

  const context = await getLiveContext(requestHeaders, now, true);
  const startDate = getPlannerWeekStart(requestedStartDate ?? context.today);
  const tasks = await context.taskRepository.getPlannerRange(context.session.user.id, {
    startDate,
    days: 7
  });
  const appearance = normalizeAppearancePreferences({
    colorMode: context.profile.colorMode,
    visualTheme: context.profile.visualTheme
  });

  return {
    mode: "live",
    sessionId: context.session.session.id,
    user: {
      id: context.session.user.id,
      email: context.session.user.email,
      name: context.session.user.name ?? context.session.user.email,
      image: context.session.user.image
    },
    tasks: tasks.map(serializeTask),
    entitlement: entitlementView(context.profile, context.subscription, context.entitlement),
    appearance,
    timezone: context.profile.timezone,
    startDate,
    today: context.today,
    offlineAccessEndsAt: offlineAccessEndsAt(context.session.session.expiresAt, now)
  };
}

export async function getWritablePlannerContext(
  requestHeaders: Headers,
  now = requestNow(requestHeaders)
) {
  const context = await getLiveContext(requestHeaders, now, false);
  if (!context.entitlement.canWrite) throw new PlannerReadOnlyError();
  await context.profileRepository.rolloverIncompleteTasks(
    context.session.user.id,
    context.today,
    now
  );
  return context;
}

export async function getReadablePlannerContext(
  requestHeaders: Headers,
  now = requestNow(requestHeaders)
) {
  return getLiveContext(requestHeaders, now, true);
}

export {
  localDate,
  requestedAppearance,
  requestedTimezone,
  serializeSyncEntitlement,
  serializeSyncTask,
  serializeTask
};
