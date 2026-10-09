import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  calendarAccountDeletionFences,
  integrationOAuthTransactions,
  linearMaintenanceOwners,
  linearSourceMetadata,
  linearWorkObservations,
  taskIntegrationSourceLinks
} from "../schema";

export type LinearRetentionResult = Readonly<{
  skipped: boolean;
  expiredObservations: number;
  expiredUnlinkedMetadata: number;
}>;

export type LinearMaintenanceOwnerResult = LinearRetentionResult &
  Readonly<{
    expiredOAuthTransactions: number;
  }>;
export type LinearMaintenanceClaim = Readonly<{ ownerId: string; claimToken: string }>;
export type LinearMaintenanceBacklog = Readonly<{
  pendingOwners: number;
  backlogLimited: boolean;
  oldestPendingSeconds: number;
}>;

const ownerSchema = z.uuid().transform((value) => value.toLowerCase());
const rowLimitSchema = z.number().int().min(1).max(500);

// Ten-minute capture handles/cursors may straddle observation expiry. Wait
// eleven minutes before physical purge so a recreated row cannot reuse its
// observation version while pre-expiry authority is still live.
const authorityGrace = sql`interval '11 minutes'`;

function rows<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object" && "rows" in value && Array.isArray(value.rows))
    return value.rows as T[];
  return [];
}

// These are internal scheduled-owner discovery predicates. Each deletion below
// independently repeats an explicit owner fence; no client supplies this scope.
function hasDue(owner: SQL): SQL {
  return sql`(
    exists (select 1 from ${integrationOAuthTransactions} oauth
      where oauth.owner_id = ${owner} and oauth.provider = 'linear'
        and oauth.expires_at <= clock_timestamp())
    or exists (select 1 from ${linearWorkObservations} observation
      where observation.owner_id = ${owner}
        and observation.retention_expires_at <= clock_timestamp() - ${authorityGrace}
        and not exists (select 1 from ${taskIntegrationSourceLinks} link
          where link.owner_id = ${owner} and link.resource_id = observation.resource_id
            and link.provider = 'linear' and link.state = 'active'))
    or exists (select 1 from ${linearSourceMetadata} metadata
      where metadata.owner_id = ${owner} and metadata.provider = 'linear'
        and metadata.last_confirmed_at <= clock_timestamp() - interval '7 days' - ${authorityGrace}
        and not exists (select 1 from ${linearWorkObservations} observation
          where observation.owner_id = ${owner} and observation.resource_id = metadata.resource_id)
        and not exists (select 1 from ${taskIntegrationSourceLinks} link
          where link.owner_id = ${owner} and link.resource_id = metadata.resource_id
            and link.provider = 'linear' and link.state = 'active'))
  )`;
}

/** Database-only retention. Never deletes resource identities, source links,
 * capture receipts, valid OAuth handoffs, credentials or canonical tasks. */
