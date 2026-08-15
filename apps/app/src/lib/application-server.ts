import { createHmac } from "node:crypto";

import {
  ApplicationError,
  conflictError,
  createApplicationService,
  createTrustedBrowserPrincipal,
  taskNotFoundError,
  type ApplicationAccountPort,
  type ApplicationPorts,
  type ApplicationPrincipal,
  type ApplicationTaskListQuery,
  type ApplicationTaskPort,
  type ApplicationTaskRecord,
  type ExactTaskList,
  type UredanApplicationService,
  type TaskPlacement
} from "@uredan/application";
import { evaluateEntitlement } from "@uredan/billing";
import {
  addCalendarDays,
  createProfileRepository,
  createSubscriptionRepository,
  createTaskRepository,
  TaskConflictError,
  TaskNotFoundError,
  type ReminderTimezoneResolution,
  type Task
} from "@uredan/db";

import { resolveReminderLocalDateTime } from "./advanced-task-persistence";
import { requestNow } from "./clock";
import { requestedTimezone, PlannerAuthenticationError } from "./planner-server";
import type { PlannerTask } from "./planner";
import { getBillingMode, getViewerSession } from "./runtime";

function applicationPlacement(task: Task): TaskPlacement {
  if (task.plannedDate !== null) {
    return { kind: "date", plannedDate: task.plannedDate };
  }
  if (task.backlogWeekStart !== null) {
    return { kind: "backlog", backlogWeekStart: task.backlogWeekStart };
  }
  return { kind: "braindump" };
}

function repositoryPlacement(placement: TaskPlacement): {
  plannedDate: string | null;
  backlogWeekStart: string | null;
} {
  switch (placement.kind) {
    case "date":
      return { plannedDate: placement.plannedDate, backlogWeekStart: null };
    case "backlog":
      return { plannedDate: null, backlogWeekStart: placement.backlogWeekStart };
    case "braindump":
      return { plannedDate: null, backlogWeekStart: null };
  }
}

function applicationTask(task: Task): ApplicationTaskRecord {
  return {
    id: task.id,
    title: task.title,
    notes: task.notes,
    plannedMinutes: task.plannedMinutes,
    priority: task.priority,
    placement: applicationPlacement(task),
    completedAt: task.completedAt,
    rolloverCount: task.rolloverCount,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt
  };
}

export function legacyPlannerTask(task: Task): PlannerTask {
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
    sortKey: task.sortKey,
    createdAt: task.createdAt.toISOString()
  };
}

async function mapTaskRepositoryError<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof TaskNotFoundError) throw taskNotFoundError();
    if (error instanceof TaskConflictError) throw conflictError(error.message);
    throw error;
  }
}

function cursorSecret(): string {
  const secret = process.env.RATE_LIMIT_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error("Application cursor signing is unavailable.");
  }
  return secret;
}

function cursorDigest(secret: string, purpose: string, ...values: string[]): string {
  const hash = createHmac("sha256", secret).update("uredan-task-list-v1").update("\0");
  hash.update(purpose);
  for (const value of values) hash.update("\0").update(value);
  return hash.digest("base64url");
}

function queryFingerprint(input: ApplicationTaskListQuery, secret: string): string {
  return cursorDigest(
    secret,
    "query",
    JSON.stringify({
      filter: input.filter,
      completed: input.completed ?? null,
      query: input.query ?? null
    })
  );
}

function taskCursor(ownerId: string, taskId: string, fingerprint: string, secret: string): string {
  const task = cursorDigest(secret, "task", ownerId, fingerprint, taskId);
  const signature = cursorDigest(secret, "cursor", fingerprint, task);
  return `${task}.${signature}`;
}

function matchesPlacement(task: Task, placement: TaskPlacement): boolean {
  const expected = repositoryPlacement(placement);
  return (
    task.plannedDate === expected.plannedDate && task.backlogWeekStart === expected.backlogWeekStart
  );
}

function matchesRange(
  task: Task,
  startDate: string,
  endDate: string,
  includeBraindump: boolean
): boolean {
  if (task.plannedDate !== null) {
    return task.plannedDate >= startDate && task.plannedDate <= endDate;
  }
  if (task.backlogWeekStart !== null) {
    return (
      task.backlogWeekStart <= endDate && addCalendarDays(task.backlogWeekStart, 6) >= startDate
    );
  }
  return includeBraindump;
}

