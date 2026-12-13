import {
  ApplicationError,
  createTaskInputSchema as canonicalCreateTaskInputSchema,
  setTaskDueInputSchema as canonicalSetTaskDueInputSchema
} from "@uredan/application";
import {
  createTaskAttachmentRepository,
  createTaskChecklistRepository,
  createTaskLabelRepository,
  createTaskListRepository,
  createTaskRecurrenceRepository,
  createTaskRepository,
  type TaskRepositoryDatabase
} from "@uredan/db";

import { createAdvancedBrowserTaskApplication } from "../advanced-task-system-server";
import {
  createAdvancedRepositories,
  createAdvancedTaskPersistencePort
} from "../advanced-task-persistence";
import type { SyncMutation } from "../planner-sync-protocol";
// Reminder writes through sync signal the due-work scheduler (main, 9537c57c).
import { createTaskReminderRepository } from "../reminder-wakeup";
import { createBrowserTaskApplication } from "../task-application-server";
import type { TaskSystemContext } from "../task-system-server";
import { createSyncAttachmentPort } from "./attachment-port";

/**
 * The canonical `@uredan/application` capabilities that sync mutations call,
 * bound to the sync transaction. Sync records its own protocol receipt, so the
 * browser mutation receipt is bypassed here.
 */

const LEGACY_SORT_KEY_SCALE = 1_000_000_000_000;

type CreateMutation = Extract<SyncMutation, { kind: "create" }>;

export function legacySortKey(positionKey: string): number {
  return Number(BigInt(positionKey)) / LEGACY_SORT_KEY_SCALE;
}

export function canonicalSyncCreateInput(mutation: CreateMutation) {
  const result = canonicalCreateTaskInputSchema.safeParse({
    mutationId: mutation.mutationId,
    taskId: mutation.task.id,
    title: mutation.task.title,
    notes: mutation.task.notes,
    plannedMinutes: mutation.task.plannedMinutes,
    priority: mutation.task.priority,
    organization: { kind: "braindump" },
    placement:
      mutation.task.plannedDate !== null
        ? { kind: "planned_day", date: mutation.task.plannedDate }
        : mutation.task.backlogWeekStart !== null
          ? {
              kind: "weekly_backlog",
              weekStart: mutation.task.backlogWeekStart
            }
          : { kind: "none" },
    due: mutation.task.dueDate
      ? {
          date: mutation.task.dueDate,
          time: mutation.task.dueTime
        }
      : null
  });
  return result.success ? result.data : null;
}

export function canonicalSyncSetDueInput(input: {
  mutationId: string;
  taskId: string;
  expectedVersion: number;
  dueDate: string;
  dueTime: string | null;
}) {
  return canonicalSetTaskDueInputSchema.parse({
    mutationId: input.mutationId,
    taskId: input.taskId,
    expectedVersion: input.expectedVersion,
    due: { date: input.dueDate, time: input.dueTime }
  });
}

export function createCanonicalSyncApplication(
  database: TaskRepositoryDatabase,
  ownerId: string,
  now: Date,
  timezone: string
) {
  const repositoriesFor = (taskDatabase: TaskRepositoryDatabase) => ({
    taskRepository: createTaskRepository(taskDatabase),
    taskAttachmentRepository: createTaskAttachmentRepository(taskDatabase),
    taskListRepository: createTaskListRepository(taskDatabase),
    taskChecklistRepository: createTaskChecklistRepository(taskDatabase),
    taskLabelRepository: createTaskLabelRepository(taskDatabase),
    taskRecurrenceRepository: createTaskRecurrenceRepository(taskDatabase),
    taskReminderRepository: createTaskReminderRepository(taskDatabase)
  });
  const repositories = repositoriesFor(database);
  const mutationReceiptRepository = {
    async get() {
      return null;
    },
    async record() {
      throw new Error("Sync uses its protocol receipt instead of a browser mutation receipt.");
    },
    async executeOnce(
      receiptOwnerId: string,
      _input: unknown,
      mutation: (transaction: TaskRepositoryDatabase) => Promise<unknown>
    ) {
      if (receiptOwnerId !== ownerId) {
        throw new ApplicationError("NOT_FOUND", "The requested item was not found.");
      }
      return {
        replayed: false,
        result: await mutation(database)
      };
    }
  } as TaskSystemContext["mutationReceiptRepository"];
  return createBrowserTaskApplication(
    {
      ownerId,
      today: now.toISOString().slice(0, 10),
      now,
      ...repositories,
      mutationReceiptRepository,
      repositoriesFor
    },
    {
      profiles: {
        async ensure({ ownerId: requestedOwnerId }) {
          if (requestedOwnerId !== ownerId) {
            throw new ApplicationError("NOT_FOUND", "The requested item was not found.");
          }
          return canonicalSyncTaskProfile(timezone);
        }
      },
      // Track E (ADR 0056): attachment writes commit with the sync transaction.
      attachments: createSyncAttachmentPort(database, ownerId)
    }
  );
}

export function canonicalSyncTaskProfile(timezone: string) {
  return {
    timezone,
    workingHoursStartMinutes: 540,
    workingHoursEndMinutes: 1020,
    planningIncrementMinutes: 5,
    dailyCapacityMinutes: 360,
    automaticDurationEnabled: true
  };
}

export function createCanonicalAdvancedSyncApplication(
  database: TaskRepositoryDatabase,
  ownerId: string,
  now: Date,
  timezone: string
) {
  const repositories = createAdvancedRepositories(database);
  const port = createAdvancedTaskPersistencePort({
    getRepositories: () => repositories,
    repositoriesFor: createAdvancedRepositories
  });
  return createAdvancedBrowserTaskApplication(
    {
      ownerId,
      today: now.toISOString().slice(0, 10),
      timezone,
      now: now.toISOString()
    },
    {
      port,
      executeIdempotently: async (input, mutation) => {
        if (input.ownerId !== ownerId) {
          throw new ApplicationError("NOT_FOUND", "The requested item was not found.");
        }
        return mutation();
      }
    }
  );
}

export type CanonicalSyncApplication = ReturnType<typeof createCanonicalSyncApplication>;
export type CanonicalAdvancedSyncApplication = ReturnType<
  typeof createCanonicalAdvancedSyncApplication
>;
