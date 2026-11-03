import { createHash } from "node:crypto";

import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import { azureDevOpsTaskSourceSnapshots, azureDevOpsWorkSyncStates } from "../schema";
import { TaskConflictError, TaskNotFoundError } from "./task-helpers";

const uuid = z.uuid().transform((value) => value.toLowerCase());
const cohortSchema = z
  .array(uuid)
  .min(1)
  .max(25)
  .refine((ids) => new Set(ids).size === ids.length);
const positionSchema = z.object({ at: z.iso.datetime({ offset: true }), id: uuid }).strict();
const itemKindSchema = z.enum(["work_item", "pull_request"]);
const stateFilterSchema = z.enum(["active", "proposed", "in_progress", "resolved", "draft"]);
const relationshipSchema = z.enum(["none", "assigned", "author", "review_requested"]);
const reasonSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

export const AZURE_DEVOPS_AVAILABLE_FRESHNESS_MILLISECONDS = 30 * 60_000;

export const azureDevOpsAvailableWorkQuerySchema = z
  .object({
    query: z.string().trim().max(200).optional(),
    connectionId: uuid.optional(),
    organizationId: uuid.optional(),
    projectId: uuid.optional(),
    repositoryId: uuid.optional(),
    itemKind: itemKindSchema.optional(),
    workItemType: z.string().trim().min(1).max(128).optional(),
    state: stateFilterSchema,
    relationship: relationshipSchema.optional(),
    updatedAfter: z.iso.datetime({ offset: true }).optional(),
    allowedItemKinds: z.array(itemKindSchema).min(1).max(2),
    pageSize: z.number().int().min(1).max(100),
    position: positionSchema.optional(),
    expectedSnapshot: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional()
  })
  .strict()
  .refine(
    (value) => Boolean(value.position) === Boolean(value.expectedSnapshot),
    "Paging requires its snapshot fence."
  )
  .refine(
    (value) =>
      !(
        (value.itemKind === "pull_request" &&
          (value.workItemType || ["proposed", "in_progress", "resolved"].includes(value.state))) ||
        (value.itemKind === "work_item" &&
          (value.repositoryId ||
            value.state === "draft" ||
            value.relationship === "review_requested"))
      ),
    "Work-item and pull-request refinements are exclusive."
  );
export type AzureDevOpsAvailableWorkQuery = z.input<typeof azureDevOpsAvailableWorkQuerySchema>;

export type AzureDevOpsAvailableWorkRow = Readonly<{
  id: string;
  itemKind: "work_item" | "pull_request";
  title: string;
  number: number;
  typeLabel: string;
  stateLabel: string;
  stateCategory:
    "proposed" | "in_progress" | "resolved" | "active" | "completed" | "removed" | "abandoned";
  lifecycleState: "open" | "draft" | "closed" | "merged";
  relationship: "none" | "assigned" | "author" | "review_requested";
  organization: { id: string; name: string };
  project: { id: string; name: string };
  repository: { id: string; name: string } | null;
  accountLabels: string[];
  externalUrl: string;
  providerUpdatedAt: Date | null;
  lastConfirmedAt: Date;
  stale: boolean;
}>;

export type AzureDevOpsAvailableWorkFacets = Readonly<{
  accounts: { connectionId: string; label: string; state: "healthy" | "degraded" }[];
  organizations: { id: string; name: string }[];
  projects: { id: string; organizationId: string; name: string }[];
  repositories: { id: string; projectId: string; name: string }[];
  workItemTypes: string[];
}>;

export type AzureDevOpsSyncTarget = Readonly<{ ownerId: string; connectionId: string }>;

export type AzureDevOpsSyncOutcomeInput = Readonly<{
  expectedGrantRevision: number;
  outcome: "confirmed" | "partial" | "deferred" | "failed";
  statusReason: string | null;
  failedScopes: number;
  consecutiveFailures: number;
  nextSyncAt: Date;
  attemptedAt: Date;
}>;

export class AzureDevOpsWorkError extends Error {
  constructor(readonly code: "invalid_input" | "conflict") {
    super("Azure DevOps available work needs a reload.");
    this.name = "AzureDevOpsWorkError";
  }
}

function rows<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object" && "rows" in value && Array.isArray(value.rows))
    return value.rows as T[];
  throw new AzureDevOpsWorkError("conflict");
}

function idList(values: readonly string[]): SQL {
  return values.length
    ? sql.join(
        values.map((value) => sql`${value}`),
        sql`, `
      )
    : sql`null`;
}