export function createLinearMaintenanceRepository(database: Database = getDb()) {
  async function purge(
    ownerIdValue: string,
    limitValue: number,
    includeOAuth: boolean
  ): Promise<LinearMaintenanceOwnerResult> {
    const ownerId = ownerSchema.parse(ownerIdValue);
    const limit = rowLimitSchema.parse(limitValue);
    const skipped: LinearMaintenanceOwnerResult = {
      skipped: true,
      expiredOAuthTransactions: 0,
      expiredObservations: 0,
      expiredUnlinkedMetadata: 0
    };
    return database.transaction(async (transaction) => {
      const scoped = transaction as unknown as Database;
      await scoped.execute(sql`set local statement_timeout = '3s'`);
      await scoped.execute(sql`set local lock_timeout = '500ms'`);
      // Match observation/capture/OAuth lock order; never wait behind an owner
      // operation or run cleanup while account deletion owns its fence.
      for (const namespace of [31, 19]) {
        const [lock] = rows<{ locked: boolean }>(
          await scoped.execute(
            sql`select pg_try_advisory_xact_lock(hashtextextended(${ownerId}::text, ${namespace}::bigint)) as locked`
          )
        );
        if (!lock?.locked) return skipped;
      }
      const deleting = rows(
        await scoped.execute(sql`
            select owner_id from ${calendarAccountDeletionFences}
             where owner_id = ${ownerId}::uuid and claim_expires_at > clock_timestamp()
             limit 1
          `)
      );
      if (deleting.length) return skipped;

      const oauth = includeOAuth
        ? rows(
            await scoped.execute(sql`
          with candidates as materialized (
            select id from ${integrationOAuthTransactions}
             where owner_id = ${ownerId}::uuid and provider = 'linear'
               and expires_at <= clock_timestamp()
             order by expires_at, id
             for update skip locked limit ${limit}
          )
          delete from ${integrationOAuthTransactions} oauth using candidates candidate
           where oauth.id = candidate.id and oauth.owner_id = ${ownerId}::uuid
             and oauth.provider = 'linear' and oauth.expires_at <= clock_timestamp()
           returning oauth.id
        `)
          )
        : [];

      const observations = rows(
        await scoped.execute(sql`
            with candidates as materialized (
              select observation.owner_id, observation.connection_id, observation.resource_id
                from ${linearWorkObservations} observation
               where observation.owner_id = ${ownerId}::uuid
                 and observation.retention_expires_at <= clock_timestamp() - ${authorityGrace}
                 and not exists (
                   select 1 from ${taskIntegrationSourceLinks} link
                    where link.owner_id = ${ownerId}::uuid
                      and link.resource_id = observation.resource_id
                      and link.provider = 'linear' and link.state = 'active'
                 )
               order by observation.retention_expires_at, observation.connection_id, observation.resource_id
               for update of observation skip locked
               limit ${limit}
            )
            delete from ${linearWorkObservations} observation using candidates candidate
             where observation.owner_id = ${ownerId}::uuid
               and candidate.owner_id = ${ownerId}::uuid
               and observation.connection_id = candidate.connection_id
               and observation.resource_id = candidate.resource_id
               and observation.retention_expires_at <= clock_timestamp() - ${authorityGrace}
               and not exists (
                 select 1 from ${taskIntegrationSourceLinks} link
                  where link.owner_id = ${ownerId}::uuid
                    and link.resource_id = observation.resource_id
                    and link.provider = 'linear' and link.state = 'active'
               )
             returning observation.resource_id
          `)
      );

      // Metadata has an observation cascade. Requiring NO observations, even
      // expired ones outside this batch, preserves the bound and fresh accounts.
      const metadata = rows(
        await scoped.execute(sql`
            with candidates as materialized (
              select metadata.owner_id, metadata.resource_id
                from ${linearSourceMetadata} metadata
               where metadata.owner_id = ${ownerId}::uuid and metadata.provider = 'linear'
                 and metadata.last_confirmed_at <= clock_timestamp() - interval '7 days' - ${authorityGrace}
                 and not exists (
                   select 1 from ${linearWorkObservations} observation
                    where observation.owner_id = ${ownerId}::uuid
                      and observation.resource_id = metadata.resource_id
                 )
                 and not exists (
                   select 1 from ${taskIntegrationSourceLinks} link
                    where link.owner_id = ${ownerId}::uuid
                      and link.resource_id = metadata.resource_id
                      and link.provider = 'linear' and link.state = 'active'
                 )
               order by metadata.last_confirmed_at, metadata.resource_id
               for update of metadata skip locked
               limit ${limit}
            )
            delete from ${linearSourceMetadata} metadata using candidates candidate
             where metadata.owner_id = ${ownerId}::uuid
               and candidate.owner_id = ${ownerId}::uuid
               and metadata.resource_id = candidate.resource_id
               and metadata.provider = 'linear'
               and metadata.last_confirmed_at <= clock_timestamp() - interval '7 days' - ${authorityGrace}
               and not exists (
                 select 1 from ${linearWorkObservations} observation
                  where observation.owner_id = ${ownerId}::uuid
                    and observation.resource_id = metadata.resource_id
               )
               and not exists (
                 select 1 from ${taskIntegrationSourceLinks} link
                  where link.owner_id = ${ownerId}::uuid
                    and link.resource_id = metadata.resource_id
                    and link.provider = 'linear' and link.state = 'active'
               )
             returning metadata.resource_id
          `)
      );
      return {
        skipped: false,
        expiredOAuthTransactions: oauth.length,
        expiredObservations: observations.length,
        expiredUnlinkedMetadata: metadata.length
      };
    });
  }

  return {
    async purgeExpiredUnlinked(ownerId: string, limit = 100): Promise<LinearRetentionResult> {
      const result = await purge(ownerId, limit, false);
      return {
        skipped: result.skipped,
        expiredObservations: result.expiredObservations,
        expiredUnlinkedMetadata: result.expiredUnlinkedMetadata
      };
    },
    purgeExpired(ownerId: string, limit = 100) {
      return purge(ownerId, limit, true);
    },
    async claimDueOwners(limitValue = 4): Promise<LinearMaintenanceClaim[]> {
      const limit = z.number().int().min(1).max(4).parse(limitValue);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(sql`set local statement_timeout = '5s'`);
        await scoped.execute(sql`set local lock_timeout = '500ms'`);
        // Each category discovers at most 64 candidate rows. Existing queued
        // owners do not consume the discovery budget on subsequent ticks.
        await scoped.execute(sql`
          with oauth as materialized (
            select oauth.owner_id, oauth.expires_at as due
              from ${integrationOAuthTransactions} oauth
             where oauth.provider = 'linear' and oauth.expires_at <= clock_timestamp()
               and not exists (select 1 from ${linearMaintenanceOwners} pending where pending.owner_id = oauth.owner_id)
             order by oauth.expires_at, oauth.id limit 64
          ), observations as materialized (
            select observation.owner_id, observation.retention_expires_at + ${authorityGrace} as due
              from ${linearWorkObservations} observation
             where observation.retention_expires_at <= clock_timestamp() - ${authorityGrace}
               and not exists (select 1 from ${linearMaintenanceOwners} pending where pending.owner_id = observation.owner_id)
               and not exists (select 1 from ${taskIntegrationSourceLinks} link
                 where link.owner_id = observation.owner_id and link.resource_id = observation.resource_id
                   and link.provider = 'linear' and link.state = 'active')
             order by observation.retention_expires_at, observation.owner_id, observation.resource_id limit 64
          ), metadata as materialized (
            select metadata.owner_id, metadata.last_confirmed_at + interval '7 days' + ${authorityGrace} as due
              from ${linearSourceMetadata} metadata
             where metadata.provider = 'linear'
               and metadata.last_confirmed_at <= clock_timestamp() - interval '7 days' - ${authorityGrace}
               and not exists (select 1 from ${linearMaintenanceOwners} pending where pending.owner_id = metadata.owner_id)
               and not exists (select 1 from ${linearWorkObservations} observation
                 where observation.owner_id = metadata.owner_id and observation.resource_id = metadata.resource_id)
               and not exists (select 1 from ${taskIntegrationSourceLinks} link
                 where link.owner_id = metadata.owner_id and link.resource_id = metadata.resource_id
                   and link.provider = 'linear' and link.state = 'active')
             order by metadata.last_confirmed_at, metadata.resource_id limit 64
          ), due as (
            select * from oauth union all select * from observations union all select * from metadata
          )
          insert into ${linearMaintenanceOwners} (owner_id, pending_since)
          select owner_id, min(due) from due group by owner_id
          on conflict (owner_id) do nothing
        `);
        return rows<LinearMaintenanceClaim>(
          await scoped.execute(sql`
          with candidates as materialized (
            select owner_id from ${linearMaintenanceOwners}
             where claim_expires_at is null or claim_expires_at <= clock_timestamp()
             order by last_attempt_at, owner_id
             for update skip locked limit ${limit}
          )
          update ${linearMaintenanceOwners} pending
             set claim_token = gen_random_uuid(), last_attempt_at = statement_timestamp(),
                 claim_expires_at = statement_timestamp() + interval '2 minutes'
            from candidates candidate where pending.owner_id = candidate.owner_id
          returning pending.owner_id as "ownerId", pending.claim_token as "claimToken"
        `)
        );
      });
    },
    async completeOwner(ownerValue: string, tokenValue: string): Promise<boolean> {
      const owner = ownerSchema.parse(ownerValue);
      const token = z.uuid().parse(tokenValue);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(sql`set local statement_timeout = '5s'`);
        await scoped.execute(sql`set local lock_timeout = '500ms'`);
        const removed = rows(
          await scoped.execute(sql`
          delete from ${linearMaintenanceOwners} pending
           where pending.owner_id = ${owner}::uuid and pending.claim_token = ${token}::uuid
             and pending.claim_expires_at > clock_timestamp() and not ${hasDue(sql`${owner}::uuid`)}
           returning owner_id
        `)
        );
        if (removed.length) return true;
        const released = rows(
          await scoped.execute(sql`
          update ${linearMaintenanceOwners} set claim_token = null, claim_expires_at = null
           where owner_id = ${owner}::uuid and claim_token = ${token}::uuid
             and claim_expires_at > clock_timestamp()
           returning owner_id
        `)
        );
        return released.length === 1;
      });
    },
    async backlog(): Promise<LinearMaintenanceBacklog> {
      const pending = await database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(sql`set local statement_timeout = '5s'`);
        return rows<{ age: number }>(
          await scoped.execute(sql`
        select least(2147483647, greatest(0, floor(extract(epoch from clock_timestamp() - pending_since))))::int as age
          from ${linearMaintenanceOwners} order by pending_since, owner_id limit 1001
      `)
        );
      });
      return {
        pendingOwners: Math.min(1000, pending.length),
        backlogLimited: pending.length > 1000,
        oldestPendingSeconds: pending[0]?.age ?? 0
      };
    }
  };
}

export type LinearMaintenanceRepository = ReturnType<typeof createLinearMaintenanceRepository>;
