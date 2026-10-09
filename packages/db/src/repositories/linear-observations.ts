import { createHash } from "node:crypto";

import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  linearObservationGrantedScopesSchema,
  linearObservationInSelectedScope,
  linearObservationResourceInputSchema,
  linearObservationSelectedScopeSchema,
  linearObservationWorkspaceInputSchema,
  type LinearObservationResourceInput
} from "../linear-work-inputs";
import {
  calendarAccountDeletionFences,
  integrationConnectionDiscoveryClaims,
  integrationConnections,
  integrationProviderSubjects,
  integrationSourceResources,
  linearConnectionSyncStates,
  linearConnectionScopes,
  linearSourceMetadata,
  linearWorkObservations
} from "../schema";

const uuid = z.uuid().transform((value) => value.toLowerCase());
const revision = z.number().int().min(1).max(2_147_483_647);
const snapshotSchema = z
  .object({
    expectedProviderSubjectId: uuid,
    expectedWorkspaceId: uuid,
    expectedViewerId: uuid,
    expectedGrantRevision: revision,
    expectedScopeVersion: revision,
    claimToken: uuid,
    retryNotBefore: z.date().nullable().optional(),
    verifiedWorkspace: linearObservationWorkspaceInputSchema.optional(),
    resources: z.array(linearObservationResourceInputSchema).max(7_500)
  })
  .strict();

const refreshProgressSchema = z
  .object({
    version: revision,
    mode: z.enum(["complete", "incremental"]),
    startedAt: z.date(),
    updatedSince: z.iso.datetime({ offset: true }).nullable(),
    linkedCursor: uuid.nullable(),
    unavailableResourceIds: z
      .array(uuid)
      .max(10)
      .refine((ids) => new Set(ids).size === ids.length)
  })
  .strict();
export type ConfirmLinearObservationRefreshInput = ConfirmLinearObservationSnapshotInput & {
  progress: z.input<typeof refreshProgressSchema>;
};

export type ConfirmLinearObservationSnapshotInput = {
  expectedProviderSubjectId: string;
  expectedWorkspaceId: string;
  expectedViewerId: string;
  expectedGrantRevision: number;
  expectedScopeVersion: number;
  claimToken: string;
  retryNotBefore?: Date | null;
  verifiedWorkspace?: z.input<typeof linearObservationWorkspaceInputSchema>;
  resources: LinearObservationResourceInput[];
};

export class LinearObservationError extends Error {
  constructor(
    readonly code:
      | "invalid_input"
      | "conflict"
      | "identity_mismatch"
      | "older_projection"
      | "resource_tombstoned"
  ) {
    super("Linear observation persistence failed.");
    this.name = "LinearObservationError";
  }
}

function rows<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object" && "rows" in value && Array.isArray(value.rows))
    return value.rows as T[];
  return [];
}
async function clock(database: Database) {
  const [row] = rows<{ now: Date }>(await database.execute(sql`select clock_timestamp() as now`));
  if (!row) throw new LinearObservationError("conflict");
  return z.coerce.date().parse(row.now);
}
function batches<T>(values: T[]): T[][] {
  const result: T[][] = [];
  for (let offset = 0; offset < values.length; offset += 250)
    result.push(values.slice(offset, offset + 250));
  return result;
}
function nextVersion(version: number) {
  if (version >= 2_147_483_647) throw new LinearObservationError("conflict");
  return version + 1;
}

/**
 * Stores only fully validated complete or incremental refreshes. The coordinator must own
 * a current discovery lease and check rollout/policy before calling this port.
 * No task, source link, provider mutation or absence tombstone is created here.
 */
