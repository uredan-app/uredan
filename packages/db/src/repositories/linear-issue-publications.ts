import { createHash, randomUUID } from "node:crypto";

import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import { positionKeyFromLegacySortKey } from "../position";
import {
  allocateOwnerTaskRevision,
  reconcileOwnerTaskChanges,
  recordOwnerTaskChanges
} from "../task-sync";
import { nextTaskVersion } from "./task-helpers";
import {
  linearObservationGrantedScopesSchema,
  linearObservationResourceInputSchema,
  linearObservationSelectedScopeSchema
} from "../linear-work-inputs";
import {
  calendarAccountDeletionFences,
  integrationConnections,
  integrationProviderSubjects,
  integrationSourceResources,
  linearConnectionScopes,
  linearIssuePublications,
  linearSourceMetadata,
  taskIntegrationSourceLinks,
  taskTrash,
  tasks,
  type LinearIssuePublication
} from "../schema";

const uuid = z.uuid().transform((value) => value.toLowerCase());
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const revision = z.number().int().min(1).max(2_147_483_647);
const beginSchema = z
  .object({
    operationId: uuid,
    taskId: uuid,
    taskVersion: z.number().int().min(0).max(2_147_483_647),
    connectionId: uuid,
    providerSubjectId: uuid,
    workspaceId: uuid,
    viewerId: uuid,
    workspaceUrlKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/),
    grantRevision: revision,
    scopeVersion: revision,
    teamId: uuid,
    projectId: uuid.nullable(),
    policyDigest: digest,
    catalogDigest: digest,
    reviewDigest: digest,
    contentDigest: digest,
    requestDigest: digest,
    conformanceDigest: digest,
    reviewExpiresAt: z.date(),
    recoveryIssueId: uuid.nullable()
  })
  .strict();
const keySchema = z.object({ operationId: uuid, requestDigest: digest }).strict();
const dispatchSchema = keySchema.extend({ dispatchToken: uuid }).strict();
const resultSchema = dispatchSchema
  .extend({
    issueId: uuid,
    workspaceId: uuid,
    teamId: uuid,
    projectId: uuid.nullable(),
    issueIdentifier: z
      .string()
      .max(100)
      .regex(/^[A-Za-z][A-Za-z0-9]*-[1-9][0-9]*$/),
    issueUrl: linearObservationResourceInputSchema.shape.externalUrl
  })
  .strict();
const linkedSchema = dispatchSchema.extend({ linkedSourceId: uuid }).strict();
const pendingStates = ["dispatching", "creation_uncertain", "provider_acknowledged"] as const;

export type BeginLinearIssuePublicationInput = z.input<typeof beginSchema>;
export type LinearIssuePublicationKey = z.input<typeof keySchema>;
export type LinearIssuePublicationDispatch = z.input<typeof dispatchSchema>;
export type AcknowledgeLinearIssuePublicationInput = z.input<typeof resultSchema>;
export type CompleteLinearIssuePublicationLinkInput = z.input<typeof linkedSchema>;
export type LinearIssuePublicationDecision = Readonly<{
  kind: "dispatch" | "existing";
  operation: LinearIssuePublication;
}>;

export class LinearIssuePublicationError extends Error {
  constructor(
    readonly code: "conflict" | "authority_changed" | "not_found" | "publication_pending"
  ) {
    super("Linear issue publication persistence failed.");
    this.name = "LinearIssuePublicationError";
  }
}
function fail(code: LinearIssuePublicationError["code"]): never {
  throw new LinearIssuePublicationError(code);
}

