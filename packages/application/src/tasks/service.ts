import type { z } from "zod";

import { ApplicationError, notFoundError } from "../errors";
import { requireTaskScope, type ApplicationPrincipal, type TaskScope } from "../principal";
import { TASK_NOTES_MAX_LENGTH, TASK_TITLE_MAX_LENGTH } from "../task-content-limits";
import {
  createAdvancedTaskApplication,
  type AdvancedTaskApplicationPort
} from "./advanced/application";
import type { AdvancedTaskMutationCapabilityId } from "./advanced/capability-schemas";
import {
  archiveTaskListInputSchema,
  archiveTaskListOutputSchema,
  archiveTaskListV2OutputSchema,
  archiveTaskListV3OutputSchema,
  archiveTaskListV4OutputSchema,
  addTaskAttachmentInputSchema,
  addTaskAttachmentOutputSchema,
  addTaskAttachmentV2OutputSchema,
  assignTaskOrganizationInputSchema,
  assignTaskOrganizationOutputSchema,
  clearTaskDueInputSchema,
  clearTaskDueOutputSchema,
  correctCompletedTimelineInputSchema,
  correctCompletedTimelineOutputSchema,
  createTaskInputSchema,
  createTaskListInputSchema,
  createTaskListOutputSchema,
  createTaskListV2InputSchema,
  createTaskListV2OutputSchema,
  createTaskListV3InputSchema,
  createTaskListV3OutputSchema,
  createTaskListV4InputSchema,
  createTaskListV5InputSchema,
  createTaskListV5OutputSchema,
  createTaskListV4OutputSchema,
  createTaskOutputSchema,
  deleteTaskInputSchema,
  deleteTaskOutputSchema,
  getDailyCapacityInputSchema,
  getDailyCapacityOutputSchema,
  getDailyPlanningInputSchema,
  getDailyPlanningOutputSchema,
  getTaskInputSchema,
  getTaskOutputSchema,
  getTimelineInputSchema,
  getTimelineOutputSchema,
  getAutomaticDurationInputSchema,
  getAutomaticDurationOutputSchema,
  getPlanningIncrementInputSchema,
  getPlanningIncrementOutputSchema,
  getPlannerQuickLinksInputSchema,
  getPlannerQuickLinksOutputSchema,
  getWorkingHoursInputSchema,
  getWorkingHoursOutputSchema,
  listTaskListsInputSchema,
  listTaskListsOutputSchema,
  listTaskListsV2OutputSchema,
  listTaskListsV3OutputSchema,
  listTaskListsV4OutputSchema,
  listTaskAttachmentsInputSchema,
  listTaskAttachmentsOutputSchema,
  listTasksInputSchema,
  listTasksOutputSchema,
  moveTaskInputSchema,
  moveTaskOutputSchema,
  queryTasksInputSchema,
  queryTasksOutputSchema,
  removeTaskListInputSchema,
  removeTaskListOutputSchema,
  removeTaskAttachmentInputSchema,
  removeTaskAttachmentOutputSchema,
  removeTaskAttachmentV2OutputSchema,
  reorderTaskInputSchema,
  reorderTaskListsInputSchema,
  reorderTaskListsOutputSchema,
  reorderTaskListsV2OutputSchema,
  reorderTaskListsV3OutputSchema,
  reorderTaskListsV4InputSchema,
  reorderTaskListsV4OutputSchema,
  reorderTaskOrganizationInputSchema,
  reorderTaskOrganizationOutputSchema,
  reorderTaskOutputSchema,
  restoreTaskInputSchema,
  restoreTaskListInputSchema,
  restoreTaskListOutputSchema,
  restoreTaskListV2OutputSchema,
  restoreTaskListV3OutputSchema,
  restoreTaskListV4OutputSchema,
  restoreTaskOutputSchema,
  setTaskCompletedInputSchema,
  setTaskCompletedOutputSchema,
  setTaskDueInputSchema,
  setTaskDueOutputSchema,
  setTaskTimelineInputSchema,
  setTaskTimelineOutputSchema,
  taskSuggestionInputSchema,
  taskSuggestionOutputSchema,
  updateWorkingHoursInputSchema,
  updateWorkingHoursOutputSchema,
  updateAutomaticDurationInputSchema,
  updateAutomaticDurationOutputSchema,
  updateDailyCapacityInputSchema,
  updateDailyCapacityOutputSchema,
  updateDailyPlanningInputSchema,
  updateDailyPlanningOutputSchema,
  updatePlanningIncrementInputSchema,
  updatePlanningIncrementOutputSchema,
  updatePlannerQuickLinksInputSchema,
  updatePlannerQuickLinksOutputSchema,
  trashTaskInputSchema,
  trashTaskOutputSchema,
  updateTaskInputSchema,
  unlinkTaskCalendarOriginInputSchema,
  unlinkTaskCalendarOriginOutputSchema,
  updateTaskListInputSchema,
  updateTaskListOutputSchema,
  updateTaskListV2InputSchema,
  updateTaskListV2OutputSchema,
  updateTaskListV3InputSchema,
  updateTaskListV3OutputSchema,
  updateTaskListV4InputSchema,
  updateTaskListV5InputSchema,
  updateTaskListV5OutputSchema,
  moveTaskListInputSchema,
  moveTaskListOutputSchema,
  updateTaskListV4OutputSchema,
  updateTaskOutputSchema,
  type Task,
  type TaskAttachment,
  type TaskList,
  type TaskListV2,
  type TaskListV3,
  type TaskListV4,
  type TaskMutationCapabilityId
} from "./schemas";
import { expandListIdsWithDescendants } from "./list-hierarchy";
import { instantForLocalDateMinutes } from "./local-time";