export function createLinearObservationRepository(database: Database = getDb()) {
  const persistence = {
    async confirmSnapshot(
      ownerIdValue: string,
      connectionIdValue: string,
      inputValue: ConfirmLinearObservationSnapshotInput,
      progress?: z.output<typeof refreshProgressSchema>
    ) {
      const ownerId = uuid.parse(ownerIdValue);
      const connectionId = uuid.parse(connectionIdValue);
      try {
        if (Buffer.byteLength(JSON.stringify(inputValue), "utf8") > 16 * 1_024 * 1_024)
          throw new Error();
      } catch {
        throw new LinearObservationError("invalid_input");
      }
      const parsed = snapshotSchema.safeParse(inputValue);
      if (!parsed.success) throw new LinearObservationError("invalid_input");
      const input = parsed.data;
      const resources = input.resources.map((projection) => {
        const identity = projection.identity;
        return {
          projection,
          digest: createHash("sha256")
            .update(
              JSON.stringify([
                "uredan-source-identity-v1",
                ownerId,
                identity.provider,
                identity.providerInstanceId,
                identity.resourceType,
                identity.immutableResourceId
              ]),
              "utf8"
            )
            .digest("hex")
        };
      });
      if (new Set(resources.map(({ digest }) => digest)).size !== resources.length)
        throw new LinearObservationError("identity_mismatch");

      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        // Match OAuth, scope changes, credential rotation and account deletion.
        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [deleting] = await scoped
          .select({ ownerId: calendarAccountDeletionFences.ownerId })
          .from(calendarAccountDeletionFences)
          .where(
            and(
              eq(calendarAccountDeletionFences.ownerId, ownerId),
              sql`${calendarAccountDeletionFences.claimExpiresAt} > clock_timestamp()`
            )
          )
          .limit(1);
        if (deleting) throw new LinearObservationError("conflict");
        const [row] = await scoped
          .select()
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
              eq(integrationProviderSubjects.id, integrationConnections.providerSubjectId)
            )
          )
          .innerJoin(
            integrationConnectionDiscoveryClaims,
            and(
              eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
              eq(
                integrationConnectionDiscoveryClaims.connectionId,
                linearConnectionScopes.connectionId
              ),
              eq(integrationConnectionDiscoveryClaims.claimToken, input.claimToken)
            )
          )
          .where(
            and(
              eq(linearConnectionScopes.ownerId, ownerId),
              eq(linearConnectionScopes.connectionId, connectionId),
              eq(linearConnectionScopes.providerSubjectId, input.expectedProviderSubjectId),
              eq(integrationProviderSubjects.provider, "linear")
            )
          )
          .for("update")
          .limit(1);
        const confirmedAt = await clock(scoped);
        if (
          input.retryNotBefore &&
          input.retryNotBefore.getTime() > confirmedAt.getTime() + 900_000
        )
          throw new LinearObservationError("invalid_input");
        if (!row) throw new LinearObservationError("conflict");
        const scope = row.linear_connection_scopes;
        const connection = row.integration_connections;
        const subject = row.integration_provider_subjects;
        const claim = row.integration_connection_discovery_claims;
        if (
          scope.workspaceId !== input.expectedWorkspaceId ||
          scope.viewerId !== input.expectedViewerId ||
          subject.providerInstance !== scope.workspaceId ||
          connection.grantRevision !== input.expectedGrantRevision ||
          scope.version !== input.expectedScopeVersion ||
          scope.paused ||
          ["revoked", "reauthorization_required"].includes(connection.health) ||
          ["connecting", "paused", "disconnected", "permission_required"].includes(
            connection.state ?? ""
          ) ||
          claim.claimExpiresAt <= confirmedAt ||
          (connection.retryNotBefore && connection.retryNotBefore > confirmedAt) ||
          !linearObservationGrantedScopesSchema.safeParse(connection.grantedScopes).success
        )
          throw new LinearObservationError("conflict");
        const selection = linearObservationSelectedScopeSchema.safeParse(scope.selectedScope);
        if (!selection.success) throw new LinearObservationError("conflict");
        let syncState: typeof linearConnectionSyncStates.$inferSelect | undefined;
        if (progress) {
          [syncState] = await scoped
            .select()
            .from(linearConnectionSyncStates)
            .where(
              and(
                eq(linearConnectionSyncStates.ownerId, ownerId),
                eq(linearConnectionSyncStates.connectionId, connectionId)
              )
            )
            .for("update")
            .limit(1);
          if (
            !syncState ||
            syncState.version !== progress.version ||
            progress.startedAt.getTime() !== claim.claimExpiresAt.getTime() - 120_000 ||
            progress.startedAt > confirmedAt ||
            (syncState.watermark && syncState.watermark > progress.startedAt)
          )
            throw new LinearObservationError("conflict");
          if (
            progress.mode === "incremental" &&
            (!syncState.watermark ||
              !syncState.completeReconciledAt ||
              syncState.grantRevision !== connection.grantRevision ||
              syncState.scopeVersion !== scope.version ||
              progress.updatedSince !==
                new Date(syncState.watermark.getTime() - 120_000).toISOString() ||
              progress.startedAt.getTime() - syncState.completeReconciledAt.getTime() >= 3_600_000)
          )
            throw new LinearObservationError("conflict");
          if (progress.mode === "complete" && progress.updatedSince !== null)
            throw new LinearObservationError("invalid_input");
          nextVersion(syncState.version);
          if (progress.unavailableResourceIds.length) {
            const owned = rows<{ id: string }>(
              await scoped.execute(
                sql`select observation.resource_id as id from linear_work_observations observation where observation.owner_id=${ownerId}::uuid and observation.connection_id=${connectionId}::uuid and observation.resource_id in (${sql.join(
                  progress.unavailableResourceIds.map((id) => sql`${id}::uuid`),
                  sql`, `
                )}) and exists(select 1 from task_integration_source_links link where link.owner_id=${ownerId}::uuid and link.resource_id=observation.resource_id and link.provider='linear' and link.state='active')`
              )
            );
            if (owned.length !== progress.unavailableResourceIds.length)
              throw new LinearObservationError("conflict");
          }
        }
        const selectedTeamIds = new Set(selection.data.teams.map(({ teamId }) => teamId));
        const workspace = input.verifiedWorkspace ?? {
          workspaceId: scope.workspaceId,
          workspaceName: scope.workspaceName,
          workspaceUrlKey: scope.workspaceUrlKey
        };
        if (workspace.workspaceId !== scope.workspaceId)
          throw new LinearObservationError("identity_mismatch");
        for (const { projection } of resources) {
          if (
            projection.identity.providerInstanceId !== scope.workspaceId ||
            projection.teams.some(({ id }) => !selectedTeamIds.has(id)) ||
            new URL(projection.externalUrl).pathname.split("/")[1] !== workspace.workspaceUrlKey ||
            !linearObservationInSelectedScope(projection, selection.data)
          )
            throw new LinearObservationError("identity_mismatch");
          if (
            new Date(projection.providerUpdatedAt).getTime() > confirmedAt.getTime() + 60_000 ||
            new Date(projection.lastConfirmedAt).getTime() > confirmedAt.getTime() + 60_000
          )
            throw new LinearObservationError("invalid_input");
        }
        const previous =
          progress?.mode === "incremental"
            ? []
            : await scoped
                .select({
                  resourceId: linearWorkObservations.resourceId,
                  version: linearWorkObservations.version
                })
                .from(linearWorkObservations)
                .where(
                  and(
                    eq(linearWorkObservations.ownerId, ownerId),
                    eq(linearWorkObservations.connectionId, connection.id),
                    eq(linearWorkObservations.stale, false)
                  )
                )
                .limit(7_501);
        if (previous.length > 7_500) throw new LinearObservationError("conflict");
        for (const item of previous) nextVersion(item.version);
        const retainedIds: string[] = [];
        for (const batch of batches(resources)) {
          await scoped
            .insert(integrationSourceResources)
            .values(
              batch.map(({ projection, digest }) => ({
                ownerId,
                provider: "linear",
                providerInstance: scope.workspaceId,
                resourceType: projection.identity.resourceType,
                immutableResourceId: projection.identity.immutableResourceId,
                sourceIdentityDigest: digest,
                createdAt: confirmedAt,
                updatedAt: confirmedAt
              }))
            )
            .onConflictDoNothing({
              target: [
                integrationSourceResources.ownerId,
                integrationSourceResources.sourceIdentityDigest
              ]
            });
          const stored = await scoped
            .select()
            .from(integrationSourceResources)
            .where(
              and(
                eq(integrationSourceResources.ownerId, ownerId),
                inArray(
                  integrationSourceResources.sourceIdentityDigest,
                  batch.map(({ digest }) => digest)
                )
              )
            )
            .for("update");
          const byDigest = new Map(
            stored.map((resource) => [resource.sourceIdentityDigest, resource])
          );
          const resolved = batch.map(({ projection, digest }) => {
            const resource = byDigest.get(digest);
            if (
              !resource ||
              resource.provider !== "linear" ||
              resource.providerInstance !== projection.identity.providerInstanceId ||
              resource.resourceType !== projection.identity.resourceType ||
              resource.immutableResourceId !== projection.identity.immutableResourceId
            )
              throw new LinearObservationError("identity_mismatch");
            if (resource.lifecycleState !== "available")
              throw new LinearObservationError("resource_tombstoned");
            return {
              resource,
              projection: {
                ...projection,
                workspace: { id: workspace.workspaceId, name: workspace.workspaceName },
                lastConfirmedAt: confirmedAt.toISOString()
              }
            };
          });
          const ids = resolved.map(({ resource }) => resource.id);
          retainedIds.push(...ids);
          const latest = rows<{ resourceId: string; updatedAt: Date }>(
            await scoped.execute(sql`
              select resource_id as "resourceId", max(provider_updated_at) as "updatedAt"
                from ${linearWorkObservations}
               where owner_id = ${ownerId} and resource_id in (${sql.join(
                 ids.map((id) => sql`${id}::uuid`),
                 sql`, `
               )})
               group by resource_id
            `)
          );
          const latestUpdates = new Map(
            latest.map((item) => [item.resourceId, new Date(item.updatedAt).getTime()])
          );
          const metadata = await scoped
            .select()
            .from(linearSourceMetadata)
            .where(
              and(
                eq(linearSourceMetadata.ownerId, ownerId),
                inArray(linearSourceMetadata.resourceId, ids)
              )
            )
            .for("update");
          const metadataById = new Map(metadata.map((item) => [item.resourceId, item]));
          const oldObservations = await scoped
            .select({
              resourceId: linearWorkObservations.resourceId,
              version: linearWorkObservations.version
            })
            .from(linearWorkObservations)
            .where(
              and(
                eq(linearWorkObservations.ownerId, ownerId),
                eq(linearWorkObservations.connectionId, connection.id),
                inArray(linearWorkObservations.resourceId, ids)
              )
            )
            .for("update");
          const previousVersions = new Map(
            oldObservations.map((item) => [item.resourceId, nextVersion(item.version)])
          );
          for (const { resource, projection } of resolved) {
            if (
              (latestUpdates.get(resource.id) ?? 0) >
              new Date(projection.providerUpdatedAt).getTime()
            )
              throw new LinearObservationError("older_projection");
            const old = metadataById.get(resource.id);
            if (
              old &&
              (old.workspaceId !== scope.workspaceId ||
                old.resourceKind !== resource.resourceType ||
                old.provider !== "linear" ||
                old.updatedAt > confirmedAt)
            )
              throw new LinearObservationError("identity_mismatch");
          }
          await scoped
            .insert(linearSourceMetadata)
            .values(
              resolved.map(({ resource, projection }) => ({
                ownerId,
                resourceId: resource.id,
                provider: "linear" as const,
                workspaceId: scope.workspaceId,
                resourceKind: projection.identity.resourceType,
                title: projection.title,
                identifier: projection.identifier,
                externalUrl: projection.externalUrl,
                lastConfirmedAt: confirmedAt,
                version: metadataById.has(resource.id)
                  ? nextVersion(metadataById.get(resource.id)!.version)
                  : 1,
                createdAt: metadataById.get(resource.id)?.createdAt ?? confirmedAt,
                updatedAt: confirmedAt
              }))
            )
            .onConflictDoUpdate({
              target: linearSourceMetadata.resourceId,
              set: {
                title: sql`excluded.title`,
                identifier: sql`excluded.identifier`,
                externalUrl: sql`excluded.external_url`,
                lastConfirmedAt: sql`excluded.last_confirmed_at`,
                version: sql`excluded.version`,
                updatedAt: sql`excluded.updated_at`
              },
              setWhere: eq(linearSourceMetadata.ownerId, ownerId)
            });
          await scoped
            .insert(linearWorkObservations)
            .values(
              resolved.map(({ resource, projection }) => ({
                ownerId,
                connectionId: connection.id,
                resourceId: resource.id,
                workspaceId: scope.workspaceId,
                resourceKind: projection.identity.resourceType,
                confirmedGrantRevision: connection.grantRevision,
                scopeVersion: scope.version,
                projection,
                providerUpdatedAt: new Date(projection.providerUpdatedAt),
                lastConfirmedAt: confirmedAt,
                retentionExpiresAt: new Date(confirmedAt.getTime() + 7 * 86_400_000),
                stale: false,
                version: previousVersions.get(resource.id) ?? 1,
                createdAt: confirmedAt,
                updatedAt: confirmedAt
              }))
            )
            .onConflictDoUpdate({
              target: [
                linearWorkObservations.ownerId,
                linearWorkObservations.connectionId,
                linearWorkObservations.resourceId
              ],
              set: {
                confirmedGrantRevision: sql`excluded.confirmed_grant_revision`,
                scopeVersion: sql`excluded.scope_version`,
                projection: sql`excluded.projection`,
                providerUpdatedAt: sql`excluded.provider_updated_at`,
                lastConfirmedAt: sql`excluded.last_confirmed_at`,
                retentionExpiresAt: sql`excluded.retention_expires_at`,
                stale: false,
                version: sql`excluded.version`,
                updatedAt: sql`excluded.updated_at`
              }
            });
        }
        // A complete refresh can make omitted observations stale; absence never
        // proves deletion or removes a retained task/resource association.
        const retainedSet = new Set(retainedIds);
        const unavailable = new Set(progress?.unavailableResourceIds ?? []);
        const missing = previous.filter(
          ({ resourceId }) => !retainedSet.has(resourceId) && !unavailable.has(resourceId)
        );
        for (const batch of batches(missing))
          await scoped
            .update(linearWorkObservations)
            .set({
              stale: true,
              version: sql`${linearWorkObservations.version} + 1`,
              updatedAt: confirmedAt
            })
            .where(
              and(
                eq(linearWorkObservations.ownerId, ownerId),
                eq(linearWorkObservations.connectionId, connection.id),
                inArray(
                  linearWorkObservations.resourceId,
                  batch.map(({ resourceId }) => resourceId)
                )
              )
            );
        if (progress?.unavailableResourceIds.length) {
          await scoped
            .update(linearWorkObservations)
            .set({
              stale: true,
              version: sql`${linearWorkObservations.version}+1`,
              updatedAt: confirmedAt
            })
            .where(
              and(
                eq(linearWorkObservations.ownerId, ownerId),
                eq(linearWorkObservations.connectionId, connectionId),
                inArray(linearWorkObservations.resourceId, progress.unavailableResourceIds)
              )
            );
        }
        if (progress && syncState) {
          const [advanced] = await scoped
            .update(linearConnectionSyncStates)
            .set({
              grantRevision: connection.grantRevision,
              scopeVersion: scope.version,
              version: nextVersion(syncState.version),
              watermark: progress.startedAt,
              completeReconciledAt:
                progress.mode === "complete" ? confirmedAt : syncState.completeReconciledAt,
              linkedCursor: progress.linkedCursor,
              nextSyncAt: new Date(confirmedAt.getTime() + 300_000),
              updatedAt: confirmedAt
            })
            .where(
              and(
                eq(linearConnectionSyncStates.ownerId, ownerId),
                eq(linearConnectionSyncStates.connectionId, connectionId),
                eq(linearConnectionSyncStates.version, progress.version)
              )
            )
            .returning({ id: linearConnectionSyncStates.connectionId });
          if (!advanced) throw new LinearObservationError("conflict");
        }
        const [released] = await scoped
          .delete(integrationConnectionDiscoveryClaims)
          .where(
            and(
              eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
              eq(integrationConnectionDiscoveryClaims.connectionId, connection.id),
              eq(integrationConnectionDiscoveryClaims.claimToken, input.claimToken),
              sql`${integrationConnectionDiscoveryClaims.claimExpiresAt} > clock_timestamp()`
            )
          )
          .returning({ id: integrationConnectionDiscoveryClaims.connectionId });
        if (!released) throw new LinearObservationError("conflict");
        if (
          workspace.workspaceName !== scope.workspaceName ||
          workspace.workspaceUrlKey !== scope.workspaceUrlKey
        )
          await scoped
            .update(linearConnectionScopes)
            .set({
              workspaceName: workspace.workspaceName,
              workspaceUrlKey: workspace.workspaceUrlKey,
              updatedAt: confirmedAt
            })
            .where(
              and(
                eq(linearConnectionScopes.ownerId, ownerId),
                eq(linearConnectionScopes.connectionId, connection.id)
              )
            );
        await scoped
          .update(integrationConnections)
          .set({
            health: "healthy",
            state: null,
            statusReason: null,
            consecutiveFailures: 0,
            retryNotBefore:
              input.retryNotBefore && input.retryNotBefore > confirmedAt
                ? input.retryNotBefore
                : null,
            lastConfirmedAt: confirmedAt,
            updatedAt: confirmedAt
          })
          .where(
            and(
              eq(integrationConnections.ownerId, ownerId),
              eq(integrationConnections.id, connection.id),
              eq(integrationConnections.grantRevision, input.expectedGrantRevision)
            )
          );
        return { connectionId: connection.id, confirmedAt, resourceIds: retainedIds };
      });
    }
  };
  return {
    confirmSnapshot: (
      owner: string,
      connection: string,
      input: ConfirmLinearObservationSnapshotInput
    ) => persistence.confirmSnapshot(owner, connection, input),
    async confirmRefresh(
      owner: string,
      connection: string,
      value: ConfirmLinearObservationRefreshInput
    ) {
      const { progress, ...snapshot } = value;
      const parsed = refreshProgressSchema.safeParse(progress);
      if (!parsed.success) throw new LinearObservationError("invalid_input");
      return persistence.confirmSnapshot(owner, connection, snapshot, parsed.data);
    }
  };
}

export type LinearObservationRepository = ReturnType<typeof createLinearObservationRepository>;
