import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type SQL
} from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";

import { getDb } from "../client";
import {
  ownerEntityChanges,
  profiles,
  taskAttachmentCleanup,
  taskAttachmentUploads,
  taskAttachments,
  taskTrash,
  tasks,
  type TaskAttachment
} from "../schema";
import { lockTaskSyncOwner, recordOwnerEntityWrite } from "../task-sync";
import { bumpOwnedTaskVersion } from "./advanced-task-helpers";
import {
  runTaskTransaction,
  TaskConflictError,
  TaskNotFoundError,
  taskVersion,
  type TaskRepositoryDatabase
} from "./task-helpers";

export const MAX_TASK_ATTACHMENTS = 20;

export type TaskAttachmentLibraryItem = TaskAttachment & {
  taskTitle: string;
  taskCompletedAt: Date | null;
  taskDeletedAt: Date | null;
};

export type TaskAttachmentPreview = Pick<
  TaskAttachment,
  "id" | "taskId" | "filename" | "contentType"
>;

export type TaskAttachmentPage = {
  attachments: TaskAttachmentLibraryItem[];
  total: number;
  nextOffset: number | null;
};

/**
 * Locks the owner's task, active or in Trash: a task in Trash keeps its attachments and can take
 * more (ADR 0056, "Task in Trash"). A task deleted forever has no row.
 */
async function requireOwnedTask<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  taskId: string
): Promise<void> {
  const [task] = await database
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, taskId)))
    .limit(1)
    .for("update");
  if (!task) throw new TaskNotFoundError(taskId);
}

/**
 * The task's preview attachment, its oldest image, chosen as `listPreviewsForTasks` chooses it.
 * The task's sync payload carries that preview, so a write that changes it is a task change.
 */
async function taskPreviewAttachmentId<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  taskId: string
): Promise<string | null> {
  const [preview] = await database
    .select({ id: taskAttachments.id })
    .from(taskAttachments)
    .where(
      and(
        eq(taskAttachments.ownerId, ownerId),
        eq(taskAttachments.taskId, taskId),
        ilike(taskAttachments.contentType, "image/%")
      )
    )
    .orderBy(asc(taskAttachments.createdAt), asc(taskAttachments.id))
    .limit(1);
  return preview?.id ?? null;
}

/**
 * The task's version before an attachment write, read under the owner lock, and the version
 * the write leaves it at. They differ only when the write changed the task's preview. A client
 * adopts `taskVersion` only when `previousTaskVersion` is the version it holds: otherwise
 * another edit came between, and the client has not seen it.
 */
export type TaskAttachmentTaskVersions = {
  previousTaskVersion: number;
  taskVersion: number;
};

/**
 * Observes the task versions of an attachment write, committed with it. A retried transaction
 * reports again, and its later report wins.
 */
export type TaskAttachmentWriteObserver = {
  onTaskVersion?: (versions: TaskAttachmentTaskVersions) => void;
};

/**
 * The task's version, read inside the attachment write's transaction. Behind the owner lock no
 * other task write commits until this transaction ends, so it holds until then.
 */
async function ownedTaskVersion<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  taskId: string
): Promise<number> {
  const [task] = await database
    .select({ version: tasks.version })
    .from(tasks)
    .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, taskId)))
    .limit(1);
  if (!task) throw new TaskNotFoundError(taskId);
  return taskVersion(task);
}

export async function enqueueTaskAttachmentCleanup<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  pathnames: readonly string[],
  options: { ownerId?: string; ready?: boolean } = {}
): Promise<void> {
  if (pathnames.length === 0) return;
  const uniquePathnames = [...new Set(pathnames)];
  const readyAt = options.ready === false ? null : new Date();
  await database
    .insert(taskAttachmentCleanup)
    .values(
      uniquePathnames.map((pathname) => ({
        pathname,
        ownerId: options.ownerId ?? null,
        readyAt
      }))
    )
    .onConflictDoNothing();
  if (readyAt) {
    await database
      .update(taskAttachmentCleanup)
      .set({ readyAt })
      .where(inArray(taskAttachmentCleanup.pathname, uniquePathnames));
  }
}