function filterTasks(tasks: Task[], input: ApplicationTaskListQuery): Task[] {
  const query = input.query?.toLocaleLowerCase("en");
  return tasks.filter((task) => {
    if (input.completed !== undefined && (task.completedAt !== null) !== input.completed) {
      return false;
    }
    if (
      query &&
      !task.title.toLocaleLowerCase("en").includes(query) &&
      !task.notes?.toLocaleLowerCase("en").includes(query)
    ) {
      return false;
    }
    switch (input.filter.kind) {
      case "all":
        return true;
      case "braindump":
        return task.plannedDate === null && task.backlogWeekStart === null;
      case "placement":
        return matchesPlacement(task, input.filter.placement);
      case "range":
        return matchesRange(
          task,
          input.filter.startDate,
          input.filter.endDate,
          input.filter.includeBraindump
        );
    }
  });
}

function createTaskPort(): {
  port: ApplicationTaskPort;
  repository: ReturnType<typeof createTaskRepository>;
} {
  const repository = createTaskRepository();
  const port: ApplicationTaskPort = {
    async list(ownerId, input) {
      const all = await repository.getAllForOwner(ownerId);
      const filtered = filterTasks(all, input);
      const secret = cursorSecret();
      const fingerprint = queryFingerprint(input, secret);
      let start = 0;
      if (input.cursor) {
        const [taskHash, signature, extra] = input.cursor.split(".");
        if (
          !taskHash ||
          !signature ||
          extra ||
          signature !== cursorDigest(secret, "cursor", fingerprint, taskHash)
        ) {
          throw conflictError("The task-list cursor is no longer valid.");
        }
        const cursorIndex = filtered.findIndex(
          (task) => taskCursor(ownerId, task.id, fingerprint, secret).split(".")[0] === taskHash
        );
        if (cursorIndex < 0) throw conflictError("The task-list cursor is no longer valid.");
        start = cursorIndex + 1;
      }
      const page = filtered.slice(start, start + input.limit);
      const hasMore = start + page.length < filtered.length;
      return {
        tasks: page.map(applicationTask),
        nextCursor:
          hasMore && page.length > 0
            ? taskCursor(ownerId, page.at(-1)!.id, fingerprint, secret)
            : null
      };
    },

    async get(ownerId, taskId) {
      return applicationTaskOrNull(await repository.getById(ownerId, taskId));
    },

    async listPlacement(ownerId, placement) {
      return (await repository.getPlacement(ownerId, repositoryPlacement(placement))).map(
        applicationTask
      );
    },

    async create(ownerId, input) {
      return mapTaskRepositoryError(async () =>
        applicationTask(
          await repository.create(ownerId, {
            title: input.title,
            notes: input.notes,
            plannedMinutes: input.plannedMinutes,
            priority: input.priority,
            ...repositoryPlacement(input.placement)
          })
        )
      );
    },

    async update(ownerId, taskId, input) {
      const { placement, ...changes } = input;
      return mapTaskRepositoryError(async () =>
        applicationTask(
          await repository.update(ownerId, taskId, {
            ...changes,
            ...(placement === undefined ? {} : repositoryPlacement(placement))
          })
        )
      );
    },

    async setCompleted(ownerId, taskId, completed, now) {
      return mapTaskRepositoryError(async () =>
        applicationTask(await repository.setCompletion(ownerId, taskId, completed, now))
      );
    },

    async reorderExact(ownerId, lists) {
      return mapTaskRepositoryError(async () =>
        (
          await repository.reorder(ownerId, {
            lists: lists.map((list) => ({
              ...repositoryPlacement(list.placement),
              taskIds: list.taskIds
            }))
          })
        ).map(applicationTask)
      );
    },

    async delete(ownerId, taskId) {
      await mapTaskRepositoryError(() => repository.delete(ownerId, taskId));
    }
  };
  return { port, repository };
}

function applicationTaskOrNull(task: Task | null): ApplicationTaskRecord | null {
  return task ? applicationTask(task) : null;
}

function resolvePreferenceReminderTimezone(input: {
  localDate: string;
  localTime: string;
  timezone: string;
}): ReminderTimezoneResolution {
  const resolution = resolveReminderLocalDateTime(input);
  if (resolution.kind === "exact") {
    return { instant: new Date(resolution.instant), resolution: "exact" };
  }
  if (resolution.kind === "gap") {
    return {
      instant: new Date(resolution.firstValidInstant),
      resolution: "first_valid_after_gap"
    };
  }
  return {
    instant: new Date(resolution.earlierInstant),
    resolution: "earlier_ambiguous"
  };
}

