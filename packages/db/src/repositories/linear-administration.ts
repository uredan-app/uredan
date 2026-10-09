import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  integrationConnections,
  integrationOAuthTransactions,
  integrationProviderSubjects,
  integrationSourceResources,
  linearConnectionScopes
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

export function createLinearAdministrationRepository(database: Database = getDb()) {
  return {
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
