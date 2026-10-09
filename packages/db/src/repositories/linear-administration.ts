import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  calendarAccountDeletionFences,
  integrationConnectionDiscoveryClaims,
  integrationConnections,
  integrationOAuthTransactions,
  integrationProviderSubjects,
  integrationSourceResources,
  linearConnectionScopes,
  linearMaintenanceOwners,
  linearIssuePublications,
  linearWorkObservations,
  taskIntegrationSourceLinks
} from "../schema";
import {
  IntegrationConnectionError,
  type ConfirmIntegrationConnectionInput
} from "./integration-connections";
import { createLinearConnectionRepository } from "./linear-credentials";

const contextSchema = z
  .object({
    viewerId: z.uuid().transform((value) => value.toLowerCase()),
    workspaceId: z.uuid().transform((value) => value.toLowerCase()),
    workspaceName: z.string().trim().min(1).max(100),
    workspaceUrlKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/)
  })
  .strict();
type LinearAccountContext = z.input<typeof contextSchema>;
const uuid = z.uuid().transform((value) => value.toLowerCase());
const unique = (values: readonly string[]) => new Set(values).size === values.length;
const selectionSchema = z
  .object({
    teams: z
      .array(
        z
          .object({
            teamId: uuid,
            projectIds: z.array(uuid).max(500).refine(unique).nullable(),
            includeUnprojected: z.boolean()
          })
          .strict()
      )
      .max(100)
      .refine((teams) => unique(teams.map(({ teamId }) => teamId)))
  })
  .strict()
  .refine(
    ({ teams }) =>
      teams.reduce((count, team) => count + 1 + (team.projectIds?.length ?? 0), 0) <= 500
  )
  .transform(({ teams }) => ({
    teams: [...teams]
      .sort((a, b) => a.teamId.localeCompare(b.teamId))
      .map((team) => ({
        ...team,
        projectIds: team.projectIds ? [...team.projectIds].sort() : null
      }))
  }));
type Selection = z.input<typeof selectionSchema>;

async function readScope(database: Database, ownerId: string, connectionId: string, lock = false) {
  const query = database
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
    .where(
      and(
        eq(linearConnectionScopes.ownerId, ownerId),
        eq(linearConnectionScopes.connectionId, connectionId),
        eq(integrationProviderSubjects.provider, "linear"),
        sql`${integrationProviderSubjects.providerInstance} = ${linearConnectionScopes.workspaceId}::text`
      )
    )
    .limit(1);
  const [row] = await (lock ? query.for("update") : query);
  return row ?? null;
}