// A connection can contribute rows only while its credential is confirmed and
// its subject still belongs to Azure DevOps. Health below that is projected as
// stale, never hidden, so last-confirmed work stays readable.
const azureConnections = (ownerId: string) => sql`
  select c.id, c.account_label, c.grant_revision, c.provider_subject_id,
         (c.health = 'healthy' and c.state is null) as usable
    from integration_connections c
    join integration_provider_subjects p
      on p.owner_id = c.owner_id and p.id = c.provider_subject_id and p.provider = 'azure_devops'
   where c.owner_id = ${ownerId}::uuid and p.owner_id = ${ownerId}::uuid
     and c.health in ('healthy', 'degraded')
     and coalesce(c.state, '') not in ('connecting', 'disconnected', 'permission_required')
`;

// Every observation is re-fenced against the exact persisted collection chain.
// A deselected, unavailable, or re-observed scope therefore cannot resurrect
// rows that were confirmed under an older selection.
function observedItems(ownerId: string, allowedItemKinds: readonly string[]) {
  return sql`
    select o.item_resource_id, o.connection_id, o.item_kind, o.source_number, o.title,
           o.provider_type_label, o.provider_state_label, o.provider_state_category,
           o.lifecycle_state, o.relationship, o.external_url, o.provider_updated_at,
           o.provider_created_at, o.retention_expires_at, o.available_for_capture,
           least(o.last_confirmed_at, col.last_confirmed_at) as last_confirmed_at,
           coalesce(o.provider_updated_at, o.provider_created_at, o.last_confirmed_at) as sort_at,
           c.account_label, c.usable,
           case when col.scope_resource_type = 'repository' then root.resource_id else parent.resource_id end as organization_id,
           case when col.scope_resource_type = 'repository' then root.label else parent.label end as organization_name,
           case when col.scope_resource_type = 'repository' then parent.resource_id else scope.resource_id end as project_id,
           case when col.scope_resource_type = 'repository' then parent.label else scope.label end as project_name,
           case when col.scope_resource_type = 'repository' then scope.resource_id end as repository_id,
           case when col.scope_resource_type = 'repository' then scope.label end as repository_name
      from integration_item_observations o
      join integration_item_collections col
        on col.owner_id = o.owner_id and col.id = o.collection_id and col.connection_id = o.connection_id
       and col.provider = 'azure_devops' and col.generation = o.collection_generation
      join connections c on c.id = o.connection_id and c.grant_revision = col.confirmed_grant_revision
       and c.provider_subject_id = col.provider_subject_id
      join integration_resource_observations scope
        on scope.owner_id = col.owner_id and scope.connection_id = col.connection_id
       and scope.provider = 'azure_devops' and scope.resource_id = col.scope_resource_id
       and scope.version = col.scope_observation_version and scope.selected and scope.provider_available
       and scope.confirmed_grant_revision = col.confirmed_grant_revision
      join integration_resource_observations parent
        on parent.owner_id = scope.owner_id and parent.connection_id = scope.connection_id
       and parent.provider = 'azure_devops' and parent.resource_id = scope.parent_resource_id
       and parent.version = col.parent_observation_version and parent.selected and parent.provider_available
       and parent.confirmed_grant_revision = col.confirmed_grant_revision
      left join integration_resource_observations root
        on root.owner_id = parent.owner_id and root.connection_id = parent.connection_id
       and root.provider = 'azure_devops' and root.resource_id = parent.parent_resource_id
       and root.version = col.root_observation_version and root.selected and root.provider_available
       and root.confirmed_grant_revision = col.confirmed_grant_revision
      join integration_source_resources item
        on item.owner_id = o.owner_id and item.id = o.item_resource_id
       and item.provider = 'azure_devops' and item.lifecycle_state = 'available'
     where o.owner_id = ${ownerId}::uuid and col.owner_id = ${ownerId}::uuid
       and o.provider = 'azure_devops' and not o.stale and o.available_for_capture
       and o.retention_expires_at > clock_timestamp()
       and o.item_kind in (${idList(allowedItemKinds)})
       and (col.scope_resource_type = 'project' or root.resource_id is not null)
       and not exists (
         select 1 from task_integration_source_links l
          where l.owner_id = ${ownerId}::uuid and l.resource_id = o.item_resource_id
            and l.provider = 'azure_devops' and l.state = 'active'
       )
  `;
}

export type AzureDevOpsCaptureCandidate = Readonly<{
  connectionId: string;
  itemKind: "work_item" | "pull_request";
  number: number;
  title: string;
  typeLabel: string;
  stateLabel: string;
  organizationName: string;
  projectName: string;
  repositoryName: string | null;
  externalUrl: string;
  lastConfirmedAt: Date;
}>;

