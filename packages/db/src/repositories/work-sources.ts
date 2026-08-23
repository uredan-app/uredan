import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
  type AnyColumn,
  type SQL
} from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  externalWorkItemObservations,
  externalWorkItems,
  githubInstallationObservations,
  githubWebhookDeliveries,
  integrationProviderSubjects,
  taskExternalWorkLinks,
  taskTrash,
  tasks,
  workSourceConnections,
  workSourceMutationReceipts,
  type ExternalWorkItem,
  type GithubInstallationObservation,
  type WorkSourceConnection
} from "../schema";
import { allocateOwnerTaskRevision, lockTaskSyncOwner, recordOwnerTaskChanges } from "../task-sync";

export type WorkSourceSecretEnvelope = Readonly<{
  authTag: string;
  ciphertext: string;
  keyVersion: string;
  nonce: string;
}>;

export type GithubInstallationInput = Readonly<{
  installationId: string;
  installationHash: string;
  accountLabel: string;
  repositorySelection: "all" | "selected";
  repositoryCount: number;
  status?: "healthy" | "pending_approval" | "stale" | "unavailable";
}>;

export type ExternalWorkObservationInput = Readonly<{
  repositoryNodeId: string;
  itemNodeId: string;
  repositoryOwner: string;
  repositoryName: string;
  itemNumber: number;
  itemKind: "issue" | "pull_request";
  title: string;
  lifecycleState: "open" | "draft" | "closed" | "merged";
  externalUrl: string;
  providerUpdatedAt: Date;
  relationship: "none" | "assigned" | "review_requested" | "author";
}>;

export type AvailableWorkItemRow = ExternalWorkItem & {
  relationship: "none" | "assigned" | "review_requested" | "author";
  accountLabels: string[];
};

export class WorkSourceConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkSourceConflictError";
  }
}

export type WorkSourceProviderIdentityHash = Readonly<{
  hash: string;
  keyVersion: string;
}>;

const providerIdentityHashSchema = z
  .object({
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    keyVersion: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/)
  })
  .strict();

function normalizeProviderIdentityHashes(
  values: readonly WorkSourceProviderIdentityHash[]
): WorkSourceProviderIdentityHash[] {
  const parsed = z.array(providerIdentityHashSchema).min(1).max(8).parse(values);
  if (
    new Set(parsed.map(({ hash }) => hash)).size !== parsed.length ||
    new Set(parsed.map(({ keyVersion }) => keyVersion)).size !== parsed.length
  ) {
    throw new RangeError("Work-source provider identity candidates must be unique.");
  }
  return parsed;
}

function normalizeDigestHashes(values: readonly string[]): string[] {
  const parsed = z
    .array(z.string().regex(/^[a-f0-9]{64}$/))
    .min(1)
    .max(8)
    .parse(values);
  if (new Set(parsed).size !== parsed.length) {
    throw new RangeError("Work-source identity hashes must be unique.");
  }
  return parsed;
}

function providerIdentityCandidateCondition(
  candidates: readonly WorkSourceProviderIdentityHash[],
  hashColumn: AnyColumn,
  keyVersionColumn: AnyColumn
): SQL {
  return or(
    ...candidates.map((candidate) =>
      and(eq(hashColumn, candidate.hash), eq(keyVersionColumn, candidate.keyVersion))
    )
  )!;
}

function decodeCursor(cursor: string | undefined): { at: Date; id: string } | null {
  if (!cursor) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    const parsed = z
      .object({ at: z.iso.datetime({ offset: true }), id: z.uuid() })
      .strict()
      .parse(value);
    return { at: new Date(parsed.at), id: parsed.id };
  } catch {
    throw new WorkSourceConflictError("The available-work cursor is invalid.");
  }
}

function encodeCursor(row: Pick<ExternalWorkItem, "id" | "providerUpdatedAt">): string {
  return Buffer.from(
    JSON.stringify({ at: row.providerUpdatedAt.toISOString(), id: row.id }),
    "utf8"
  ).toString("base64url");
}

