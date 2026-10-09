import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  linearObservationGrantedScopesSchema,
  linearObservationInSelectedScope,
  linearObservationResourceInputSchema,
  linearObservationSelectedScopeSchema
} from "../linear-work-inputs";
import {
  integrationSourceResources,
  linearSourceMetadata,
  taskIntegrationSourceLinks,
  tasks
} from "../schema";
import { TaskConflictError, TaskNotFoundError } from "./task-helpers";

export type LinearTaskSourceProjection = Readonly<{
  kind: "linear";
  linkId: string;
  resourceKind: "issue" | "project";
  title: string;
  identifier: string | null;
  workspaceName: string | null;
  externalHref: string | null;
  accountLabels: string[];
  connectionState: "connected" | "disconnected";
  sourceState: "available" | "unavailable";
  relationshipMode: "created_from" | "attached";
  capturedAt: string;
  lastConfirmedAt: string;
  linkVersion: number;
}>;
const uuid = z.uuid().transform((value) => value.toLowerCase());
function rows<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object" && "rows" in value && Array.isArray(value.rows))
    return value.rows as T[];
  return [];
}

/** Retained task provenance is readable independently of discovery rollout.
 * This port does not fetch a provider, capture a task or alter link authority. */
export function createLinearTaskSourceRepository(database: Database = getDb()) {
  return {
    async listForTask(
      ownerValue: string,
      taskValue: string
    ): Promise<LinearTaskSourceProjection[]> {
      const ownerId = uuid.parse(ownerValue);
      const taskId = uuid.parse(taskValue);
      const [task] = await database
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, taskId)))
        .limit(1);
      if (!task) throw new TaskNotFoundError(taskId);
      const links = await database
        .select({
          linkId: taskIntegrationSourceLinks.id,
          resourceId: integrationSourceResources.id,
          resourceKind: integrationSourceResources.resourceType,
          workspaceId: integrationSourceResources.providerInstance,
          resourceUuid: integrationSourceResources.immutableResourceId,
          lifecycle: integrationSourceResources.lifecycleState,
          relationshipMode: taskIntegrationSourceLinks.relationshipMode,
          createdAt: taskIntegrationSourceLinks.createdAt,
          linkVersion: taskIntegrationSourceLinks.version,
          metadata: linearSourceMetadata
        })
        .from(taskIntegrationSourceLinks)
        .innerJoin(
          integrationSourceResources,
          and(
            eq(integrationSourceResources.ownerId, ownerId),
            eq(integrationSourceResources.id, taskIntegrationSourceLinks.resourceId),
            eq(integrationSourceResources.provider, "linear"),
            eq(integrationSourceResources.provider, taskIntegrationSourceLinks.provider)
          )
        )
        .leftJoin(
          linearSourceMetadata,
          and(
            eq(linearSourceMetadata.ownerId, ownerId),
            eq(linearSourceMetadata.resourceId, integrationSourceResources.id),
            eq(linearSourceMetadata.provider, "linear")
          )
        )
        .where(
          and(
            eq(taskIntegrationSourceLinks.ownerId, ownerId),
            eq(taskIntegrationSourceLinks.taskId, taskId),
            eq(taskIntegrationSourceLinks.provider, "linear"),
            eq(taskIntegrationSourceLinks.state, "active")
          )
        )
        .orderBy(asc(taskIntegrationSourceLinks.createdAt), asc(taskIntegrationSourceLinks.id))
        .limit(101);
      if (links.length > 100) throw new TaskConflictError("Too many retained task sources.");
      if (!links.length) return [];
      type Authority = {
        resourceId: string;
        workspaceId: string;
        projection: unknown;
        scope: unknown;
        grantedScopes: unknown;
        health: string;
        state: string | null;
        accountLabel: string;
        observationGrant: number;
        grantRevision: number;
        scopeVersion: number;
        currentScopeVersion: number;
        stale: boolean;
        expiresAt: Date;
        workspaceName: string;
        workspaceUrlKey: string;
      };
      const authorities = rows<Authority>(
        await database.execute(sql`
        select o.resource_id as "resourceId", s.workspace_id as "workspaceId",
               o.projection, s.selected_scope as scope,
               c.granted_scopes as "grantedScopes", c.health, c.state,
               c.account_label as "accountLabel", o.confirmed_grant_revision as "observationGrant",
               c.grant_revision as "grantRevision", o.scope_version as "scopeVersion",
               s.version as "currentScopeVersion", o.stale,
               o.retention_expires_at as "expiresAt", s.workspace_name as "workspaceName",
               s.workspace_url_key as "workspaceUrlKey"
          from linear_work_observations o
          join linear_connection_scopes s on s.owner_id = o.owner_id and s.connection_id = o.connection_id and s.workspace_id = o.workspace_id
          join integration_connections c on c.owner_id = s.owner_id and c.id = s.connection_id and c.provider_subject_id = s.provider_subject_id
          join integration_provider_subjects p on p.owner_id = c.owner_id and p.id = c.provider_subject_id and p.provider = 'linear' and p.provider_instance = s.workspace_id::text
         where o.owner_id = ${ownerId}::uuid and s.owner_id = ${ownerId}::uuid and c.owner_id = ${ownerId}::uuid and p.owner_id = ${ownerId}::uuid
           and o.resource_id in (${sql.join(
             links.map(({ resourceId }) => sql`${resourceId}::uuid`),
             sql`, `
           )})
         order by o.last_confirmed_at desc, c.id asc limit 2501
      `)
      );
      if (authorities.length > 2500)
        throw new TaskConflictError("Too many retained source accounts.");
      const checkedAt = new Date();
      return links.map((link) => {
        const metadata = link.metadata;
        const kind = z.enum(["issue", "project"]).safeParse(link.resourceKind);
        const title = linearObservationResourceInputSchema.shape.title.safeParse(metadata?.title);
        const identifier = linearObservationResourceInputSchema.shape.identifier.safeParse(
          metadata?.identifier
        );
        const href = linearObservationResourceInputSchema.shape.externalUrl.safeParse(
          metadata?.externalUrl
        );
        if (
          !metadata ||
          !kind.success ||
          !title.success ||
          !identifier.success ||
          !href.success ||
          metadata.workspaceId !== link.workspaceId ||
          metadata.resourceKind !== kind.data ||
          new URL(href.data).pathname.split("/")[2] !== kind.data ||
          (kind.data === "project" && identifier.data !== null)
        )
          throw new TaskConflictError("The retained Linear source needs repair.");
        const accounts = authorities.filter(
          ({ resourceId, workspaceId }) =>
            resourceId === link.resourceId && workspaceId === link.workspaceId
        );
        let connected = false;
        let available = false;
        let workspaceName: string | null = null;
        const accountLabels = new Set<string>();
        for (const account of accounts) {
          const label = linearObservationResourceInputSchema.shape.workspace.shape.name.safeParse(
            account.accountLabel
          );
          if (label.success) accountLabels.add(label.data);
          const name = linearObservationResourceInputSchema.shape.workspace.shape.name.safeParse(
            account.workspaceName
          );
          workspaceName ??= name.success ? name.data : null;
          const grant = linearObservationGrantedScopesSchema.safeParse(account.grantedScopes);
          if (
            !grant.success ||
            ["revoked", "reauthorization_required"].includes(account.health) ||
            ["connecting", "disconnected", "permission_required"].includes(account.state ?? "")
          )
            continue;
          connected = true;
          const resource = linearObservationResourceInputSchema.safeParse(account.projection);
          const scope = linearObservationSelectedScopeSchema.safeParse(account.scope);
          if (
            link.lifecycle === "available" &&
            account.health === "healthy" &&
            [null, "paused"].includes(account.state) &&
            !account.stale &&
            new Date(account.expiresAt) > checkedAt &&
            account.observationGrant === account.grantRevision &&
            account.scopeVersion === account.currentScopeVersion &&
            resource.success &&
            scope.success &&
            resource.data.identity.providerInstanceId === link.workspaceId &&
            resource.data.identity.resourceType === kind.data &&
            resource.data.identity.immutableResourceId === link.resourceUuid &&
            resource.data.externalUrl === href.data &&
            new URL(href.data).pathname.split("/")[1] === account.workspaceUrlKey &&
            linearObservationInSelectedScope(resource.data, scope.data)
          )
            available = true;
        }
        if (accountLabels.size > 25)
          throw new TaskConflictError("Too many retained source accounts.");
        return {
          kind: "linear" as const,
          linkId: link.linkId,
          resourceKind: kind.data,
          title: title.data,
          identifier: identifier.data,
          workspaceName,
          externalHref: available ? href.data : null,
          accountLabels: [...accountLabels].sort(),
          connectionState: connected ? ("connected" as const) : ("disconnected" as const),
          sourceState: available ? ("available" as const) : ("unavailable" as const),
          relationshipMode: link.relationshipMode,
          capturedAt: link.createdAt.toISOString(),
          lastConfirmedAt: metadata.lastConfirmedAt.toISOString(),
          linkVersion: link.linkVersion
        };
      });
    }
  };
}