/**
 * Caller holds the owner task transaction. Returns the freshest capture-ready
 * observation of one exact canonical item, fenced by the same selected scope
 * chain, connection health, freshness, and retention as Available work. A
 * stale, omitted, deselected, or kill-switched item yields null.
 */
export async function readAzureDevOpsCaptureCandidate(
  database: Database,
  ownerIdValue: string,
  resourceIdValue: string,
  allowedItemKinds: readonly ("work_item" | "pull_request")[]
): Promise<AzureDevOpsCaptureCandidate | null> {
  const ownerId = uuid.parse(ownerIdValue);
  const resourceId = uuid.parse(resourceIdValue);
  const kinds = z.array(itemKindSchema).min(1).max(2).parse(allowedItemKinds);
  const [candidate] = rows<AzureDevOpsCaptureCandidate>(
    await database.execute(sql`
      with connections as (${azureConnections(ownerId)}),
      observed as (${observedItems(ownerId, kinds)} and o.item_resource_id = ${resourceId}::uuid)
      select connection_id as "connectionId", item_kind as "itemKind", source_number as number,
             title, provider_type_label as "typeLabel", provider_state_label as "stateLabel",
             organization_name as "organizationName", project_name as "projectName",
             repository_name as "repositoryName", external_url as "externalUrl",
             last_confirmed_at as "lastConfirmedAt"
        from observed
       where usable
         and last_confirmed_at >= clock_timestamp() - (${AZURE_DEVOPS_AVAILABLE_FRESHNESS_MILLISECONDS} * interval '1 millisecond')
       order by last_confirmed_at desc, connection_id
       limit 1
    `)
  );
  return candidate ? { ...candidate, lastConfirmedAt: new Date(candidate.lastConfirmedAt) } : null;
}

export type AzureDevOpsTaskSourceProjection = Readonly<{
  kind: "azure_devops";
  linkId: string;
  itemKind: "work_item" | "pull_request";
  number: number;
  title: string;
  typeLabel: string;
  stateLabel: string;
  organizationName: string;
  projectName: string;
  repositoryName: string | null;
  externalHref: string | null;
  accountLabels: string[];
  connectionState: "connected" | "disconnected";
  sourceState: "available" | "unavailable";
  relationshipMode: "created_from" | "attached";
  capturedAt: string;
  lastConfirmedAt: string;
  linkVersion: number;
}>;

/** Retained provenance is readable while the link exists, independently of
 * discovery rollout. It never contacts Azure DevOps or changes link authority. */