export function createLinearAdministrationRepository(database: Database = getDb()) {
  return {
    async getScope(ownerIdValue: string, connectionIdValue: string) {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const row = await readScope(database, ownerId, connectionId);
      if (!row) return null;
      return {
        ...row.linear_connection_scopes,
        paused: row.linear_connection_scopes.paused ?? false,
        selectedScope: selectionSchema.parse(row.linear_connection_scopes.selectedScope),
        grantRevision: row.integration_connections.grantRevision,
        health: row.integration_connections.health
      };
    },

    async updateScope(
      ownerIdValue: string,
      connectionIdValue: string,
      input: {
        expectedGrantRevision: number;
        expectedScopeVersion: number;
        selectedScope?: Selection;
        paused?: boolean;
      }
    ) {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const expectedGrantRevision = z.number().int().positive().parse(input.expectedGrantRevision);
      const expectedScopeVersion = z
        .number()
        .int()
        .min(1)
        .max(2_147_483_646)
        .parse(input.expectedScopeVersion);
      const selectedScope =
        input.selectedScope === undefined ? undefined : selectionSchema.parse(input.selectedScope);
      const paused = input.paused === undefined ? undefined : z.boolean().parse(input.paused);
      if (selectedScope === undefined && paused === undefined)
        throw new IntegrationConnectionError("conflict");
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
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
        if (deleting) throw new IntegrationConnectionError("conflict");
        const row = await readScope(scoped, ownerId, connectionId, true);
        if (
          !row ||
          row.integration_connections.grantRevision !== expectedGrantRevision ||
          row.linear_connection_scopes.version !== expectedScopeVersion
        )
          throw new IntegrationConnectionError("conflict");
        const current = row.linear_connection_scopes;
        const connection = row.integration_connections;
        // Stop controls remain available after permission loss; they cannot repair
        // a grant or resume provider work under an invalid authorization.
        if (
          (selectedScope !== undefined || paused === false) &&
          ["revoked", "reauthorization_required"].includes(connection.health)
        )
          throw new IntegrationConnectionError("conflict");
        const next = selectedScope ?? selectionSchema.parse(current.selectedScope);
        const nextPaused = paused ?? current.paused ?? false;
        if (
          JSON.stringify(next) === JSON.stringify(selectionSchema.parse(current.selectedScope)) &&
          nextPaused === (current.paused ?? false)
        )
          return { ...current, paused: nextPaused };
        const [updated] = await scoped
          .update(linearConnectionScopes)
          .set({
            selectedScope: next,
            paused: nextPaused,
            version: current.version + 1,
            updatedAt: sql`greatest(clock_timestamp(), ${linearConnectionScopes.updatedAt})`
          })
          .where(
            and(
              eq(linearConnectionScopes.ownerId, ownerId),
              eq(linearConnectionScopes.connectionId, connectionId),
              eq(linearConnectionScopes.version, expectedScopeVersion)
            )
          )
          .returning();
        if (!updated) throw new IntegrationConnectionError("conflict");
        // Old observations cannot capture while a new scope awaits confirmation.
        // Task/source-link authority is separate and is never mutated here.
        await scoped
          .update(linearWorkObservations)
          .set({
            stale: true,
            version: sql`${linearWorkObservations.version} + 1`,
            updatedAt: sql`greatest(clock_timestamp(), ${linearWorkObservations.updatedAt})`
          })
          .where(
            and(
              eq(linearWorkObservations.ownerId, ownerId),
              eq(linearWorkObservations.connectionId, connectionId)
            )
          );
        await scoped
          .delete(integrationConnectionDiscoveryClaims)
          .where(
            and(
              eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
              eq(integrationConnectionDiscoveryClaims.connectionId, connectionId)
            )
          );
        await scoped
          .update(integrationConnections)
          .set({
            health: nextPaused ? connection.health : "degraded",
            state: nextPaused ? "paused" : next.teams.length ? "syncing" : "needs_attention",
            statusReason: nextPaused
              ? "owner_paused"
              : next.teams.length
                ? "resource_scope_changed"
                : "resource_selection_pending",
            consecutiveFailures: 0,
            retryNotBefore: null,
            updatedAt: sql`greatest(clock_timestamp(), ${integrationConnections.updatedAt})`
          })
          .where(
            and(
              eq(integrationConnections.ownerId, ownerId),
              eq(integrationConnections.id, connectionId),
              eq(integrationConnections.providerSubjectId, current.providerSubjectId),
              eq(integrationConnections.grantRevision, expectedGrantRevision)
            )
          );
        return updated;
      });
    },

    async finalizeOAuthConnection(
      ownerIdValue: string,
      transactionIdValue: string,
      input: ConfirmIntegrationConnectionInput,
      contextValue: LinearAccountContext
    ) {
      const ownerId = z.uuid().parse(ownerIdValue);
      const transactionId = z.uuid().parse(transactionIdValue);
      const context = contextSchema.parse(contextValue);
      if (input.provider !== "linear" || input.providerInstance !== context.workspaceId)
        throw new IntegrationConnectionError("conflict");
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        const [oauth] = await scoped
          .select({
            id: integrationOAuthTransactions.id,
            fresh: sql<boolean>`${integrationOAuthTransactions.expiresAt} > clock_timestamp()`
          })
          .from(integrationOAuthTransactions)
          .where(
            and(
              eq(integrationOAuthTransactions.ownerId, ownerId),
              eq(integrationOAuthTransactions.id, transactionId),
              eq(integrationOAuthTransactions.provider, "linear")
            )
          )
          .for("update")
          .limit(1);
        if (!oauth?.fresh) throw new IntegrationConnectionError("conflict");
        const completed = await createLinearConnectionRepository(scoped).finalizeOAuthConnection(
          ownerId,
          transactionId,
          input
        );
        if (
          !completed.resultingConnectionId ||
          !["connected", "already_connected"].includes(completed.outcome ?? "")
        )
          return completed;
        const connection = await createLinearConnectionRepository(scoped).getConnection(
          ownerId,
          completed.resultingConnectionId
        );
        if (!connection || connection.providerInstance !== context.workspaceId)
          throw new IntegrationConnectionError("conflict");
        const [prior] = await scoped
          .select()
          .from(linearConnectionScopes)
          .where(
            and(
              eq(linearConnectionScopes.ownerId, ownerId),
              eq(linearConnectionScopes.connectionId, connection.id)
            )
          )
          .for("update")
          .limit(1);
        if (
          prior &&
          (prior.viewerId !== context.viewerId ||
            prior.workspaceId !== context.workspaceId ||
            prior.providerSubjectId !== connection.providerSubjectId)
        )
          throw new IntegrationConnectionError("conflict");
        // UUID/hash equivalence is checked by the coordinator before this write.
        // A duplicate OAuth receipt retains the exact existing selection.
        const value = {
          ownerId,
          connectionId: connection.id,
          providerSubjectId: connection.providerSubjectId,
          ...context
        };
        if (!prior)
          await scoped.insert(linearConnectionScopes).values({
            ...value,
            selectedScope: { teams: [] },
            paused: false,
            createdAt: input.now ?? new Date(),
            updatedAt: input.now ?? new Date()
          });
        else if (completed.outcome === "connected")
          await scoped
            .update(linearConnectionScopes)
            .set({
              workspaceName: context.workspaceName,
              workspaceUrlKey: context.workspaceUrlKey,
              updatedAt: input.now ?? new Date()
            })
            .where(
              and(
                eq(linearConnectionScopes.ownerId, ownerId),
                eq(linearConnectionScopes.connectionId, connection.id),
                eq(linearConnectionScopes.providerSubjectId, connection.providerSubjectId)
              )
            );
        return completed;
      });
    },

    async accountContexts(ownerIdValue: string) {
      const ownerId = z.uuid().parse(ownerIdValue);
      return database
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
        .where(
          and(
            eq(linearConnectionScopes.ownerId, ownerId),
            eq(integrationProviderSubjects.provider, "linear"),
            sql`${integrationProviderSubjects.providerInstance} = ${linearConnectionScopes.workspaceId}::text`
          )
        );
    },

    async purgeOwnerData(ownerIdValue: string): Promise<void> {
      const ownerId = z.uuid().parse(ownerIdValue);
      // The account-deletion coordinator already holds the owner deletion fence.
      // Cleanup must remain available while provider gates and credentials are off.
      await database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        await scoped
          .delete(linearMaintenanceOwners)
          .where(eq(linearMaintenanceOwners.ownerId, ownerId));
        await scoped
          .delete(linearIssuePublications)
          .where(eq(linearIssuePublications.ownerId, ownerId));
        await scoped
          .delete(integrationOAuthTransactions)
          .where(
            and(
              eq(integrationOAuthTransactions.ownerId, ownerId),
              eq(integrationOAuthTransactions.provider, "linear")
            )
          );
        await scoped.delete(integrationConnections).where(
          and(
            eq(integrationConnections.ownerId, ownerId),
            sql`exists (
          select 1 from ${integrationProviderSubjects} subject
          where subject.owner_id = ${ownerId} and subject.id = ${integrationConnections.providerSubjectId} and subject.provider = 'linear'
        )`
          )
        );
        await scoped
          .delete(integrationProviderSubjects)
          .where(
            and(
              eq(integrationProviderSubjects.ownerId, ownerId),
              eq(integrationProviderSubjects.provider, "linear")
            )
          );
        // Account deletion removes active and detached associations before their
        // restrictive resource FK. Capture receipts cascade; canonical tasks stay
        // intact until identity deletion. Ordinary disconnect never uses this purge.
        await scoped
          .delete(taskIntegrationSourceLinks)
          .where(
            and(
              eq(taskIntegrationSourceLinks.ownerId, ownerId),
              eq(taskIntegrationSourceLinks.provider, "linear")
            )
          );
        await scoped
          .delete(integrationSourceResources)
          .where(
            and(
              eq(integrationSourceResources.ownerId, ownerId),
              eq(integrationSourceResources.provider, "linear")
            )
          );
      });
    }
  };
}

export type LinearAdministrationRepository = ReturnType<
  typeof createLinearAdministrationRepository
>;
