import { createHash } from "node:crypto";

import { sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  linearObservationGrantedScopesSchema,
  linearObservationInSelectedScope,
  linearObservationResourceInputSchema,
  linearObservationSelectedScopeSchema
} from "../linear-work-inputs";
import { TaskConflictError } from "./task-helpers";
import { linearPublicationBlocksCapture } from "./linear-publication-identity";

const revision = z.number().int().min(1).max(2_147_483_647);
const bindingSchema = z
  .object({
    resourceId: z.uuid(),
    connectionId: z.uuid(),
    grantRevision: revision,
    scopeVersion: revision,
    observationVersion: revision,
    expiresAt: z.date()
  })
  .strict();
export type ResolveLinearCaptureResourceInput = z.input<typeof bindingSchema>;
const conflict = () => new TaskConflictError("Available work changed. Reload and try again.");
function rows<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object" && "rows" in value && Array.isArray(value.rows))
    return value.rows as T[];
  throw conflict();
}

/** Resolves only local signed authority to a provider UUID before bounded
 * exact refetch. This read does not confer permission to create a task; the
 * atomic task writer repeats the authority checks at commit. */
export function createLinearCaptureResourceRepository(database: Database = getDb()) {
  return {
    async resolve(ownerValue: string, inputValue: ResolveLinearCaptureResourceInput) {
      const ownerId = z.uuid().parse(ownerValue).toLowerCase();
      const input = bindingSchema.parse(inputValue);
      const [row] = rows<{
        resourceId: string;
        workspaceId: string;
        resourceKind: string;
        resourceUuid: string;
        digest: string;
        projection: unknown;
        scope: unknown;
        urlKey: string;
        grantedScopes: unknown;
      }>(
        await database.execute(sql`
        select r.id as "resourceId", s.workspace_id as "workspaceId", r.resource_type as "resourceKind",
          r.immutable_resource_id as "resourceUuid", r.source_identity_digest as digest,
          case when octet_length(o.projection::text)<=524288 then o.projection else null end as projection,
          s.selected_scope as scope,s.workspace_url_key as "urlKey", c.granted_scopes as "grantedScopes"
        from integration_source_resources r
        join linear_source_metadata m on m.owner_id=${ownerId}::uuid and m.resource_id=r.id
          and m.workspace_id::text=r.provider_instance and m.resource_kind=r.resource_type
        join linear_work_observations o on o.owner_id=${ownerId}::uuid and o.resource_id=r.id
        join linear_connection_scopes s on s.owner_id=${ownerId}::uuid and s.connection_id=o.connection_id
          and s.workspace_id=o.workspace_id and s.version=o.scope_version
        join integration_connections c on c.owner_id=${ownerId}::uuid and c.id=s.connection_id
          and c.provider_subject_id=s.provider_subject_id and c.grant_revision=o.confirmed_grant_revision
        join integration_provider_subjects p on p.owner_id=${ownerId}::uuid and p.id=c.provider_subject_id
          and p.provider='linear' and p.provider_instance=s.workspace_id::text
        where r.owner_id=${ownerId}::uuid and r.id=${input.resourceId}::uuid and r.provider='linear'
          and r.provider_instance=s.workspace_id::text and r.resource_type=o.resource_kind and r.lifecycle_state='available'
          and not ${linearPublicationBlocksCapture(ownerId, {
            workspaceId: sql`r.provider_instance`,
            kind: sql`r.resource_type`,
            issueId: sql`r.immutable_resource_id`
          })}
          and c.id=${input.connectionId}::uuid and c.grant_revision=${input.grantRevision} and s.version=${input.scopeVersion}
          and (o.version=${input.observationVersion} or exists (
            select 1 from task_integration_source_links l join tasks t on t.owner_id=${ownerId}::uuid and t.id=l.task_id
            where l.owner_id=${ownerId}::uuid and l.resource_id=r.id and l.provider='linear' and l.state='active'
          ))
          and not coalesce(s.paused,false) and c.health='healthy' and c.state is null
          and (c.retry_not_before is null or c.retry_not_before<=clock_timestamp())
          and not o.stale and o.retention_expires_at>clock_timestamp()
          and ${input.expiresAt}::timestamptz>clock_timestamp()
          and ${input.expiresAt}::timestamptz<=clock_timestamp()+interval '10 minutes'
          and not exists(select 1 from calendar_account_deletion_fences d
            where d.owner_id=${ownerId}::uuid and d.claim_expires_at>clock_timestamp())
        limit 1
      `)
      );
      if (!row) throw conflict();
      const resource = linearObservationResourceInputSchema.safeParse(row.projection);
      const selection = linearObservationSelectedScopeSchema.safeParse(row.scope);
      if (
        !resource.success ||
        !selection.success ||
        !linearObservationGrantedScopesSchema.safeParse(row.grantedScopes).success
      )
        throw conflict();
      const value = resource.data;
      const digest = createHash("sha256")
        .update(
          JSON.stringify([
            "uredan-source-identity-v1",
            ownerId,
            "linear",
            row.workspaceId,
            row.resourceKind,
            row.resourceUuid
          ])
        )
        .digest("hex");
      const teams = new Set(selection.data.teams.map(({ teamId }) => teamId));
      if (
        value.providerState.type === "unknown" ||
        value.identity.providerInstanceId !== row.workspaceId ||
        value.identity.resourceType !== row.resourceKind ||
        value.identity.immutableResourceId !== row.resourceUuid ||
        row.digest !== digest ||
        value.teams.some(({ id }) => !teams.has(id)) ||
        !linearObservationInSelectedScope(value, selection.data) ||
        new URL(value.externalUrl).pathname.split("/")[1] !== row.urlKey
      )
        throw conflict();
      return value;
    }
  };
}
export type LinearCaptureResourceRepository = ReturnType<
  typeof createLinearCaptureResourceRepository
>;