export function createAzureDevOpsTaskSourceRepository(database: Database = getDb()) {
  return {
    /** Whether any task still carries an active Azure DevOps source link. */
    async ownerHasActiveSources(ownerValue: string): Promise<boolean> {
      const ownerId = uuid.parse(ownerValue);
      const [found] = rows<{ found: boolean }>(
        await database.execute(sql`
          select exists (
            select 1 from task_integration_source_links
             where owner_id = ${ownerId}::uuid and provider = 'azure_devops' and state = 'active'
          ) as found
        `)
      );
      return found?.found === true;
    },
    async listForTask(
      ownerValue: string,
      taskValue: string
    ): Promise<AzureDevOpsTaskSourceProjection[]> {
      const ownerId = uuid.parse(ownerValue);
      const taskId = uuid.parse(taskValue);
      const [task] = rows<{ id: string }>(
        await database.execute(sql`
          select id from tasks where owner_id = ${ownerId}::uuid and id = ${taskId}::uuid
        `)
      );
      if (!task) throw new TaskNotFoundError(taskId);
      const found = rows<{
        linkId: string;
        relationshipMode: "created_from" | "attached";
        capturedAt: Date;
        linkVersion: number;
        itemKind: "work_item" | "pull_request" | null;
        number: number | null;
        title: string | null;
        typeLabel: string | null;
        stateLabel: string | null;
        organizationName: string | null;
        projectName: string | null;
        repositoryName: string | null;
        externalUrl: string | null;
        snapshotConfirmedAt: Date | null;
        observedTitle: string | null;
        observedState: string | null;
        observedConfirmedAt: Date | null;
        accountLabels: string[] | null;
      }>(
        await database.execute(sql`
          with connections as (${azureConnections(ownerId)})
          select l.id as "linkId", l.relationship_mode as "relationshipMode",
                 l.created_at as "capturedAt", l.version as "linkVersion",
                 snap.item_kind as "itemKind", snap.source_number as number, snap.title,
                 snap.type_label as "typeLabel", snap.state_label as "stateLabel",
                 snap.organization_label as "organizationName", snap.project_label as "projectName",
                 snap.repository_label as "repositoryName", snap.external_url as "externalUrl",
                 snap.last_confirmed_at as "snapshotConfirmedAt",
                 latest.title as "observedTitle", latest.provider_state_label as "observedState",
                 latest.last_confirmed_at as "observedConfirmedAt",
                 (select array_agg(distinct c.account_label order by c.account_label)
                    from integration_item_observations o
                    join connections c on c.id = o.connection_id
                   where o.owner_id = ${ownerId}::uuid and o.item_resource_id = l.resource_id
                     and o.provider = 'azure_devops'
                     and o.retention_expires_at > clock_timestamp()) as "accountLabels"
            from task_integration_source_links l
            join integration_source_resources r
              on r.owner_id = l.owner_id and r.id = l.resource_id and r.provider = 'azure_devops'
            left join ${azureDevOpsTaskSourceSnapshots} snap
              on snap.owner_id = l.owner_id and snap.resource_id = l.resource_id
            left join lateral (
              select o.title, o.provider_state_label, o.last_confirmed_at
                from integration_item_observations o
                join connections c on c.id = o.connection_id
               where o.owner_id = ${ownerId}::uuid and o.item_resource_id = l.resource_id
                 and o.provider = 'azure_devops' and o.retention_expires_at > clock_timestamp()
               order by o.last_confirmed_at desc, o.connection_id
               limit 1
            ) latest on true
           where l.owner_id = ${ownerId}::uuid and l.task_id = ${taskId}::uuid
             and l.provider = 'azure_devops' and l.state = 'active'
           order by l.created_at, l.id
           limit 101
        `)
      );
      if (found.length > 100) throw new TaskConflictError("Too many retained task sources.");
      return found.map((row) => {
        if (
          !row.itemKind ||
          row.number === null ||
          !row.title ||
          !row.typeLabel ||
          !row.stateLabel ||
          !row.organizationName ||
          !row.projectName ||
          !row.externalUrl ||
          !row.snapshotConfirmedAt
        )
          throw new TaskConflictError("The retained task source needs repair.");
        const connected = Boolean(row.accountLabels?.length);
        const observedAt = row.observedConfirmedAt ? new Date(row.observedConfirmedAt) : null;
        const snapshotAt = new Date(row.snapshotConfirmedAt);
        const current = observedAt && observedAt > snapshotAt;
        return {
          kind: "azure_devops" as const,
          linkId: row.linkId,
          itemKind: row.itemKind,
          number: row.number,
          title: (current && row.observedTitle) || row.title,
          typeLabel: row.typeLabel,
          stateLabel: (current && row.observedState) || row.stateLabel,
          organizationName: row.organizationName,
          projectName: row.projectName,
          repositoryName: row.repositoryName,
          externalHref: connected ? row.externalUrl : null,
          accountLabels: (row.accountLabels ?? []).slice(0, 25),
          connectionState: connected ? ("connected" as const) : ("disconnected" as const),
          sourceState: connected ? ("available" as const) : ("unavailable" as const),
          relationshipMode: row.relationshipMode,
          capturedAt: new Date(row.capturedAt).toISOString(),
          lastConfirmedAt: (current ? observedAt : snapshotAt).toISOString(),
          linkVersion: row.linkVersion
        };
      });
    }
  };
}