async function lockOwner(database: Database, ownerId: string) {
  // Same order as capture/task writes and connection administration. Never hold
  // these transaction locks across provider I/O.
  for (const salt of [31, 19, 0]) {
    await database.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, ${salt}))`
    );
  }
  const [fence] = await database
    .select({ id: calendarAccountDeletionFences.ownerId })
    .from(calendarAccountDeletionFences)
    .where(
      and(
        eq(calendarAccountDeletionFences.ownerId, ownerId),
        sql`${calendarAccountDeletionFences.claimExpiresAt} > clock_timestamp()`
      )
    )
    .limit(1);
  if (fence) fail("authority_changed");
}
async function clock(database: Database): Promise<Date> {
  const value = await database.execute(sql`select clock_timestamp() as now`);
  const rows = Array.isArray(value) ? value : "rows" in value ? value.rows : [];
  const [row] = rows as { now: Date }[];
  if (!row) fail("conflict");
  return z.coerce.date().parse(row.now);
}
async function read(database: Database, ownerId: string, operationId: string) {
  const [row] = await database
    .select({ operation: linearIssuePublications })
    .from(linearIssuePublications)
    .innerJoin(tasks, and(eq(tasks.ownerId, ownerId), eq(tasks.id, linearIssuePublications.taskId)))
    .where(
      and(
        eq(linearIssuePublications.ownerId, ownerId),
        eq(linearIssuePublications.operationId, operationId)
      )
    )
    .limit(1);
  return row?.operation ?? null;
}
function sameIntent(row: LinearIssuePublication, input: z.output<typeof beginSchema>) {
  return Object.entries(input).every(([key, value]) => {
    const stored = row[key as keyof typeof input];
    return value instanceof Date
      ? stored instanceof Date && stored.getTime() === value.getTime()
      : stored === value;
  });
}
async function dispatchRecord(
  database: Database,
  ownerId: string,
  key: z.output<typeof dispatchSchema>
) {
  const row = await read(database, ownerId, key.operationId);
  if (!row) fail("not_found");
  if (row.requestDigest !== key.requestDigest || row.dispatchToken !== key.dispatchToken)
    fail("conflict");
  return row;
}

async function finishLocalLink(
  database: Database,
  ownerId: string,
  row: LinearIssuePublication,
  linkedSourceId: string,
  now: Date
) {
  const [updated] = await database
    .update(linearIssuePublications)
    .set({ state: "linked", linkedSourceId, linkedAt: now, updatedAt: now })
    .where(
      and(
        eq(linearIssuePublications.ownerId, ownerId),
        eq(linearIssuePublications.operationId, row.operationId),
        eq(linearIssuePublications.dispatchToken, row.dispatchToken),
        eq(linearIssuePublications.state, "provider_acknowledged")
      )
    )
    .returning();
  return updated ?? fail("conflict");
}

async function assertCurrentDispatchAuthority(
  database: Database,
  ownerId: string,
  input: z.output<typeof beginSchema>
) {
  const [task] = await database
    .select({ version: tasks.version })
    .from(tasks)
    .leftJoin(taskTrash, and(eq(taskTrash.ownerId, ownerId), eq(taskTrash.taskId, tasks.id)))
    .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, input.taskId), isNull(taskTrash.taskId)))
    .limit(1);
  if (!task || (task.version ?? 0) !== input.taskVersion) fail("authority_changed");
  const [source] = await database
    .select({ id: taskIntegrationSourceLinks.id })
    .from(taskIntegrationSourceLinks)
    .where(
      and(
        eq(taskIntegrationSourceLinks.ownerId, ownerId),
        eq(taskIntegrationSourceLinks.taskId, input.taskId),
        eq(taskIntegrationSourceLinks.provider, "linear"),
        eq(taskIntegrationSourceLinks.state, "active")
      )
    )
    .limit(1);
  if (source) fail("authority_changed");
  const [account] = await database
    .select({ scope: linearConnectionScopes, grant: integrationConnections.grantedScopes })
    .from(linearConnectionScopes)
    .innerJoin(
      integrationConnections,
      and(
        eq(integrationConnections.ownerId, ownerId),
        eq(integrationConnections.id, linearConnectionScopes.connectionId),
        eq(integrationConnections.providerSubjectId, linearConnectionScopes.providerSubjectId)
      )
    )
    .innerJoin(
      integrationProviderSubjects,
      and(
        eq(integrationProviderSubjects.ownerId, ownerId),
        eq(integrationProviderSubjects.id, integrationConnections.providerSubjectId),
        eq(integrationProviderSubjects.provider, "linear"),
        eq(integrationProviderSubjects.providerInstance, input.workspaceId)
      )
    )
    .where(
      and(
        eq(linearConnectionScopes.ownerId, ownerId),
        eq(linearConnectionScopes.connectionId, input.connectionId),
        eq(linearConnectionScopes.providerSubjectId, input.providerSubjectId),
        eq(linearConnectionScopes.workspaceId, input.workspaceId),
        eq(linearConnectionScopes.viewerId, input.viewerId),
        eq(linearConnectionScopes.workspaceUrlKey, input.workspaceUrlKey),
        eq(linearConnectionScopes.version, input.scopeVersion),
        sql`not coalesce(${linearConnectionScopes.paused}, false)`,
        eq(integrationConnections.grantRevision, input.grantRevision),
        eq(integrationConnections.health, "healthy"),
        isNull(integrationConnections.state),
        sql`(${integrationConnections.retryNotBefore} is null or ${integrationConnections.retryNotBefore} <= clock_timestamp())`,
        sql`(${integrationConnections.accessTokenExpiresAt} is null or ${integrationConnections.accessTokenExpiresAt} > clock_timestamp())`
      )
    )
    .limit(1);
  const selection = linearObservationSelectedScopeSchema.safeParse(account?.scope.selectedScope);
  const grant = linearObservationGrantedScopesSchema.safeParse(account?.grant);
  if (!selection.success || !grant.success || !grant.data.includes("issues:create"))
    fail("authority_changed");
  const team = selection.data.teams.find(({ teamId }) => teamId === input.teamId);
  if (
    !team ||
    (input.projectId
      ? team.projectIds !== null && !team.projectIds.includes(input.projectId)
      : !team.includeUnprojected)
  )
    fail("authority_changed");
}

/** Persistence is not publication authority. The application caller validates the principal/entitlement, unchanged authenticated
 * review, exact policy/catalog and accepted live conformance verdict, and
 * rechecks authority immediately before I/O. Stored digests do not prove those
 * gates. This repository performs no network request or credential read. */
export function createLinearIssuePublicationRepository(database: Database = getDb()) {
  return {
    async begin(
      ownerValue: string,
      inputValue: BeginLinearIssuePublicationInput
    ): Promise<LinearIssuePublicationDecision> {
      const ownerId = uuid.parse(ownerValue);
      const input = beginSchema.parse(inputValue);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await lockOwner(scoped, ownerId);
        const existing = await read(scoped, ownerId, input.operationId);
        if (existing) {
          if (!sameIntent(existing, input)) fail("conflict");
          return { kind: "existing", operation: existing };
        }
        const [pending] = await scoped
          .select({ id: linearIssuePublications.operationId })
          .from(linearIssuePublications)
          .where(
            and(
              eq(linearIssuePublications.ownerId, ownerId),
              eq(linearIssuePublications.taskId, input.taskId),
              inArray(linearIssuePublications.state, pendingStates)
            )
          )
          .limit(1);
        if (pending) fail("publication_pending");
        const now = await clock(scoped);
        if (
          input.reviewExpiresAt <= now ||
          input.reviewExpiresAt.getTime() > now.getTime() + 600_000
        )
          fail("authority_changed");
        await assertCurrentDispatchAuthority(scoped, ownerId, input);
        if (input.recoveryIssueId) {
          const [reserved] = await scoped
            .select({ id: linearIssuePublications.operationId })
            .from(linearIssuePublications)
            .where(
              and(
                eq(linearIssuePublications.ownerId, ownerId),
                eq(linearIssuePublications.workspaceId, input.workspaceId),
                sql`coalesce(${linearIssuePublications.issueId}, ${linearIssuePublications.recoveryIssueId}) = ${input.recoveryIssueId}::uuid`
              )
            )
            .limit(1);
          if (reserved) fail("conflict");
        }
        const [operation] = await scoped
          .insert(linearIssuePublications)
          .values({
            ...input,
            ownerId,
            state: "dispatching",
            dispatchToken: randomUUID(),
            dispatchExpiresAt: new Date(now.getTime() + 120_000),
            createdAt: now,
            updatedAt: now
          })
          .returning();
        if (!operation) fail("conflict");
        return { kind: "dispatch", operation };
      });
    },

    async get(ownerValue: string, keyValue: LinearIssuePublicationKey) {
      const ownerId = uuid.parse(ownerValue);
      const key = keySchema.parse(keyValue);
      const operation = await read(database, ownerId, key.operationId);
      if (operation && operation.requestDigest !== key.requestDigest) fail("conflict");
      return operation;
    },

    /** Retained state remains readable without a current provider grant/review. */
    async getForTask(ownerValue: string, inputValue: { operationId: string; taskId: string }) {
      const ownerId = uuid.parse(ownerValue);
      const input = z.object({ operationId: uuid, taskId: uuid }).strict().parse(inputValue);
      const row = await read(database, ownerId, input.operationId);
      return row?.taskId === input.taskId ? row : null;
    },

    /** Recheck the sole claim immediately before I/O; expiry never reclaims it. */
    async assertDispatchReady(ownerValue: string, keyValue: LinearIssuePublicationDispatch) {
      const ownerId = uuid.parse(ownerValue);
      const key = dispatchSchema.parse(keyValue);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await lockOwner(scoped, ownerId);
        const row = await dispatchRecord(scoped, ownerId, key);
        const now = await clock(scoped);
        if (
          row.state !== "dispatching" ||
          row.dispatchExpiresAt <= now ||
          row.reviewExpiresAt <= now
        )
          fail("authority_changed");
        await assertCurrentDispatchAuthority(scoped, ownerId, row);
      });
    },

    async findPendingForTask(ownerValue: string, taskValue: string) {
      const ownerId = uuid.parse(ownerValue);
      const taskId = uuid.parse(taskValue);
      const [row] = await database
        .select({ operation: linearIssuePublications })
        .from(linearIssuePublications)
        .innerJoin(
          tasks,
          and(eq(tasks.ownerId, ownerId), eq(tasks.id, linearIssuePublications.taskId))
        )
        .where(
          and(
            eq(linearIssuePublications.ownerId, ownerId),
            eq(linearIssuePublications.taskId, taskId),
            inArray(linearIssuePublications.state, pendingStates)
          )
        )
        .orderBy(desc(linearIssuePublications.createdAt))
        .limit(1);
      return row?.operation ?? null;
    },

    async markUncertain(ownerValue: string, keyValue: LinearIssuePublicationDispatch) {
      const ownerId = uuid.parse(ownerValue);
      const key = dispatchSchema.parse(keyValue);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await lockOwner(scoped, ownerId);
        const row = await dispatchRecord(scoped, ownerId, key);
        if (row.state !== "dispatching") return row;
        const [updated] = await scoped
          .update(linearIssuePublications)
          .set({ state: "creation_uncertain", updatedAt: await clock(scoped) })
          .where(
            and(
              eq(linearIssuePublications.ownerId, ownerId),
              eq(linearIssuePublications.operationId, key.operationId),
              eq(linearIssuePublications.dispatchToken, key.dispatchToken),
              eq(linearIssuePublications.state, "dispatching")
            )
          )
          .returning();
        return updated ?? fail("conflict");
      });
    },

    /** Sole claimant only, after proving it has not attempted or spawned
     * provider I/O and will never send this claim. A timeout, HTTP/GraphQL error,
     * expired lease or possible attempt cannot use this transition. The future
     * dispatcher must serialize its before-request cancellation with I/O. */
    async recordRequestNotSent(ownerValue: string, keyValue: LinearIssuePublicationDispatch) {
      const ownerId = uuid.parse(ownerValue);
      const key = dispatchSchema.parse(keyValue);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await lockOwner(scoped, ownerId);
        const row = await dispatchRecord(scoped, ownerId, key);
        if (row.state === "not_created" && row.nonCreationReason === "request_not_sent") return row;
        const now = await clock(scoped);
        if (row.state !== "dispatching" || row.dispatchExpiresAt <= now) fail("conflict");
        const [updated] = await scoped
          .update(linearIssuePublications)
          .set({
            state: "not_created",
            nonCreationReason: "request_not_sent",
            nonCreationAt: now,
            updatedAt: now
          })
          .where(
            and(
              eq(linearIssuePublications.ownerId, ownerId),
              eq(linearIssuePublications.operationId, row.operationId),
              eq(linearIssuePublications.dispatchToken, key.dispatchToken),
              eq(linearIssuePublications.state, "dispatching")
            )
          )
          .returning();
        return updated ?? fail("conflict");
      });
    },

    async acknowledge(ownerValue: string, inputValue: AcknowledgeLinearIssuePublicationInput) {
      const ownerId = uuid.parse(ownerValue);
      const input = resultSchema.parse(inputValue);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await lockOwner(scoped, ownerId);
        const row = await dispatchRecord(scoped, ownerId, input);
        if (row.state === "not_created") fail("conflict");
        const path = new URL(input.issueUrl).pathname.split("/");
        if (
          input.workspaceId !== row.workspaceId ||
          input.teamId !== row.teamId ||
          input.projectId !== row.projectId ||
          path[1] !== row.workspaceUrlKey ||
          path[2] !== "issue" ||
          path[3] !== input.issueIdentifier ||
          (row.recoveryIssueId && row.recoveryIssueId !== input.issueId)
        )
          fail("conflict");
        if (row.state === "provider_acknowledged" || row.state === "linked") {
          if (
            row.issueId !== input.issueId ||
            row.issueIdentifier !== input.issueIdentifier ||
            row.issueUrl !== input.issueUrl
          )
            fail("conflict");
          return row;
        }
        const [other] = await scoped
          .select({ id: linearIssuePublications.operationId })
          .from(linearIssuePublications)
          .where(
            and(
              eq(linearIssuePublications.ownerId, ownerId),
              eq(linearIssuePublications.workspaceId, row.workspaceId),
              ne(linearIssuePublications.operationId, row.operationId),
              sql`coalesce(${linearIssuePublications.issueId}, ${linearIssuePublications.recoveryIssueId}) = ${input.issueId}::uuid`
            )
          )
          .limit(1);
        if (other) fail("conflict");
        const now = await clock(scoped);
        const [updated] = await scoped
          .update(linearIssuePublications)
          .set({
            state: "provider_acknowledged",
            issueId: input.issueId,
            issueIdentifier: input.issueIdentifier,
            issueUrl: input.issueUrl,
            acknowledgedAt: now,
            updatedAt: now
          })
          .where(
            and(
              eq(linearIssuePublications.ownerId, ownerId),
              eq(linearIssuePublications.operationId, row.operationId),
              eq(linearIssuePublications.dispatchToken, input.dispatchToken)
            )
          )
          .returning();
        return updated ?? fail("conflict");
      });
    },

    /** Finish only the local side of an exact durable acknowledgement. No
     * provider access is required, and local edits/Trash do not change its
     * original task. Receipt replay never restores an explicitly unlinked source. */
    async linkAcknowledgedIssue(ownerValue: string, inputValue: LinearIssuePublicationDispatch) {
      const ownerId = uuid.parse(ownerValue);
      const input = dispatchSchema.parse(inputValue);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await lockOwner(scoped, ownerId);
        const row = await dispatchRecord(scoped, ownerId, input);
        if (row.state === "linked") return row;
        if (
          row.state !== "provider_acknowledged" ||
          !row.issueId ||
          !row.issueIdentifier ||
          !row.issueUrl ||
          !row.acknowledgedAt
        )
          fail("conflict");
        const now = await clock(scoped);
        const identityDigest = createHash("sha256")
          .update(
            JSON.stringify([
              "uredan-source-identity-v1",
              ownerId,
              "linear",
              row.workspaceId,
              "issue",
              row.issueId
            ])
          )
          .digest("hex");
        let [resource] = await scoped
          .select()
          .from(integrationSourceResources)
          .where(
            and(
              eq(integrationSourceResources.ownerId, ownerId),
              eq(integrationSourceResources.sourceIdentityDigest, identityDigest)
            )
          )
          .limit(1)
          .for("update");
        if (!resource) {
          [resource] = await scoped
            .insert(integrationSourceResources)
            .values({
              ownerId,
              provider: "linear",
              providerInstance: row.workspaceId,
              resourceType: "issue",
              immutableResourceId: row.issueId,
              sourceIdentityDigest: identityDigest,
              createdAt: now,
              updatedAt: now
            })
            .returning();
        }
        if (
          !resource ||
          resource.provider !== "linear" ||
          resource.providerInstance !== row.workspaceId ||
          resource.resourceType !== "issue" ||
          resource.immutableResourceId !== row.issueId
        )
          fail("conflict");
        const links = await scoped
          .select()
          .from(taskIntegrationSourceLinks)
          .where(
            and(
              eq(taskIntegrationSourceLinks.ownerId, ownerId),
              eq(taskIntegrationSourceLinks.provider, "linear"),
              sql`(
                (${taskIntegrationSourceLinks.state} = 'active' and
                  (${taskIntegrationSourceLinks.resourceId} = ${resource.id}::uuid or ${taskIntegrationSourceLinks.taskId} = ${row.taskId}::uuid))
                or (${taskIntegrationSourceLinks.state} = 'detached' and
                  ${taskIntegrationSourceLinks.resourceId} = ${resource.id}::uuid and ${taskIntegrationSourceLinks.taskId} = ${row.taskId}::uuid)
              )`
            )
          )
          .limit(101)
          .for("update");
        if (links.length > 100) fail("conflict");
        const active = links.filter(({ state }) => state === "active");
        if (
          active.some(
            ({ taskId, resourceId }) => taskId !== row.taskId || resourceId !== resource.id
          ) ||
          (!active.length &&
            links.some(
              ({ taskId, resourceId, state }) =>
                taskId === row.taskId && resourceId === resource.id && state === "detached"
            ))
        )
          fail("conflict");
        const [metadata] = await scoped
          .select()
          .from(linearSourceMetadata)
          .where(
            and(
              eq(linearSourceMetadata.ownerId, ownerId),
              eq(linearSourceMetadata.resourceId, resource.id)
            )
          )
          .limit(1)
          .for("update");
        if (metadata) {
          if (
            metadata.provider !== "linear" ||
            metadata.workspaceId !== row.workspaceId ||
            metadata.resourceKind !== "issue" ||
            !linearObservationResourceInputSchema.shape.title.safeParse(metadata.title).success ||
            !linearObservationResourceInputSchema.shape.externalUrl.safeParse(metadata.externalUrl)
              .success
          )
            fail("conflict");
          // Later observation may reflect a rename, move or loss of access.
          // The original acknowledgement cannot overwrite that newer evidence.
        } else {
          await scoped.insert(linearSourceMetadata).values({
            ownerId,
            resourceId: resource.id,
            workspaceId: row.workspaceId,
            resourceKind: "issue",
            title: row.issueIdentifier,
            identifier: row.issueIdentifier,
            externalUrl: row.issueUrl,
            lastConfirmedAt: row.acknowledgedAt,
            createdAt: now,
            updatedAt: now
          });
        }
        let linkedSourceId = active[0]?.id;
        if (!linkedSourceId) {
          const [link] = await scoped
            .insert(taskIntegrationSourceLinks)
            .values({
              ownerId,
              taskId: row.taskId,
              resourceId: resource.id,
              provider: "linear",
              relationshipMode: "attached",
              directionPolicyVersion: "linear.issue-create.v1",
              createdAt: now,
              updatedAt: now
            })
            .returning({ id: taskIntegrationSourceLinks.id });
          linkedSourceId = link?.id;
        }
        if (!linkedSourceId) fail("conflict");
        if (!active.length || !metadata) {
          await reconcileOwnerTaskChanges(scoped, ownerId, now);
          const revision = await allocateOwnerTaskRevision(scoped, ownerId);
          const [current] = await scoped
            .select({ task: tasks, trash: taskTrash.taskId })
            .from(tasks)
            .leftJoin(
              taskTrash,
              and(eq(taskTrash.ownerId, ownerId), eq(taskTrash.taskId, tasks.id))
            )
            .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, row.taskId)))
            .limit(1);
          if (!current) fail("not_found");
          await scoped
            .update(tasks)
            .set({
              version: nextTaskVersion(),
              revision,
              positionKey:
                current.task.positionKey ?? positionKeyFromLegacySortKey(current.task.sortKey),
              updatedAt: now
            })
            .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, row.taskId)));
          await recordOwnerTaskChanges(scoped, ownerId, revision, [
            { taskId: row.taskId, changeKind: current.trash ? "delete" : "upsert", changedAt: now }
          ]);
        }
        return finishLocalLink(scoped, ownerId, row, linkedSourceId, now);
      });
    },

    async completeLocalLink(
      ownerValue: string,
      inputValue: CompleteLinearIssuePublicationLinkInput
    ) {
      const ownerId = uuid.parse(ownerValue);
      const input = linkedSchema.parse(inputValue);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await lockOwner(scoped, ownerId);
        const row = await dispatchRecord(scoped, ownerId, input);
        if (row.state === "linked") {
          if (row.linkedSourceId !== input.linkedSourceId) fail("conflict");
          // Receipt replay never restores a subsequently detached source.
          return row;
        }
        if (row.state !== "provider_acknowledged" || !row.issueId) fail("conflict");
        const [link] = await scoped
          .select({ resource: integrationSourceResources })
          .from(taskIntegrationSourceLinks)
          .innerJoin(
            integrationSourceResources,
            and(
              eq(integrationSourceResources.ownerId, ownerId),
              eq(integrationSourceResources.id, taskIntegrationSourceLinks.resourceId),
              eq(integrationSourceResources.provider, "linear")
            )
          )
          .where(
            and(
              eq(taskIntegrationSourceLinks.ownerId, ownerId),
              eq(taskIntegrationSourceLinks.id, input.linkedSourceId),
              eq(taskIntegrationSourceLinks.taskId, row.taskId),
              eq(taskIntegrationSourceLinks.provider, "linear"),
              eq(taskIntegrationSourceLinks.state, "active"),
              eq(integrationSourceResources.providerInstance, row.workspaceId),
              eq(integrationSourceResources.resourceType, "issue"),
              eq(integrationSourceResources.immutableResourceId, row.issueId)
            )
          )
          .limit(1);
        const expected = createHash("sha256")
          .update(
            JSON.stringify([
              "uredan-source-identity-v1",
              ownerId,
              "linear",
              row.workspaceId,
              "issue",
              row.issueId
            ])
          )
          .digest("hex");
        if (!link || link.resource.sourceIdentityDigest !== expected) fail("conflict");
        const [otherSource] = await scoped
          .select({ id: taskIntegrationSourceLinks.id })
          .from(taskIntegrationSourceLinks)
          .where(
            and(
              eq(taskIntegrationSourceLinks.ownerId, ownerId),
              eq(taskIntegrationSourceLinks.taskId, row.taskId),
              eq(taskIntegrationSourceLinks.provider, "linear"),
              eq(taskIntegrationSourceLinks.state, "active"),
              ne(taskIntegrationSourceLinks.id, input.linkedSourceId)
            )
          )
          .limit(1);
        if (otherSource) fail("conflict");
        const now = await clock(scoped);
        return finishLocalLink(scoped, ownerId, row, input.linkedSourceId, now);
      });
    }
  };
}

export type LinearIssuePublicationRepository = ReturnType<
  typeof createLinearIssuePublicationRepository
>;
