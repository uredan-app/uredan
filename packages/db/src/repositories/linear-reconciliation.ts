import { sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import { linearConnectionSyncStates } from "../schema";
import { LinearObservationError } from "./linear-observations";

const uuid = z.uuid().transform((value) => value.toLowerCase());
const cohortSchema = z
  .array(uuid)
  .min(1)
  .max(25)
  .refine((ids) => new Set(ids).size === ids.length);
// A selected team can intentionally contain no selected projects and exclude
// unprojected issues. It then has no read work, just like an empty team list.
const selectedWork = sql`exists (
  select 1 from jsonb_array_elements(s.selected_scope->'teams') picked(team)
  where picked.team->'projectIds' <> '[]'::jsonb
     or picked.team->'includeUnprojected' = 'true'::jsonb
)`;
function rows<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object" && "rows" in value && Array.isArray(value.rows))
    return value.rows as T[];
  throw new LinearObservationError("conflict");
}
export type LinearReconciliationPlan = Readonly<{
  version: number;
  mode: "complete" | "incremental";
  startedAt: Date;
  updatedSince: string | null;
  linked: readonly { resourceId: string; resourceUuid: string; kind: "issue" | "project" }[];
  linkedCursor: string | null;
}>;

/** Internal scheduling/progress only; caller must establish exact manifest and
 * rollout authority before selecting the server-configured owner cohort. */