export function createAzureDevOpsWorkRepository(database: Database = getDb()) {
  return {
    /**
     * Owner-fair scheduler claim. At most one connection per owner is due per
     * call; owners whose oldest selected scope has waited longest go first.
     * The caller still takes the per-connection discovery lease before work.
     */
    async dueSyncTargets(
      cohortValue: readonly string[] | null,
      input: { limit: number; staleAfterMilliseconds: number }
    ): Promise<AzureDevOpsSyncTarget[]> {
      const cohort = cohortValue === null ? null : cohortSchema.parse(cohortValue);
      const limit = z.number().int().min(1).max(8).parse(input.limit);
      const staleAfter = z
        .number()
        .int()
        .min(60_000)
        .max(86_400_000)
        .parse(input.staleAfterMilliseconds);
      const owners = cohort ? sql`and c.owner_id in (${idList(cohort)})` : sql``;
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(sql`set local statement_timeout = '5s'`);
        return rows<AzureDevOpsSyncTarget>(
          await scoped.execute(sql`
            with selected_scopes as (
              select c.owner_id, c.id as connection_id, scope.resource_id,
                     (select max(col.last_confirmed_at) from integration_item_collections col
                       where col.owner_id = c.owner_id and col.connection_id = c.id
                         and col.provider = 'azure_devops' and col.scope_resource_id = scope.resource_id
                         and col.confirmed_grant_revision = c.grant_revision) as confirmed_at
                from integration_connections c
                join integration_provider_subjects p
                  on p.owner_id = c.owner_id and p.id = c.provider_subject_id and p.provider = 'azure_devops'
                join integration_resource_observations scope
                  on scope.owner_id = c.owner_id and scope.connection_id = c.id and scope.provider = 'azure_devops'
                 and scope.selected and scope.provider_available and scope.confirmed_grant_revision = c.grant_revision
                join integration_source_resources resource
                  on resource.owner_id = scope.owner_id and resource.id = scope.resource_id
                 and resource.provider = 'azure_devops' and resource.resource_type in ('project', 'repository')
                 and resource.lifecycle_state = 'available'
               where c.health = 'healthy' and c.state is null
                 and (c.retry_not_before is null or c.retry_not_before <= clock_timestamp())
                 and not exists (
                   select 1 from integration_connection_discovery_claims claim
                    where claim.owner_id = c.owner_id and claim.connection_id = c.id
                      and claim.claim_expires_at > clock_timestamp()
                 )
                 and not exists (
                   select 1 from calendar_account_deletion_fences fence
                    where fence.owner_id = c.owner_id and fence.claim_expires_at > clock_timestamp()
                 )
                 ${owners}
            ), due as (
              select s.owner_id, s.connection_id,
                     min(coalesce(s.confirmed_at, '-infinity'::timestamptz)) as oldest
                from selected_scopes s
                left join ${azureDevOpsWorkSyncStates} state
                  on state.owner_id = s.owner_id and state.connection_id = s.connection_id
               where state.next_sync_at is null or state.next_sync_at <= clock_timestamp()
               group by s.owner_id, s.connection_id
              having min(coalesce(s.confirmed_at, '-infinity'::timestamptz))
                     < clock_timestamp() - (${staleAfter} * interval '1 millisecond')
            ), fair as (
              select distinct on (owner_id) owner_id, connection_id, oldest
                from due order by owner_id, oldest, connection_id
            )
            select owner_id as "ownerId", connection_id as "connectionId"
              from fair order by oldest, owner_id limit ${limit}
          `)
        );
      });
    },

    async recordSyncOutcome(
      ownerIdValue: string,
      connectionIdValue: string,
      input: AzureDevOpsSyncOutcomeInput
    ): Promise<void> {
      const ownerId = uuid.parse(ownerIdValue);
      const connectionId = uuid.parse(connectionIdValue);
      const grantRevision = z.number().int().min(1).parse(input.expectedGrantRevision);
      const outcome = z.enum(["confirmed", "partial", "deferred", "failed"]).parse(input.outcome);
      const statusReason =
        input.statusReason === null ? null : reasonSchema.parse(input.statusReason);
      const failedScopes = z.number().int().min(0).max(1_000).parse(input.failedScopes);
      const consecutiveFailures = z
        .number()
        .int()
        .min(0)
        .max(1_000)
        .parse(input.consecutiveFailures);
      const attemptedAt = z.date().parse(input.attemptedAt);
      const nextSyncAt = z.date().parse(input.nextSyncAt);
      if (nextSyncAt.getTime() > attemptedAt.getTime() + 86_400_000)
        throw new RangeError("An Azure DevOps sync cannot be deferred for more than one day.");
      const completed = outcome === "confirmed" || outcome === "partial";
      await database.execute(sql`
        insert into ${azureDevOpsWorkSyncStates}
          (owner_id, connection_id, grant_revision, next_sync_at, last_attempt_at, last_completed_at,
           consecutive_failures, failed_scopes, outcome, status_reason, updated_at)
        select ${ownerId}::uuid, ${connectionId}::uuid, ${grantRevision}, ${nextSyncAt}::timestamptz,
               ${attemptedAt}::timestamptz, ${completed ? sql`${attemptedAt}::timestamptz` : sql`null`},
               ${consecutiveFailures}, ${failedScopes}, ${outcome}, ${statusReason},
               greatest(clock_timestamp(), ${attemptedAt}::timestamptz)
          from integration_connections c
         where c.owner_id = ${ownerId}::uuid and c.id = ${connectionId}::uuid
           and c.grant_revision = ${grantRevision}
        on conflict (owner_id, connection_id) do update set
          grant_revision = excluded.grant_revision,
          next_sync_at = excluded.next_sync_at,
          last_attempt_at = excluded.last_attempt_at,
          last_completed_at = coalesce(excluded.last_completed_at, ${azureDevOpsWorkSyncStates.lastCompletedAt}),
          consecutive_failures = excluded.consecutive_failures,
          failed_scopes = excluded.failed_scopes,
          outcome = excluded.outcome,
          status_reason = excluded.status_reason,
          updated_at = excluded.updated_at
      `);
    },

    /** Last complete confirmation per selected scope, so a bounded run can
     * process the stalest scopes first and later runs cannot starve them. */
    async collectionConfirmations(
      ownerIdValue: string,
      connectionIdValue: string
    ): Promise<Map<string, Date>> {
      const ownerId = uuid.parse(ownerIdValue);
      const connectionId = uuid.parse(connectionIdValue);
      const found = rows<{ scopeResourceId: string; lastConfirmedAt: Date }>(
        await database.execute(sql`
          select scope_resource_id as "scopeResourceId", max(last_confirmed_at) as "lastConfirmedAt"
            from integration_item_collections
           where owner_id = ${ownerId}::uuid and connection_id = ${connectionId}::uuid
             and provider = 'azure_devops'
           group by scope_resource_id
           limit 1000
        `)
      );
      return new Map(
        found.map(({ scopeResourceId, lastConfirmedAt }) => [
          scopeResourceId,
          new Date(lastConfirmedAt)
        ])
      );
    },

    async syncState(
      ownerIdValue: string,
      connectionIdValue: string
    ): Promise<{ consecutiveFailures: number } | null> {
      const ownerId = uuid.parse(ownerIdValue);
      const connectionId = uuid.parse(connectionIdValue);
      const [state] = rows<{ consecutiveFailures: number }>(
        await database.execute(sql`
          select consecutive_failures as "consecutiveFailures" from ${azureDevOpsWorkSyncStates}
           where owner_id = ${ownerId}::uuid and connection_id = ${connectionId}::uuid
        `)
      );
      return state ?? null;
    },

    async facets(
      ownerIdValue: string,
      allowedItemKinds: readonly ("work_item" | "pull_request")[]
    ): Promise<AzureDevOpsAvailableWorkFacets & { sourcesConfigured: boolean }> {
      const ownerId = uuid.parse(ownerIdValue);
      const kinds = z.array(itemKindSchema).min(1).max(2).parse(allowedItemKinds);
      const scopeTypes = [
        ...(kinds.includes("work_item") ? ["project"] : []),
        ...(kinds.includes("pull_request") ? ["repository"] : [])
      ];
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(sql`set local statement_timeout = '5s'`);
        const accounts = rows<{ connectionId: string; label: string; usable: boolean }>(
          await scoped.execute(sql`
            with connections as (${azureConnections(ownerId)})
            select id as "connectionId", account_label as label, usable
              from connections order by account_label, id limit 26
          `)
        );
        if (accounts.length > 25) throw new AzureDevOpsWorkError("conflict");
        const resources = rows<{
          id: string;
          parentId: string | null;
          type: "organization" | "project" | "repository";
          name: string;
        }>(
          await scoped.execute(sql`
            with connections as (${azureConnections(ownerId)})
            select distinct on (resource.id) resource.id, observation.parent_resource_id as "parentId",
                   resource.resource_type as type, observation.label as name
              from integration_resource_observations observation
              join connections c on c.id = observation.connection_id
               and observation.confirmed_grant_revision = c.grant_revision
              join integration_source_resources resource
                on resource.owner_id = observation.owner_id and resource.id = observation.resource_id
               and resource.provider = 'azure_devops' and resource.lifecycle_state = 'available'
             where observation.owner_id = ${ownerId}::uuid and observation.provider = 'azure_devops'
               and observation.selected and observation.provider_available
             order by resource.id, observation.last_confirmed_at desc, observation.connection_id
             limit 1001
          `)
        );
        if (resources.length > 1_000) throw new AzureDevOpsWorkError("conflict");
        const byId = new Map(resources.map((resource) => [resource.id, resource]));
        const projects = resources.filter(
          (resource) =>
            resource.type === "project" &&
            resource.parentId !== null &&
            byId.get(resource.parentId)?.type === "organization"
        );
        const repositories = kinds.includes("pull_request")
          ? resources.filter(
              (resource) =>
                resource.type === "repository" &&
                resource.parentId !== null &&
                projects.some((project) => project.id === resource.parentId)
            )
          : [];
        const scopeParents = new Set([
          ...(kinds.includes("work_item") ? projects.map((project) => project.parentId) : []),
          ...repositories.map((repository) => byId.get(repository.parentId!)?.parentId)
        ]);
        const visibleProjects = projects.filter(
          (project) =>
            kinds.includes("work_item") ||
            repositories.some((repository) => repository.parentId === project.id)
        );
        const types = kinds.includes("work_item")
          ? rows<{ label: string }>(
              await scoped.execute(sql`
                with connections as (${azureConnections(ownerId)})
                select distinct o.provider_type_label as label
                  from integration_item_observations o
                  join connections c on c.id = o.connection_id
                 where o.owner_id = ${ownerId}::uuid and o.provider = 'azure_devops'
                   and o.item_kind = 'work_item' and not o.stale and o.available_for_capture
                   and o.retention_expires_at > clock_timestamp()
                 order by o.provider_type_label limit 100
              `)
            )
          : [];
        const sort = <T extends { name: string; id: string }>(values: T[]) =>
          values.sort(
            (left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id)
          );
        return {
          sourcesConfigured:
            accounts.some(({ usable }) => usable) &&
            resources.some(({ type }) => scopeTypes.includes(type)),
          accounts: accounts.map(({ connectionId, label, usable }) => ({
            connectionId,
            label,
            state: usable ? "healthy" : "degraded"
          })),
          organizations: sort(
            resources
              .filter(
                (resource) => resource.type === "organization" && scopeParents.has(resource.id)
              )
              .map(({ id, name }) => ({ id, name }))
          ).slice(0, 250),
          projects: sort(
            visibleProjects.map(({ id, parentId, name }) => ({
              id,
              organizationId: parentId!,
              name
            }))
          ).slice(0, 500),
          repositories: sort(
            repositories.map(({ id, parentId, name }) => ({ id, projectId: parentId!, name }))
          ).slice(0, 500),
          workItemTypes: types.map(({ label }) => label)
        };
      });
    },

    async list(
      ownerIdValue: string,
      inputValue: AzureDevOpsAvailableWorkQuery
    ): Promise<{
      items: AzureDevOpsAvailableWorkRow[];
      nextPosition: z.output<typeof positionSchema> | null;
      snapshot: string;
    }> {
      const ownerId = uuid.parse(ownerIdValue);
      const parsed = azureDevOpsAvailableWorkQuerySchema.safeParse(inputValue);
      if (!parsed.success) throw new AzureDevOpsWorkError("invalid_input");
      const input = parsed.data;
      return database.transaction(
        async (transaction) => {
          const scoped = transaction as unknown as Database;
          await scoped.execute(sql`set local statement_timeout = '5s'`);
          const [fence] = rows<{ now: Date; deleting: boolean; digest: string }>(
            await scoped.execute(sql`
              with connections as (${azureConnections(ownerId)})
              select clock_timestamp() as now,
                     exists(select 1 from calendar_account_deletion_fences
                             where owner_id = ${ownerId}::uuid and claim_expires_at > clock_timestamp()) as deleting,
                     encode(sha256(convert_to(coalesce((
                       select string_agg(entry, ',' order by entry) from (
                         select 'connection:' || c.id::text || ':' || c.grant_revision::text || ':' || c.usable::text as entry
                           from connections c
                         union all
                         select 'collection:' || col.id::text || ':' || col.generation::text || ':' || col.scope_observation_version::text
                           from integration_item_collections col
                          where col.owner_id = ${ownerId}::uuid and col.provider = 'azure_devops'
                         union all
                         select 'link:' || l.id::text
                           from task_integration_source_links l
                          where l.owner_id = ${ownerId}::uuid and l.provider = 'azure_devops' and l.state = 'active'
                       ) entries
                     ), 'empty'), 'UTF8')), 'hex') as digest
            `)
          );
          if (!fence || fence.deleting) throw new AzureDevOpsWorkError("conflict");
          const snapshot = createHash("sha256")
            .update(JSON.stringify(["azure-devops-available-v1", fence.digest]))
            .digest("hex");
          if (input.expectedSnapshot && input.expectedSnapshot !== snapshot)
            throw new AzureDevOpsWorkError("conflict");
          const freshAfter = new Date(
            new Date(fence.now).getTime() - AZURE_DEVOPS_AVAILABLE_FRESHNESS_MILLISECONDS
          );
          const numeric =
            input.query && /^#?[1-9]\d{0,9}$/.test(input.query)
              ? Number(input.query.replace(/^#/, ""))
              : null;
          const filters = sql`
            ${input.itemKind ? sql`and item_kind = ${input.itemKind}` : sql``}
            ${input.organizationId ? sql`and organization_id = ${input.organizationId}::uuid` : sql``}
            ${input.projectId ? sql`and project_id = ${input.projectId}::uuid` : sql``}
            ${input.repositoryId ? sql`and repository_id = ${input.repositoryId}::uuid` : sql``}
            ${input.workItemType ? sql`and item_kind = 'work_item' and provider_type_label = ${input.workItemType}` : sql``}
            ${input.relationship ? sql`and relationship = ${input.relationship}` : sql``}
            ${
              input.state === "active"
                ? sql``
                : input.state === "draft"
                  ? sql`and item_kind = 'pull_request' and lifecycle_state = 'draft'`
                  : sql`and item_kind = 'work_item' and provider_state_category = ${input.state}`
            }
            ${input.updatedAfter ? sql`and sort_at >= ${input.updatedAfter}::timestamptz` : sql``}
            ${
              input.query
                ? numeric !== null
                  ? sql`and (source_number = ${numeric} or strpos(lower(title), lower(${input.query})) > 0)`
                  : sql`and strpos(lower(title), lower(${input.query})) > 0`
                : sql``
            }
            ${
              input.position
                ? sql`and (sort_at, item_resource_id) < (${input.position.at}::timestamptz, ${input.position.id}::uuid)`
                : sql``
            }
          `;
          const found = rows<{
            id: string;
            itemKind: "work_item" | "pull_request";
            title: string;
            number: number;
            typeLabel: string;
            stateLabel: string;
            stateCategory: AzureDevOpsAvailableWorkRow["stateCategory"];
            lifecycleState: AzureDevOpsAvailableWorkRow["lifecycleState"];
            relationship: AzureDevOpsAvailableWorkRow["relationship"];
            organizationId: string;
            organizationName: string;
            projectId: string;
            projectName: string;
            repositoryId: string | null;
            repositoryName: string | null;
            accountLabels: string[];
            externalUrl: string;
            providerUpdatedAt: Date | null;
            lastConfirmedAt: Date;
            sortAt: Date;
            stale: boolean;
          }>(
            await scoped.execute(sql`
              with connections as (${azureConnections(ownerId)}),
              observed as (${observedItems(ownerId, input.allowedItemKinds)}
                ${input.connectionId ? sql`and o.connection_id = ${input.connectionId}::uuid` : sql``}),
              latest as (
                select distinct on (item_resource_id) *,
                       not usable or last_confirmed_at < ${freshAfter}::timestamptz as row_stale
                  from observed
                 order by item_resource_id, (usable and last_confirmed_at >= ${freshAfter}::timestamptz) desc,
                          last_confirmed_at desc, connection_id
              )
              select l.item_resource_id as id, l.item_kind as "itemKind", l.title,
                     l.source_number as number, l.provider_type_label as "typeLabel",
                     l.provider_state_label as "stateLabel", l.provider_state_category as "stateCategory",
                     l.lifecycle_state as "lifecycleState", l.relationship,
                     l.organization_id as "organizationId", l.organization_name as "organizationName",
                     l.project_id as "projectId", l.project_name as "projectName",
                     l.repository_id as "repositoryId", l.repository_name as "repositoryName",
                     (select array_agg(distinct o2.account_label order by o2.account_label)
                        from observed o2 where o2.item_resource_id = l.item_resource_id) as "accountLabels",
                     l.external_url as "externalUrl", l.provider_updated_at as "providerUpdatedAt",
                     l.last_confirmed_at as "lastConfirmedAt", l.sort_at as "sortAt", l.row_stale as stale
                from latest l
               where true ${filters}
               order by l.sort_at desc, l.item_resource_id desc
               limit ${input.pageSize + 1}
            `)
          );
          const page = found.slice(0, input.pageSize);
          const last = page.at(-1);
          return {
            snapshot,
            nextPosition:
              found.length > input.pageSize && last
                ? { at: new Date(last.sortAt).toISOString(), id: last.id }
                : null,
            items: page.map((row) => ({
              id: row.id,
              itemKind: row.itemKind,
              title: row.title,
              number: row.number,
              typeLabel: row.typeLabel,
              stateLabel: row.stateLabel,
              stateCategory: row.stateCategory,
              lifecycleState: row.lifecycleState,
              relationship: row.relationship,
              organization: { id: row.organizationId, name: row.organizationName },
              project: { id: row.projectId, name: row.projectName },
              repository:
                row.repositoryId && row.repositoryName
                  ? { id: row.repositoryId, name: row.repositoryName }
                  : null,
              accountLabels: row.accountLabels.slice(0, 25),
              externalUrl: row.externalUrl,
              providerUpdatedAt: row.providerUpdatedAt ? new Date(row.providerUpdatedAt) : null,
              lastConfirmedAt: new Date(row.lastConfirmedAt),
              stale: row.stale
            }))
          };
        },
        { accessMode: "read only", isolationLevel: "repeatable read" }
      );
    }
  };
}

export type AzureDevOpsWorkRepository = ReturnType<typeof createAzureDevOpsWorkRepository>;
