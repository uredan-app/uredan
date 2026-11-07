import { z } from "zod";

import type { CapabilityId } from "./capabilities";
import {
  ApplicationError,
  conflictError,
  invalidInputError,
  readOnlyError,
  taskNotFoundError
} from "./errors";
import { assertApplicationPrincipal, type ApplicationPrincipal } from "./principal";
import type {
  ApplicationAccessRecord,
  ApplicationPorts,
  ApplicationPreferenceRecord,
  ApplicationServiceOptions,
  ApplicationTaskListQuery,
  ApplicationTaskRecord,
  ExactTaskList
} from "./ports";
import {
  colorModeSchema,
  ianaTimezoneSchema,
  preferencesGetInputSchema,
  preferencesOutputSchema,
  preferencesSchema,
  preferencesUpdateInputSchema,
  weeklyReviewCompleteInputSchema,
  weeklyReviewCompleteOutputSchema,
  weeklyReviewStatusInputSchema,
  weeklyReviewStatusOutputSchema,
  taskAtomicUpdateInputSchema,
  taskCreateInputSchema,
  taskDeleteInputSchema,
  taskDeleteOutputSchema,
  taskGetInputSchema,
  taskGetOutputSchema,
  taskMoveInputSchema,
  taskMutationOutputSchema,
  taskReorderInputSchema,
  taskSchema,
  tasksListInputSchema,
  tasksListOutputSchema,
  taskSetCompletedInputSchema,
  taskUpdateInputSchema,
  visualThemeSchema,
  type NormalizedTaskMoveInput,
  type NormalizedTaskReorderInput,
  type PreferencesGetInput,
  type PreferencesOutput,
  type PreferencesUpdateInput,
  type WeeklyReviewCompleteInput,
  type WeeklyReviewCompleteOutput,
  type WeeklyReviewStatusInput,
  type WeeklyReviewStatusOutput,
  type Task,
  type TaskAtomicUpdateInput,
  type TaskCreateInput,
  type TaskDeleteInput,
  type TaskDeleteOutput,
  type TaskGetInput,
  type TaskGetOutput,
  type TaskMoveInput,
  type TaskMutationOutput,
  type TaskPlacement,
  type TaskReorderInput,
  type TasksListInput,
  type TasksListOutput,
  type TaskSetCompletedInput,
  type TaskUpdateInput
} from "./schemas";

const accessRecordSchema = z
  .object({
    timezone: ianaTimezoneSchema,
    canRead: z.boolean(),
    canWrite: z.boolean(),
    entitlementState: z.enum(["trialing", "active", "canceling", "past_due_grace", "read_only"]),
    entitlementReason: z.enum([
      "alpha",
      "trial",
      "paid",
      "canceling",
      "payment_grace",
      "trial_expired",
      "subscription_inactive"
    ]),
    expiresAt: z.date().nullable()
  })
  .strict();

type PreparedTaskContext = {
  now: Date;
  today: string;
  timezone: string;
  readOnly: boolean;
  access: ApplicationAccessRecord;
};

export interface CapabilityInputMap {
  "tasks.list": TasksListInput;
  "tasks.get": TaskGetInput;
  "tasks.create": TaskCreateInput;
  "tasks.update": TaskUpdateInput;
  "tasks.set_completion": TaskSetCompletedInput;
  "tasks.move": TaskMoveInput;
  "tasks.reorder": TaskReorderInput;
  "tasks.delete": TaskDeleteInput;
  "preferences.read": PreferencesGetInput;
  "preferences.update": PreferencesUpdateInput;
  "weeklyreview.status": WeeklyReviewStatusInput;
  "weeklyreview.complete": WeeklyReviewCompleteInput;
}

