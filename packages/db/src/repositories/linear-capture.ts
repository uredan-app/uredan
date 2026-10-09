import { createHash } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { linearPublicationBlocksCapture } from "./linear-publication-identity";

import type { Database } from "../client";
import {
  linearObservationGrantedScopesSchema,
  linearObservationInSelectedScope,
  linearObservationResourceInputSchema,
  linearObservationSelectedScopeSchema,
  linearObservationWorkspaceInputSchema
} from "../linear-work-inputs";
import {
  calendarAccountDeletionFences,
  integrationConnectionDiscoveryClaims,
  integrationConnections,
  integrationProviderSubjects,
  integrationSourceResources,
  linearConnectionScopes,
  linearSourceMetadata,
  linearWorkObservations,
  taskIntegrationSourceLinks,
  tasks
} from "../schema";
import { TaskConflictError } from "./task-helpers";

const revision = z.number().int().min(1).max(2_147_483_647);
export const linearCaptureAuthoritySchema = z
  .object({
    connectionId: z.uuid(),
    expectedProviderSubjectId: z.uuid(),
    expectedWorkspaceId: z.uuid(),
    expectedViewerId: z.uuid(),
    expectedGrantRevision: revision,
    expectedScopeVersion: revision,
    expectedObservationVersion: revision,
    claimToken: z.uuid(),
    handleExpiresAt: z.date(),
    verifiedWorkspace: linearObservationWorkspaceInputSchema,
    resource: linearObservationResourceInputSchema,
    retryNotBefore: z.date().nullable().optional()
  })
  .strict();
export type LinearCaptureAuthority = z.input<typeof linearCaptureAuthoritySchema>;

const conflict = () => new TaskConflictError("Available work changed. Reload and try again.");
function next(version: number) {
  if (version >= 2_147_483_647) throw conflict();
  return version + 1;
}
function rows<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object" && "rows" in value && Array.isArray(value.rows))
    return value.rows as T[];
  return [];
}

export async function assertLinearCaptureOwnerAvailable(database: Database, ownerId: string) {
  const [deleting] = await database
    .select({ id: calendarAccountDeletionFences.ownerId })
    .from(calendarAccountDeletionFences)
    .where(
      and(
        eq(calendarAccountDeletionFences.ownerId, ownerId),
        sql`${calendarAccountDeletionFences.claimExpiresAt} > clock_timestamp()`
      )
    )
    .limit(1);
  if (deleting) throw conflict();
}

/** Caller holds owner locks 31 → 19 → 0 in the same task transaction.
 * Confirms only the exact selected source; never treats a one-item read as a
 * complete snapshot and never stales unrelated observations. */
