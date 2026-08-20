import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";

import { getDb } from "../client";
import { taskWorkSessions, type TaskWorkSession } from "../schema";
import {
  AdvancedEntityConflictError,
  AdvancedEntityNotFoundError,
  AdvancedEntityVersionConflictError,
  bumpOwnedTaskVersion,
  requireOwnedTask
} from "./advanced-task-helpers";
import { lockTaskOwner, runTaskTransaction, type TaskRepositoryDatabase } from "./task-helpers";

export type TaskWorkSessionView = Omit<TaskWorkSession, "oauthClientId">;

export type TaskWorkSessionActor = Readonly<{
  source: "browser" | "mcp";
  clientId: string | null;
}>;

export type StartTaskWorkSessionInput = Readonly<{
  sessionId: string;
  taskId: string;
  provider: string;
  clientName: string;
  role: "worker" | "reviewer" | "verifier";
  referenceId: string | null;
  referenceUrl: string | null;
}> &
  TaskWorkSessionActor;

export type UpdateTaskWorkSessionInput = Readonly<{
  sessionId: string;
  taskId: string;
  expectedVersion: number;
  status: "working" | "waiting" | "completed" | "failed" | "cancelled";
  referenceId?: string | null;
  referenceUrl?: string | null;
}> &
  TaskWorkSessionActor;

function publicSession(session: TaskWorkSession): TaskWorkSessionView {
  const { oauthClientId: _oauthClientId, ...value } = session;
  return value;
}

function isTerminal(status: TaskWorkSession["status"]): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

function requireMcpClient(actor: TaskWorkSessionActor): string | null {
  if (actor.source === "browser") return null;
  if (!actor.clientId) {
    throw new AdvancedEntityConflictError("The integration client identity is unavailable.");
  }
  return actor.clientId;
}

export function createTaskWorkSessionRepository<
  TQueryResult extends PgQueryResultHKT = PgQueryResultHKT
>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>
) {
  async function findOwned(
    sessionDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    sessionId: string,
    actor?: TaskWorkSessionActor,
    forUpdate = false
  ): Promise<TaskWorkSession | null> {
    let query = sessionDatabase
      .select()
      .from(taskWorkSessions)
      .where(and(eq(taskWorkSessions.ownerId, ownerId), eq(taskWorkSessions.id, sessionId)));
    if (forUpdate) query = query.for("update") as typeof query;
    const [session] = await query.limit(1);
    if (!session) return null;
    if (
      actor?.source === "mcp" &&
      (session.oauthClientId === null || session.oauthClientId !== actor.clientId)
    ) {
      return null;
    }
    return session;
  }

  async function listForTasks(
    ownerId: string,
    taskIds: readonly string[]
  ): Promise<TaskWorkSessionView[]> {
    const uniqueTaskIds = [...new Set(taskIds)];
    if (uniqueTaskIds.length === 0) return [];
    const sessions = await database
      .select()
      .from(taskWorkSessions)
      .where(
        and(eq(taskWorkSessions.ownerId, ownerId), inArray(taskWorkSessions.taskId, uniqueTaskIds))
      )
      .orderBy(
        asc(taskWorkSessions.taskId),
        asc(
          sql<number>`case when ${taskWorkSessions.status} in ('working', 'waiting') then 0 else 1 end`
        ),
        desc(taskWorkSessions.startedAt),
        asc(taskWorkSessions.id)
      );
    return sessions.map(publicSession);
  }

  return {
    listForTasks,

    async listForTask(ownerId: string, taskId: string): Promise<TaskWorkSessionView[]> {
      await requireOwnedTask(database, ownerId, taskId, { activeOnly: false });
      return listForTasks(ownerId, [taskId]);
    },

    async getById(
      ownerId: string,
      sessionId: string,
      actor?: TaskWorkSessionActor
    ): Promise<{ session: TaskWorkSessionView; taskVersion: number } | null> {
      const session = await findOwned(database, ownerId, sessionId, actor);
      if (!session) return null;
      const task = await requireOwnedTask(database, ownerId, session.taskId, { activeOnly: false });
      return { session: publicSession(session), taskVersion: task.version };
    },

    async start(
      ownerId: string,
      input: StartTaskWorkSessionInput
    ): Promise<{ session: TaskWorkSessionView; taskVersion: number }> {
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        await requireOwnedTask(transaction, ownerId, input.taskId, {
          activeOnly: true,
          forUpdate: true
        });
        const existing = await findOwned(transaction, ownerId, input.sessionId, undefined, true);
        if (existing) {
          throw new AdvancedEntityConflictError("The work-session ID is already in use.");
        }
        const [countRow] = await transaction
          .select({ count: sql<number>`count(*)::int` })
          .from(taskWorkSessions)
          .where(
            and(eq(taskWorkSessions.ownerId, ownerId), eq(taskWorkSessions.taskId, input.taskId))
          );
        if ((countRow?.count ?? 0) >= 100) {
          throw new AdvancedEntityConflictError("This task already has 100 work sessions.");
        }
        const now = new Date();
        const [created] = await transaction
          .insert(taskWorkSessions)
          .values({
            id: input.sessionId,
            ownerId,
            taskId: input.taskId,
            oauthClientId: requireMcpClient(input),
            provider: input.provider,
            clientName: input.clientName,
            role: input.role,
            status: "working",
            referenceId: input.referenceId,
            referenceUrl: input.referenceUrl,
            version: 1,
            startedAt: now,
            updatedAt: now,
            finishedAt: null
          })
          .returning();
        if (!created) {
          throw new AdvancedEntityConflictError("The work session could not be started.");
        }
        const taskVersion = await bumpOwnedTaskVersion(transaction, ownerId, input.taskId);
        return { session: publicSession(created), taskVersion };
      });
    },

    async update(
      ownerId: string,
      input: UpdateTaskWorkSessionInput
    ): Promise<{ session: TaskWorkSessionView; taskVersion: number }> {
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await findOwned(transaction, ownerId, input.sessionId, input, true);
        if (!current) throw new AdvancedEntityNotFoundError("work session");
        if (current.taskId !== input.taskId) {
          throw new AdvancedEntityNotFoundError("work session");
        }
        if (current.version !== input.expectedVersion) {
          throw new AdvancedEntityVersionConflictError(
            "work session",
            input.expectedVersion,
            current.version
          );
        }
        if (isTerminal(current.status)) {
          throw new AdvancedEntityConflictError("A finished work session cannot be changed.");
        }
        const now = new Date();
        const terminal = isTerminal(input.status);
        const [updated] = await transaction
          .update(taskWorkSessions)
          .set({
            status: input.status,
            ...(Object.hasOwn(input, "referenceId") ? { referenceId: input.referenceId } : {}),
            ...(Object.hasOwn(input, "referenceUrl") ? { referenceUrl: input.referenceUrl } : {}),
            version: current.version + 1,
            updatedAt: now,
            finishedAt: terminal ? now : null
          })
          .where(
            and(
              eq(taskWorkSessions.ownerId, ownerId),
              eq(taskWorkSessions.id, current.id),
              eq(taskWorkSessions.version, current.version)
            )
          )
          .returning();
        if (!updated) {
          throw new AdvancedEntityConflictError("The work session changed while it was saved.");
        }
        const taskVersion = await bumpOwnedTaskVersion(
          transaction,
          ownerId,
          current.taskId,
          undefined,
          {
            activeOnly: false
          }
        );
        return { session: publicSession(updated), taskVersion };
      });
    }
  };
}

export type TaskWorkSessionRepository = ReturnType<typeof createTaskWorkSessionRepository>;