export interface CapabilityOutputMap {
  "tasks.list": TasksListOutput;
  "tasks.get": TaskGetOutput;
  "tasks.create": TaskMutationOutput;
  "tasks.update": TaskMutationOutput;
  "tasks.set_completion": TaskMutationOutput;
  "tasks.move": TaskMutationOutput;
  "tasks.reorder": TaskMutationOutput;
  "tasks.delete": TaskDeleteOutput;
  "preferences.read": PreferencesOutput;
  "preferences.update": PreferencesOutput;
  "weeklyreview.status": WeeklyReviewStatusOutput;
  "weeklyreview.complete": WeeklyReviewCompleteOutput;
}

export interface UredanApplicationService {
  listTasks(principal: ApplicationPrincipal, input: TasksListInput): Promise<TasksListOutput>;
  getTask(principal: ApplicationPrincipal, input: TaskGetInput): Promise<TaskGetOutput>;
  createTask(principal: ApplicationPrincipal, input: TaskCreateInput): Promise<TaskMutationOutput>;
  updateTask(principal: ApplicationPrincipal, input: TaskUpdateInput): Promise<TaskMutationOutput>;
  /**
   * Preserves the browser PATCH contract's single content-and-placement
   * transaction. It is intentionally not registered as an MCP capability.
   */
  updateTaskAtomically(
    principal: ApplicationPrincipal,
    input: TaskAtomicUpdateInput
  ): Promise<TaskMutationOutput>;
  setTaskCompleted(
    principal: ApplicationPrincipal,
    input: TaskSetCompletedInput
  ): Promise<TaskMutationOutput>;
  moveTask(principal: ApplicationPrincipal, input: TaskMoveInput): Promise<TaskMutationOutput>;
  reorderTask(
    principal: ApplicationPrincipal,
    input: TaskReorderInput
  ): Promise<TaskMutationOutput>;
  deleteTask(principal: ApplicationPrincipal, input: TaskDeleteInput): Promise<TaskDeleteOutput>;
  getPreferences(
    principal: ApplicationPrincipal,
    input?: PreferencesGetInput
  ): Promise<PreferencesOutput>;
  updatePreferences(
    principal: ApplicationPrincipal,
    input: PreferencesUpdateInput
  ): Promise<PreferencesOutput>;
  getWeeklyReviewStatus(
    principal: ApplicationPrincipal,
    input?: WeeklyReviewStatusInput
  ): Promise<WeeklyReviewStatusOutput>;
  completeWeeklyReview(
    principal: ApplicationPrincipal,
    input: WeeklyReviewCompleteInput
  ): Promise<WeeklyReviewCompleteOutput>;
  execute<Id extends CapabilityId>(
    capabilityId: Id,
    principal: ApplicationPrincipal,
    input: CapabilityInputMap[Id]
  ): Promise<CapabilityOutputMap[Id]>;
}

function parseInput<Schema extends z.ZodType>(schema: Schema, input: unknown): z.output<Schema> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw invalidInputError(parsed.error);
  return parsed.data;
}

function parseOutput<Schema extends z.ZodType>(schema: Schema, output: unknown): z.output<Schema> {
  const parsed = schema.safeParse(output);
  if (!parsed.success) {
    throw new ApplicationError("INTERNAL", "The operation returned an invalid result.", {
      cause: parsed.error
    });
  }
  return parsed.data;
}

async function callPort<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ApplicationError) throw error;
    throw new ApplicationError("INTERNAL", "The operation could not be completed.", {
      cause: error
    });
  }
}

function localDate(now: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value;
  const year = value("year");
  const month = value("month");
  const day = value("day");
  if (!year || !month || !day) {
    throw new ApplicationError("INTERNAL", "The local planner date could not be resolved.");
  }
  return `${year}-${month}-${day}`;
}