export function createTaskAttachmentRepository<
  TQueryResult extends PgQueryResultHKT = PgQueryResultHKT
>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>
) {
  return {
    async get(ownerId: string, attachmentId: string): Promise<TaskAttachment | null> {
      const [attachment] = await database
        .select()
        .from(taskAttachments)
        .where(and(eq(taskAttachments.ownerId, ownerId), eq(taskAttachments.id, attachmentId)))
        .limit(1);
      return attachment ?? null;
    },

    async list(
      ownerId: string,
      input: {
        category: "all" | "photos" | "files";
        taskId?: string;
        query?: string;
        limit: number;
        offset: number;
      }
    ): Promise<TaskAttachmentPage> {
      const categoryCondition =
        input.category === "photos"
          ? ilike(taskAttachments.contentType, "image/%")
          : input.category === "files"
            ? sql`not (${taskAttachments.contentType} ilike 'image/%')`
            : undefined;
      const normalizedQuery = input.query?.trim();
      // The query is text, so `%` and `_` match themselves (Files search, ADR 0056 Track E).
      const pattern = normalizedQuery ? `%${likeLiteral(normalizedQuery)}%` : null;
      const queryCondition = pattern
        ? or(ilike(taskAttachments.filename, pattern), ilike(tasks.title, pattern))
        : undefined;
      const condition = and(
        eq(taskAttachments.ownerId, ownerId),
        input.taskId ? eq(taskAttachments.taskId, input.taskId) : undefined,
        categoryCondition,
        queryCondition
      );
      const [rows, countRows] = await Promise.all([
        database
          .select({
            id: taskAttachments.id,
            ownerId: taskAttachments.ownerId,
            taskId: taskAttachments.taskId,
            filename: taskAttachments.filename,
            contentType: taskAttachments.contentType,
            sizeBytes: taskAttachments.sizeBytes,
            pathname: taskAttachments.pathname,
            createdAt: taskAttachments.createdAt,
            taskTitle: tasks.title,
            taskCompletedAt: tasks.completedAt,
            taskDeletedAt: taskTrash.deletedAt
          })
          .from(taskAttachments)
          .innerJoin(tasks, eq(tasks.id, taskAttachments.taskId))
          .leftJoin(taskTrash, eq(taskTrash.taskId, tasks.id))
          .where(condition)
          .orderBy(desc(taskAttachments.createdAt), desc(taskAttachments.id))
          .limit(input.limit + 1)
          .offset(input.offset),
        database
          .select({ value: sql<number>`count(*)::int` })
          .from(taskAttachments)
          .innerJoin(tasks, eq(tasks.id, taskAttachments.taskId))
          .where(condition)
      ]);
      const hasMore = rows.length > input.limit;
      return {
        attachments: rows.slice(0, input.limit),
        total: countRows[0]?.value ?? 0,
        nextOffset: hasMore ? input.offset + input.limit : null
      };
    },

    async listPreviewsForTasks(
      ownerId: string,
      taskIds: readonly string[]
    ): Promise<TaskAttachmentPreview[]> {
      if (taskIds.length === 0) return [];
      const rows = await database
        .select({
          id: taskAttachments.id,
          taskId: taskAttachments.taskId,
          filename: taskAttachments.filename,
          contentType: taskAttachments.contentType
        })
        .from(taskAttachments)
        .where(
          and(
            eq(taskAttachments.ownerId, ownerId),
            inArray(taskAttachments.taskId, [...new Set(taskIds)]),
            ilike(taskAttachments.contentType, "image/%")
          )
        )
        .orderBy(asc(taskAttachments.createdAt), asc(taskAttachments.id));
      const seen = new Set<string>();
      return rows.filter(({ taskId }) => {
        if (seen.has(taskId)) return false;
        seen.add(taskId);
        return true;
      });
    },

    async create(
      ownerId: string,
      input: {
        id: string;
        taskId: string;
        filename: string;
        contentType: string;
        sizeBytes: number;
        pathname: string;
      },
      observer: TaskAttachmentWriteObserver = {}
    ): Promise<TaskAttachment> {
      // Each attachment is a replicated entity (ADR 0056), so the write records
      // its change at a new owner revision behind the owner lock. It runs at READ
      // COMMITTED: inside an outer transaction at a stricter isolation level, the
      // revision allocator throws `OwnerRevisionIsolationError`.
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskSyncOwner(transaction, ownerId);
        await requireOwnedTask(transaction, ownerId, input.taskId);
        // A file queued for cleanup is about to be deleted, so no attachment may record it,
        // whichever adapter finalizes it (ADR 0056, "Upload queue").
        if ((await taskAttachmentFileState(transaction, ownerId, input.pathname)) === "queued") {
          throw new TaskConflictError(TASK_ATTACHMENT_FILE_QUEUED_MESSAGE);
        }
        const previousTaskVersion = observer.onTaskVersion
          ? await ownedTaskVersion(transaction, ownerId, input.taskId)
          : null;
        const previewBefore = await taskPreviewAttachmentId(transaction, ownerId, input.taskId);
        const [{ value: attachmentCount }] = await transaction
          .select({ value: sql<number>`count(*)::int` })
          .from(taskAttachments)
          .where(
            and(eq(taskAttachments.ownerId, ownerId), eq(taskAttachments.taskId, input.taskId))
          );
        if ((attachmentCount ?? 0) >= MAX_TASK_ATTACHMENTS) {
          throw new TaskAttachmentLimitError();
        }
        const [created] = await transaction
          .insert(taskAttachments)
          .values({ ownerId, ...input })
          .onConflictDoNothing()
          .returning();
        if (created) {
          const revision = await recordOwnerEntityWrite(transaction, ownerId, [
            { entityKind: "attachment", entityId: created.id, changeKind: "upsert" }
          ]);
          // A task's first image becomes its preview: other devices need the task too. A task
          // in Trash is bumped there, as `remove` does.
          const bumpedVersion =
            (await taskPreviewAttachmentId(transaction, ownerId, input.taskId)) !== previewBefore
              ? await bumpOwnedTaskVersion(transaction, ownerId, input.taskId, undefined, {
                  activeOnly: false,
                  revision: revision!
                })
              : null;
          if (previousTaskVersion !== null) {
            observer.onTaskVersion?.({
              previousTaskVersion,
              taskVersion: bumpedVersion ?? previousTaskVersion
            });
          }
          return created;
        }
        // A replay of the same attachment wrote nothing, so it records nothing.
        const [existing] = await transaction
          .select()
          .from(taskAttachments)
          .where(and(eq(taskAttachments.ownerId, ownerId), eq(taskAttachments.id, input.id)))
          .limit(1);
        if (
          existing &&
          existing.taskId === input.taskId &&
          existing.filename === input.filename &&
          existing.contentType === input.contentType &&
          existing.sizeBytes === input.sizeBytes &&
          existing.pathname === input.pathname
        ) {
          // A replay changes nothing: both versions are the task's current one.
          if (previousTaskVersion !== null) {
            observer.onTaskVersion?.({ previousTaskVersion, taskVersion: previousTaskVersion });
          }
          return existing;
        }
        throw new TaskConflictError("The attachment ID was already used.");
      });
    },

    /**
     * Removes one attachment and queues its file for cleanup. Like `create`, it runs at READ
     * COMMITTED and throws `OwnerRevisionIsolationError` inside a stricter outer transaction.
     */
    async remove(
      ownerId: string,
      attachmentId: string,
      observer: TaskAttachmentWriteObserver = {}
    ): Promise<TaskAttachment | null> {
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskSyncOwner(transaction, ownerId);
        const [attachment] = await transaction
          .select()
          .from(taskAttachments)
          .where(and(eq(taskAttachments.ownerId, ownerId), eq(taskAttachments.id, attachmentId)))
          .limit(1);
        if (!attachment) return null;
        const previousTaskVersion = observer.onTaskVersion
          ? await ownedTaskVersion(transaction, ownerId, attachment.taskId)
          : null;
        const previewBefore = await taskPreviewAttachmentId(
          transaction,
          ownerId,
          attachment.taskId
        );
        await enqueueTaskAttachmentCleanup(transaction, [attachment.pathname]);
        await transaction
          .delete(taskAttachments)
          .where(and(eq(taskAttachments.ownerId, ownerId), eq(taskAttachments.id, attachmentId)));
        const revision = await recordOwnerEntityWrite(transaction, ownerId, [
          { entityKind: "attachment", entityId: attachment.id, changeKind: "delete" }
        ]);
        // Removing the preview shows the next image, or none: other devices must not keep
        // showing a preview whose content is gone. A task in Trash is bumped there.
        const bumpedVersion =
          (await taskPreviewAttachmentId(transaction, ownerId, attachment.taskId)) !== previewBefore
            ? await bumpOwnedTaskVersion(transaction, ownerId, attachment.taskId, undefined, {
                activeOnly: false,
                revision: revision!
              })
            : null;
        if (previousTaskVersion !== null) {
          observer.onTaskVersion?.({
            previousTaskVersion,
            taskVersion: bumpedVersion ?? previousTaskVersion
          });
        }
        return attachment;
      });
    }
  };
}