type ListTasksInput = z.output<typeof listTasksInputSchema>;
type ListTasksOutput = z.output<typeof listTasksOutputSchema>;
type QueryTasksInput = z.output<typeof queryTasksInputSchema>;
type QueryTasksOutput = z.output<typeof queryTasksOutputSchema>;
type CreateTaskInput = z.output<typeof createTaskInputSchema>;
type UpdateTaskInput = z.output<typeof updateTaskInputSchema>;
type UnlinkTaskCalendarOriginInput = z.output<typeof unlinkTaskCalendarOriginInputSchema>;
type SetTaskCompletedInput = z.output<typeof setTaskCompletedInputSchema>;
type MoveTaskInput = z.output<typeof moveTaskInputSchema>;
type ReorderTaskInput = z.output<typeof reorderTaskInputSchema>;
type AssignTaskOrganizationInput = z.output<typeof assignTaskOrganizationInputSchema>;
type ReorderTaskOrganizationInput = z.output<typeof reorderTaskOrganizationInputSchema>;
type SetTaskDueInput = z.output<typeof setTaskDueInputSchema>;
type ClearTaskDueInput = z.output<typeof clearTaskDueInputSchema>;
type GetTimelineInput = z.output<typeof getTimelineInputSchema>;
type GetTimelineOutput = z.output<typeof getTimelineOutputSchema>;
type SetTaskTimelineInput = z.output<typeof setTaskTimelineInputSchema>;
type SetTaskTimelineOutput = z.output<typeof setTaskTimelineOutputSchema>;
type CorrectCompletedTimelineInput = z.output<typeof correctCompletedTimelineInputSchema>;
type TrashTaskInput = z.output<typeof trashTaskInputSchema>;
type RestoreTaskInput = z.output<typeof restoreTaskInputSchema>;
type DeleteTaskInput = z.output<typeof deleteTaskInputSchema>;
type ListTaskListsInput = z.output<typeof listTaskListsInputSchema>;
type CreateTaskListInput = z.output<typeof createTaskListInputSchema>;
type CreateTaskListV4Input = z.output<typeof createTaskListV4InputSchema>;
type UpdateTaskListInput = z.output<typeof updateTaskListInputSchema>;
type UpdateTaskListV4Input = z.output<typeof updateTaskListV4InputSchema>;
type ReorderTaskListsV4Input = z.output<typeof reorderTaskListsV4InputSchema>;
type CreateTaskListV5Input = z.output<typeof createTaskListV5InputSchema>;
type UpdateTaskListV5Input = z.output<typeof updateTaskListV5InputSchema>;
type MoveTaskListInput = z.output<typeof moveTaskListInputSchema>;
type ArchiveTaskListInput = z.output<typeof archiveTaskListInputSchema>;
type RestoreTaskListInput = z.output<typeof restoreTaskListInputSchema>;
type ReorderTaskListsInput = z.output<typeof reorderTaskListsInputSchema>;
type RemoveTaskListInput = z.output<typeof removeTaskListInputSchema>;
type TaskSuggestionOutput = z.output<typeof taskSuggestionOutputSchema>;
type ListTaskAttachmentsInput = z.output<typeof listTaskAttachmentsInputSchema>;
type ListTaskAttachmentsOutput = z.output<typeof listTaskAttachmentsOutputSchema>;
type AddTaskAttachmentInput = z.output<typeof addTaskAttachmentInputSchema>;
type RemoveTaskAttachmentInput = z.output<typeof removeTaskAttachmentInputSchema>;

type WithoutMutationId<T extends { mutationId: string }> = Omit<T, "mutationId">;
type CreateTaskListPortInput = WithoutMutationId<CreateTaskListInput> &
  Partial<Pick<WithoutMutationId<CreateTaskListV4Input>, "icon" | "colorToken" | "parentListId">>;
type UpdateTaskListPortInput = WithoutMutationId<UpdateTaskListInput> &
  Partial<Pick<WithoutMutationId<UpdateTaskListV4Input>, "icon" | "colorToken" | "parentListId">>;
type ReorderTaskListsPortInput = WithoutMutationId<ReorderTaskListsInput> &
  Partial<Pick<WithoutMutationId<ReorderTaskListsV4Input>, "parentByListId">>;

export type TaskProfilePort = {
  ensure(input: { ownerId: string; now: Date }): Promise<{
    timezone: string;
    workingHoursStartMinutes?: number | null;
    workingHoursEndMinutes?: number | null;
    planningIncrementMinutes?: number | null;
    dailyCapacityMinutes?: number | null;
    automaticDurationEnabled?: boolean | null;
    plannerQuickLinks?: unknown | null;
  }>;
  updateWorkingHours?(input: {
    ownerId: string;
    startMinutes: number;
    endMinutes: number;
  }): Promise<{ workingHoursStartMinutes: number | null; workingHoursEndMinutes: number | null }>;
  updatePlanningIncrement?(input: {
    ownerId: string;
    planningIncrementMinutes: 5 | 10 | 15 | 30 | 60;
  }): Promise<{ planningIncrementMinutes: number | null }>;
  updateAutomaticDuration?(input: {
    ownerId: string;
    automaticDurationEnabled: boolean;
  }): Promise<{ automaticDurationEnabled: boolean }>;
  updateDailyCapacity?(input: {
    ownerId: string;
    dailyCapacityMinutes: number;
  }): Promise<{ dailyCapacityMinutes: number | null }>;
  updatePlannerQuickLinks?(input: {
    ownerId: string;
    preference: unknown;
    initializeOnly: boolean;
  }): Promise<unknown>;
  getDailyPlanningSession?(input: { ownerId: string; localDate: string }): Promise<{
    localDate: string;
    currentStep: "review" | "choose" | "estimate" | "balance" | "order";
    completedAt: string | null;
    version: number;
  } | null>;
  saveDailyPlanningSession?(input: {
    ownerId: string;
    localDate: string;
    currentStep: "review" | "choose" | "estimate" | "balance" | "order";
    completed: boolean;
    expectedVersion?: number;
    now: Date;
  }): Promise<{
    localDate: string;
    currentStep: "review" | "choose" | "estimate" | "balance" | "order";
    completedAt: string | null;
    version: number;
  } | null>;
};

export type TaskEntitlementPort = {
  evaluate(input: { ownerId: string; now: Date }): Promise<{ canWrite: boolean }>;
};

export type TaskRolloverPort = {
  run(input: { ownerId: string; localToday: string; now: Date }): Promise<void>;
};

export type TaskIdempotencyPort = {
  execute<TResult>(
    input: {
      ownerId: string;
      mutationId: string;
      operation: TaskMutationCapabilityId;
      payload: unknown;
    },
    mutation: () => Promise<TResult>
  ): Promise<TResult>;
};

export type TaskRepositoryPort = {
  list(ownerId: string, input: ListTasksInput & { localToday: string }): Promise<ListTasksOutput>;
  query(
    ownerId: string,
    input: Omit<QueryTasksInput, "includeDescendants"> & {
      localToday: string;
      membershipListIds?: readonly string[];
    }
  ): Promise<QueryTasksOutput>;
  get(ownerId: string, taskId: string): Promise<Task | null>;
  listRecentDurationExamples?(
    ownerId: string,
    limit: number
  ): Promise<readonly { title: string; plannedMinutes: number }[]>;
  create(ownerId: string, input: WithoutMutationId<CreateTaskInput>): Promise<Task>;
  update(ownerId: string, input: WithoutMutationId<UpdateTaskInput>): Promise<Task | null>;
  unlinkCalendarOrigin(
    ownerId: string,
    input: WithoutMutationId<UnlinkTaskCalendarOriginInput>
  ): Promise<Task | null>;
  setCompleted(
    ownerId: string,
    input: WithoutMutationId<SetTaskCompletedInput>
  ): Promise<Task | null>;
  move(ownerId: string, input: WithoutMutationId<MoveTaskInput>): Promise<Task | null>;
  reorder(ownerId: string, input: WithoutMutationId<ReorderTaskInput>): Promise<Task[]>;
  assignOrganization(
    ownerId: string,
    input: WithoutMutationId<AssignTaskOrganizationInput>
  ): Promise<Task[]>;
  reorderOrganization(
    ownerId: string,
    input: WithoutMutationId<ReorderTaskOrganizationInput>
  ): Promise<Task[]>;
  setDue(ownerId: string, input: WithoutMutationId<SetTaskDueInput>): Promise<Task | null>;
  clearDue(ownerId: string, input: WithoutMutationId<ClearTaskDueInput>): Promise<Task | null>;
  getTimeline(ownerId: string, input: GetTimelineInput): Promise<GetTimelineOutput>;
  setTimeline(
    ownerId: string,
    input: WithoutMutationId<SetTaskTimelineInput>
  ): Promise<SetTaskTimelineOutput>;
  correctCompletedTimeline(
    ownerId: string,
    input: WithoutMutationId<CorrectCompletedTimelineInput> & { completedAt: Date }
  ): Promise<Task | null>;
  trash(ownerId: string, input: WithoutMutationId<TrashTaskInput>): Promise<Task | null>;
  restore(ownerId: string, input: WithoutMutationId<RestoreTaskInput>): Promise<Task | null>;
  delete(ownerId: string, input: WithoutMutationId<DeleteTaskInput>): Promise<boolean>;
};