function addCalendarDays(value: string, days: number): string {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function plannerWeekStart(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return addCalendarDays(value, -daysSinceMonday);
}

function placementKey(placement: TaskPlacement): string {
  switch (placement.kind) {
    case "braindump":
      return "braindump";
    case "date":
      return `date:${placement.plannedDate}`;
    case "backlog":
      return `backlog:${placement.backlogWeekStart}`;
  }
}

function samePlacement(left: TaskPlacement, right: TaskPlacement): boolean {
  return placementKey(left) === placementKey(right);
}

function serializeTask(record: ApplicationTaskRecord): Task {
  try {
    return parseOutput(taskSchema, {
      id: record.id,
      title: record.title,
      notes: record.notes,
      plannedMinutes: record.plannedMinutes,
      priority: record.priority,
      placement: record.placement,
      completed: record.completedAt !== null,
      completedAt: record.completedAt?.toISOString() ?? null,
      rolloverCount: record.rolloverCount,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString()
    });
  } catch (error) {
    if (error instanceof ApplicationError) throw error;
    throw new ApplicationError("INTERNAL", "The task adapter returned an invalid task.", {
      cause: error
    });
  }
}

function canonicalPreferences(record: ApplicationPreferenceRecord) {
  const timezone = ianaTimezoneSchema.safeParse(record.timezone);
  if (!timezone.success) {
    throw new ApplicationError("INTERNAL", "The saved timezone is invalid.", {
      cause: timezone.error
    });
  }

  const colorMode = colorModeSchema.safeParse(record.colorMode);
  const visualTheme = visualThemeSchema.safeParse(record.visualTheme);
  return parseOutput(preferencesSchema, {
    timezone: timezone.data,
    colorMode: colorMode.success ? colorMode.data : "system",
    visualTheme: visualTheme.success ? visualTheme.data : "neutral"
  });
}

function insertAtAnchors(
  taskId: string,
  orderedTaskIds: readonly string[],
  beforeId: string | null,
  afterId: string | null
): string[] {
  if (new Set(orderedTaskIds).size !== orderedTaskIds.length) {
    throw new ApplicationError("INTERNAL", "The task adapter returned duplicate list entries.");
  }

  const destination = orderedTaskIds.filter((candidate) => candidate !== taskId);
  const beforeIndex = beforeId === null ? -1 : destination.indexOf(beforeId);
  const afterIndex = afterId === null ? -1 : destination.indexOf(afterId);

  if ((beforeId !== null && beforeIndex < 0) || (afterId !== null && afterIndex < 0)) {
    throw conflictError("An ordering anchor is no longer in the destination list.");
  }

  let insertionIndex = destination.length;
  if (beforeId !== null && afterId !== null) {
    if (afterIndex + 1 !== beforeIndex) {
      throw conflictError("The ordering anchors are no longer adjacent.");
    }
    insertionIndex = beforeIndex;
  } else if (beforeId !== null) {
    insertionIndex = beforeIndex;
  } else if (afterId !== null) {
    insertionIndex = afterIndex + 1;
  }

  const result = [...destination];
  result.splice(insertionIndex, 0, taskId);
  return result;
}

export function createApplicationService(
  ports: ApplicationPorts,
  options: ApplicationServiceOptions = {}
): UredanApplicationService {
  const now = options.now ?? (() => new Date());

  async function prepareWeeklyReviewContext(
    principal: ApplicationPrincipal,
    scope: "preferences:read" | "preferences:write"
  ): Promise<{ currentWeekStart: string }> {
    assertApplicationPrincipal(principal);
    principal.requireScope(scope);
    const requestNow = now();
    if (!(requestNow instanceof Date) || Number.isNaN(requestNow.getTime())) {
      throw new ApplicationError("INTERNAL", "The application clock returned an invalid instant.");
    }
    const preferences = await callPort(() => ports.accounts.getPreferences(principal.subject));
    const timezone = ianaTimezoneSchema.safeParse(preferences.timezone);
    if (!timezone.success) {
      throw new ApplicationError("INTERNAL", "The saved timezone is invalid.", {
        cause: timezone.error
      });
    }
    return {
      currentWeekStart: plannerWeekStart(localDate(requestNow, timezone.data))
    };
  }

  async function prepareTaskContext(
    principal: ApplicationPrincipal,
    scope: "tasks:read" | "tasks:write" | "tasks:delete",
    write: boolean
  ): Promise<PreparedTaskContext> {
    assertApplicationPrincipal(principal);
    principal.requireScope(scope);
    const requestNow = now();
    if (!(requestNow instanceof Date) || Number.isNaN(requestNow.getTime())) {
      throw new ApplicationError("INTERNAL", "The application clock returned an invalid instant.");
    }
    const accessCandidate = await callPort(() =>
      ports.accounts.getAccess(principal.subject, requestNow)
    );
    const accessResult = accessRecordSchema.safeParse(accessCandidate);
    if (!accessResult.success) {
      throw new ApplicationError("INTERNAL", "The account adapter returned invalid access.", {
        cause: accessResult.error
      });
    }
    const access = accessResult.data;
    if (!access.canRead) {
      throw new ApplicationError("PERMISSION_DENIED", "Planner access is unavailable.");
    }
    if (write && !access.canWrite) throw readOnlyError();

    const today = localDate(requestNow, access.timezone);
    await callPort(() => ports.accounts.rollover(principal.subject, today, requestNow));
    return {
      now: requestNow,
      today,
      timezone: access.timezone,
      readOnly: !access.canWrite,
      access
    };
  }

  async function orderedPlacement(
    principal: ApplicationPrincipal,
    placement: TaskPlacement
  ): Promise<ApplicationTaskRecord[]> {
    const records = await callPort(() => ports.tasks.listPlacement(principal.subject, placement));
    for (const record of records) {
      if (!samePlacement(record.placement, placement)) {
        throw new ApplicationError(
          "INTERNAL",
          "The task adapter returned a task from another placement."
        );
      }
      serializeTask(record);
    }
    return records;
  }

  async function taskAfterReorder(
    principal: ApplicationPrincipal,
    taskId: string,
    lists: ExactTaskList[]
  ): Promise<ApplicationTaskRecord> {
    const changed = await callPort(() => ports.tasks.reorderExact(principal.subject, lists));
    const task =
      changed.find((candidate) => candidate.id === taskId) ??
      (await callPort(() => ports.tasks.get(principal.subject, taskId)));
    if (!task) throw taskNotFoundError();
    return task;
  }

  async function placeTask(
    principal: ApplicationPrincipal,
    input: NormalizedTaskMoveInput | NormalizedTaskReorderInput,
    requestedPlacement?: TaskPlacement
  ): Promise<TaskMutationOutput> {
    const current = await callPort(() => ports.tasks.get(principal.subject, input.taskId));
    if (!current) throw taskNotFoundError();
    serializeTask(current);

    const sourcePlacement = current.placement;
    const targetPlacement = requestedPlacement ?? sourcePlacement;
    const source = await orderedPlacement(principal, sourcePlacement);
    if (!source.some(({ id }) => id === input.taskId)) {
      throw conflictError();
    }

    const sameList = samePlacement(sourcePlacement, targetPlacement);
    const destination = sameList ? source : await orderedPlacement(principal, targetPlacement);
    const destinationTaskIds = insertAtAnchors(
      input.taskId,
      destination.map(({ id }) => id),
      input.beforeId,
      input.afterId
    );

    const lists: ExactTaskList[] = sameList
      ? [{ placement: targetPlacement, taskIds: destinationTaskIds }]
      : [
          {
            placement: sourcePlacement,
            taskIds: source.filter(({ id }) => id !== input.taskId).map(({ id }) => id)
          },
          { placement: targetPlacement, taskIds: destinationTaskIds }
        ];

    const task = await taskAfterReorder(principal, input.taskId, lists);
    return parseOutput(taskMutationOutputSchema, { task: serializeTask(task) });
  }

  async function updateTaskRecord(
    principal: ApplicationPrincipal,
    parsed: z.output<typeof taskAtomicUpdateInputSchema>
  ): Promise<TaskMutationOutput> {
    await prepareTaskContext(principal, "tasks:write", true);
    const { taskId, ...changes } = parsed;
    const task = await callPort(() => ports.tasks.update(principal.subject, taskId, changes));
    return parseOutput(taskMutationOutputSchema, { task: serializeTask(task) });
  }

  const service: UredanApplicationService = {
    async listTasks(principal, input) {
      const parsed = parseInput(tasksListInputSchema, input);
      const context = await prepareTaskContext(principal, "tasks:read", false);
      const filter =
        parsed.filter.kind === "default"
          ? ({
              kind: "range",
              startDate: context.today,
              endDate: addCalendarDays(context.today, 6),
              includeBraindump: true
            } as const)
          : parsed.filter.kind === "today"
            ? ({
                kind: "placement",
                placement: { kind: "date", plannedDate: context.today }
              } as const)
            : parsed.filter;
      const query: ApplicationTaskListQuery = {
        filter,
        completed: parsed.completed,
        query: parsed.query,
        limit: parsed.limit,
        cursor: parsed.cursor
      };
      const page = await callPort(() => ports.tasks.list(principal.subject, query));
      return parseOutput(tasksListOutputSchema, {
        tasks: page.tasks.map(serializeTask),
        nextCursor: page.nextCursor,
        context: {
          today: context.today,
          timezone: context.timezone,
          readOnly: context.readOnly
        }
      });
    },

    async getTask(principal, input) {
      const parsed = parseInput(taskGetInputSchema, input);
      const context = await prepareTaskContext(principal, "tasks:read", false);
      const task = await callPort(() => ports.tasks.get(principal.subject, parsed.taskId));
      if (!task) throw taskNotFoundError();
      return parseOutput(taskGetOutputSchema, {
        task: serializeTask(task),
        context: {
          today: context.today,
          timezone: context.timezone,
          readOnly: context.readOnly
        }
      });
    },

    async createTask(principal, input) {
      const parsed = parseInput(taskCreateInputSchema, input);
      await prepareTaskContext(principal, "tasks:write", true);
      const task = await callPort(() => ports.tasks.create(principal.subject, parsed));
      return parseOutput(taskMutationOutputSchema, { task: serializeTask(task) });
    },

    async updateTask(principal, input) {
      const parsed = parseInput(taskUpdateInputSchema, input);
      return updateTaskRecord(principal, parsed);
    },

    async updateTaskAtomically(principal, input) {
      const parsed = parseInput(taskAtomicUpdateInputSchema, input);
      return updateTaskRecord(principal, parsed);
    },

    async setTaskCompleted(principal, input) {
      const parsed = parseInput(taskSetCompletedInputSchema, input);
      const context = await prepareTaskContext(principal, "tasks:write", true);
      const task = await callPort(() =>
        ports.tasks.setCompleted(principal.subject, parsed.taskId, parsed.completed, context.now)
      );
      return parseOutput(taskMutationOutputSchema, { task: serializeTask(task) });
    },

    async moveTask(principal, input) {
      const parsed = parseInput(taskMoveInputSchema, input);
      await prepareTaskContext(principal, "tasks:write", true);
      return placeTask(principal, parsed, parsed.placement);
    },

    async reorderTask(principal, input) {
      const parsed = parseInput(taskReorderInputSchema, input);
      await prepareTaskContext(principal, "tasks:write", true);
      return placeTask(principal, parsed);
    },

    async deleteTask(principal, input) {
      const parsed = parseInput(taskDeleteInputSchema, input);
      await prepareTaskContext(principal, "tasks:delete", true);
      await callPort(() => ports.tasks.delete(principal.subject, parsed.taskId));
      return parseOutput(taskDeleteOutputSchema, {
        deleted: true,
        taskId: parsed.taskId
      });
    },

    async getPreferences(principal, input = {}) {
      parseInput(preferencesGetInputSchema, input);
      assertApplicationPrincipal(principal);
      principal.requireScope("preferences:read");
      const preferences = await callPort(() => ports.accounts.getPreferences(principal.subject));
      return parseOutput(preferencesOutputSchema, {
        preferences: canonicalPreferences(preferences)
      });
    },

    async updatePreferences(principal, input) {
      const parsed = parseInput(preferencesUpdateInputSchema, input);
      assertApplicationPrincipal(principal);
      principal.requireScope("preferences:write");
      const preferences = await callPort(() =>
        ports.accounts.updatePreferences(principal.subject, parsed)
      );
      return parseOutput(preferencesOutputSchema, {
        preferences: canonicalPreferences(preferences)
      });
    },

    async getWeeklyReviewStatus(principal, input = {}) {
      parseInput(weeklyReviewStatusInputSchema, input);
      const { currentWeekStart } = await prepareWeeklyReviewContext(principal, "preferences:read");
      const completedWeekStart = await callPort(() =>
        ports.accounts.getWeeklyReviewCompletion(principal.subject)
      );
      return parseOutput(weeklyReviewStatusOutputSchema, {
        currentWeekStart,
        completedWeekStart
      });
    },

    async completeWeeklyReview(principal, input) {
      const parsed = parseInput(weeklyReviewCompleteInputSchema, input);
      const { currentWeekStart } = await prepareWeeklyReviewContext(principal, "preferences:write");
      if (parsed.reviewWeekStart !== currentWeekStart) {
        throw conflictError("This weekly review belongs to another week. Reload Planner.");
      }
      const completedWeekStart = await callPort(() =>
        ports.accounts.completeWeeklyReview(principal.subject, currentWeekStart)
      );
      return parseOutput(weeklyReviewCompleteOutputSchema, {
        completedWeekStart
      });
    },

    async execute<Id extends CapabilityId>(
      capabilityId: Id,
      principal: ApplicationPrincipal,
      input: CapabilityInputMap[Id]
    ): Promise<CapabilityOutputMap[Id]> {
      switch (capabilityId) {
        case "tasks.list":
          return (await service.listTasks(
            principal,
            input as TasksListInput
          )) as unknown as CapabilityOutputMap[Id];
        case "tasks.get":
          return (await service.getTask(
            principal,
            input as TaskGetInput
          )) as unknown as CapabilityOutputMap[Id];
        case "tasks.create":
          return (await service.createTask(
            principal,
            input as TaskCreateInput
          )) as unknown as CapabilityOutputMap[Id];
        case "tasks.update":
          return (await service.updateTask(
            principal,
            input as TaskUpdateInput
          )) as unknown as CapabilityOutputMap[Id];
        case "tasks.set_completion":
          return (await service.setTaskCompleted(
            principal,
            input as TaskSetCompletedInput
          )) as unknown as CapabilityOutputMap[Id];
        case "tasks.move":
          return (await service.moveTask(
            principal,
            input as TaskMoveInput
          )) as unknown as CapabilityOutputMap[Id];
        case "tasks.reorder":
          return (await service.reorderTask(
            principal,
            input as TaskReorderInput
          )) as unknown as CapabilityOutputMap[Id];
        case "tasks.delete":
          return (await service.deleteTask(
            principal,
            input as TaskDeleteInput
          )) as unknown as CapabilityOutputMap[Id];
        case "preferences.read":
          return (await service.getPreferences(
            principal,
            input as PreferencesGetInput
          )) as unknown as CapabilityOutputMap[Id];
        case "preferences.update":
          return (await service.updatePreferences(
            principal,
            input as PreferencesUpdateInput
          )) as unknown as CapabilityOutputMap[Id];
        case "weeklyreview.status":
          return (await service.getWeeklyReviewStatus(
            principal,
            input as WeeklyReviewStatusInput
          )) as unknown as CapabilityOutputMap[Id];
        case "weeklyreview.complete":
          return (await service.completeWeeklyReview(
            principal,
            input as WeeklyReviewCompleteInput
          )) as unknown as CapabilityOutputMap[Id];
      }
    }
  };

  return service;
}

export { insertAtAnchors, localDate, samePlacement };