export function createTaskAttachmentCleanupRepository<
  TQueryResult extends PgQueryResultHKT = PgQueryResultHKT
>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>
) {
  return {
    async prepareOwnerDeletion(ownerId: string): Promise<string[]> {
      return database.transaction(async (transaction) => {
        const rows = await transaction
          .select({ pathname: taskAttachments.pathname })
          .from(taskAttachments)
          .where(eq(taskAttachments.ownerId, ownerId));
        const pathnames = rows.map(({ pathname }) => pathname);
        await enqueueTaskAttachmentCleanup(transaction, pathnames, { ownerId, ready: false });
        return pathnames;
      });
    },
    async activateOwner(ownerId: string): Promise<void> {
      await database
        .update(taskAttachmentCleanup)
        .set({ readyAt: new Date() })
        .where(eq(taskAttachmentCleanup.ownerId, ownerId));
    },
    async list(limit = 100) {
      return database
        .select({
          pathname: taskAttachmentCleanup.pathname,
          ownerId: taskAttachmentCleanup.ownerId,
          readyAt: taskAttachmentCleanup.readyAt,
          attempts: taskAttachmentCleanup.attempts,
          lastErrorCode: taskAttachmentCleanup.lastErrorCode,
          lastAttemptAt: taskAttachmentCleanup.lastAttemptAt,
          createdAt: taskAttachmentCleanup.createdAt
        })
        .from(taskAttachmentCleanup)
        .leftJoin(profiles, eq(profiles.userId, taskAttachmentCleanup.ownerId))
        .where(
          or(
            isNotNull(taskAttachmentCleanup.readyAt),
            and(isNotNull(taskAttachmentCleanup.ownerId), isNull(profiles.userId))
          )
        )
        .orderBy(asc(taskAttachmentCleanup.createdAt), asc(taskAttachmentCleanup.pathname))
        .limit(limit);
    },
    async complete(pathname: string): Promise<void> {
      await database
        .delete(taskAttachmentCleanup)
        .where(eq(taskAttachmentCleanup.pathname, pathname));
    },
    async fail(pathname: string, errorCode: string, now = new Date()): Promise<void> {
      await database
        .update(taskAttachmentCleanup)
        .set({
          attempts: sql`${taskAttachmentCleanup.attempts} + 1`,
          lastErrorCode: errorCode,
          lastAttemptAt: now
        })
        .where(eq(taskAttachmentCleanup.pathname, pathname));
    }
  };
}