function createAccountPort(requestHeaders: Headers, requestDate: Date): ApplicationAccountPort {
  const profiles = createProfileRepository();
  const subscriptions = createSubscriptionRepository();
  return {
    async getAccess(ownerId, now) {
      const profile = await profiles.ensureWithTrial({
        userId: ownerId,
        timezone: requestedTimezone(requestHeaders),
        now
      });
      const subscription = await subscriptions.getForOwner(ownerId);
      const entitlement = evaluateEntitlement({
        trialEndsAt: profile.trialEndsAt,
        subscription,
        unlimitedAlphaAccess: getBillingMode() === "disabled",
        now
      });
      return {
        timezone: profile.timezone,
        canRead: true,
        canWrite: entitlement.canWrite,
        entitlementState: entitlement.state,
        entitlementReason: entitlement.reason,
        expiresAt: entitlement.expiresAt
      };
    },

    rollover(ownerId, today, now) {
      return profiles.rolloverIncompleteTasks(ownerId, today, now);
    },

    async getPreferences(ownerId) {
      const profile =
        (await profiles.get(ownerId)) ??
        (await profiles.ensureWithTrial({
          userId: ownerId,
          timezone: requestedTimezone(requestHeaders),
          now: requestDate
        }));
      return {
        timezone: profile.timezone,
        colorMode: profile.colorMode,
        visualTheme: profile.visualTheme
      };
    },

    async updatePreferences(ownerId, input) {
      if (!(await profiles.get(ownerId))) {
        await profiles.ensureWithTrial({
          userId: ownerId,
          timezone: requestedTimezone(requestHeaders),
          now: requestDate
        });
      }
      let profile =
        input.timezone === undefined
          ? await profiles.updatePreferences(ownerId, input)
          : (
              await profiles.updateTimezoneAndSchedules(
                ownerId,
                input.timezone,
                resolvePreferenceReminderTimezone
              )
            ).profile;
      if (
        input.timezone !== undefined &&
        (input.colorMode !== undefined || input.visualTheme !== undefined)
      ) {
        profile = await profiles.updatePreferences(ownerId, {
          ...(input.colorMode === undefined ? {} : { colorMode: input.colorMode }),
          ...(input.visualTheme === undefined ? {} : { visualTheme: input.visualTheme })
        });
      }
      return {
        timezone: profile.timezone,
        colorMode: profile.colorMode,
        visualTheme: profile.visualTheme
      };
    },

    getWeeklyReviewCompletion(ownerId) {
      return profiles.getWeeklyReviewCompletion(ownerId);
    },

    completeWeeklyReview(ownerId, weekStart) {
      return profiles.completeWeeklyReview(ownerId, weekStart);
    }
  };
}

export interface ApplicationServerRuntime {
  readonly application: UredanApplicationService;
  readonly ports: ApplicationPorts;
  readonly repository: ReturnType<typeof createTaskRepository>;
}

export function createApplicationServerRuntime(
  requestHeaders: Headers,
  now = requestNow(requestHeaders)
): ApplicationServerRuntime {
  const tasks = createTaskPort();
  const ports: ApplicationPorts = {
    accounts: createAccountPort(requestHeaders, now),
    tasks: tasks.port
  };
  return {
    application: createApplicationService(ports, { now: () => now }),
    ports,
    repository: tasks.repository
  };
}

export async function getBrowserApplicationRuntime(requestHeaders: Headers): Promise<
  ApplicationServerRuntime & {
    principal: ApplicationPrincipal;
    ownerId: string;
  }
> {
  const session = await getViewerSession(requestHeaders);
  if (!session) throw new PlannerAuthenticationError();
  return {
    ...createApplicationServerRuntime(requestHeaders),
    ownerId: session.user.id,
    principal: createTrustedBrowserPrincipal(session.user.id)
  };
}

export async function legacyTasksForOwner(
  runtime: ApplicationServerRuntime,
  ownerId: string,
  taskIds?: readonly string[]
): Promise<PlannerTask[]> {
  const tasks = await runtime.repository.getAllForOwner(ownerId);
  if (!taskIds) return tasks.map(legacyPlannerTask);
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  return taskIds.flatMap((taskId) => {
    const task = taskById.get(taskId);
    return task ? [legacyPlannerTask(task)] : [];
  });
}