export type TaskListRepositoryPort = {
  list(ownerId: string, input: ListTaskListsInput): Promise<TaskListV4[]>;
  create(ownerId: string, input: CreateTaskListPortInput): Promise<TaskListV4>;
  update(ownerId: string, input: UpdateTaskListPortInput): Promise<TaskListV4 | null>;
  archive(
    ownerId: string,
    input: WithoutMutationId<ArchiveTaskListInput>
  ): Promise<TaskListV4 | null>;
  restore(
    ownerId: string,
    input: WithoutMutationId<RestoreTaskListInput>
  ): Promise<TaskListV4 | null>;
  reorder(ownerId: string, input: ReorderTaskListsPortInput): Promise<TaskListV4[]>;
  /**
   * ADR 0055 catalog writes. Each reports a conflict as a `catalogConflictError`, so the sync
   * adapter and MCP clients learn which fields or references conflicted.
   */
  createWithId(
    ownerId: string,
    input: WithoutMutationId<CreateTaskListV5Input>
  ): Promise<TaskListV4>;
  updateFields(
    ownerId: string,
    input: WithoutMutationId<UpdateTaskListV5Input>
  ): Promise<TaskListV4 | null>;
  move(ownerId: string, input: WithoutMutationId<MoveTaskListInput>): Promise<TaskListV4 | null>;
  remove(
    ownerId: string,
    input: WithoutMutationId<RemoveTaskListInput>
  ): Promise<{
    listId: string;
    removed: true;
    version: number;
    unassignedTaskCount: number;
  } | null>;
};

export type AdvancedTaskIdempotencyPort = {
  execute<TResult>(
    input: {
      ownerId: string;
      idempotencyKey: string;
      operation: AdvancedTaskMutationCapabilityId;
      payload: unknown;
    },
    mutation: () => Promise<TResult>
  ): Promise<TResult>;
};

export type TaskSuggestionContext =
  | {
      kind: "duration";
      task: { title: string; notes: string | null };
      previousDurations: readonly { title: string; minutes: number }[];
    }
  | {
      kind: "labels";
      task: { title: string; notes: string | null };
      availableLabels: readonly { ref: string; name: string }[];
    }
  | {
      kind: "grouping_title";
      taskTitles: readonly string[];
    };

export type TaskSuggestionDraft =
  | { kind: "duration"; minutes: number }
  | { kind: "labels"; labelRefs: readonly string[] }
  | { kind: "grouping_title"; title: string };

export type TaskSuggestionPort = {
  listActiveLabels(
    ownerId: string,
    listId?: string
  ): Promise<readonly { id: string; name: string }[]>;
  generate(ownerId: string, context: TaskSuggestionContext): Promise<TaskSuggestionDraft>;
};

/**
 * Observes the version an attachment write leaves its task at, committed with the write. Only
 * the `_v2` capabilities pass one, so the originals make the calls they always made.
 */
export type TaskAttachmentVersionObserver = {
  onTaskVersion(versions: { previousTaskVersion: number; taskVersion: number }): void;
};

export type TaskAttachmentPort = {
  list(ownerId: string, input: ListTaskAttachmentsInput): Promise<ListTaskAttachmentsOutput>;
  add(
    ownerId: string,
    input: AddTaskAttachmentInput,
    observer?: TaskAttachmentVersionObserver
  ): Promise<TaskAttachment>;
  remove(
    ownerId: string,
    input: RemoveTaskAttachmentInput,
    observer?: TaskAttachmentVersionObserver
  ): Promise<boolean>;
};

export type TaskApplicationPorts = {
  profiles: TaskProfilePort;
  entitlements: TaskEntitlementPort;
  rollover: TaskRolloverPort;
  idempotency: TaskIdempotencyPort;
  tasks: TaskRepositoryPort;
  lists: TaskListRepositoryPort;
  advanced?: AdvancedTaskApplicationPort;
  advancedIdempotency?: AdvancedTaskIdempotencyPort;
  suggestions?: TaskSuggestionPort;
  attachments?: TaskAttachmentPort;
  clock?: () => Date;
};

function dateInTimeZone(now: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ApplicationError("INVALID_INPUT", "The task request was not valid.");
  }
  return result.data;
}

function parseOutput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ApplicationError("UNAVAILABLE", "The task service is temporarily unavailable.");
  }
  return result.data;
}

function requireTask(task: Task | null): Task {
  if (!task) throw notFoundError();
  return task;
}

function requireListV4(list: TaskListV4 | null): TaskListV4 {
  if (!list) throw new ApplicationError("NOT_FOUND", "The List was not found.");
  return list;
}

const defaultPlannerQuickLinksPreference = {
  version: 1 as const,
  items: [
    { id: "smart:all" as const, dividerAbove: false, displayEmptyDays: true },
    { id: "smart:today" as const, dividerAbove: false, displayEmptyDays: true },
    { id: "smart:important" as const, dividerAbove: false, displayEmptyDays: true },
    { id: "source:braindump" as const, dividerAbove: false, displayEmptyDays: true }
  ],
  visible: true
};

function canonicalPlannerQuickLinks(preference: unknown | null | undefined) {
  return preference == null
    ? { configured: false, preference: defaultPlannerQuickLinksPreference }
    : { configured: true, preference };
}

function toTaskListV3(list: TaskListV4): TaskListV3 {
  const { parentListId: _parentListId, ...legacyList } = list;
  return legacyList;
}

function toTaskListV2(list: TaskListV4): TaskListV2 {
  const { colorToken: _colorToken, ...legacyList } = toTaskListV3(list);
  return legacyList;
}

function toTaskListV1(list: TaskListV4): TaskList {
  const { icon: _icon, ...legacyList } = toTaskListV2(list);
  return legacyList;
}