/**
 * A task already keeps the most attachments ADR 0024 allows. It is a `TaskConflictError`, as it
 * always was, so browser and MCP callers see no change; sync settles it as `rejected/invalid`
 * (ADR 0056, "Conflicts and recovery").
 */
export class TaskAttachmentLimitError extends TaskConflictError {
  constructor() {
    super("A task can keep at most 20 attachments.");
    this.name = "TaskAttachmentLimitError";
  }
}

/** Why `create` refuses a file that is already queued for cleanup. */
export const TASK_ATTACHMENT_FILE_QUEUED_MESSAGE = "The attachment's file is queued for deletion.";

/**
 * Whether a stored file is queued for cleanup or recorded by an attachment (ADR 0056, "Upload
 * queue"). `create` refuses a queued file for every adapter. Sync reads this under the owner lock before it finalizes or discards an upload: a
 * queued file is about to be deleted, so it is never finalized, and a recorded one belongs to its
 * attachment, so it is never discarded. A cleanup row's owner is optional, so a row is matched
 * when it names this owner or none; every stored path also starts with its owner's prefix.
 */
export async function taskAttachmentFileState<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  pathname: string
): Promise<"queued" | "recorded" | null> {
  // A removal queues its file without an owner, so a row without one counts too.
  const [queued] = await database
    .select({ pathname: taskAttachmentCleanup.pathname })
    .from(taskAttachmentCleanup)
    .where(
      and(
        eq(taskAttachmentCleanup.pathname, pathname),
        or(isNull(taskAttachmentCleanup.ownerId), eq(taskAttachmentCleanup.ownerId, ownerId))
      )
    )
    .limit(1);
  if (queued) return "queued";
  const [recorded] = await database
    .select({ id: taskAttachments.id })
    .from(taskAttachments)
    .where(and(eq(taskAttachments.ownerId, ownerId), eq(taskAttachments.pathname, pathname)))
    .limit(1);
  return recorded ? "recorded" : null;
}