async function refreshOwnerProjectionState(
  database: Database,
  ownerId: string,
  now: Date
): Promise<void> {
  await lockTaskSyncOwner(database as never, ownerId);
  await database.execute(sql`
    update ${externalWorkItems} item
       set stale = not exists (
         select 1 from ${externalWorkItemObservations} observation
          join ${githubInstallationObservations} installation
            on installation.owner_id = observation.owner_id
           and installation.connection_id = observation.connection_id
           and installation.installation_hash = observation.installation_hash
         where observation.owner_id = item.owner_id
           and observation.item_id = item.id
           and observation.stale = false
           and installation.status = 'healthy'
       ), updated_at = ${now}
     where item.owner_id = ${ownerId}
  `);

  const item = externalWorkItems;
  const observation = externalWorkItemObservations;
  const relationship = sql<AvailableWorkItemRow["relationship"]>`coalesce((
    select ${observation.relationship}
      from ${observation}
     where ${observation.ownerId} = ${ownerId}
       and ${observation.itemId} = ${taskExternalWorkLinks.itemId}
       and ${observation.stale} = false
     order by case ${observation.relationship}
       when 'review_requested' then 0 when 'assigned' then 1 when 'author' then 2 else 3 end,
       ${observation.lastConfirmedAt} desc
     limit 1
  ), 'none')`;
  const itemValue = <TColumn extends AnyColumn>(column: TColumn) =>
    sql<
      TColumn["_"]["data"]
    >`(select ${column} from ${item} where ${item.ownerId} = ${ownerId} and ${item.id} = ${taskExternalWorkLinks.itemId})`;
  const providerInstance = sql<string>`coalesce(${itemValue(item.providerInstance)}, 'github.com')`;
  const resourceType = sql<string>`coalesce(${itemValue(item.resourceType)}, ${itemValue(item.itemKind)})`;
  const providerResourceId = sql<string>`coalesce(${itemValue(item.providerResourceId)}, ${itemValue(item.itemNodeId)})`;
  const state = sql<"active">`coalesce(${taskExternalWorkLinks.state}, 'active')`;
  const relationshipMode = sql<"created_from">`coalesce(${taskExternalWorkLinks.relationshipMode}, 'created_from')`;
  const directionPolicyVersion = sql<string>`coalesce(${taskExternalWorkLinks.directionPolicyVersion}, 'github-read-only-v1')`;
  const changedLinks = await database
    .update(taskExternalWorkLinks)
    .set({
      repositoryOwner: itemValue(item.repositoryOwner),
      providerInstance,
      resourceType,
      providerResourceId,
      repositoryName: itemValue(item.repositoryName),
      itemNumber: itemValue(item.itemNumber),
      itemKind: itemValue(item.itemKind),
      lifecycleState: itemValue(item.lifecycleState),
      relationship,
      title: itemValue(item.title),
      externalUrl: itemValue(item.externalUrl),
      stale: itemValue(item.stale),
      state,
      relationshipMode,
      directionPolicyVersion,
      version: sql`${taskExternalWorkLinks.version} + 1`,
      updatedAt: now
    })
    .where(
      and(
        eq(taskExternalWorkLinks.ownerId, ownerId),
        sql`coalesce(${taskExternalWorkLinks.state}, 'active') = 'active'`,
        sql`exists (
          select 1 from ${item}
           where ${item.ownerId} = ${ownerId}
             and ${item.id} = ${taskExternalWorkLinks.itemId}
             and (${taskExternalWorkLinks.repositoryOwner}, ${taskExternalWorkLinks.repositoryName},
                  ${taskExternalWorkLinks.itemNumber}, ${taskExternalWorkLinks.itemKind},
                  ${taskExternalWorkLinks.lifecycleState}, ${taskExternalWorkLinks.relationship},
                  ${taskExternalWorkLinks.title}, ${taskExternalWorkLinks.externalUrl},
                  ${taskExternalWorkLinks.stale}, ${taskExternalWorkLinks.providerInstance},
                  ${taskExternalWorkLinks.resourceType}, ${taskExternalWorkLinks.providerResourceId},
                  ${taskExternalWorkLinks.state}, ${taskExternalWorkLinks.relationshipMode},
                  ${taskExternalWorkLinks.directionPolicyVersion})
                 is distinct from
                 (${item.repositoryOwner}, ${item.repositoryName}, ${item.itemNumber},
                  ${item.itemKind}, ${item.lifecycleState}, ${relationship}, ${item.title},
                  ${item.externalUrl}, ${item.stale}, ${providerInstance}, ${resourceType},
                  ${providerResourceId}, ${state}, ${relationshipMode},
                  ${directionPolicyVersion})
        )`
      )
    )
    .returning({ taskId: taskExternalWorkLinks.taskId });

  const taskIds = [...new Set(changedLinks.map(({ taskId }) => taskId))];
  if (taskIds.length === 0) return;
  const taskStates = await database
    .select({ id: tasks.id, updatedAt: tasks.updatedAt, trashedAt: taskTrash.deletedAt })
    .from(tasks)
    .leftJoin(taskTrash, and(eq(taskTrash.ownerId, tasks.ownerId), eq(taskTrash.taskId, tasks.id)))
    .where(and(eq(tasks.ownerId, ownerId), inArray(tasks.id, taskIds)));
  if (taskStates.length === 0) return;
  const revision = await allocateOwnerTaskRevision(database as never, ownerId);
  await database
    .update(tasks)
    .set({ revision })
    .where(
      and(
        eq(tasks.ownerId, ownerId),
        inArray(
          tasks.id,
          taskStates.map(({ id }) => id)
        )
      )
    );
  await recordOwnerTaskChanges(
    database as never,
    ownerId,
    revision,
    taskStates.map((task) => ({
      taskId: task.id,
      changeKind: task.trashedAt ? ("delete" as const) : ("upsert" as const),
      changedAt: task.updatedAt
    })),
    now
  );
}