function requireExpectedTaskVersion(task: Task, expectedVersion: number): void {
  if (task.version !== expectedVersion) {
    throw new ApplicationError("CONFLICT", "The task changed before a suggestion was generated.");
  }
}

function suggestionTaskContext(task: Task): { title: string; notes: string | null } {
  return {
    title: task.title.slice(0, TASK_TITLE_MAX_LENGTH),
    notes: task.notes?.slice(0, TASK_NOTES_MAX_LENGTH) ?? null
  };
}

const DURATION_TITLE_MAX_LENGTH = 160;
const DURATION_NOTES_MAX_LENGTH = 240;
const DURATION_EXAMPLE_TITLE_MAX_LENGTH = 80;
const DURATION_EXAMPLE_CANDIDATE_LIMIT = 40;
const DURATION_EXAMPLE_LIMIT = 4;
/**
 * Automatic duration always resolves to a planned time so a new task card can
 * show its duration control immediately. Inference failure falls back to one
 * ordinary hour instead of leaving the card without a planned time.
 */
export const AUTOMATIC_DURATION_FALLBACK_MINUTES = 60;
const durationStopWords = new Set([
  "and",
  "for",
  "from",
  "into",
  "the",
  "this",
  "that",
  "with",
  "your"
]);

function durationTitleTokens(title: string): Set<string> {
  return new Set(
    (
      title
        .normalize("NFKC")
        .toLocaleLowerCase("en")
        .match(/[\p{L}\p{N}]+/gu) ?? []
    ).filter((token) => token.length >= 3 && !durationStopWords.has(token))
  );
}

function selectSimilarDurationExamples(
  title: string,
  candidates: readonly { title: string; plannedMinutes: number }[]
): { title: string; minutes: number }[] {
  const requestedTokens = durationTitleTokens(title);
  if (requestedTokens.size === 0) return [];
  return candidates
    .map((candidate, index) => {
      const candidateTokens = durationTitleTokens(candidate.title);
      const shared = [...requestedTokens].filter((token) => candidateTokens.has(token)).length;
      const exact =
        candidate.title.trim().toLocaleLowerCase("en") === title.trim().toLocaleLowerCase("en");
      return {
        candidate,
        index,
        score: exact ? 2 : shared / Math.max(requestedTokens.size, candidateTokens.size, 1)
      };
    })
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, DURATION_EXAMPLE_LIMIT)
    .map(({ candidate }) => ({
      title: candidate.title.slice(0, DURATION_EXAMPLE_TITLE_MAX_LENGTH),
      minutes: candidate.plannedMinutes
    }));
}