/**
 * `value` as a LIKE pattern that matches it literally: `\`, `%`, and `_` are escaped with
 * PostgreSQL's default LIKE escape character, the backslash.
 */
export function likeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** An attachment's upload prefix the retried-upload sweep should list (ADR 0056, "Retry"). */
export type TaskAttachmentUploadSweep = {
  ownerId: string;
  taskId: string;
  attachmentId: string;
  issuedCount: number;
  /**
   * The object the attachment records, to keep; null once the attachment was removed or the
   * owner's account was deleted.
   */
  keep: string | null;
};

/**
 * The upload tokens issued per attachment prefix (ADR 0056, "Retry"), for the retried-upload
 * sweep. Times come from the database's clock, as an attachment's `created_at` does.
 */
export function createTaskAttachmentUploadRepository<
  TQueryResult extends PgQueryResultHKT = PgQueryResultHKT
>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>
) {
  /** The prefix's attachment was recorded once and removed since (ADR 0056, "Removal"). */
  const attachmentRemoved = sql<boolean>`exists (
    select 1 from ${ownerEntityChanges}
    where ${ownerEntityChanges.ownerId} = ${taskAttachmentUploads.ownerId}
      and ${ownerEntityChanges.entityKind} = 'attachment'
      and ${ownerEntityChanges.entityId} = ${taskAttachmentUploads.attachmentId}
      and ${ownerEntityChanges.changeKind} = 'delete'
  )`;
  const uploadSweeps = (where: SQL | undefined) =>
    database
      .select({
        ownerId: taskAttachmentUploads.ownerId,
        taskId: taskAttachmentUploads.taskId,
        attachmentId: taskAttachmentUploads.attachmentId,
        issuedCount: taskAttachmentUploads.issuedCount,
        pathname: taskAttachments.pathname,
        ownerExists: sql<boolean>`${profiles.userId} is not null`
      })
      .from(taskAttachmentUploads)
      .leftJoin(
        taskAttachments,
        and(
          eq(taskAttachments.ownerId, taskAttachmentUploads.ownerId),
          eq(taskAttachments.id, taskAttachmentUploads.attachmentId)
        )
      )
      .leftJoin(profiles, eq(profiles.userId, taskAttachmentUploads.ownerId))
      .where(where);
  const uploadSweep = ({
    pathname,
    ownerExists,
    ...row
  }: {
    ownerId: string;
    taskId: string;
    attachmentId: string;
    issuedCount: number;
    pathname: string | null;
    ownerExists: boolean;
  }): TaskAttachmentUploadSweep => ({ ...row, keep: ownerExists ? pathname : null });
  return {
    /** Counts one more token for this prefix. Call it before the token is returned. */
    async recordIssued(input: {
      ownerId: string;
      taskId: string;
      attachmentId: string;
    }): Promise<void> {
      await database
        .insert(taskAttachmentUploads)
        .values(input)
        .onConflictDoUpdate({
          target: [
            taskAttachmentUploads.ownerId,
            taskAttachmentUploads.taskId,
            taskAttachmentUploads.attachmentId
          ],
          set: {
            issuedCount: sql`${taskAttachmentUploads.issuedCount} + 1`,
            lastIssuedAt: sql`now()`
          }
        });
    },
    /**
     * Forgets every prefix issued one token, before `before`, whose attachment was recorded after
     * it: that token's object is the one recorded. Returns how many it forgot.
     */
    async settleSingleUploads(before: Date): Promise<number> {
      const settled = await database
        .delete(taskAttachmentUploads)
        .where(
          and(
            eq(taskAttachmentUploads.issuedCount, 1),
            lt(taskAttachmentUploads.lastIssuedAt, before),
            sql`exists (
              select 1 from ${taskAttachments}
              where ${taskAttachments.ownerId} = ${taskAttachmentUploads.ownerId}
                and ${taskAttachments.id} = ${taskAttachmentUploads.attachmentId}
                and ${taskAttachments.createdAt} >= ${taskAttachmentUploads.lastIssuedAt}
            )`
          )
        )
        .returning({ ownerId: taskAttachmentUploads.ownerId });
      return settled.length;
    },
    /**
     * Prefixes to list, last issued before `before`, oldest first:
     *
     * - those whose attachment is recorded, which `settleSingleUploads` left because more than one
     *   token was issued or one came after the recording;
     * - those whose attachment was recorded and has since been removed, so every object under the
     *   prefix is unreferenced. Its `delete` entity change marks it: every removal records one,
     *   and sync retention keeps an entity's latest change;
     * - those of a deleted account.
     *
     * A prefix whose attachment was never recorded waits: its device may still send the add.
     */
    async listDue(before: Date, limit = 100): Promise<TaskAttachmentUploadSweep[]> {
      const rows = await uploadSweeps(
        and(
          lt(taskAttachmentUploads.lastIssuedAt, before),
          or(isNotNull(taskAttachments.id), isNull(profiles.userId), attachmentRemoved)
        )
      )
        .orderBy(
          asc(taskAttachmentUploads.lastIssuedAt),
          asc(taskAttachmentUploads.ownerId),
          asc(taskAttachmentUploads.attachmentId)
        )
        .limit(limit);
      return rows.map(uploadSweep);
    },
    /**
     * The prefix as it is now, read again right before a delete: null once it is forgotten. The
     * sweep deletes only while its token count and kept object are as it listed them, so an
     * upload or a recording that lands during the run is left for the next one.
     */
    async recheck(
      sweep: Pick<TaskAttachmentUploadSweep, "ownerId" | "taskId" | "attachmentId">
    ): Promise<TaskAttachmentUploadSweep | null> {
      const [row] = await uploadSweeps(
        and(
          eq(taskAttachmentUploads.ownerId, sweep.ownerId),
          eq(taskAttachmentUploads.taskId, sweep.taskId),
          eq(taskAttachmentUploads.attachmentId, sweep.attachmentId)
        )
      ).limit(1);
      return row ? uploadSweep(row) : null;
    },
    /**
     * Forgets a listed prefix, unless another token was issued for it since it was listed.
     * Returns whether it forgot it.
     */
    async complete(
      sweep: Pick<TaskAttachmentUploadSweep, "ownerId" | "taskId" | "attachmentId" | "issuedCount">
    ): Promise<boolean> {
      const forgotten = await database
        .delete(taskAttachmentUploads)
        .where(
          and(
            eq(taskAttachmentUploads.ownerId, sweep.ownerId),
            eq(taskAttachmentUploads.taskId, sweep.taskId),
            eq(taskAttachmentUploads.attachmentId, sweep.attachmentId),
            eq(taskAttachmentUploads.issuedCount, sweep.issuedCount)
          )
        )
        .returning({ ownerId: taskAttachmentUploads.ownerId });
      return forgotten.length > 0;
    }
  };
}