export function createWorkSourceRepository(database: Database = getDb()) {
  return {
    async getItem(ownerId: string, itemId: string): Promise<ExternalWorkItem | null> {
      return (
        (
          await database
            .select()
            .from(externalWorkItems)
            .where(and(eq(externalWorkItems.ownerId, ownerId), eq(externalWorkItems.id, itemId)))
            .limit(1)
        )[0] ?? null
      );
    },

    async listConnections(ownerId: string): Promise<WorkSourceConnection[]> {
      return database
        .select()
        .from(workSourceConnections)
        .where(eq(workSourceConnections.ownerId, ownerId))
        .orderBy(desc(workSourceConnections.connectedAt), desc(workSourceConnections.id));
    },

    async claimScheduledRefreshTargets(
      input: { now?: Date; limit?: number; leaseMilliseconds?: number } = {}
    ): Promise<Array<{ ownerId: string; connectionId: string }>> {
      const now = z.date().parse(input.now ?? new Date());
      const limit = z
        .number()
        .int()
        .min(1)
        .max(50)
        .parse(input.limit ?? 8);
      const leaseMilliseconds = z
        .number()
        .int()
        .min(30_000)
        .max(15 * 60_000)
        .parse(input.leaseMilliseconds ?? 5 * 60_000);
      const abandonedBefore = new Date(now.getTime() - leaseMilliseconds);
      return database.transaction(async (transaction) => {
        const rankedConnections = transaction
          .select({
            ownerId: workSourceConnections.ownerId,
            connectionId: workSourceConnections.id,
            lastConfirmedAt: workSourceConnections.lastConfirmedAt,
            ownerRank: sql<number>`row_number() over (
              partition by ${workSourceConnections.ownerId}
              order by ${workSourceConnections.lastConfirmedAt} asc nulls first,
                       ${workSourceConnections.updatedAt},
                       ${workSourceConnections.id}
            )`.as("owner_rank")
          })
          .from(workSourceConnections)
          .where(
            and(
              or(
                isNull(workSourceConnections.retryNotBefore),
                lte(workSourceConnections.retryNotBefore, now)
              ),
              or(
                inArray(workSourceConnections.status, ["healthy", "stale"]),
                and(
                  eq(workSourceConnections.status, "syncing"),
                  lte(workSourceConnections.updatedAt, abandonedBefore)
                )
              )
            )
          )
          .as("ranked_work_source_connections");
        const candidates = await transaction
          .select()
          .from(rankedConnections)
          .orderBy(
            asc(rankedConnections.ownerRank),
            sql`${rankedConnections.lastConfirmedAt} asc nulls first`,
            asc(rankedConnections.ownerId),
            asc(rankedConnections.connectionId)
          )
          .limit(Math.min(limit * 4, 200));
        const claimed: Array<{ ownerId: string; connectionId: string }> = [];
        for (const candidate of candidates) {
          if (claimed.length >= limit) break;
          const [current] = await transaction
            .select({
              ownerId: workSourceConnections.ownerId,
              connectionId: workSourceConnections.id
            })
            .from(workSourceConnections)
            .where(
              and(
                eq(workSourceConnections.ownerId, candidate.ownerId),
                eq(workSourceConnections.id, candidate.connectionId),
                and(
                  or(
                    isNull(workSourceConnections.retryNotBefore),
                    lte(workSourceConnections.retryNotBefore, now)
                  ),
                  or(
                    inArray(workSourceConnections.status, ["healthy", "stale"]),
                    and(
                      eq(workSourceConnections.status, "syncing"),
                      lte(workSourceConnections.updatedAt, abandonedBefore)
                    )
                  )
                )
              )
            )
            .for("update", { skipLocked: true })
            .limit(1);
          if (!current) continue;
          const [updated] = await transaction
            .update(workSourceConnections)
            .set({ status: "syncing", statusReason: null, updatedAt: now })
            .where(
              and(
                eq(workSourceConnections.ownerId, current.ownerId),
                eq(workSourceConnections.id, current.connectionId)
              )
            )
            .returning({
              ownerId: workSourceConnections.ownerId,
              connectionId: workSourceConnections.id
            });
          if (updated) claimed.push(updated);
        }
        return claimed;
      });
    },

    async hasUsableConnection(ownerId: string): Promise<boolean> {
      const [connection] = await database
        .select({ id: workSourceConnections.id })
        .from(workSourceConnections)
        .where(
          and(
            eq(workSourceConnections.ownerId, ownerId),
            inArray(workSourceConnections.status, ["healthy", "syncing", "stale"])
          )
        )
        .limit(1);
      return Boolean(connection);
    },

    async getConnection(
      ownerId: string,
      connectionId: string
    ): Promise<WorkSourceConnection | null> {
      return (
        (
          await database
            .select()
            .from(workSourceConnections)
            .where(
              and(
                eq(workSourceConnections.ownerId, ownerId),
                eq(workSourceConnections.id, connectionId)
              )
            )
            .limit(1)
        )[0] ?? null
      );
    },

    async getConnectionByProviderSubjectHash(
      providerSubjectHash: string
    ): Promise<WorkSourceConnection | null> {
      return (
        (
          await database
            .select()
            .from(workSourceConnections)
            .where(
              and(
                eq(workSourceConnections.provider, "github"),
                eq(workSourceConnections.providerSubjectHash, providerSubjectHash)
              )
            )
            .limit(1)
        )[0] ?? null
      );
    },

    async getConnectionByProviderSubjectHashes(
      providerSubjectHashes: readonly WorkSourceProviderIdentityHash[]
    ): Promise<WorkSourceConnection | null> {
      const candidates = normalizeProviderIdentityHashes(providerSubjectHashes);
      const connections = await database
        .select({ ...getTableColumns(workSourceConnections) })
        .from(workSourceConnections)
        .leftJoin(
          integrationProviderSubjects,
          and(
            eq(integrationProviderSubjects.ownerId, workSourceConnections.ownerId),
            eq(integrationProviderSubjects.id, workSourceConnections.providerSubjectId),
            eq(integrationProviderSubjects.provider, workSourceConnections.provider),
            eq(
              integrationProviderSubjects.providerInstance,
              sql<string>`coalesce(${workSourceConnections.providerInstance}, 'github.com')`
            )
          )
        )
        .where(
          and(
            eq(workSourceConnections.provider, "github"),
            sql`coalesce(${workSourceConnections.providerInstance}, 'github.com') = 'github.com'`,
            or(
              providerIdentityCandidateCondition(
                candidates,
                workSourceConnections.providerSubjectHash,
                workSourceConnections.providerSubjectKeyVersion
              ),
              providerIdentityCandidateCondition(
                candidates,
                integrationProviderSubjects.providerSubjectHash,
                integrationProviderSubjects.providerSubjectKeyVersion
              )
            )
          )
        )
        .limit(2);
      if (connections.length > 1) {
        throw new WorkSourceConflictError("Duplicate GitHub identities require repair.");
      }
      return connections[0] ?? null;
    },

    async confirmConnection(
      ownerId: string,
      input: Readonly<{
        connectionId: string;
        providerSubjectHash: string;
        providerSubjectKeyVersion: string;
        providerSubjectCandidates?: readonly WorkSourceProviderIdentityHash[];
        requireExisting?: boolean;
        displayLogin: string;
        secret: WorkSourceSecretEnvelope;
        accessTokenExpiresAt: Date | null;
        refreshTokenExpiresAt: Date | null;
      }>,
      now = new Date()
    ): Promise<WorkSourceConnection> {
      const providerSubjectCandidates = normalizeProviderIdentityHashes(
        input.providerSubjectCandidates ?? [
          {
            hash: input.providerSubjectHash,
            keyVersion: input.providerSubjectKeyVersion
          }
        ]
      );
      if (
        !providerSubjectCandidates.some(
          ({ hash, keyVersion }) =>
            hash === input.providerSubjectHash && keyVersion === input.providerSubjectKeyVersion
        )
      ) {
        throw new RangeError("The active provider identity must be included in its candidates.");
      }
      return database.transaction(async (transaction) => {
        for (const candidateHash of providerSubjectCandidates.map(({ hash }) => hash).sort()) {
          await transaction.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${candidateHash}::text, 29))`
          );
        }
        const claimedConnections = await transaction
          .select({ ...getTableColumns(workSourceConnections) })
          .from(workSourceConnections)
          .where(
            and(
              eq(workSourceConnections.provider, "github"),
              sql`coalesce(${workSourceConnections.providerInstance}, 'github.com') = 'github.com'`,
              providerIdentityCandidateCondition(
                providerSubjectCandidates,
                workSourceConnections.providerSubjectHash,
                workSourceConnections.providerSubjectKeyVersion
              )
            )
          )
          .for("update")
          .limit(2);
        if (claimedConnections.length > 1) {
          throw new WorkSourceConflictError("Duplicate GitHub identities require repair.");
        }
        const claimed = claimedConnections[0];
        if (claimed && claimed.ownerId !== ownerId) {
          throw new WorkSourceConflictError(
            "This GitHub identity is already connected to another Uredan account."
          );
        }
        if (claimed && claimed.id !== input.connectionId) {
          throw new WorkSourceConflictError(
            "The GitHub connection changed. Refresh and try again."
          );
        }
        const [existing] = await transaction
          .select({
            id: workSourceConnections.id,
            providerSubjectId: workSourceConnections.providerSubjectId
          })
          .from(workSourceConnections)
          .where(
            and(
              eq(workSourceConnections.ownerId, ownerId),
              eq(workSourceConnections.id, input.connectionId)
            )
          )
          .for("update")
          .limit(1);
        if (input.requireExisting && !existing) {
          throw new WorkSourceConflictError(
            "The GitHub connection changed. Refresh and try again."
          );
        }
        const claimedSubjects = await transaction
          .select()
          .from(integrationProviderSubjects)
          .where(
            and(
              eq(integrationProviderSubjects.provider, "github"),
              eq(integrationProviderSubjects.providerInstance, "github.com"),
              providerIdentityCandidateCondition(
                providerSubjectCandidates,
                integrationProviderSubjects.providerSubjectHash,
                integrationProviderSubjects.providerSubjectKeyVersion
              )
            )
          )
          .for("update")
          .limit(2);
        if (claimedSubjects.length > 1) {
          throw new WorkSourceConflictError("Duplicate GitHub identities require repair.");
        }
        let claimedSubject: (typeof claimedSubjects)[number] | undefined = claimedSubjects[0];
        if (claimedSubject && claimedSubject.ownerId !== ownerId) {
          const [subjectConnection] = await transaction
            .select({ id: workSourceConnections.id })
            .from(workSourceConnections)
            .where(
              and(
                eq(workSourceConnections.ownerId, claimedSubject.ownerId),
                eq(workSourceConnections.providerSubjectId, claimedSubject.id)
              )
            )
            .for("update")
            .limit(1);
          if (subjectConnection) {
            throw new WorkSourceConflictError(
              "This GitHub identity is already connected to another Uredan account."
            );
          }
          const [releasedSubject] = await transaction
            .delete(integrationProviderSubjects)
            .where(
              and(
                eq(integrationProviderSubjects.ownerId, claimedSubject.ownerId),
                eq(integrationProviderSubjects.id, claimedSubject.id),
                sql`not exists (
                  select 1 from ${workSourceConnections} connection
                   where connection.owner_id = ${claimedSubject.ownerId}
                     and connection.provider_subject_id = ${claimedSubject.id}
                )`
              )
            )
            .returning({ id: integrationProviderSubjects.id });
          if (!releasedSubject) {
            throw new WorkSourceConflictError(
              "This GitHub identity is already connected to another Uredan account."
            );
          }
          claimedSubject = undefined;
        }
        const [boundSubject] = existing?.providerSubjectId
          ? await transaction
              .select()
              .from(integrationProviderSubjects)
              .where(eq(integrationProviderSubjects.id, existing.providerSubjectId))
              .for("update")
              .limit(1)
          : [];
        if (boundSubject && boundSubject.ownerId !== ownerId) {
          throw new WorkSourceConflictError("The GitHub identity binding requires repair.");
        }
        if (boundSubject && claimedSubject && boundSubject.id !== claimedSubject.id) {
          throw new WorkSourceConflictError("Duplicate GitHub identities require repair.");
        }
        const subject = boundSubject ?? claimedSubject;
        const [savedSubject] = subject
          ? await transaction
              .update(integrationProviderSubjects)
              .set({
                providerSubjectHash: input.providerSubjectHash,
                providerSubjectKeyVersion: input.providerSubjectKeyVersion,
                updatedAt: now
              })
              .where(
                and(
                  eq(integrationProviderSubjects.ownerId, ownerId),
                  eq(integrationProviderSubjects.id, subject.id),
                  eq(integrationProviderSubjects.provider, "github"),
                  eq(integrationProviderSubjects.providerInstance, "github.com")
                )
              )
              .returning({ id: integrationProviderSubjects.id })
          : await transaction
              .insert(integrationProviderSubjects)
              .values({
                ownerId,
                provider: "github",
                providerInstance: "github.com",
                providerSubjectHash: input.providerSubjectHash,
                providerSubjectKeyVersion: input.providerSubjectKeyVersion,
                createdAt: now,
                updatedAt: now
              })
              .returning({ id: integrationProviderSubjects.id });
        if (!savedSubject) {
          throw new WorkSourceConflictError("The GitHub identity was not saved.");
        }
        const values = {
          providerInstance: "github.com",
          providerSubjectId: savedSubject.id,
          providerSubjectHash: input.providerSubjectHash,
          providerSubjectKeyVersion: input.providerSubjectKeyVersion,
          displayLogin: input.displayLogin,
          secretCiphertext: input.secret.ciphertext,
          secretNonce: input.secret.nonce,
          secretAuthTag: input.secret.authTag,
          secretKeyVersion: input.secret.keyVersion,
          accessTokenExpiresAt: input.accessTokenExpiresAt,
          refreshTokenExpiresAt: input.refreshTokenExpiresAt,
          status: "healthy" as const,
          statusReason: null,
          consecutiveFailures: 0,
          retryNotBefore: null,
          lastConfirmedAt: now,
          updatedAt: now
        };
        const [connection] = existing
          ? await transaction
              .update(workSourceConnections)
              .set(values)
              .where(
                and(
                  eq(workSourceConnections.ownerId, ownerId),
                  eq(workSourceConnections.id, input.connectionId)
                )
              )
              .returning()
          : await transaction
              .insert(workSourceConnections)
              .values({
                id: input.connectionId,
                ownerId,
                provider: "github",
                ...values,
                connectedAt: now,
                createdAt: now
              })
              .returning();
        if (!connection) throw new WorkSourceConflictError("The GitHub connection was not saved.");
        return connection;
      });
    },

    async updateConnectionGrant(
      ownerId: string,
      connectionId: string,
      input: Readonly<{
        secret: WorkSourceSecretEnvelope;
        accessTokenExpiresAt: Date | null;
        refreshTokenExpiresAt: Date | null;
      }>,
      now = new Date()
    ): Promise<boolean> {
      const [updated] = await database
        .update(workSourceConnections)
        .set({
          secretCiphertext: input.secret.ciphertext,
          secretNonce: input.secret.nonce,
          secretAuthTag: input.secret.authTag,
          secretKeyVersion: input.secret.keyVersion,
          accessTokenExpiresAt: input.accessTokenExpiresAt,
          refreshTokenExpiresAt: input.refreshTokenExpiresAt,
          updatedAt: now
        })
        .where(
          and(
            eq(workSourceConnections.ownerId, ownerId),
            eq(workSourceConnections.id, connectionId)
          )
        )
        .returning({ id: workSourceConnections.id });
      return Boolean(updated);
    },

    async markConnectionStatus(
      ownerId: string,
      connectionId: string,
      status: WorkSourceConnection["status"],
      statusReason: string | null,
      now = new Date(),
      retry: { consecutiveFailures: number; notBefore: Date } | null = null
    ): Promise<boolean> {
      const [updated] = await database
        .update(workSourceConnections)
        .set({
          status,
          statusReason,
          consecutiveFailures: status === "healthy" ? 0 : retry?.consecutiveFailures,
          retryNotBefore: status === "healthy" ? null : retry?.notBefore,
          lastConfirmedAt: status === "healthy" ? now : undefined,
          updatedAt: now
        })
        .where(
          and(
            eq(workSourceConnections.ownerId, ownerId),
            eq(workSourceConnections.id, connectionId)
          )
        )
        .returning({ id: workSourceConnections.id });
      return Boolean(updated);
    },

    async disconnect(ownerId: string, connectionId: string): Promise<boolean> {
      return database.transaction(async (transaction) => {
        const [deleted] = await transaction
          .delete(workSourceConnections)
          .where(
            and(
              eq(workSourceConnections.ownerId, ownerId),
              eq(workSourceConnections.id, connectionId)
            )
          )
          .returning({
            id: workSourceConnections.id,
            providerSubjectId: workSourceConnections.providerSubjectId
          });
        if (!deleted) return false;
        await refreshOwnerProjectionState(transaction as unknown as Database, ownerId, new Date());
        await transaction.delete(externalWorkItems).where(
          and(
            eq(externalWorkItems.ownerId, ownerId),
            eq(externalWorkItems.stale, true),
            sql`not exists (
                select 1 from ${taskExternalWorkLinks} link
                 where link.owner_id = ${ownerId} and link.item_id = ${externalWorkItems.id}
                   and coalesce(link.state, 'active') = 'active'
              )`
          )
        );
        if (deleted.providerSubjectId) {
          await transaction.delete(integrationProviderSubjects).where(
            and(
              eq(integrationProviderSubjects.ownerId, ownerId),
              eq(integrationProviderSubjects.id, deleted.providerSubjectId),
              sql`not exists (
                select 1 from ${workSourceConnections} connection
                 where connection.owner_id = ${ownerId}
                   and connection.provider_subject_id = ${deleted.providerSubjectId}
              )`
            )
          );
        }
        return true;
      });
    },

    async listInstallations(
      ownerId: string,
      connectionId?: string
    ): Promise<GithubInstallationObservation[]> {
      return database
        .select()
        .from(githubInstallationObservations)
        .where(
          and(
            eq(githubInstallationObservations.ownerId, ownerId),
            connectionId ? eq(githubInstallationObservations.connectionId, connectionId) : undefined
          )
        )
        .orderBy(
          desc(githubInstallationObservations.lastConfirmedAt),
          desc(githubInstallationObservations.installationHash)
        );
    },

    async getInstallationHash(
      ownerId: string,
      connectionId: string,
      installationId: string
    ): Promise<string | null> {
      const parsedOwnerId = z.uuid().parse(ownerId);
      const parsedConnectionId = z.uuid().parse(connectionId);
      const parsedInstallationId = z
        .string()
        .regex(/^[1-9][0-9]{0,19}$/)
        .parse(installationId);
      const installations = await database
        .select({ installationHash: githubInstallationObservations.installationHash })
        .from(githubInstallationObservations)
        .where(
          and(
            eq(githubInstallationObservations.ownerId, parsedOwnerId),
            eq(githubInstallationObservations.connectionId, parsedConnectionId),
            eq(githubInstallationObservations.installationId, parsedInstallationId)
          )
        )
        .orderBy(
          desc(githubInstallationObservations.lastConfirmedAt),
          desc(githubInstallationObservations.updatedAt),
          desc(githubInstallationObservations.installationHash)
        )
        .limit(2);
      if (installations.length > 1) {
        throw new WorkSourceConflictError("Duplicate GitHub installations require repair.");
      }
      return installations[0]?.installationHash ?? null;
    },

    async listRefreshTargetsByInstallationHash(
      installationHash: string
    ): Promise<Array<{ ownerId: string; connectionId: string }>> {
      return database
        .selectDistinct({
          ownerId: githubInstallationObservations.ownerId,
          connectionId: githubInstallationObservations.connectionId
        })
        .from(githubInstallationObservations)
        .where(eq(githubInstallationObservations.installationHash, installationHash));
    },

    async listRefreshTargetsByInstallationHashes(
      installationHashes: readonly string[]
    ): Promise<Array<{ ownerId: string; connectionId: string }>> {
      const hashes = normalizeDigestHashes(installationHashes);
      return database
        .selectDistinct({
          ownerId: githubInstallationObservations.ownerId,
          connectionId: githubInstallationObservations.connectionId
        })
        .from(githubInstallationObservations)
        .where(inArray(githubInstallationObservations.installationHash, hashes));
    },

    async listRefreshTargetsByInstallationIdentity(input: {
      installationId: string;
      installationHashes: readonly string[];
    }): Promise<Array<{ ownerId: string; connectionId: string }>> {
      const installationId = z
        .string()
        .regex(/^[1-9][0-9]{0,19}$/)
        .parse(input.installationId);
      const hashes = normalizeDigestHashes(input.installationHashes);
      return database
        .selectDistinct({
          ownerId: githubInstallationObservations.ownerId,
          connectionId: githubInstallationObservations.connectionId
        })
        .from(githubInstallationObservations)
        .where(
          or(
            eq(githubInstallationObservations.installationId, installationId),
            inArray(githubInstallationObservations.installationHash, hashes)
          )
        );
    },

    async listRefreshTargetsByProviderSubjectHash(
      providerSubjectHash: string
    ): Promise<Array<{ ownerId: string; connectionId: string }>> {
      return database
        .select({ ownerId: workSourceConnections.ownerId, connectionId: workSourceConnections.id })
        .from(workSourceConnections)
        .where(
          and(
            eq(workSourceConnections.provider, "github"),
            eq(workSourceConnections.providerSubjectHash, providerSubjectHash)
          )
        );
    },

    async listRefreshTargetsByProviderSubjectHashes(
      providerSubjectHashes: readonly WorkSourceProviderIdentityHash[]
    ): Promise<Array<{ ownerId: string; connectionId: string }>> {
      const candidates = normalizeProviderIdentityHashes(providerSubjectHashes);
      return database
        .selectDistinct({
          ownerId: workSourceConnections.ownerId,
          connectionId: workSourceConnections.id
        })
        .from(workSourceConnections)
        .leftJoin(
          integrationProviderSubjects,
          and(
            eq(integrationProviderSubjects.ownerId, workSourceConnections.ownerId),
            eq(integrationProviderSubjects.id, workSourceConnections.providerSubjectId),
            eq(integrationProviderSubjects.provider, workSourceConnections.provider),
            eq(
              integrationProviderSubjects.providerInstance,
              sql<string>`coalesce(${workSourceConnections.providerInstance}, 'github.com')`
            )
          )
        )
        .where(
          and(
            eq(workSourceConnections.provider, "github"),
            sql`coalesce(${workSourceConnections.providerInstance}, 'github.com') = 'github.com'`,
            or(
              providerIdentityCandidateCondition(
                candidates,
                workSourceConnections.providerSubjectHash,
                workSourceConnections.providerSubjectKeyVersion
              ),
              providerIdentityCandidateCondition(
                candidates,
                integrationProviderSubjects.providerSubjectHash,
                integrationProviderSubjects.providerSubjectKeyVersion
              )
            )
          )
        );
    },

    async replaceInstallations(
      ownerId: string,
      connectionId: string,
      installations: readonly GithubInstallationInput[],
      now = new Date()
    ): Promise<void> {
      await database.transaction(async (transaction) => {
        await transaction
          .update(githubInstallationObservations)
          .set({ status: "stale", updatedAt: now })
          .where(
            and(
              eq(githubInstallationObservations.ownerId, ownerId),
              eq(githubInstallationObservations.connectionId, connectionId)
            )
          );
        for (const installation of installations) {
          await transaction
            .insert(githubInstallationObservations)
            .values({
              ownerId,
              connectionId,
              ...installation,
              status: installation.status ?? "healthy",
              lastConfirmedAt: now,
              createdAt: now,
              updatedAt: now
            })
            .onConflictDoUpdate({
              target: [
                githubInstallationObservations.ownerId,
                githubInstallationObservations.connectionId,
                githubInstallationObservations.installationHash
              ],
              set: {
                installationId: installation.installationId,
                accountLabel: installation.accountLabel,
                repositorySelection: installation.repositorySelection,
                repositoryCount: installation.repositoryCount,
                status: installation.status ?? "healthy",
                lastConfirmedAt: now,
                updatedAt: now
              }
            });
        }
        await transaction
          .update(externalWorkItemObservations)
          .set({ stale: true, updatedAt: now })
          .where(
            and(
              eq(externalWorkItemObservations.ownerId, ownerId),
              eq(externalWorkItemObservations.connectionId, connectionId),
              sql`not exists (
                select 1 from ${githubInstallationObservations} installation
                 where installation.owner_id = ${ownerId}
                   and installation.connection_id = ${connectionId}
                   and installation.installation_hash = ${externalWorkItemObservations.installationHash}
                   and installation.status = 'healthy'
              )`
            )
          );
        await refreshOwnerProjectionState(transaction as unknown as Database, ownerId, now);
      });
    },

    async replaceInstallationItems(
      ownerId: string,
      connectionId: string,
      installationHash: string,
      observations: readonly ExternalWorkObservationInput[],
      now = new Date()
    ): Promise<void> {
      await database.transaction(async (transaction) => {
        await transaction
          .update(externalWorkItemObservations)
          .set({ stale: true, updatedAt: now })
          .where(
            and(
              eq(externalWorkItemObservations.ownerId, ownerId),
              eq(externalWorkItemObservations.connectionId, connectionId),
              eq(externalWorkItemObservations.installationHash, installationHash)
            )
          );
        for (const observation of observations) {
          const [item] = await transaction
            .insert(externalWorkItems)
            .values({
              ownerId,
              provider: "github",
              providerInstance: "github.com",
              resourceType: observation.itemKind,
              providerResourceId: observation.itemNodeId,
              repositoryNodeId: observation.repositoryNodeId,
              itemNodeId: observation.itemNodeId,
              repositoryOwner: observation.repositoryOwner,
              repositoryName: observation.repositoryName,
              itemNumber: observation.itemNumber,
              itemKind: observation.itemKind,
              title: observation.title,
              lifecycleState: observation.lifecycleState,
              externalUrl: observation.externalUrl,
              providerUpdatedAt: observation.providerUpdatedAt,
              lastConfirmedAt: now,
              stale: false,
              createdAt: now,
              updatedAt: now
            })
            .onConflictDoUpdate({
              target: [
                externalWorkItems.ownerId,
                externalWorkItems.provider,
                externalWorkItems.repositoryNodeId,
                externalWorkItems.itemNodeId
              ],
              set: {
                providerInstance: "github.com",
                resourceType: observation.itemKind,
                providerResourceId: observation.itemNodeId,
                repositoryOwner: observation.repositoryOwner,
                repositoryName: observation.repositoryName,
                itemNumber: observation.itemNumber,
                itemKind: observation.itemKind,
                title: observation.title,
                lifecycleState: observation.lifecycleState,
                externalUrl: observation.externalUrl,
                providerUpdatedAt: observation.providerUpdatedAt,
                lastConfirmedAt: now,
                stale: false,
                updatedAt: now
              }
            })
            .returning({ id: externalWorkItems.id });
          if (!item) throw new WorkSourceConflictError("A GitHub work item was not saved.");
          await transaction
            .insert(externalWorkItemObservations)
            .values({
              ownerId,
              itemId: item.id,
              connectionId,
              installationHash,
              relationship: observation.relationship,
              lastConfirmedAt: now,
              stale: false,
              createdAt: now,
              updatedAt: now
            })
            .onConflictDoUpdate({
              target: [
                externalWorkItemObservations.ownerId,
                externalWorkItemObservations.itemId,
                externalWorkItemObservations.connectionId,
                externalWorkItemObservations.installationHash
              ],
              set: {
                relationship: observation.relationship,
                lastConfirmedAt: now,
                stale: false,
                updatedAt: now
              }
            });
        }
        await refreshOwnerProjectionState(transaction as unknown as Database, ownerId, now);
      });
    },

    async listAvailable(
      ownerId: string,
      input: Readonly<{
        query?: string;
        connectionId?: string;
        sourceContainer?: string;
        itemKind?: "issue" | "pull_request";
        lifecycleState?: "open" | "draft" | "closed" | "merged";
        relationship?: "none" | "assigned" | "review_requested" | "author";
        pageSize: number;
        cursor?: string;
      }>
    ): Promise<{ items: AvailableWorkItemRow[]; nextCursor: string | null }> {
      const cursor = decodeCursor(input.cursor);
      const relationship = sql<AvailableWorkItemRow["relationship"]>`coalesce((
        select observation.relationship
          from ${externalWorkItemObservations} observation
         where observation.owner_id = ${ownerId}
           and observation.item_id = ${externalWorkItems.id}
           and observation.stale = false
         order by case observation.relationship
           when 'review_requested' then 0 when 'assigned' then 1 when 'author' then 2 else 3 end,
           observation.last_confirmed_at desc
         limit 1
      ), 'none')`;
      const accountLabels = sql<string[]>`coalesce((
        select jsonb_agg(distinct installation.account_label order by installation.account_label)
          from ${externalWorkItemObservations} observation
          join ${githubInstallationObservations} installation
            on installation.owner_id = observation.owner_id
           and installation.connection_id = observation.connection_id
           and installation.installation_hash = observation.installation_hash
         where observation.owner_id = ${ownerId}
           and observation.item_id = ${externalWorkItems.id}
           and observation.stale = false
           and installation.status = 'healthy'
      ), '[]'::jsonb)`;
      const filters: Array<SQL | undefined> = [
        eq(externalWorkItems.ownerId, ownerId),
        eq(externalWorkItems.stale, false),
        input.lifecycleState
          ? eq(externalWorkItems.lifecycleState, input.lifecycleState)
          : inArray(externalWorkItems.lifecycleState, ["open", "draft"]),
        input.itemKind ? eq(externalWorkItems.itemKind, input.itemKind) : undefined,
        input.sourceContainer
          ? eq(
              sql<string>`${externalWorkItems.repositoryOwner} || '/' || ${externalWorkItems.repositoryName}`,
              input.sourceContainer
            )
          : undefined,
        input.query
          ? or(
              sql<boolean>`position(lower(${input.query}) in lower(${externalWorkItems.title})) > 0`,
              sql<boolean>`position(lower(${input.query}) in lower(${externalWorkItems.repositoryOwner} || '/' || ${externalWorkItems.repositoryName})) > 0`,
              sql<boolean>`${externalWorkItems.itemNumber}::text = ${input.query}`
            )
          : undefined,
        input.connectionId
          ? sql<boolean>`exists (
              select 1 from ${externalWorkItemObservations} observation
               where observation.owner_id = ${ownerId}
                 and observation.item_id = ${externalWorkItems.id}
                 and observation.connection_id = ${input.connectionId}
                 and observation.stale = false
            )`
          : undefined,
        input.relationship ? eq(relationship, input.relationship) : undefined,
        sql<boolean>`not exists (
          select 1 from ${taskExternalWorkLinks} link
           where link.owner_id = ${ownerId} and link.item_id = ${externalWorkItems.id}
             and coalesce(link.state, 'active') = 'active'
        )`,
        cursor
          ? or(
              lt(externalWorkItems.providerUpdatedAt, cursor.at),
              and(
                eq(externalWorkItems.providerUpdatedAt, cursor.at),
                lt(externalWorkItems.id, cursor.id)
              )
            )
          : undefined
      ];
      const rows = await database
        .select({ ...getTableColumns(externalWorkItems), relationship, accountLabels })
        .from(externalWorkItems)
        .where(and(...filters))
        .orderBy(desc(externalWorkItems.providerUpdatedAt), desc(externalWorkItems.id))
        .limit(input.pageSize + 1);
      const page = rows.slice(0, input.pageSize);
      return {
        items: page,
        nextCursor:
          rows.length > input.pageSize && page.length > 0 ? encodeCursor(page.at(-1)!) : null
      };
    },

    async recordWebhookDelivery(
      deliveryHash: string,
      event: string,
      action: string,
      outcome: "accepted" | "ignored" | "failed",
      now = new Date()
    ): Promise<boolean> {
      const [inserted] = await database
        .insert(githubWebhookDeliveries)
        .values({
          deliveryHash,
          event,
          action,
          outcome,
          createdAt: now,
          expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60_000)
        })
        .onConflictDoNothing()
        .returning({ deliveryHash: githubWebhookDeliveries.deliveryHash });
      return Boolean(inserted);
    },

    async maintenance(now = new Date()): Promise<{
      expiredDeliveries: number;
      expiredMutationReceipts: number;
      expiredUnlinkedItems: number;
    }> {
      const [deliveries, receipts, items] = await database.transaction(async (transaction) => {
        const deliveries = await transaction
          .delete(githubWebhookDeliveries)
          .where(lte(githubWebhookDeliveries.expiresAt, now))
          .returning({ id: githubWebhookDeliveries.deliveryHash });
        const receipts = await transaction
          .delete(workSourceMutationReceipts)
          .where(
            lte(workSourceMutationReceipts.createdAt, new Date(now.getTime() - 30 * 86_400_000))
          )
          .returning({ id: workSourceMutationReceipts.idempotencyKey });
        const items = await transaction
          .delete(externalWorkItems)
          .where(
            and(
              lte(externalWorkItems.lastConfirmedAt, new Date(now.getTime() - 7 * 86_400_000)),
              sql`not exists (
                  select 1 from ${taskExternalWorkLinks} link
                   where link.owner_id = ${externalWorkItems.ownerId}
                     and link.item_id = ${externalWorkItems.id}
                     and coalesce(link.state, 'active') = 'active'
                )`
            )
          )
          .returning({ id: externalWorkItems.id });
        await transaction.delete(integrationProviderSubjects).where(
          sql`not exists (
            select 1 from ${workSourceConnections} connection
             where connection.owner_id = ${integrationProviderSubjects.ownerId}
               and connection.provider_subject_id = ${integrationProviderSubjects.id}
          )`
        );
        return [deliveries, receipts, items] as const;
      });
      return {
        expiredDeliveries: deliveries.length,
        expiredMutationReceipts: receipts.length,
        expiredUnlinkedItems: items.length
      };
    }
  };
}

export type WorkSourceRepository = ReturnType<typeof createWorkSourceRepository>;