export function createLinearReconciliationRepository(database: Database = getDb()) {
  return {
    async backlog(cohortValue: readonly string[]) {
      const cohort = cohortSchema.parse(cohortValue);
      const owners = sql.join(
        cohort.map((id) => sql`${id}::uuid`),
        sql`, `
      );
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(sql`set local statement_timeout = '5s'`);
        await scoped.execute(sql`set local lock_timeout = '500ms'`);
        const [result] = rows<{
          pendingConnections: number;
          oldestSyncSeconds: number;
          oldestReconciliationSeconds: number;
          backlogLimited: boolean;
        }>(
          await scoped.execute(sql`
        with eligible as materialized (
          select c.connected_at,pending.watermark,pending.complete_reconciled_at,pending.next_sync_at
          from linear_connection_scopes s
          join integration_connections c on c.owner_id=s.owner_id and c.id=s.connection_id
          join integration_provider_subjects p on p.owner_id=c.owner_id and p.id=c.provider_subject_id
          left join ${linearConnectionSyncStates} pending on pending.owner_id=c.owner_id and pending.connection_id=c.id
          where s.owner_id in (${owners}) and c.owner_id in (${owners}) and p.owner_id in (${owners})
            and p.provider='linear' and p.provider_instance=s.workspace_id::text
            and not coalesce(s.paused,false) and ${selectedWork}
            and c.health not in ('revoked','reauthorization_required')
            and coalesce(c.state,'') not in ('connecting','paused','disconnected','permission_required')
            and not exists(select 1 from calendar_account_deletion_fences fence where fence.owner_id=c.owner_id and fence.claim_expires_at>clock_timestamp())
          order by coalesce(pending.watermark,c.connected_at),c.id limit 1001
        )
        select least(1000,count(*) filter(where next_sync_at is null or next_sync_at<=statement_timestamp()))::int as "pendingConnections",
          least(2147483647,greatest(0,coalesce(extract(epoch from statement_timestamp()-min(coalesce(watermark,connected_at))),0)))::int as "oldestSyncSeconds",
          least(2147483647,greatest(0,coalesce(extract(epoch from statement_timestamp()-min(coalesce(complete_reconciled_at,connected_at))),0)))::int as "oldestReconciliationSeconds",
          count(*)>1000 as "backlogLimited" from eligible
      `)
        );
        if (!result) throw new LinearObservationError("conflict");
        return result;
      });
    },
    async claimDueConnections(cohortValue: readonly string[], limitValue = 4) {
      const cohort = cohortSchema.parse(cohortValue);
      const limit = z.number().int().min(1).max(4).parse(limitValue);
      const owners = sql.join(
        cohort.map((id) => sql`${id}::uuid`),
        sql`, `
      );
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(sql`set local statement_timeout = '5s'`);
        await scoped.execute(sql`set local lock_timeout = '500ms'`);
        await scoped.execute(sql`
          insert into ${linearConnectionSyncStates} (owner_id, connection_id, grant_revision, scope_version)
          select s.owner_id,s.connection_id,c.grant_revision,s.version
            from linear_connection_scopes s
            join integration_connections c on c.owner_id=s.owner_id and c.id=s.connection_id
            join integration_provider_subjects p on p.owner_id=c.owner_id and p.id=c.provider_subject_id
           where s.owner_id in (${owners}) and c.owner_id in (${owners}) and p.owner_id in (${owners})
             and p.provider='linear' and p.provider_instance=s.workspace_id::text
             and not coalesce(s.paused,false) and ${selectedWork}
             and c.health not in ('revoked','reauthorization_required')
             and coalesce(c.state,'') not in ('connecting','paused','disconnected','permission_required')
             and not exists (select 1 from calendar_account_deletion_fences fence where fence.owner_id=s.owner_id and fence.claim_expires_at>clock_timestamp())
             and not exists (select 1 from ${linearConnectionSyncStates} existing where existing.owner_id=s.owner_id and existing.connection_id=s.connection_id)
           order by c.connected_at,c.id limit 64
          on conflict do nothing
        `);
        return rows<{ ownerId: string; connectionId: string }>(
          await scoped.execute(sql`
          with candidates as materialized (
            select pending.owner_id,pending.connection_id from ${linearConnectionSyncStates} pending
            join linear_connection_scopes s on s.owner_id=pending.owner_id and s.connection_id=pending.connection_id
            join integration_connections c on c.owner_id=pending.owner_id and c.id=pending.connection_id
            join integration_provider_subjects p on p.owner_id=c.owner_id and p.id=c.provider_subject_id
            where pending.owner_id in (${owners}) and s.owner_id in (${owners}) and c.owner_id in (${owners}) and p.owner_id in (${owners})
              and p.provider='linear' and p.provider_instance=s.workspace_id::text
              and pending.next_sync_at <= clock_timestamp() and not coalesce(s.paused,false)
              and ${selectedWork}
              and c.health not in ('revoked','reauthorization_required')
              and coalesce(c.state,'') not in ('connecting','paused','disconnected','permission_required')
              and (c.retry_not_before is null or c.retry_not_before <= clock_timestamp())
              and not exists (select 1 from integration_connection_discovery_claims lease where lease.owner_id=pending.owner_id and lease.connection_id=pending.connection_id and lease.claim_expires_at>clock_timestamp())
              and not exists (select 1 from calendar_account_deletion_fences fence where fence.owner_id=pending.owner_id and fence.claim_expires_at>clock_timestamp())
            order by pending.last_attempt_at,pending.owner_id,pending.connection_id
            for update of pending skip locked limit ${limit}
          )
          update ${linearConnectionSyncStates} pending set next_sync_at=statement_timestamp()+interval '2 minutes',last_attempt_at=statement_timestamp(),updated_at=statement_timestamp()
           from candidates candidate where pending.owner_id=candidate.owner_id and pending.connection_id=candidate.connection_id
          returning pending.owner_id as "ownerId",pending.connection_id as "connectionId"
        `)
        );
      });
    },
    async prepare(
      ownerValue: string,
      connectionValue: string,
      claimValue: string
    ): Promise<LinearReconciliationPlan> {
      const owner = uuid.parse(ownerValue),
        connection = uuid.parse(connectionValue),
        claim = uuid.parse(claimValue);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(sql`set local statement_timeout = '5s'`);
        await scoped.execute(sql`set local lock_timeout = '500ms'`);
        const [state] = rows<{
          version: number;
          watermark: Date | null;
          completeAt: Date | null;
          cursor: string | null;
          grant: number;
          scope: number;
          currentGrant: number;
          currentScope: number;
          startedAt: Date;
        }>(
          await scoped.execute(sql`
          select pending.version,pending.watermark,pending.complete_reconciled_at as "completeAt",pending.linked_cursor as cursor,
                 pending.grant_revision as grant,pending.scope_version as scope,c.grant_revision as "currentGrant",s.version as "currentScope",
                 lease.claim_expires_at-interval '2 minutes' as "startedAt"
            from ${linearConnectionSyncStates} pending
            join integration_connection_discovery_claims lease on lease.owner_id=pending.owner_id and lease.connection_id=pending.connection_id
            join linear_connection_scopes s on s.owner_id=pending.owner_id and s.connection_id=pending.connection_id
            join integration_connections c on c.owner_id=pending.owner_id and c.id=pending.connection_id
           where pending.owner_id=${owner}::uuid and s.owner_id=${owner}::uuid and c.owner_id=${owner}::uuid and lease.owner_id=${owner}::uuid
             and pending.connection_id=${connection}::uuid and lease.claim_token=${claim}::uuid and lease.claim_expires_at>clock_timestamp()
             and not coalesce(s.paused,false) and c.health not in ('revoked','reauthorization_required')
             and coalesce(c.state,'') not in ('connecting','paused','disconnected','permission_required')
           limit 1
        `)
        );
        if (!state) throw new LinearObservationError("conflict");
        const startedAt = z.coerce.date().parse(state.startedAt);
        const completeAt = state.completeAt ? z.coerce.date().parse(state.completeAt) : null;
        const watermark = state.watermark ? z.coerce.date().parse(state.watermark) : null;
        const complete =
          !watermark ||
          !completeAt ||
          startedAt.getTime() - completeAt.getTime() >= 3_600_000 ||
          state.grant !== state.currentGrant ||
          state.scope !== state.currentScope;
        const linked = async (cursor: string | null) =>
          rows<{ resourceId: string; resourceUuid: string; kind: "issue" | "project" }>(
            await scoped.execute(sql`
          select observation.resource_id as "resourceId",resource.immutable_resource_id as "resourceUuid",resource.resource_type as kind
            from linear_work_observations observation
            join integration_source_resources resource on resource.owner_id=observation.owner_id and resource.id=observation.resource_id and resource.provider='linear'
           where observation.owner_id=${owner}::uuid and resource.owner_id=${owner}::uuid and observation.connection_id=${connection}::uuid
             and resource.resource_type in ('issue','project')
             and (${cursor}::uuid is null or observation.resource_id>${cursor}::uuid)
             and exists (select 1 from task_integration_source_links link where link.owner_id=${owner}::uuid and link.resource_id=observation.resource_id and link.provider='linear' and link.state='active')
           order by observation.resource_id limit 10
        `)
          );
        let targets = await linked(state.cursor);
        if (!targets.length && state.cursor) targets = await linked(null);
        const parsed = z
          .array(
            z
              .object({ resourceId: uuid, resourceUuid: uuid, kind: z.enum(["issue", "project"]) })
              .strict()
          )
          .max(10)
          .parse(targets);
        return {
          version: state.version,
          mode: complete ? "complete" : "incremental",
          startedAt,
          updatedSince: complete ? null : new Date(watermark!.getTime() - 120_000).toISOString(),
          linked: parsed,
          linkedCursor: parsed.at(-1)?.resourceId ?? null
        };
      });
    }
  };
}
export type LinearReconciliationRepository = ReturnType<
  typeof createLinearReconciliationRepository
>;
