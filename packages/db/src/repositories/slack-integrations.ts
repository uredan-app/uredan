import { and, asc, count, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  slackInstallations,
  slackOAuthTransactions,
  slackUserBindings,
  type SlackInstallationRow,
  type SlackOAuthTransactionRow,
  type SlackUserBindingRow
} from "../schema";

export const SLACK_ACCEPTED_BOT_SCOPES = [
  "commands",
  "app_mentions:read",
  "chat:write",
  "lists:write"
] as const;
export const SLACK_OAUTH_TRANSACTION_TTL_MILLISECONDS = 15 * 60_000;
export const SLACK_OAUTH_TRANSACTIONS_PER_OWNER = 20;

const keyVersionSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/);
const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const identityCandidatesSchema = z
  .array(z.object({ hash: hashSchema, keyVersion: keyVersionSchema }).strict())
  .min(1)
  .max(8)
  .refine((candidates) => new Set(candidates.map(({ hash }) => hash)).size === candidates.length);

export type SlackIdentityCandidates = z.input<typeof identityCandidatesSchema>;

export type SlackSecretColumns = Readonly<{
  ciphertext: string;
  nonce: string;
  authTag: string;
  keyVersion: string;
}>;

export type SlackHealth = SlackInstallationRow["health"];
export type SlackInstallationState = SlackInstallationRow["state"];

export type SlackBindingWithInstallation = Readonly<{
  binding: SlackUserBindingRow;
  installation: SlackInstallationRow;
}>;

export function normalizeSlackGrantedScopes(scopes: readonly string[]): string[] {
  const parsed = z.array(z.enum(SLACK_ACCEPTED_BOT_SCOPES)).min(1).max(4).parse(scopes);
  if (new Set(parsed).size !== parsed.length || !parsed.includes("commands")) {
    throw new RangeError("The Slack bot grant is not valid.");
  }
  return SLACK_ACCEPTED_BOT_SCOPES.filter((scope) => parsed.includes(scope));
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && typeof error.code === "string") return error.code;
  if ("cause" in error) return errorCode(error.cause);
  return undefined;
}

export class SlackIntegrationRepositoryError extends Error {
  constructor(readonly code: "conflict" | "not_found" | "limit_exceeded") {
    super("The Slack integration record could not be changed.");
    this.name = "SlackIntegrationRepositoryError";
  }
}

/**
 * Persistence for shared Slack installations, owner-scoped user bindings, and
 * session-bound OAuth transactions. Every browser-facing read or mutation
 * takes an explicit owner predicate; installation lookups by keyed hash exist
 * only for signed provider deliveries and the callback that just proved them.
 */