export function applicationRouteError(error: unknown): Response | null {
  if (!(error instanceof ApplicationError)) return null;

  switch (error.code) {
    case "AUTHENTICATION_REQUIRED":
      return Response.json({ error: "Authentication is required." }, { status: 401 });
    case "PERMISSION_DENIED":
    case "READ_ONLY":
      return Response.json({ error: error.message }, { status: 403 });
    case "INVALID_INPUT":
      return Response.json({ error: "The request was not valid." }, { status: 400 });
    case "NOT_FOUND":
      return Response.json({ error: "The task was not found." }, { status: 404 });
    case "CONFLICT":
      return Response.json({ error: error.message }, { status: 409 });
    case "RATE_LIMITED":
      return Response.json(
        { error: error.message },
        {
          status: 429,
          headers: {
            "Cache-Control": "no-store",
            ...(error.retryAfterSeconds === undefined
              ? {}
              : { "Retry-After": String(error.retryAfterSeconds) })
          }
        }
      );
    case "UNAVAILABLE":
    case "INTERNAL":
      return null;
  }
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function placementIdentity(placement: TaskPlacement): string {
  switch (placement.kind) {
    case "braindump":
      return "braindump";
    case "date":
      return `date:${placement.plannedDate}`;
    case "backlog":
      return `backlog:${placement.backlogWeekStart}`;
  }
}

async function readWholePlacement(
  application: UredanApplicationService,
  principal: ApplicationPrincipal,
  placement: TaskPlacement
): Promise<string[]> {
  const taskIds: string[] = [];
  let cursor: string | null = null;
  do {
    const page = await application.listTasks(principal, {
      filter: { kind: "placement", placement },
      limit: 100,
      cursor
    });
    taskIds.push(...page.tasks.map(({ id }) => id));
    cursor = page.nextCursor;
  } while (cursor);
  return taskIds;
}

export async function applyBrowserExactReorder(
  application: UredanApplicationService,
  principal: ApplicationPrincipal,
  requested: readonly ExactTaskList[]
): Promise<void> {
  const current = await Promise.all(
    requested.map(async ({ placement }) => ({
      placement,
      taskIds: await readWholePlacement(application, principal, placement)
    }))
  );
  const currentUnion = current.flatMap(({ taskIds }) => taskIds);
  const requestedUnion = requested.flatMap(({ taskIds }) => taskIds);
  if (
    currentUnion.length !== requestedUnion.length ||
    new Set(currentUnion).size !== currentUnion.length ||
    new Set(requestedUnion).size !== requestedUnion.length ||
    requestedUnion.some((taskId) => !currentUnion.includes(taskId))
  ) {
    throw conflictError("The affected task lists changed. Refresh them and try the reorder again.");
  }
  if (
    current.every(({ placement, taskIds }) => {
      const expected = requested.find(
        (candidate) => placementIdentity(candidate.placement) === placementIdentity(placement)
      );
      return expected !== undefined && sameIds(taskIds, expected.taskIds);
    })
  ) {
    return;
  }

  const candidates = requestedUnion.filter((taskId) => {
    const sourceIndex = current.findIndex(({ taskIds }) => taskIds.includes(taskId));
    const targetIndex = requested.findIndex(({ taskIds }) => taskIds.includes(taskId));
    if (sourceIndex < 0 || targetIndex < 0) return false;
    const simulated = current.map(({ placement, taskIds }) => ({
      placement,
      taskIds: taskIds.filter((id) => id !== taskId)
    }));
    const requestedIndex = requested[targetIndex]!.taskIds.indexOf(taskId);
    simulated[targetIndex]!.taskIds.splice(requestedIndex, 0, taskId);
    return simulated.every(({ placement, taskIds }) => {
      const expected = requested.find(
        (candidate) => placementIdentity(candidate.placement) === placementIdentity(placement)
      );
      return expected !== undefined && sameIds(taskIds, expected.taskIds);
    });
  });
  if (candidates.length === 0) {
    throw conflictError("The requested reorder is not a single semantic task move.");
  }

  const taskId =
    candidates.find((candidate) => {
      const source = current.find(({ taskIds }) => taskIds.includes(candidate));
      const target = requested.find(({ taskIds }) => taskIds.includes(candidate));
      return (
        source &&
        target &&
        placementIdentity(source.placement) !== placementIdentity(target.placement)
      );
    }) ?? candidates[0]!;
  const source = current.find(({ taskIds }) => taskIds.includes(taskId))!;
  const target = requested.find(({ taskIds }) => taskIds.includes(taskId))!;
  const targetIndex = target.taskIds.indexOf(taskId);
  const anchors = {
    afterId: targetIndex > 0 ? target.taskIds[targetIndex - 1]! : null,
    beforeId: targetIndex + 1 < target.taskIds.length ? target.taskIds[targetIndex + 1]! : null
  };

  if (placementIdentity(source.placement) === placementIdentity(target.placement)) {
    await application.reorderTask(principal, { taskId, ...anchors });
  } else {
    await application.moveTask(principal, {
      taskId,
      placement: target.placement,
      ...anchors
    });
  }
}
