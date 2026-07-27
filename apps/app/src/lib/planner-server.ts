import { evaluateEntitlement, type Entitlement } from "@nunc/billing";
import {
  createProfileRepository,
  createSubscriptionRepository,
  createTaskRepository,
  type Profile,
  type Subscription,
  type Task
} from "@nunc/db";

import { createDemoTasks, type EntitlementView, type PlannerTask } from "./planner";
import { getViewerSession, isMockAuthMode } from "./runtime";

export type PlannerViewer = {
  id: string;
  email: string;
  name: string;
  image: string | null;
};

export type PlannerPayload = {
  mode: "mock" | "live";
  user: PlannerViewer;
  tasks: PlannerTask[];
  entitlement: EntitlementView;
  timezone: string;
  startDate: string;
};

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
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
}

function requestedTimezone(requestHeaders: Headers): string | undefined {
  const cookie = requestHeaders.get("cookie");
  const encodedValue = cookie
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("nunc_timezone="))
    ?.slice("nunc_timezone=".length);
  if (!encodedValue) return undefined;

  try {
    const value = decodeURIComponent(encodedValue);
    new Intl.DateTimeFormat("en", { timeZone: value }).format();
    return value;
  } catch {
    return undefined;
  }
}

function serializeTask(task: Task): PlannerTask {
  return {
    id: task.id,
    title: task.title,
    notes: task.notes ?? undefined,
    plannedMinutes: task.plannedMinutes ?? undefined,
    priority: task.priority,
    plannedDate: task.plannedDate,
    completed: task.completedAt !== null,
    rolloverCount: task.rolloverCount,
    sortKey: task.sortKey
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

async function getLiveContext(requestHeaders: Headers, now = new Date()) {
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
  await profileRepository.rolloverIncompleteTasks(session.user.id, today, now);

  const subscription = await subscriptionRepository.getForOwner(session.user.id);
  const entitlement = evaluateEntitlement({
    trialEndsAt: profile.trialEndsAt,
    subscription,
    now
  });

  return {
    session,
    profile,
    subscription,
    entitlement,
    today,
    taskRepository: createTaskRepository()
  };
}

export async function loadPlanner(
  requestHeaders: Headers,
  requestedStartDate?: string,
  now = new Date()
): Promise<PlannerPayload> {
  if (isMockAuthMode()) {
    const session = await getViewerSession(requestHeaders);
    if (!session) throw new PlannerAuthenticationError();
    const timezone =
      requestedTimezone(requestHeaders) ??
      Intl.DateTimeFormat().resolvedOptions().timeZone ??
      "UTC";
    const startDate = requestedStartDate ?? localDate(now, timezone);

    return {
      mode: "mock",
      user: {
        id: session.user.id,
        email: session.user.email,
        name: session.user.name ?? session.user.email,
        image: session.user.image
      },
      tasks: createDemoTasks(startDate),
      entitlement: {
        state: "trialing",
        canWrite: true,
        trialEndsAt: new Date(now.getTime() + 72 * 60 * 60 * 1000).toISOString()
      },
      timezone,
      startDate
    };
  }

  const context = await getLiveContext(requestHeaders, now);
  const startDate = requestedStartDate ?? context.today;
  const tasks = await context.taskRepository.getPlannerRange(context.session.user.id, {
    startDate,
    days: 7
  });

  return {
    mode: "live",
    user: {
      id: context.session.user.id,
      email: context.session.user.email,
      name: context.session.user.name ?? context.session.user.email,
      image: context.session.user.image
    },
    tasks: tasks.map(serializeTask),
    entitlement: entitlementView(context.profile, context.subscription, context.entitlement),
    timezone: context.profile.timezone,
    startDate
  };
}

export async function getWritablePlannerContext(requestHeaders: Headers) {
  const context = await getLiveContext(requestHeaders);
  if (!context.entitlement.canWrite) throw new PlannerReadOnlyError();
  return context;
}

export async function getReadablePlannerContext(requestHeaders: Headers) {
  return getLiveContext(requestHeaders);
}

export { localDate, requestedTimezone, serializeTask };