export function createSlackIntegrationRepository(database: Database = getDb()) {
  return {
    async findInstallation(
      candidates: SlackIdentityCandidates
    ): Promise<SlackInstallationRow | null> {
      const hashes = identityCandidatesSchema.parse(candidates).map(({ hash }) => hash);
      const [row] = await database
        .select()
        .from(slackInstallations)
        .where(inArray(slackInstallations.installationHash, hashes))
        .limit(1);
      return row ?? null;
    },

    /**
     * Inserts or merges one installation by keyed identity. A reinstall clears
     * revocation, replaces the encrypted bot credential, and rehashes the
     * identity under the active key.
     */
    async upsertInstallation(input: {
      candidates: SlackIdentityCandidates;
      isEnterpriseInstall: boolean;
      workspaceLabel: string;
      grantedScopes: readonly string[];
      secret: SlackSecretColumns;
      accessTokenExpiresAt: Date | null;
      now: Date;
    }): Promise<SlackInstallationRow> {
      const candidates = identityCandidatesSchema.parse(input.candidates);
      const active = candidates[0]!;
      const grantedScopes = normalizeSlackGrantedScopes(input.grantedScopes);
      return database.transaction(async (transaction) => {
        const [existing] = await transaction
          .select()
          .from(slackInstallations)
          .where(
            inArray(
              slackInstallations.installationHash,
              candidates.map(({ hash }) => hash)
            )
          )
          .for("update")
          .limit(1);
        const values = {
          installationHash: active.hash,
          installationKeyVersion: active.keyVersion,
          isEnterpriseInstall: input.isEnterpriseInstall,
          workspaceLabel: input.workspaceLabel,
          grantedScopes,
          secretCiphertext: input.secret.ciphertext,
          secretNonce: input.secret.nonce,
          secretAuthTag: input.secret.authTag,
          secretKeyVersion: input.secret.keyVersion,
          accessTokenExpiresAt: input.accessTokenExpiresAt,
          health: "healthy" as const,
          state: null,
          statusReason: null,
          lastConfirmedAt: input.now,
          revokedAt: null,
          updatedAt: input.now
        };
        if (existing) {
          const [row] = await transaction
            .update(slackInstallations)
            .set({ ...values, grantRevision: sql`${slackInstallations.grantRevision} + 1` })
            .where(eq(slackInstallations.id, existing.id))
            .returning();
          return row!;
        }
        const [row] = await transaction
          .insert(slackInstallations)
          .values({ ...values, installedAt: input.now, createdAt: input.now })
          .returning();
        return row!;
      });
    },

    /** Replaces a rotated credential only if the grant revision is unchanged. */
    async replaceInstallationCredential(input: {
      installationId: string;
      expectedGrantRevision: number;
      grantedScopes: readonly string[];
      secret: SlackSecretColumns;
      accessTokenExpiresAt: Date | null;
      now: Date;
    }): Promise<boolean> {
      const rows = await database
        .update(slackInstallations)
        .set({
          grantedScopes: normalizeSlackGrantedScopes(input.grantedScopes),
          secretCiphertext: input.secret.ciphertext,
          secretNonce: input.secret.nonce,
          secretAuthTag: input.secret.authTag,
          secretKeyVersion: input.secret.keyVersion,
          accessTokenExpiresAt: input.accessTokenExpiresAt,
          lastConfirmedAt: input.now,
          updatedAt: input.now
        })
        .where(
          and(
            eq(slackInstallations.id, input.installationId),
            eq(slackInstallations.grantRevision, input.expectedGrantRevision),
            isNull(slackInstallations.revokedAt)
          )
        )
        .returning({ id: slackInstallations.id });
      return rows.length === 1;
    },

    async markInstallationHealth(input: {
      installationId: string;
      health: Exclude<SlackHealth, "revoked">;
      state: SlackInstallationState;
      statusReason: string | null;
      now: Date;
    }): Promise<void> {
      await database
        .update(slackInstallations)
        .set({
          health: input.health,
          state: input.state,
          statusReason: input.statusReason,
          updatedAt: input.now
        })
        .where(
          and(eq(slackInstallations.id, input.installationId), isNull(slackInstallations.revokedAt))
        );
    },

    /**
     * Uninstall, token revocation, or last-owner disconnect. Idempotent: the
     * credential is purged and every dependent active binding is revoked, but
     * no task, source link, or Slack object is touched.
     */
    async revokeInstallation(input: {
      installationId: string;
      statusReason: string;
      now: Date;
    }): Promise<{ alreadyRevoked: boolean; revokedBindings: number }> {
      return database.transaction(async (transaction) => {
        const [installation] = await transaction
          .select({ revokedAt: slackInstallations.revokedAt })
          .from(slackInstallations)
          .where(eq(slackInstallations.id, input.installationId))
          .for("update");
        if (!installation) throw new SlackIntegrationRepositoryError("not_found");
        if (!installation.revokedAt) {
          await transaction
            .update(slackInstallations)
            .set({
              secretCiphertext: null,
              secretNonce: null,
              secretAuthTag: null,
              secretKeyVersion: null,
              accessTokenExpiresAt: null,
              health: "revoked",
              state: "disconnected",
              statusReason: input.statusReason,
              revokedAt: input.now,
              updatedAt: input.now
            })
            .where(eq(slackInstallations.id, input.installationId));
        }
        const revoked = await transaction
          .update(slackUserBindings)
          .set({
            health: "revoked",
            statusReason: input.statusReason,
            revokedAt: input.now,
            updatedAt: input.now
          })
          .where(
            and(
              eq(slackUserBindings.installationId, input.installationId),
              isNull(slackUserBindings.revokedAt)
            )
          )
          .returning({ id: slackUserBindings.id });
        return {
          alreadyRevoked: installation.revokedAt !== null,
          revokedBindings: revoked.length
        };
      });
    },

    async listOwnerBindings(ownerId: string): Promise<SlackBindingWithInstallation[]> {
      const rows = await database
        .select({ binding: slackUserBindings, installation: slackInstallations })
        .from(slackUserBindings)
        .innerJoin(slackInstallations, eq(slackInstallations.id, slackUserBindings.installationId))
        .where(eq(slackUserBindings.ownerId, ownerId))
        .orderBy(asc(slackUserBindings.linkedAt), asc(slackUserBindings.id))
        .limit(25);
      return rows;
    },

    async findOwnerBinding(
      ownerId: string,
      bindingId: string
    ): Promise<SlackBindingWithInstallation | null> {
      const [row] = await database
        .select({ binding: slackUserBindings, installation: slackInstallations })
        .from(slackUserBindings)
        .innerJoin(slackInstallations, eq(slackInstallations.id, slackUserBindings.installationId))
        .where(and(eq(slackUserBindings.ownerId, ownerId), eq(slackUserBindings.id, bindingId)))
        .limit(1);
      return row ?? null;
    },

    /** The active binding for one Slack user, whichever owner holds it. */
    async findActiveBinding(
      installationId: string,
      slackUser: SlackIdentityCandidates
    ): Promise<SlackUserBindingRow | null> {
      const hashes = identityCandidatesSchema.parse(slackUser).map(({ hash }) => hash);
      const [row] = await database
        .select()
        .from(slackUserBindings)
        .where(
          and(
            eq(slackUserBindings.installationId, installationId),
            inArray(slackUserBindings.slackUserHash, hashes),
            isNull(slackUserBindings.revokedAt)
          )
        )
        .limit(1);
      return row ?? null;
    },

    async createBinding(input: {
      ownerId: string;
      installationId: string;
      slackUser: SlackIdentityCandidates;
      now: Date;
    }): Promise<SlackUserBindingRow> {
      const active = identityCandidatesSchema.parse(input.slackUser)[0]!;
      const owned = await database
        .select({ value: count() })
        .from(slackUserBindings)
        .where(eq(slackUserBindings.ownerId, input.ownerId));
      if ((owned[0]?.value ?? 0) >= 25) throw new SlackIntegrationRepositoryError("limit_exceeded");
      try {
        const [row] = await database
          .insert(slackUserBindings)
          .values({
            ownerId: input.ownerId,
            installationId: input.installationId,
            slackUserHash: active.hash,
            slackUserKeyVersion: active.keyVersion,
            health: "healthy",
            lastAction: "linked",
            lastActionAt: input.now,
            linkedAt: input.now,
            createdAt: input.now,
            updatedAt: input.now
          })
          .returning();
        return row!;
      } catch (error) {
        // The partial unique index proves a concurrent binding won the race.
        if (errorCode(error) === "23505") {
          throw new SlackIntegrationRepositoryError("conflict");
        }
        throw error;
      }
    },

    async touchBinding(input: { ownerId: string; bindingId: string; now: Date }): Promise<void> {
      await database
        .update(slackUserBindings)
        .set({
          health: "healthy",
          statusReason: null,
          lastAction: "reconnected",
          lastActionAt: input.now,
          updatedAt: input.now
        })
        .where(
          and(
            eq(slackUserBindings.ownerId, input.ownerId),
            eq(slackUserBindings.id, input.bindingId),
            isNull(slackUserBindings.revokedAt)
          )
        );
    },

    /**
     * Removes one owner's binding and reports how many active bindings still
     * depend on its installation, so the caller never removes a shared
     * installation for other members.
     */
    async deleteOwnerBinding(
      ownerId: string,
      bindingId: string
    ): Promise<{ installationId: string; remainingActiveBindings: number } | null> {
      return database.transaction(async (transaction) => {
        const [deleted] = await transaction
          .delete(slackUserBindings)
          .where(and(eq(slackUserBindings.ownerId, ownerId), eq(slackUserBindings.id, bindingId)))
          .returning({ installationId: slackUserBindings.installationId });
        if (!deleted) return null;
        await transaction
          .select({ id: slackInstallations.id })
          .from(slackInstallations)
          .where(eq(slackInstallations.id, deleted.installationId))
          .for("update");
        const [remaining] = await transaction
          .select({ value: count() })
          .from(slackUserBindings)
          .where(
            and(
              eq(slackUserBindings.installationId, deleted.installationId),
              isNull(slackUserBindings.revokedAt)
            )
          );
        return {
          installationId: deleted.installationId,
          remainingActiveBindings: remaining?.value ?? 0
        };
      });
    },

    async createOAuthTransaction(input: {
      ownerId: string;
      purpose: SlackOAuthTransactionRow["purpose"];
      stateHash: string;
      sessionIdHash: string;
      sessionIdKeyVersion: string;
      expectedBindingId: string | null;
      payload: SlackSecretColumns;
      now: Date;
    }): Promise<void> {
      await database.transaction(async (transaction) => {
        await transaction
          .delete(slackOAuthTransactions)
          .where(
            and(
              eq(slackOAuthTransactions.ownerId, input.ownerId),
              lt(slackOAuthTransactions.expiresAt, input.now)
            )
          );
        const [retained] = await transaction
          .select({ value: count() })
          .from(slackOAuthTransactions)
          .where(eq(slackOAuthTransactions.ownerId, input.ownerId));
        if ((retained?.value ?? 0) >= SLACK_OAUTH_TRANSACTIONS_PER_OWNER) {
          throw new SlackIntegrationRepositoryError("limit_exceeded");
        }
        await transaction.insert(slackOAuthTransactions).values({
          ownerId: input.ownerId,
          purpose: input.purpose,
          stateHash: hashSchema.parse(input.stateHash),
          sessionIdHash: hashSchema.parse(input.sessionIdHash),
          sessionIdKeyVersion: keyVersionSchema.parse(input.sessionIdKeyVersion),
          expectedBindingId: input.expectedBindingId,
          payloadCiphertext: input.payload.ciphertext,
          payloadNonce: input.payload.nonce,
          payloadAuthTag: input.payload.authTag,
          payloadKeyVersion: input.payload.keyVersion,
          expiresAt: new Date(input.now.getTime() + SLACK_OAUTH_TRANSACTION_TTL_MILLISECONDS),
          createdAt: input.now
        });
      });
    },

    /**
     * Consumes one unexpired transaction exactly once for its owner. A
     * duplicate or replayed callback receives null.
     */
    async consumeOAuthTransaction(input: {
      ownerId: string;
      stateHash: string;
      now: Date;
    }): Promise<SlackOAuthTransactionRow | null> {
      const [row] = await database
        .update(slackOAuthTransactions)
        .set({ consumedAt: input.now })
        .where(
          and(
            eq(slackOAuthTransactions.ownerId, input.ownerId),
            eq(slackOAuthTransactions.stateHash, hashSchema.parse(input.stateHash)),
            isNull(slackOAuthTransactions.consumedAt),
            sql`${slackOAuthTransactions.expiresAt} > ${input.now}`
          )
        )
        .returning();
      return row ?? null;
    },

    async purgeExpiredOAuthTransactions(now: Date, limit = 200): Promise<number> {
      const expired = await database
        .select({ id: slackOAuthTransactions.id })
        .from(slackOAuthTransactions)
        .where(lt(slackOAuthTransactions.expiresAt, now))
        .orderBy(asc(slackOAuthTransactions.expiresAt))
        .limit(limit);
      if (expired.length === 0) return 0;
      const deleted = await database
        .delete(slackOAuthTransactions)
        .where(
          inArray(
            slackOAuthTransactions.id,
            expired.map(({ id }) => id)
          )
        )
        .returning({ id: slackOAuthTransactions.id });
      return deleted.length;
    }
  };
}

export type SlackIntegrationRepository = ReturnType<typeof createSlackIntegrationRepository>;