export function createTaskApplication(ports: TaskApplicationPorts) {
  const now = () => ports.clock?.() ?? new Date();

  async function prepare(
    principal: ApplicationPrincipal,
    scope: TaskScope
  ): Promise<{
    automaticDurationEnabled: boolean;
    localToday: string;
    timezone: string;
    now: string;
  }> {
    requireTaskScope(principal, scope);
    const requestTime = now();
    const profile = await ports.profiles.ensure({
      ownerId: principal.ownerId,
      now: requestTime
    });
    const localToday = dateInTimeZone(requestTime, profile.timezone);
    await ports.rollover.run({
      ownerId: principal.ownerId,
      localToday,
      now: requestTime
    });

    if (scope !== "tasks:read") {
      const entitlement = await ports.entitlements.evaluate({
        ownerId: principal.ownerId,
        now: requestTime
      });
      if (!entitlement.canWrite) {
        throw new ApplicationError(
          "READ_ONLY",
          "Your planner is read-only. Choose a plan to continue making changes."
        );
      }
    }

    return {
      automaticDurationEnabled: profile.automaticDurationEnabled ?? true,
      localToday,
      timezone: profile.timezone,
      now: requestTime.toISOString()
    };
  }

  async function durationSuggestionContext(
    ownerId: string,
    task: Pick<Task, "title" | "notes">
  ): Promise<Extract<TaskSuggestionContext, { kind: "duration" }>> {
    const candidates = ports.tasks.listRecentDurationExamples
      ? await ports.tasks.listRecentDurationExamples(ownerId, DURATION_EXAMPLE_CANDIDATE_LIMIT)
      : [];
    return {
      kind: "duration",
      task: {
        title: task.title.slice(0, DURATION_TITLE_MAX_LENGTH),
        notes: task.notes?.slice(0, DURATION_NOTES_MAX_LENGTH) ?? null
      },
      previousDurations: selectSimilarDurationExamples(task.title, candidates)
    };
  }

  async function mutation<
    Input extends { mutationId: string },
    Output,
    Payload extends WithoutMutationId<Input> = WithoutMutationId<Input>
  >(options: {
    principal: ApplicationPrincipal;
    scope: Exclude<TaskScope, "tasks:read">;
    operation: TaskMutationCapabilityId;
    schema: z.ZodType<Input>;
    outputSchema: z.ZodType<Output>;
    input: unknown;
    execute(ownerId: string, payload: Payload): Promise<Output>;
  }): Promise<Output> {
    const input = parseInput(options.schema, options.input);
    await prepare(options.principal, options.scope);
    const { mutationId, ...payload } = input;
    const result = await ports.idempotency.execute(
      {
        ownerId: options.principal.ownerId,
        mutationId,
        operation: options.operation,
        payload
      },
      () => options.execute(options.principal.ownerId, payload as Payload)
    );
    return parseOutput(options.outputSchema, result);
  }

  const advancedApplication = createAdvancedTaskApplication({
    port: ports.advanced,
    prepare,
    executeIdempotently(input, execute) {
      if (!ports.advancedIdempotency) {
        throw new ApplicationError("UNAVAILABLE", "The task service is temporarily unavailable.");
      }
      return ports.advancedIdempotency.execute(input, execute);
    }
  });

  return {
    ...advancedApplication,
    async listAttachments(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(listTaskAttachmentsInputSchema, input);
      await prepare(principal, "tasks:read");
      if (!ports.attachments) {
        throw new ApplicationError("UNAVAILABLE", "Task attachments are temporarily unavailable.");
      }
      return parseOutput(
        listTaskAttachmentsOutputSchema,
        await ports.attachments.list(principal.ownerId, parsedInput)
      );
    },

    async addAttachment(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(addTaskAttachmentInputSchema, input);
      await prepare(principal, "tasks:write");
      if (!ports.attachments) {
        throw new ApplicationError("UNAVAILABLE", "Task attachments are temporarily unavailable.");
      }
      return parseOutput(addTaskAttachmentOutputSchema, {
        attachment: await ports.attachments.add(principal.ownerId, parsedInput)
      });
    },

    async removeAttachment(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(removeTaskAttachmentInputSchema, input);
      await prepare(principal, "tasks:delete");
      if (!ports.attachments) {
        throw new ApplicationError("UNAVAILABLE", "Task attachments are temporarily unavailable.");
      }
      if (!(await ports.attachments.remove(principal.ownerId, parsedInput))) throw notFoundError();
      return parseOutput(removeTaskAttachmentOutputSchema, {
        attachmentId: parsedInput.attachmentId,
        removed: true
      });
    },

    /** `attachments.add`, also reporting the task's version before and after the write. */
    async addAttachmentV2(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(addTaskAttachmentInputSchema, input);
      await prepare(principal, "tasks:write");
      if (!ports.attachments) {
        throw new ApplicationError("UNAVAILABLE", "Task attachments are temporarily unavailable.");
      }
      let versions: { previousTaskVersion: number; taskVersion: number } | undefined;
      const attachment = await ports.attachments.add(principal.ownerId, parsedInput, {
        onTaskVersion: (reported) => {
          versions = reported;
        }
      });
      return parseOutput(addTaskAttachmentV2OutputSchema, { attachment, ...versions });
    },

    /** `attachments.remove`, also reporting the task's version before and after the write. */
    async removeAttachmentV2(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(removeTaskAttachmentInputSchema, input);
      await prepare(principal, "tasks:delete");
      if (!ports.attachments) {
        throw new ApplicationError("UNAVAILABLE", "Task attachments are temporarily unavailable.");
      }
      let versions: { previousTaskVersion: number; taskVersion: number } | undefined;
      const removed = await ports.attachments.remove(principal.ownerId, parsedInput, {
        onTaskVersion: (reported) => {
          versions = reported;
        }
      });
      if (!removed) throw notFoundError();
      return parseOutput(removeTaskAttachmentV2OutputSchema, {
        attachmentId: parsedInput.attachmentId,
        removed: true,
        ...versions
      });
    },

    async list(principal: ApplicationPrincipal, input: unknown): Promise<ListTasksOutput> {
      const parsedInput = parseInput(listTasksInputSchema, input);
      const { localToday } = await prepare(principal, "tasks:read");
      return parseOutput(
        listTasksOutputSchema,
        await ports.tasks.list(principal.ownerId, { ...parsedInput, localToday })
      );
    },

    async query(principal: ApplicationPrincipal, input: unknown): Promise<QueryTasksOutput> {
      const parsedInput = parseInput(queryTasksInputSchema, input);
      const { localToday } = await prepare(principal, "tasks:read");
      let effectiveInput = parsedInput;
      if (parsedInput.savedViewId) {
        if (!ports.advanced) {
          throw new ApplicationError(
            "UNAVAILABLE",
            "Saved task views are temporarily unavailable."
          );
        }
        const savedView = await ports.advanced.getSavedView(
          principal.ownerId,
          parsedInput.savedViewId
        );
        if (!savedView || savedView.archived) {
          throw new ApplicationError("NOT_FOUND", "The saved task view was not found.");
        }
        effectiveInput = queryTasksInputSchema.parse({
          savedViewId: savedView.id,
          view: savedView.definition.base,
          filters: savedView.definition.filters,
          sort: savedView.definition.sort,
          cursor: parsedInput.cursor,
          limit: parsedInput.limit
        });
      }
      let hierarchy: TaskListV4[] | null = null;
      const loadHierarchy = async () => {
        if (hierarchy) return hierarchy;
        const [activeLists, archivedLists] = await Promise.all([
          ports.lists.list(principal.ownerId, { archived: false }),
          ports.lists.list(principal.ownerId, { archived: true })
        ]);
        hierarchy = [...activeLists, ...archivedLists];
        return hierarchy;
      };
      if (
        effectiveInput.filters.some(
          (filter) => filter.field === "list" && filter.includeDescendants
        )
      ) {
        const lists = await loadHierarchy();
        effectiveInput = {
          ...effectiveInput,
          filters: effectiveInput.filters.map((filter) =>
            filter.field === "list" && filter.includeDescendants
              ? {
                  field: filter.field,
                  operator: filter.operator,
                  ids: expandListIdsWithDescendants(lists, filter.ids)
                }
              : filter
          )
        };
      }
      let membershipListIds: string[] | undefined;
      if (
        effectiveInput.view === "list" &&
        effectiveInput.includeDescendants &&
        effectiveInput.listId
      ) {
        membershipListIds = expandListIdsWithDescendants(await loadHierarchy(), [
          effectiveInput.listId
        ]);
      }
      const { includeDescendants: _includeDescendants, ...queryInput } = effectiveInput;
      return parseOutput(
        queryTasksOutputSchema,
        await ports.tasks.query(principal.ownerId, {
          ...queryInput,
          localToday,
          ...(membershipListIds === undefined ? {} : { membershipListIds })
        })
      );
    },

    async get(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(getTaskInputSchema, input);
      await prepare(principal, "tasks:read");
      return parseOutput(getTaskOutputSchema, {
        task: requireTask(await ports.tasks.get(principal.ownerId, parsedInput.taskId))
      });
    },

    async suggest(principal: ApplicationPrincipal, input: unknown): Promise<TaskSuggestionOutput> {
      const parsedInput = parseInput(taskSuggestionInputSchema, input);
      await prepare(principal, "tasks:read");
      const suggestionPort = ports.suggestions;
      if (!suggestionPort) {
        throw new ApplicationError("UNAVAILABLE", "AI suggestions are currently unavailable.");
      }

      if (parsedInput.kind === "grouping_title") {
        const tasks = await Promise.all(
          parsedInput.sourceTaskIds.map(async (taskId) =>
            requireTask(await ports.tasks.get(principal.ownerId, taskId))
          )
        );
        for (const task of tasks) {
          requireExpectedTaskVersion(task, parsedInput.expectedVersions[task.id]!);
        }
        const draft = await suggestionPort.generate(principal.ownerId, {
          kind: "grouping_title",
          taskTitles: tasks.map((task) => task.title.slice(0, TASK_TITLE_MAX_LENGTH))
        });
        if (draft.kind !== "grouping_title") {
          throw new ApplicationError("UNAVAILABLE", "AI suggestions are currently unavailable.");
        }
        return parseOutput(taskSuggestionOutputSchema, {
          suggestion: {
            kind: "grouping_title",
            sourceTaskIds: parsedInput.sourceTaskIds,
            title: draft.title
          }
        });
      }

      const task = requireTask(await ports.tasks.get(principal.ownerId, parsedInput.taskId));
      requireExpectedTaskVersion(task, parsedInput.expectedVersion);

      if (parsedInput.kind === "duration") {
        const draft = await suggestionPort.generate(principal.ownerId, {
          ...(await durationSuggestionContext(principal.ownerId, task))
        });
        if (draft.kind !== "duration") {
          throw new ApplicationError("UNAVAILABLE", "AI suggestions are currently unavailable.");
        }
        return parseOutput(taskSuggestionOutputSchema, {
          suggestion: {
            kind: "duration",
            taskId: task.id,
            taskVersion: task.version,
            minutes: draft.minutes
          }
        });
      }

      const labels = (
        await suggestionPort.listActiveLabels(
          principal.ownerId,
          task.organization.kind === "list" ? task.organization.listId : undefined
        )
      ).slice(0, 100);
      if (labels.length === 0) {
        return {
          suggestion: { kind: "labels", taskId: task.id, taskVersion: task.version, labels: [] }
        };
      }
      const labelsByRef = new Map<string, { id: string; name: string }>(
        labels.map((label, index) => [`label_${index + 1}`, label] as const)
      );
      const draft = await suggestionPort.generate(principal.ownerId, {
        kind: "labels",
        task: suggestionTaskContext(task),
        availableLabels: Array.from(labelsByRef, ([ref, label]) => ({ ref, name: label.name }))
      });
      if (draft.kind !== "labels") {
        throw new ApplicationError("UNAVAILABLE", "AI suggestions are currently unavailable.");
      }
      const uniqueRefs = [...new Set(draft.labelRefs)].slice(0, 3);
      const suggestedLabels = uniqueRefs.flatMap((ref) => {
        const label = labelsByRef.get(ref);
        return label ? [label] : [];
      });
      return parseOutput(taskSuggestionOutputSchema, {
        suggestion: {
          kind: "labels",
          taskId: task.id,
          taskVersion: task.version,
          labels: suggestedLabels
        }
      });
    },

    createV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "tasks.create",
        schema: createTaskInputSchema,
        outputSchema: createTaskOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { task: await ports.tasks.create(ownerId, payload) };
        }
      });
    },

    async create(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(createTaskInputSchema, input);
      const context = await prepare(principal, "tasks:write");
      const { mutationId, ...payload } = parsedInput;
      const created = await ports.idempotency.execute(
        {
          ownerId: principal.ownerId,
          mutationId,
          operation: "tasks.create",
          payload
        },
        async () => ({ task: await ports.tasks.create(principal.ownerId, payload) })
      );
      let task = parseOutput(createTaskOutputSchema, created).task;
      const suggestionPort = ports.suggestions;
      if (
        task.plannedMinutes !== null ||
        payload.plannedMinutes !== null ||
        !context.automaticDurationEnabled ||
        !suggestionPort
      ) {
        return { task };
      }

      let plannedMinutes = AUTOMATIC_DURATION_FALLBACK_MINUTES;
      try {
        const draft = await suggestionPort.generate(
          principal.ownerId,
          await durationSuggestionContext(principal.ownerId, task)
        );
        if (draft.kind === "duration") plannedMinutes = draft.minutes;
      } catch {
        // Estimation is best effort. The fallback still gives the task a planned time.
      }

      try {
        const updated = await ports.tasks.update(principal.ownerId, {
          taskId: task.id,
          expectedVersion: task.version,
          changes: { plannedMinutes }
        });
        if (updated) task = updated;
      } catch {
        // Duration enrichment is best effort. Authoritative task creation must still succeed.
      }
      return parseOutput(createTaskOutputSchema, { task });
    },

    update(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "tasks.update",
        schema: updateTaskInputSchema,
        outputSchema: updateTaskOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { task: requireTask(await ports.tasks.update(ownerId, payload)) };
        }
      });
    },

    unlinkCalendarOrigin(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "tasks.unlink_calendar_origin",
        schema: unlinkTaskCalendarOriginInputSchema,
        outputSchema: unlinkTaskCalendarOriginOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { task: requireTask(await ports.tasks.unlinkCalendarOrigin(ownerId, payload)) };
        }
      });
    },

    setCompleted(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "tasks.set_completed",
        schema: setTaskCompletedInputSchema,
        outputSchema: setTaskCompletedOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { task: requireTask(await ports.tasks.setCompleted(ownerId, payload)) };
        }
      });
    },

    move(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "tasks.move",
        schema: moveTaskInputSchema,
        outputSchema: moveTaskOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { task: requireTask(await ports.tasks.move(ownerId, payload)) };
        }
      });
    },

    reorder(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "tasks.reorder",
        schema: reorderTaskInputSchema,
        outputSchema: reorderTaskOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { tasks: await ports.tasks.reorder(ownerId, payload) };
        }
      });
    },

    assignOrganization(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "tasks.assign_organization",
        schema: assignTaskOrganizationInputSchema,
        outputSchema: assignTaskOrganizationOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { tasks: await ports.tasks.assignOrganization(ownerId, payload) };
        }
      });
    },

    reorderOrganization(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "tasks.reorder_organization",
        schema: reorderTaskOrganizationInputSchema,
        outputSchema: reorderTaskOrganizationOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { tasks: await ports.tasks.reorderOrganization(ownerId, payload) };
        }
      });
    },

    setDue(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "tasks.set_due",
        schema: setTaskDueInputSchema,
        outputSchema: setTaskDueOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { task: requireTask(await ports.tasks.setDue(ownerId, payload)) };
        }
      });
    },

    clearDue(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "tasks.clear_due",
        schema: clearTaskDueInputSchema,
        outputSchema: clearTaskDueOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { task: requireTask(await ports.tasks.clearDue(ownerId, payload)) };
        }
      });
    },

    async getTimeline(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(getTimelineInputSchema, input);
      await prepare(principal, "tasks:read");
      return parseOutput(
        getTimelineOutputSchema,
        await ports.tasks.getTimeline(principal.ownerId, parsedInput)
      );
    },

    setTimeline(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "tasks.set_timeline",
        schema: setTaskTimelineInputSchema,
        outputSchema: setTaskTimelineOutputSchema,
        input,
        execute: (ownerId, payload) => ports.tasks.setTimeline(ownerId, payload)
      });
    },

    correctCompletedTimeline(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "tasks.correct_completed_timeline",
        schema: correctCompletedTimelineInputSchema,
        outputSchema: correctCompletedTimelineOutputSchema,
        input,
        async execute(ownerId, payload) {
          const profile = await ports.profiles.ensure({ ownerId, now: now() });
          const current = requireTask(await ports.tasks.get(ownerId, payload.taskId));
          if (current.placement.kind !== "planned_day" || current.lifecycle.state !== "completed") {
            throw new ApplicationError(
              "CONFLICT",
              "Only a completed task on a planned day can correct Timeline history."
            );
          }
          const completedAt = instantForLocalDateMinutes(
            current.placement.date,
            payload.plannedStartMinutes + payload.plannedMinutes,
            profile.timezone
          );
          return {
            task: requireTask(
              await ports.tasks.correctCompletedTimeline(ownerId, { ...payload, completedAt })
            )
          };
        }
      });
    },

    async getWorkingHours(principal: ApplicationPrincipal, input: unknown) {
      parseInput(getWorkingHoursInputSchema, input);
      principal.requireScope("preferences:read");
      const profile = await ports.profiles.ensure({ ownerId: principal.ownerId, now: now() });
      return parseOutput(getWorkingHoursOutputSchema, {
        workingHours: {
          startMinutes: profile.workingHoursStartMinutes ?? 540,
          endMinutes: profile.workingHoursEndMinutes ?? 1020
        }
      });
    },

    async updateWorkingHours(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(updateWorkingHoursInputSchema, input);
      principal.requireScope("preferences:write");
      if (!ports.profiles.updateWorkingHours) {
        throw new ApplicationError("UNAVAILABLE", "Working hours are temporarily unavailable.");
      }
      const profile = await ports.profiles.updateWorkingHours({
        ownerId: principal.ownerId,
        ...parsedInput
      });
      return parseOutput(updateWorkingHoursOutputSchema, {
        workingHours: {
          startMinutes: profile.workingHoursStartMinutes ?? 540,
          endMinutes: profile.workingHoursEndMinutes ?? 1020
        }
      });
    },

    async getPlanningIncrement(principal: ApplicationPrincipal, input: unknown) {
      parseInput(getPlanningIncrementInputSchema, input);
      principal.requireScope("preferences:read");
      const profile = await ports.profiles.ensure({ ownerId: principal.ownerId, now: now() });
      return parseOutput(getPlanningIncrementOutputSchema, {
        planningIncrementMinutes: profile.planningIncrementMinutes ?? 5
      });
    },

    async updatePlanningIncrement(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(updatePlanningIncrementInputSchema, input);
      principal.requireScope("preferences:write");
      if (!ports.profiles.updatePlanningIncrement) {
        throw new ApplicationError("UNAVAILABLE", "Planning increment is temporarily unavailable.");
      }
      const profile = await ports.profiles.updatePlanningIncrement({
        ownerId: principal.ownerId,
        ...parsedInput
      });
      return parseOutput(updatePlanningIncrementOutputSchema, {
        planningIncrementMinutes: profile.planningIncrementMinutes ?? 5
      });
    },

    async getAutomaticDuration(principal: ApplicationPrincipal, input: unknown) {
      parseInput(getAutomaticDurationInputSchema, input);
      principal.requireScope("preferences:read");
      const profile = await ports.profiles.ensure({ ownerId: principal.ownerId, now: now() });
      return parseOutput(getAutomaticDurationOutputSchema, {
        automaticDurationEnabled: profile.automaticDurationEnabled ?? true
      });
    },

    async updateAutomaticDuration(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(updateAutomaticDurationInputSchema, input);
      principal.requireScope("preferences:write");
      if (!ports.profiles.updateAutomaticDuration) {
        throw new ApplicationError(
          "UNAVAILABLE",
          "Automatic duration settings are temporarily unavailable."
        );
      }
      const profile = await ports.profiles.updateAutomaticDuration({
        ownerId: principal.ownerId,
        ...parsedInput
      });
      return parseOutput(updateAutomaticDurationOutputSchema, profile);
    },

    async getDailyCapacity(principal: ApplicationPrincipal, input: unknown) {
      parseInput(getDailyCapacityInputSchema, input);
      principal.requireScope("preferences:read");
      const profile = await ports.profiles.ensure({ ownerId: principal.ownerId, now: now() });
      return parseOutput(getDailyCapacityOutputSchema, {
        dailyCapacityMinutes: profile.dailyCapacityMinutes ?? 360
      });
    },

    async updateDailyCapacity(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(updateDailyCapacityInputSchema, input);
      principal.requireScope("preferences:write");
      if (!ports.profiles.updateDailyCapacity) {
        throw new ApplicationError("UNAVAILABLE", "Daily capacity is temporarily unavailable.");
      }
      const profile = await ports.profiles.updateDailyCapacity({
        ownerId: principal.ownerId,
        ...parsedInput
      });
      return parseOutput(updateDailyCapacityOutputSchema, {
        dailyCapacityMinutes: profile.dailyCapacityMinutes ?? 360
      });
    },

    async getPlannerQuickLinks(principal: ApplicationPrincipal, input: unknown) {
      parseInput(getPlannerQuickLinksInputSchema, input);
      principal.requireScope("preferences:read");
      const profile = await ports.profiles.ensure({ ownerId: principal.ownerId, now: now() });
      return parseOutput(
        getPlannerQuickLinksOutputSchema,
        canonicalPlannerQuickLinks(profile.plannerQuickLinks)
      );
    },

    async updatePlannerQuickLinks(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(updatePlannerQuickLinksInputSchema, input);
      principal.requireScope("preferences:write");
      if (!ports.profiles.updatePlannerQuickLinks) {
        throw new ApplicationError(
          "UNAVAILABLE",
          "Planner quick links are temporarily unavailable."
        );
      }
      const preference = await ports.profiles.updatePlannerQuickLinks({
        ownerId: principal.ownerId,
        ...parsedInput
      });
      return parseOutput(
        updatePlannerQuickLinksOutputSchema,
        canonicalPlannerQuickLinks(preference)
      );
    },

    async getDailyPlanning(principal: ApplicationPrincipal, input: unknown) {
      parseInput(getDailyPlanningInputSchema, input);
      const context = await prepare(principal, "tasks:read");
      const session = ports.profiles.getDailyPlanningSession
        ? await ports.profiles.getDailyPlanningSession({
            ownerId: principal.ownerId,
            localDate: context.localToday
          })
        : null;
      return parseOutput(getDailyPlanningOutputSchema, {
        localDate: context.localToday,
        session
      });
    },

    async updateDailyPlanning(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(updateDailyPlanningInputSchema, input);
      const context = await prepare(principal, "tasks:write");
      if (!ports.profiles.saveDailyPlanningSession) {
        throw new ApplicationError("UNAVAILABLE", "Daily planning is temporarily unavailable.");
      }
      const session = await ports.profiles.saveDailyPlanningSession({
        ownerId: principal.ownerId,
        localDate: context.localToday,
        currentStep: parsedInput.currentStep,
        completed: parsedInput.completed,
        expectedVersion: parsedInput.expectedVersion,
        now: new Date(context.now)
      });
      if (!session) {
        throw new ApplicationError(
          "CONFLICT",
          "Daily planning changed elsewhere. Reload it before continuing."
        );
      }
      return parseOutput(updateDailyPlanningOutputSchema, { session });
    },

    trash(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "tasks.trash",
        schema: trashTaskInputSchema,
        outputSchema: trashTaskOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { task: requireTask(await ports.tasks.trash(ownerId, payload)) };
        }
      });
    },

    restore(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "tasks.restore",
        schema: restoreTaskInputSchema,
        outputSchema: restoreTaskOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { task: requireTask(await ports.tasks.restore(ownerId, payload)) };
        }
      });
    },

    delete(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:delete",
        operation: "tasks.delete",
        schema: deleteTaskInputSchema,
        outputSchema: deleteTaskOutputSchema,
        input,
        async execute(ownerId, payload) {
          if (!(await ports.tasks.delete(ownerId, payload))) throw notFoundError();
          return {
            deleted: true as const,
            taskId: payload.taskId,
            version: payload.expectedVersion
          };
        }
      });
    },

    async listLists(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(listTaskListsInputSchema, input);
      await prepare(principal, "tasks:read");
      return parseOutput(listTaskListsOutputSchema, {
        lists: (await ports.lists.list(principal.ownerId, parsedInput)).map(toTaskListV1)
      });
    },

    async listListsV2(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(listTaskListsInputSchema, input);
      await prepare(principal, "tasks:read");
      return parseOutput(listTaskListsV2OutputSchema, {
        lists: (await ports.lists.list(principal.ownerId, parsedInput)).map(toTaskListV2)
      });
    },

    async listListsV3(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(listTaskListsInputSchema, input);
      await prepare(principal, "tasks:read");
      return parseOutput(listTaskListsV3OutputSchema, {
        lists: (await ports.lists.list(principal.ownerId, parsedInput)).map(toTaskListV3)
      });
    },

    async listListsV4(principal: ApplicationPrincipal, input: unknown) {
      const parsedInput = parseInput(listTaskListsInputSchema, input);
      await prepare(principal, "tasks:read");
      return parseOutput(listTaskListsV4OutputSchema, {
        lists: await ports.lists.list(principal.ownerId, parsedInput)
      });
    },

    createList(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.create",
        schema: createTaskListInputSchema,
        outputSchema: createTaskListOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: toTaskListV1(await ports.lists.create(ownerId, payload)) };
        }
      });
    },

    createListV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.create_v2",
        schema: createTaskListV2InputSchema,
        outputSchema: createTaskListV2OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: toTaskListV2(await ports.lists.create(ownerId, payload)) };
        }
      });
    },

    createListV3(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.create_v3",
        schema: createTaskListV3InputSchema,
        outputSchema: createTaskListV3OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: toTaskListV3(await ports.lists.create(ownerId, payload)) };
        }
      });
    },

    createListV4(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.create_v4",
        schema: createTaskListV4InputSchema,
        outputSchema: createTaskListV4OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: await ports.lists.create(ownerId, payload) };
        }
      });
    },

    updateList(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.update",
        schema: updateTaskListInputSchema,
        outputSchema: updateTaskListOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: toTaskListV1(requireListV4(await ports.lists.update(ownerId, payload))) };
        }
      });
    },

    updateListV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.update_v2",
        schema: updateTaskListV2InputSchema,
        outputSchema: updateTaskListV2OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: toTaskListV2(requireListV4(await ports.lists.update(ownerId, payload))) };
        }
      });
    },

    updateListV3(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.update_v3",
        schema: updateTaskListV3InputSchema,
        outputSchema: updateTaskListV3OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: toTaskListV3(requireListV4(await ports.lists.update(ownerId, payload))) };
        }
      });
    },

    updateListV4(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.update_v4",
        schema: updateTaskListV4InputSchema,
        outputSchema: updateTaskListV4OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: requireListV4(await ports.lists.update(ownerId, payload)) };
        }
      });
    },

    archiveList(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.archive",
        schema: archiveTaskListInputSchema,
        outputSchema: archiveTaskListOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: toTaskListV1(requireListV4(await ports.lists.archive(ownerId, payload))) };
        }
      });
    },

    archiveListV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.archive_v2",
        schema: archiveTaskListInputSchema,
        outputSchema: archiveTaskListV2OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: toTaskListV2(requireListV4(await ports.lists.archive(ownerId, payload))) };
        }
      });
    },

    archiveListV3(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.archive_v3",
        schema: archiveTaskListInputSchema,
        outputSchema: archiveTaskListV3OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: toTaskListV3(requireListV4(await ports.lists.archive(ownerId, payload))) };
        }
      });
    },

    archiveListV4(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.archive_v4",
        schema: archiveTaskListInputSchema,
        outputSchema: archiveTaskListV4OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: requireListV4(await ports.lists.archive(ownerId, payload)) };
        }
      });
    },

    restoreList(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.restore",
        schema: restoreTaskListInputSchema,
        outputSchema: restoreTaskListOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: toTaskListV1(requireListV4(await ports.lists.restore(ownerId, payload))) };
        }
      });
    },

    restoreListV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.restore_v2",
        schema: restoreTaskListInputSchema,
        outputSchema: restoreTaskListV2OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: toTaskListV2(requireListV4(await ports.lists.restore(ownerId, payload))) };
        }
      });
    },

    restoreListV3(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.restore_v3",
        schema: restoreTaskListInputSchema,
        outputSchema: restoreTaskListV3OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: toTaskListV3(requireListV4(await ports.lists.restore(ownerId, payload))) };
        }
      });
    },

    restoreListV4(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.restore_v4",
        schema: restoreTaskListInputSchema,
        outputSchema: restoreTaskListV4OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: requireListV4(await ports.lists.restore(ownerId, payload)) };
        }
      });
    },

    reorderLists(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.reorder",
        schema: reorderTaskListsInputSchema,
        outputSchema: reorderTaskListsOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { lists: (await ports.lists.reorder(ownerId, payload)).map(toTaskListV1) };
        }
      });
    },

    reorderListsV2(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.reorder_v2",
        schema: reorderTaskListsInputSchema,
        outputSchema: reorderTaskListsV2OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { lists: (await ports.lists.reorder(ownerId, payload)).map(toTaskListV2) };
        }
      });
    },

    reorderListsV3(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.reorder_v3",
        schema: reorderTaskListsInputSchema,
        outputSchema: reorderTaskListsV3OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { lists: (await ports.lists.reorder(ownerId, payload)).map(toTaskListV3) };
        }
      });
    },

    reorderListsV4(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.reorder_v4",
        schema: reorderTaskListsV4InputSchema,
        outputSchema: reorderTaskListsV4OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { lists: await ports.lists.reorder(ownerId, payload) };
        }
      });
    },

    createListV5(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.create_v5",
        schema: createTaskListV5InputSchema,
        outputSchema: createTaskListV5OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: await ports.lists.createWithId(ownerId, payload) };
        }
      });
    },

    updateListV5(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.update_v5",
        schema: updateTaskListV5InputSchema,
        outputSchema: updateTaskListV5OutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: requireListV4(await ports.lists.updateFields(ownerId, payload)) };
        }
      });
    },

    moveList(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:write",
        operation: "lists.move",
        schema: moveTaskListInputSchema,
        outputSchema: moveTaskListOutputSchema,
        input,
        async execute(ownerId, payload) {
          return { list: requireListV4(await ports.lists.move(ownerId, payload)) };
        }
      });
    },

    removeList(principal: ApplicationPrincipal, input: unknown) {
      return mutation({
        principal,
        scope: "tasks:delete",
        operation: "lists.remove",
        schema: removeTaskListInputSchema,
        outputSchema: removeTaskListOutputSchema,
        input,
        async execute(ownerId, payload) {
          const result = await ports.lists.remove(ownerId, payload);
          if (!result) throw new ApplicationError("NOT_FOUND", "The List was not found.");
          return result;
        }
      });
    }
  };
}

export type TaskApplication = ReturnType<typeof createTaskApplication>;
