import { sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  calendarAccountDeletionFences,
  linearSourceMetadata,
  linearWorkObservations,
  taskIntegrationSourceLinks
} from "../schema";

export type LinearRetentionResult = Readonly<{
  skipped: boolean;
  expiredObservations: number;
  expiredUnlinkedMetadata: number;
}>;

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

/** Inert internal maintenance port. No route or scheduled job invokes it yet.
 * Never deletes resource identities, source links, capture receipts or tasks. */
export function createLinearMaintenanceRepository(database: Database = getDb()) {
  return {
    async purgeExpiredUnlinked(
      ownerIdValue: string,
      limitValue = 100
    ): Promise<LinearRetentionResult> {
      const ownerId = z
        .uuid()
        .transform((value) => value.toLowerCase())
        .parse(ownerIdValue);
      const limit = z.number().int().min(1).max(500).parse(limitValue);
      const skipped: LinearRetentionResult = {
        skipped: true,
        expiredObservations: 0,
        expiredUnlinkedMetadata: 0
      };
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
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
          expiredObservations: observations.length,
          expiredUnlinkedMetadata: metadata.length
        };
      });
    }
  };
}

export type LinearMaintenanceRepository = ReturnType<typeof createLinearMaintenanceRepository>;
