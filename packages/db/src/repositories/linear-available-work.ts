import { createHash } from "node:crypto";

import { sql } from "drizzle-orm";
import { z } from "zod";
import { linearPublicationBlocksCapture } from "./linear-publication-identity";

import { getDb, type Database } from "../client";
import {
  linearObservationGrantedScopesSchema,
  linearObservationInSelectedScope,
  linearObservationResourceInputSchema,
  linearObservationSelectedScopeSchema,
  type LinearObservationResource
} from "../linear-work-inputs";

const uuid = z.uuid().transform((value) => value.toLowerCase());
const positionSchema = z.object({ at: z.iso.datetime({ offset: true }), id: uuid }).strict();
export const linearAvailableWorkQuerySchema = z
  .object({
    provider: z.literal("linear"),
    query: z.string().trim().max(200).optional(),
    facetQuery: z.string().trim().max(200).optional(),
    connectionId: uuid.optional(),
    workspaceId: uuid.optional(),
    teamId: uuid.optional(),
    projectId: uuid.optional(),
    unprojectedOnly: z.boolean(),
    itemKind: z.enum(["issue", "project"]).optional(),
    state: z.enum([
      "active",
      "all",
      "triage",
      "backlog",
      "unstarted",
      "started",
      "planned",
      "paused",
      "completed",
      "canceled",
      "unknown"
    ]),
    includeArchived: z.boolean(),
    relationship: z.enum(["none", "assigned", "author", "lead", "member"]).optional(),
    subIssues: z.enum(["all", "parents", "sub_issues"]),
    updatedAfter: z.iso.datetime({ offset: true }).optional(),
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
  );
export type LinearAvailableWorkQuery = z.output<typeof linearAvailableWorkQuerySchema>;
export type LinearCaptureBinding = {
  resourceId: string;
  connectionId: string;
  grantRevision: number;
  scopeVersion: number;
  observationVersion: number;
};
export class LinearAvailableWorkError extends Error {
  constructor(readonly code: "invalid_input" | "conflict") {
    super("Linear available work needs a reload.");
    this.name = "LinearAvailableWorkError";
  }
}
function rows<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object" && "rows" in value && Array.isArray(value.rows))
    return value.rows as T[];
  throw new LinearAvailableWorkError("conflict");
}
type Account = {
  id: string;
  workspaceId: string;
  workspaceName: string;
  workspaceUrlKey: string;
  label: string;
  grantedScopes: unknown;
  scope: unknown;
  grantRevision: number;
  scopeVersion: number;
  paused: boolean;
  health: string;
  state: string | null;
  updatedAt: Date;
  observationDigest: string;
};
type Observation = {
  resourceId: string;
  resourceUuid: string;
  resourceKind: string;
  workspaceId: string;
  connectionId: string;
  projection: unknown;
  stale: boolean;
  expiresAt: Date;
  observationVersion: number;
};
export function createLinearAvailableWorkRepository(database: Database = getDb()) {
  return {
    async list(ownerValue: string, inputValue: LinearAvailableWorkQuery) {
      const ownerId = uuid.parse(ownerValue);
      const parsed = linearAvailableWorkQuerySchema.safeParse(inputValue);
      if (!parsed.success) throw new LinearAvailableWorkError("invalid_input");
      const input = parsed.data;
      if (
        (input.projectId && input.unprojectedOnly) ||
        (input.itemKind === "project" &&
          (input.projectId ||
            input.unprojectedOnly ||
            input.subIssues !== "all" ||
            input.relationship === "assigned" ||
            ["triage", "unstarted"].includes(input.state))) ||
        (input.itemKind === "issue" &&
          (["lead", "member"].includes(input.relationship ?? "") ||
            ["planned", "paused"].includes(input.state)))
      )
        throw new LinearAvailableWorkError("invalid_input");
      return database.transaction(
        async (tx) => {
          const [clock] = rows<{ now: Date; deleting: boolean }>(
            await tx.execute(sql`
          select clock_timestamp() as now, exists(select 1 from calendar_account_deletion_fences where owner_id=${ownerId}::uuid and claim_expires_at>clock_timestamp()) as deleting
        `)
          );
          if (!clock || clock.deleting) throw new LinearAvailableWorkError("conflict");
          const now = new Date(clock.now);
          const accounts = rows<Account>(
            await tx.execute(sql`
          select c.id, s.workspace_id as "workspaceId", s.workspace_name as "workspaceName", s.workspace_url_key as "workspaceUrlKey",
                 c.account_label as label, c.granted_scopes as "grantedScopes", s.selected_scope as scope,
                 c.grant_revision as "grantRevision", s.version as "scopeVersion", coalesce(s.paused,false) as paused,
                 c.health, c.state, greatest(c.updated_at,s.updated_at) as "updatedAt",
                 coalesce((select encode(sha256(convert_to(string_agg(o.resource_id::text || ':' || o.version::text || ':' || o.stale::text || ':' || o.updated_at::text, ',' order by o.resource_id),'UTF8')),'hex') from linear_work_observations o where o.owner_id=${ownerId}::uuid and o.connection_id=c.id),'empty') as "observationDigest"
            from linear_connection_scopes s
            join integration_connections c on c.owner_id=s.owner_id and c.id=s.connection_id and c.provider_subject_id=s.provider_subject_id
            join integration_provider_subjects p on p.owner_id=c.owner_id and p.id=c.provider_subject_id and p.provider='linear' and p.provider_instance=s.workspace_id::text
           where s.owner_id=${ownerId}::uuid and c.owner_id=${ownerId}::uuid and p.owner_id=${ownerId}::uuid
             and c.health in ('healthy','degraded') and (c.state is null or c.state in ('syncing','stale','paused','needs_attention'))
             ${input.connectionId ? sql`and c.id=${input.connectionId}::uuid` : sql``}
             ${input.workspaceId ? sql`and s.workspace_id=${input.workspaceId}::uuid` : sql``}
           order by c.id limit 26
        `)
          );
          if (accounts.length > 25) throw new LinearAvailableWorkError("conflict");
          const labelSchema = linearObservationResourceInputSchema.shape.workspace.shape.name;
          for (const account of accounts) {
            if (
              !linearObservationGrantedScopesSchema.safeParse(account.grantedScopes).success ||
              !linearObservationSelectedScopeSchema.safeParse(account.scope).success ||
              !labelSchema.safeParse(account.label).success ||
              !labelSchema.safeParse(account.workspaceName).success
            )
              throw new LinearAvailableWorkError("conflict");
          }
          const workspaceIds = [...new Set(accounts.map(({ workspaceId }) => workspaceId))];
          const workspaces = sql`array[${sql.join(
            workspaceIds.map((id) => sql`${id}`),
            sql`, `
          )}]::text[]`;
          const [eligibility] = rows<{ digest: string }>(
            await tx.execute(sql`
              select encode(sha256(convert_to(coalesce(string_agg(identity,',' order by identity),'empty'),'UTF8')),'hex') as digest
              from (
                select 'link:' || l.id::text as identity from task_integration_source_links l
                join integration_source_resources r on r.owner_id=${ownerId}::uuid and r.id=l.resource_id and r.provider='linear'
                where l.owner_id=${ownerId}::uuid and l.provider='linear' and l.state='active'
                  and r.provider_instance=any(${workspaces})
                union all
                select 'publication:' || p.workspace_id::text || ':' || coalesce(p.issue_id,p.recovery_issue_id)::text
                from linear_issue_publications p where p.owner_id=${ownerId}::uuid
                  and p.workspace_id::text=any(${workspaces})
                  and p.state in ('dispatching','creation_uncertain','provider_acknowledged')
                  and coalesce(p.issue_id,p.recovery_issue_id) is not null
              ) eligibility
            `)
          );
          if (!eligibility) throw new LinearAvailableWorkError("conflict");
          const snapshot = createHash("sha256")
            .update(JSON.stringify([accounts, eligibility.digest]))
            .digest("hex");
          if (input.expectedSnapshot && snapshot !== input.expectedSnapshot)
            throw new LinearAvailableWorkError("conflict");
          const configured = accounts.some((account) =>
            linearObservationSelectedScopeSchema
              .parse(account.scope)
              .teams.some(
                (team) =>
                  team.projectIds === null || team.projectIds.length > 0 || team.includeUnprojected
              )
          );
          const accountIds = accounts.map(({ id }) => id);
          const eligible = sql`
          select o.resource_id, o.connection_id, o.projection, o.provider_updated_at, o.last_confirmed_at,
                 o.stale, o.retention_expires_at, o.version, r.immutable_resource_id, r.resource_type,
                 s.workspace_id, s.selected_scope
            from linear_work_observations o
            join linear_connection_scopes s on s.owner_id=o.owner_id and s.connection_id=o.connection_id and s.workspace_id=o.workspace_id and s.version=o.scope_version
            join integration_connections c on c.owner_id=s.owner_id and c.id=s.connection_id and c.provider_subject_id=s.provider_subject_id and c.grant_revision=o.confirmed_grant_revision
            join integration_source_resources r on r.owner_id=o.owner_id and r.id=o.resource_id and r.provider='linear' and r.provider_instance=o.workspace_id::text and r.resource_type=o.resource_kind and r.lifecycle_state='available'
           where o.owner_id=${ownerId}::uuid and s.owner_id=${ownerId}::uuid and c.owner_id=${ownerId}::uuid and r.owner_id=${ownerId}::uuid
             and o.connection_id in (${
               accountIds.length
                 ? sql.join(
                     accountIds.map((id) => sql`${id}::uuid`),
                     sql`,`
                   )
                 : sql`null::uuid`
             })
             and not exists(select 1 from task_integration_source_links l where l.owner_id=${ownerId}::uuid and l.resource_id=r.id and l.provider='linear' and l.state='active')
             and not ${linearPublicationBlocksCapture(ownerId, {
               workspaceId: sql`r.provider_instance`,
               kind: sql`r.resource_type`,
               issueId: sql`r.immutable_resource_id`
             })}
             and exists (
               select 1 from jsonb_array_elements(s.selected_scope->'teams') choice, jsonb_array_elements(o.projection->'teams') team
                where choice->>'teamId'=team->>'id' and (
                  (o.resource_kind='project' and (choice->'projectIds'='null'::jsonb or choice->'projectIds' ? r.immutable_resource_id)) or
                  (o.resource_kind='issue' and ((o.projection->'project'='null'::jsonb and choice->>'includeUnprojected'='true') or
                    (o.projection->'project'<>'null'::jsonb and (choice->'projectIds'='null'::jsonb or choice->'projectIds' ? (o.projection->'project'->>'id')))))
               )
             )
        `;
          const filters = sql`
          ${input.itemKind ? sql`and resource_type=${input.itemKind}` : sql``}
          ${input.query ? sql`and strpos(lower(projection->>'title' || ' ' || coalesce(projection->>'identifier','')),lower(${input.query}))>0` : sql``}
          ${input.teamId ? sql`and exists(select 1 from eligible e,jsonb_array_elements(e.projection->'teams') team,jsonb_array_elements(e.selected_scope->'teams') choice where e.resource_id=latest.resource_id and team->>'id'=${input.teamId} and choice->>'teamId'=team->>'id')` : sql``}
          ${input.projectId ? sql`and resource_type='issue' and projection->'project'->>'id'=${input.projectId}` : sql``}
          ${input.unprojectedOnly ? sql`and resource_type='issue' and projection->'project'='null'::jsonb` : sql``}
          ${!input.includeArchived ? sql`and projection->'archivedAt'='null'::jsonb` : sql``}
          ${input.state === "active" ? sql`and projection->'providerState'->>'type' not in ('completed','canceled','unknown')` : input.state !== "all" ? sql`and projection->'providerState'->>'type'=${input.state}` : sql``}
          ${input.relationship === "none" ? sql`and not exists(select 1 from eligible e where e.resource_id=latest.resource_id and e.provider_updated_at=latest.provider_updated_at and jsonb_array_length(e.projection->'relationships')>0)` : input.relationship ? sql`and exists(select 1 from eligible e where e.resource_id=latest.resource_id and e.provider_updated_at=latest.provider_updated_at and e.projection->'relationships' ? ${input.relationship})` : sql``}
          ${input.subIssues === "parents" ? sql`and resource_type='issue' and projection->'parentId'='null'::jsonb` : input.subIssues === "sub_issues" ? sql`and resource_type='issue' and projection->'parentId'<>'null'::jsonb` : sql``}
          ${input.updatedAfter ? sql`and provider_updated_at>=${input.updatedAfter}::timestamptz` : sql``}
          ${input.position ? sql`and (provider_updated_at,resource_id)<(${input.position.at}::timestamptz,${input.position.id}::uuid)` : sql``}
        `;
          const observed = rows<Observation>(
            await tx.execute(sql`
          with eligible as (${eligible}), latest as (
            select distinct on(resource_id) * from eligible order by resource_id,provider_updated_at desc,last_confirmed_at desc,connection_id
          ), page as (
            select resource_id,provider_updated_at from latest where true ${filters} order by provider_updated_at desc,resource_id desc limit ${input.pageSize + 1}
          )
          select e.resource_id as "resourceId",e.immutable_resource_id as "resourceUuid",e.resource_type as "resourceKind",e.workspace_id as "workspaceId",
                 e.connection_id as "connectionId",case when sum(octet_length(e.projection::text)) over()<=8388608 then e.projection else null end as projection,e.stale,e.retention_expires_at as "expiresAt",e.version as "observationVersion"
            from eligible e join page on page.resource_id=e.resource_id
           order by page.provider_updated_at desc,page.resource_id desc,e.provider_updated_at desc,e.last_confirmed_at desc,e.connection_id
        `)
          );
          if (observed.length > (input.pageSize + 1) * 25)
            throw new LinearAvailableWorkError("conflict");
          const grouped = new Map<
            string,
            Array<{ row: Observation; resource: LinearObservationResource; account: Account }>
          >();
          for (const row of observed) {
            const account = accounts.find(({ id }) => id === row.connectionId);
            const resource = linearObservationResourceInputSchema.safeParse(row.projection);
            if (
              !account ||
              !resource.success ||
              resource.data.identity.providerInstanceId !== row.workspaceId ||
              resource.data.identity.immutableResourceId !== row.resourceUuid ||
              resource.data.identity.resourceType !== row.resourceKind ||
              resource.data.teams.some(
                ({ id }) =>
                  !linearObservationSelectedScopeSchema
                    .parse(account.scope)
                    .teams.some(({ teamId }) => teamId === id)
              ) ||
              !linearObservationInSelectedScope(
                resource.data,
                linearObservationSelectedScopeSchema.parse(account.scope)
              )
            )
              throw new LinearAvailableWorkError("conflict");
            const values = grouped.get(row.resourceId) ?? [];
            values.push({ row, resource: resource.data, account });
            grouped.set(row.resourceId, values);
          }
          const candidates = [...grouped].map(([id, values]) => {
            const primary = values[0]!;
            const fresh = values.find(
              ({ row, resource, account }) =>
                !row.stale &&
                resource.providerState.type !== "unknown" &&
                new Date(row.expiresAt) > now &&
                account.health === "healthy" &&
                account.state === null &&
                !account.paused &&
                resource.providerUpdatedAt === primary.resource.providerUpdatedAt &&
                resource.externalUrl === primary.resource.externalUrl &&
                resource.title === primary.resource.title &&
                resource.providerState.type === primary.resource.providerState.type &&
                new URL(resource.externalUrl).pathname.split("/")[1] === account.workspaceUrlKey
            );
            const relationships = [
              ...new Set(
                values
                  .filter(
                    ({ resource }) =>
                      resource.providerUpdatedAt === primary.resource.providerUpdatedAt
                  )
                  .flatMap(({ resource }) => resource.relationships)
              )
            ].sort();
            return {
              id,
              resource: primary.resource,
              accountLabels: [...new Set(values.map(({ account }) => account.label))].sort(),
              relationships,
              binding: fresh
                ? ({
                    resourceId: id,
                    connectionId: fresh.account.id,
                    grantRevision: fresh.account.grantRevision,
                    scopeVersion: fresh.account.scopeVersion,
                    observationVersion: fresh.row.observationVersion
                  } satisfies LinearCaptureBinding)
                : null
            };
          });
          const facets = rows<{ kind: string; value: unknown }>(
            await tx.execute(sql`
          with eligible as (${eligible}), names as (
            select 'team' as kind,provider_updated_at,jsonb_build_object('id',team->>'id','key',team->>'key','name',team->>'name','workspaceId',workspace_id) as value
              from eligible,jsonb_array_elements(projection->'teams') team
             where exists(select 1 from jsonb_array_elements(selected_scope->'teams') choice where choice->>'teamId'=team->>'id')
            union
            select 'project' as kind,provider_updated_at,jsonb_build_object('id',case when resource_type='project' then immutable_resource_id else projection->'project'->>'id' end,'name',case when resource_type='project' then projection->>'title' else projection->'project'->>'name' end,'workspaceId',workspace_id) as value
              from eligible where resource_type='project' or projection->'project'<>'null'::jsonb
          ), choices as (select distinct on(kind,value->>'workspaceId',value->>'id') kind,value from names order by kind,value->>'workspaceId',value->>'id',provider_updated_at desc,value->>'name'), bounded as (select *,row_number() over(partition by kind order by value->>'name',value->>'id') as n from choices where true ${input.facetQuery ? sql`and strpos(lower(value->>'name'),lower(${input.facetQuery}))>0` : sql``})
          select kind,value from bounded where n<=101 order by kind,n
        `)
          );
          const page = candidates.slice(0, input.pageSize);
          const last = page.at(-1);
          return {
            items: page,
            snapshot,
            // Capture expires against the database clock used by its atomic writer.
            captureExpiresAt: new Date(now.getTime() + 600_000),
            sourcesConfigured: configured,
            nextPosition:
              candidates.length > input.pageSize && last
                ? { at: last.resource.providerUpdatedAt, id: last.id }
                : null,
            facets: {
              workspaces: [
                ...new Map(
                  [...accounts]
                    .sort(
                      (a, b) => new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime()
                    )
                    .map((account) => [
                      account.workspaceId,
                      { id: account.workspaceId, name: account.workspaceName }
                    ])
                ).values()
              ],
              accounts: accounts.map((account) => ({
                connectionId: account.id,
                workspaceId: account.workspaceId,
                label: account.label,
                state:
                  account.paused || account.state === "paused"
                    ? ("paused" as const)
                    : account.health === "healthy" && account.state === null
                      ? ("healthy" as const)
                      : ("degraded" as const)
              })),
              teams: facets
                .filter(({ kind }) => kind === "team")
                .slice(0, 100)
                .map(({ value }) => value),
              projects: facets
                .filter(({ kind }) => kind === "project")
                .slice(0, 100)
                .map(({ value }) => value),
              limited: {
                teams: facets.filter(({ kind }) => kind === "team").length > 100,
                projects: facets.filter(({ kind }) => kind === "project").length > 100
              }
            }
          };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" }
      );
    }
  };
}
export type LinearAvailableWorkRepository = ReturnType<typeof createLinearAvailableWorkRepository>;