export async function confirmLinearCaptureResource(
  database: Database,
  ownerId: string,
  resourceId: string,
  authority: z.output<typeof linearCaptureAuthoritySchema>
) {
  const [time] = rows<{ now: Date }>(await database.execute(sql`select clock_timestamp() as now`));
  if (!time) throw conflict();
  const confirmedAt = z.coerce.date().parse(time.now);
  await assertLinearCaptureOwnerAvailable(database, ownerId);
  const [row] = await database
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
        eq(integrationProviderSubjects.id, integrationConnections.providerSubjectId),
        eq(integrationProviderSubjects.provider, "linear")
      )
    )
    .innerJoin(
      integrationConnectionDiscoveryClaims,
      and(
        eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
        eq(integrationConnectionDiscoveryClaims.connectionId, integrationConnections.id),
        eq(integrationConnectionDiscoveryClaims.claimToken, authority.claimToken)
      )
    )
    .where(
      and(
        eq(linearConnectionScopes.ownerId, ownerId),
        eq(linearConnectionScopes.connectionId, authority.connectionId)
      )
    )
    .limit(1)
    .for("update");
  if (!row) throw conflict();
  const scope = row.linear_connection_scopes;
  const connection = row.integration_connections;
  const subject = row.integration_provider_subjects;
  const claim = row.integration_connection_discovery_claims;
  const workspace = authority.verifiedWorkspace;
  const selection = linearObservationSelectedScopeSchema.safeParse(scope.selectedScope);
  if (
    !selection.success ||
    scope.providerSubjectId !== authority.expectedProviderSubjectId ||
    scope.workspaceId !== authority.expectedWorkspaceId ||
    scope.viewerId !== authority.expectedViewerId ||
    subject.providerInstance !== scope.workspaceId ||
    workspace.workspaceId !== scope.workspaceId ||
    scope.version !== authority.expectedScopeVersion ||
    scope.paused ||
    connection.grantRevision !== authority.expectedGrantRevision ||
    connection.health !== "healthy" ||
    connection.state !== null ||
    claim.claimExpiresAt <= confirmedAt ||
    authority.handleExpiresAt <= confirmedAt ||
    authority.handleExpiresAt.getTime() > confirmedAt.getTime() + 600_000 ||
    (connection.retryNotBefore && connection.retryNotBefore > confirmedAt) ||
    !linearObservationGrantedScopesSchema.safeParse(connection.grantedScopes).success
  )
    throw conflict();
  const resource = authority.resource;
  const teams = new Set(selection.data.teams.map(({ teamId }) => teamId));
  if (
    resource.providerState.type === "unknown" ||
    resource.identity.providerInstanceId !== scope.workspaceId ||
    resource.teams.some(({ id }) => !teams.has(id)) ||
    !linearObservationInSelectedScope(resource, selection.data) ||
    new URL(resource.externalUrl).pathname.split("/")[1] !== workspace.workspaceUrlKey ||
    new Date(resource.providerUpdatedAt).getTime() > confirmedAt.getTime() + 60_000 ||
    new Date(resource.lastConfirmedAt).getTime() > confirmedAt.getTime() + 60_000 ||
    new Date(resource.lastConfirmedAt).getTime() < confirmedAt.getTime() - 120_000 ||
    (authority.retryNotBefore &&
      authority.retryNotBefore.getTime() > confirmedAt.getTime() + 900_000)
  )
    throw conflict();
  const [retained] = await database
    .select()
    .from(integrationSourceResources)
    .where(
      and(
        eq(integrationSourceResources.ownerId, ownerId),
        eq(integrationSourceResources.id, resourceId),
        eq(integrationSourceResources.provider, "linear")
      )
    )
    .limit(1)
    .for("update");
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        "uredan-source-identity-v1",
        ownerId,
        "linear",
        resource.identity.providerInstanceId,
        resource.identity.resourceType,
        resource.identity.immutableResourceId
      ])
    )
    .digest("hex");
  if (
    !retained ||
    retained.providerInstance !== scope.workspaceId ||
    retained.resourceType !== resource.identity.resourceType ||
    retained.immutableResourceId !== resource.identity.immutableResourceId ||
    retained.sourceIdentityDigest !== digest ||
    retained.lifecycleState !== "available"
  )
    throw conflict();
  const [publication] = await database
    .select({ id: integrationSourceResources.id })
    .from(integrationSourceResources)
    .where(
      and(
        eq(integrationSourceResources.ownerId, ownerId),
        eq(integrationSourceResources.id, resourceId),
        linearPublicationBlocksCapture(ownerId, {
          workspaceId: retained.providerInstance,
          kind: retained.resourceType,
          issueId: retained.immutableResourceId
        })
      )
    )
    .limit(1);
  if (publication) throw conflict();
  const [observation] = await database
    .select()
    .from(linearWorkObservations)
    .where(
      and(
        eq(linearWorkObservations.ownerId, ownerId),
        eq(linearWorkObservations.connectionId, connection.id),
        eq(linearWorkObservations.resourceId, resourceId)
      )
    )
    .limit(1)
    .for("update");
  const [metadata] = await database
    .select()
    .from(linearSourceMetadata)
    .where(
      and(
        eq(linearSourceMetadata.ownerId, ownerId),
        eq(linearSourceMetadata.resourceId, resourceId)
      )
    )
    .limit(1)
    .for("update");
  const [existingLink] = await database
    .select({ id: taskIntegrationSourceLinks.id, taskId: tasks.id })
    .from(taskIntegrationSourceLinks)
    .innerJoin(
      tasks,
      and(eq(tasks.ownerId, ownerId), eq(tasks.id, taskIntegrationSourceLinks.taskId))
    )
    .where(
      and(
        eq(taskIntegrationSourceLinks.ownerId, ownerId),
        eq(taskIntegrationSourceLinks.resourceId, resourceId),
        eq(taskIntegrationSourceLinks.provider, "linear"),
        eq(taskIntegrationSourceLinks.state, "active")
      )
    )
    .limit(1)
    .for("update");
  const previous = linearObservationResourceInputSchema.safeParse(observation?.projection);
  if (
    !observation ||
    !metadata ||
    !previous.success ||
    previous.data.identity.providerInstanceId !== retained.providerInstance ||
    previous.data.identity.resourceType !== retained.resourceType ||
    previous.data.identity.immutableResourceId !== retained.immutableResourceId ||
    observation.workspaceId !== scope.workspaceId ||
    observation.resourceKind !== retained.resourceType ||
    observation.confirmedGrantRevision !== connection.grantRevision ||
    observation.scopeVersion !== scope.version ||
    observation.stale ||
    observation.retentionExpiresAt <= confirmedAt ||
    (!existingLink && observation.version !== authority.expectedObservationVersion) ||
    metadata.workspaceId !== scope.workspaceId ||
    metadata.resourceKind !== retained.resourceType ||
    metadata.provider !== "linear" ||
    metadata.updatedAt > confirmedAt
  )
    throw conflict();
  const [latest] = rows<{ at: Date | null }>(
    await database.execute(sql`
    select max(provider_updated_at) as at from ${linearWorkObservations}
    where owner_id=${ownerId}::uuid and resource_id=${resourceId}::uuid
  `)
  );
  if (latest?.at && new Date(latest.at).getTime() > new Date(resource.providerUpdatedAt).getTime())
    throw conflict();
  const projection = {
    ...resource,
    workspace: { id: workspace.workspaceId, name: workspace.workspaceName },
    lastConfirmedAt: confirmedAt.toISOString()
  };
  await database
    .update(linearSourceMetadata)
    .set({
      title: resource.title,
      identifier: resource.identifier,
      externalUrl: resource.externalUrl,
      lastConfirmedAt: confirmedAt,
      version: next(metadata.version),
      updatedAt: confirmedAt
    })
    .where(
      and(
        eq(linearSourceMetadata.ownerId, ownerId),
        eq(linearSourceMetadata.resourceId, resourceId)
      )
    );
  await database
    .update(linearWorkObservations)
    .set({
      projection,
      providerUpdatedAt: new Date(resource.providerUpdatedAt),
      lastConfirmedAt: confirmedAt,
      retentionExpiresAt: new Date(confirmedAt.getTime() + 7 * 86_400_000),
      version: next(observation.version),
      updatedAt: confirmedAt
    })
    .where(
      and(
        eq(linearWorkObservations.ownerId, ownerId),
        eq(linearWorkObservations.connectionId, connection.id),
        eq(linearWorkObservations.resourceId, resourceId)
      )
    );
  await database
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
  // Do not mark the whole account refreshed or reset independent health counters.
  await database
    .update(integrationConnections)
    .set({
      retryNotBefore:
        authority.retryNotBefore && authority.retryNotBefore > confirmedAt
          ? authority.retryNotBefore
          : null,
      updatedAt: confirmedAt
    })
    .where(
      and(eq(integrationConnections.ownerId, ownerId), eq(integrationConnections.id, connection.id))
    );
  return { existingLink, confirmedAt };
}

export async function releaseLinearCaptureClaim(
  database: Database,
  ownerId: string,
  authority: LinearCaptureAuthority
) {
  const [released] = await database
    .delete(integrationConnectionDiscoveryClaims)
    .where(
      and(
        eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
        eq(integrationConnectionDiscoveryClaims.connectionId, authority.connectionId),
        eq(integrationConnectionDiscoveryClaims.claimToken, authority.claimToken),
        sql`${integrationConnectionDiscoveryClaims.claimExpiresAt} > clock_timestamp()`,
        sql`${authority.handleExpiresAt}::timestamptz > clock_timestamp()`
      )
    )
    .returning({ id: integrationConnectionDiscoveryClaims.connectionId });
  if (!released) throw conflict();
}
