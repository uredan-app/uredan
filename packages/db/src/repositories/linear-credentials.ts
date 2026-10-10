import { createHash, randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  calendarAccountDeletionFences,
  integrationConnectionDiscoveryClaims,
  integrationConnections,
  integrationProviderSubjects,
  linearCredentialRefreshClaims
} from "../schema";
import {
  createIntegrationConnectionRepository,
  IntegrationConnectionError,
  type IntegrationConnectionProjection,
  type IntegrationConnectionProviderConfig,
  type IntegrationSecretEnvelope
} from "./integration-connections";

export const LINEAR_CREDENTIAL_REFRESH_LEASE_MILLISECONDS = 60_000;
// Reserve five minutes of Linear's documented 30-minute replay grace for
// clock skew, provider latency and persistence. Expiry requires reconnect.
export const LINEAR_CREDENTIAL_REPLAY_MILLISECONDS = 25 * 60_000;
export const linearIntegrationConnectionProviderConfig: IntegrationConnectionProviderConfig =
  Object.freeze({
    provider: "linear",
    providerInstanceSchema: z.uuid().transform((value) => value.toLowerCase()),
    normalizeGrantedScopes(scopes: readonly string[]) {
      const values = z
        .array(z.enum(["read", "issues:create"]))
        .min(1)
        .max(2)
        .parse(scopes);
      if (!values.includes("read") || new Set(values).size !== values.length)
        throw new RangeError("Invalid Linear grant.");
      return ["read", ...(values.includes("issues:create") ? ["issues:create"] : [])];
    }
  });

export function createLinearConnectionRepository(database: Database = getDb()) {
  return createIntegrationConnectionRepository(database, linearIntegrationConnectionProviderConfig);
}

type RefreshClaim = Readonly<{
  connection: IntegrationConnectionProjection;
  claimToken: string;
  credentialDigest: string;
  replayExpiresAt: Date;
}>;
export type LinearCredentialRefreshClaimResult =
  | Readonly<{ kind: "usable"; connection: IntegrationConnectionProjection }>
  | Readonly<{ kind: "claimed"; claim: RefreshClaim }>
  | Readonly<{ kind: "coalesced"; retryAt: Date }>
  | Readonly<{ kind: "deferred"; retryAt: Date }>
  | Readonly<{ kind: "recovery_required" }>;

function digest(connection: IntegrationConnectionProjection): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "uredan-linear-credential-v1",
        connection.secretKeyVersion,
        connection.secretNonce,
        connection.secretAuthTag,
        connection.secretCiphertext
      ])
    )
    .digest("hex");
}

function rows(result: unknown): { value: Date }[] {
  if (Array.isArray(result)) return result as { value: Date }[];
  if (result && typeof result === "object" && "rows" in result && Array.isArray(result.rows))
    return result.rows;
  return [];
}

async function clock(database: Database): Promise<Date> {
  const value = rows(await database.execute(sql`select clock_timestamp() as value`))[0]?.value;
  if (!value) throw new IntegrationConnectionError("conflict");
  return z.coerce.date().parse(value);
}

async function lock(database: Database, ownerId: string, connectionId: string) {
  await database.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`);
  await database.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`);
  const [deleting] = await database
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
  const [connection] = await database
    .select({ id: integrationConnections.id })
    .from(integrationConnections)
    .innerJoin(
      integrationProviderSubjects,
      and(
        eq(integrationProviderSubjects.ownerId, integrationConnections.ownerId),
        eq(integrationProviderSubjects.id, integrationConnections.providerSubjectId)
      )
    )
    .where(
      and(
        eq(integrationConnections.ownerId, ownerId),
        eq(integrationConnections.id, connectionId),
        eq(integrationProviderSubjects.provider, "linear")
      )
    )
    .for("update")
    .limit(1);
  if (!connection) throw new IntegrationConnectionError("conflict");
  const current = await createLinearConnectionRepository(database).getConnection(
    ownerId,
    connectionId
  );
  if (!current) throw new IntegrationConnectionError("conflict");
  return current;
}

async function eraseUnusableCredential(
  database: Database,
  ownerId: string,
  connection: IntegrationConnectionProjection,
  statusReason: "permission_required" | "credential_replay_expired",
  now: Date
): Promise<void> {
  // Keep the reconnect identity and retained task/receipt history. These
  // non-secret markers satisfy the existing required envelope columns without
  // needing encryption keys. Linear keyrings only accept sha256-derived IDs,
  // so this marker can never be decrypted as a configured provider credential.
  const [updated] = await database
    .update(integrationConnections)
    .set({
      secretCiphertext: "uredan_linear_credential_erased_v1",
      secretNonce: "AAAAAAAAAAAAAAAA",
      secretAuthTag: "AAAAAAAAAAAAAAAAAAAAAA",
      secretKeyVersion: "linear-erased-v1",
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
      grantRevision: sql`${integrationConnections.grantRevision} + 1`,
      health: "reauthorization_required",
      state: "permission_required",
      statusReason,
      retryNotBefore: null,
      updatedAt: now
    })
    .where(
      and(
        eq(integrationConnections.ownerId, ownerId),
        eq(integrationConnections.id, connection.id),
        eq(integrationConnections.grantRevision, connection.grantRevision)
      )
    )
    .returning({ id: integrationConnections.id });
  if (!updated) throw new IntegrationConnectionError("conflict");
  await database
    .delete(linearCredentialRefreshClaims)
    .where(
      and(
        eq(linearCredentialRefreshClaims.ownerId, ownerId),
        eq(linearCredentialRefreshClaims.connectionId, connection.id)
      )
    );
  await database
    .delete(integrationConnectionDiscoveryClaims)
    .where(
      and(
        eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
        eq(integrationConnectionDiscoveryClaims.connectionId, connection.id)
      )
    );
}

export function createLinearCredentialRepository(database: Database = getDb()) {
  return {
    async claimRefresh(
      ownerIdValue: string,
      connectionIdValue: string
    ): Promise<LinearCredentialRefreshClaimResult> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        const connection = await lock(scoped, ownerId, connectionId);
        const now = await clock(scoped);
        if (connection.health === "revoked" || connection.health === "reauthorization_required")
          return { kind: "recovery_required" };
        if (connection.retryNotBefore && connection.retryNotBefore > now)
          return { kind: "deferred", retryAt: connection.retryNotBefore };
        if (
          connection.accessTokenExpiresAt &&
          connection.accessTokenExpiresAt.getTime() > now.getTime() + 60_000
        )
          return { kind: "usable", connection };
        const credentialDigest = digest(connection);
        const [prior] = await scoped
          .select()
          .from(linearCredentialRefreshClaims)
          .where(
            and(
              eq(linearCredentialRefreshClaims.ownerId, ownerId),
              eq(linearCredentialRefreshClaims.connectionId, connectionId)
            )
          )
          .for("update")
          .limit(1);
        const sameAttempt =
          prior?.credentialDigest === credentialDigest &&
          prior.grantRevision === connection.grantRevision;
        if (sameAttempt && prior.claimExpiresAt > now)
          return { kind: "coalesced", retryAt: prior.claimExpiresAt };
        if (
          sameAttempt &&
          prior.replayExpiresAt.getTime() <=
            now.getTime() + LINEAR_CREDENTIAL_REFRESH_LEASE_MILLISECONDS
        ) {
          await eraseUnusableCredential(
            scoped,
            ownerId,
            connection,
            "credential_replay_expired",
            now
          );
          return { kind: "recovery_required" };
        }
        const firstDispatchedAt = sameAttempt ? prior.firstDispatchedAt : now;
        const replayExpiresAt = new Date(
          firstDispatchedAt.getTime() + LINEAR_CREDENTIAL_REPLAY_MILLISECONDS
        );
        const claimToken = randomUUID();
        const value = {
          ownerId,
          connectionId,
          grantRevision: connection.grantRevision,
          credentialDigest,
          claimToken,
          claimExpiresAt: new Date(now.getTime() + LINEAR_CREDENTIAL_REFRESH_LEASE_MILLISECONDS),
          firstDispatchedAt,
          replayExpiresAt,
          updatedAt: now
        };
        await scoped
          .insert(linearCredentialRefreshClaims)
          .values(value)
          .onConflictDoUpdate({
            target: [
              linearCredentialRefreshClaims.ownerId,
              linearCredentialRefreshClaims.connectionId
            ],
            set: value
          });
        return {
          kind: "claimed",
          claim: { connection, claimToken, credentialDigest, replayExpiresAt }
        };
      });
    },

    async completeRefresh(
      ownerIdValue: string,
      connectionIdValue: string,
      input: {
        claimToken: string;
        credentialDigest: string;
        expectedGrantRevision: number;
        secret: IntegrationSecretEnvelope;
        accessTokenExpiresAt: Date;
      }
    ): Promise<IntegrationConnectionProjection | null> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const claimToken = z.uuid().parse(input.claimToken);
      const credentialDigest = z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(input.credentialDigest);
      const expectedGrantRevision = z.number().int().positive().parse(input.expectedGrantRevision);
      const secret = z
        .object({
          ciphertext: z.string().regex(/^[A-Za-z0-9_-]{16,32768}$/),
          nonce: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
          authTag: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
          keyVersion: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/)
        })
        .strict()
        .parse(input.secret);
      const accessTokenExpiresAt = z.date().parse(input.accessTokenExpiresAt);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        const connection = await lock(scoped, ownerId, connectionId);
        const now = await clock(scoped);
        const [claim] = await scoped
          .select()
          .from(linearCredentialRefreshClaims)
          .where(
            and(
              eq(linearCredentialRefreshClaims.ownerId, ownerId),
              eq(linearCredentialRefreshClaims.connectionId, connectionId)
            )
          )
          .for("update")
          .limit(1);
        if (
          !claim ||
          claim.claimToken !== claimToken ||
          claim.claimExpiresAt <= now ||
          claim.replayExpiresAt <= now ||
          claim.credentialDigest !== credentialDigest ||
          digest(connection) !== credentialDigest ||
          claim.grantRevision !== expectedGrantRevision ||
          connection.grantRevision !== expectedGrantRevision ||
          connection.health === "revoked" ||
          connection.health === "reauthorization_required"
        )
          return null;
        if (
          accessTokenExpiresAt <= now ||
          accessTokenExpiresAt.getTime() > now.getTime() + 86_400_000
        )
          throw new RangeError("Invalid refreshed Linear expiry.");
        const [updated] = await scoped
          .update(integrationConnections)
          .set({
            secretCiphertext: secret.ciphertext,
            secretNonce: secret.nonce,
            secretAuthTag: secret.authTag,
            secretKeyVersion: secret.keyVersion,
            accessTokenExpiresAt,
            ...(connection.statusReason === "credential_refresh_failed"
              ? {
                  health: "degraded" as const,
                  state: "syncing" as const,
                  statusReason: "resource_discovery_pending",
                  retryNotBefore: null
                }
              : {}),
            updatedAt: now
          })
          .where(
            and(
              eq(integrationConnections.ownerId, ownerId),
              eq(integrationConnections.id, connectionId),
              eq(integrationConnections.grantRevision, expectedGrantRevision),
              eq(integrationConnections.secretCiphertext, connection.secretCiphertext)
            )
          )
          .returning({ id: integrationConnections.id });
        if (!updated) return null;
        await scoped
          .delete(linearCredentialRefreshClaims)
          .where(
            and(
              eq(linearCredentialRefreshClaims.ownerId, ownerId),
              eq(linearCredentialRefreshClaims.connectionId, connectionId),
              eq(linearCredentialRefreshClaims.claimToken, claimToken)
            )
          );
        return createLinearConnectionRepository(scoped).getConnection(ownerId, connectionId);
      });
    },

    async failRefresh(
      ownerIdValue: string,
      connectionIdValue: string,
      input: {
        claimToken: string;
        credentialDigest: string;
        reason: "invalid_grant" | "scope_mismatch" | "transient" | "rate_limited";
        retryAt?: Date | null;
      }
    ): Promise<boolean> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const claimToken = z.uuid().parse(input.claimToken);
      const expectedDigest = z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(input.credentialDigest);
      const reason = z
        .enum(["invalid_grant", "scope_mismatch", "transient", "rate_limited"])
        .parse(input.reason);
      const hint = input.retryAt ? z.date().parse(input.retryAt) : null;
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        const connection = await lock(scoped, ownerId, connectionId);
        const now = await clock(scoped);
        const [claim] = await scoped
          .select()
          .from(linearCredentialRefreshClaims)
          .where(
            and(
              eq(linearCredentialRefreshClaims.ownerId, ownerId),
              eq(linearCredentialRefreshClaims.connectionId, connectionId)
            )
          )
          .for("update")
          .limit(1);
        if (
          !claim ||
          claim.claimToken !== claimToken ||
          claim.claimExpiresAt <= now ||
          claim.credentialDigest !== expectedDigest ||
          digest(connection) !== expectedDigest ||
          claim.grantRevision !== connection.grantRevision ||
          connection.health === "revoked" ||
          connection.health === "reauthorization_required"
        )
          return false;
        const needsPermission = reason === "invalid_grant" || reason === "scope_mismatch";
        if (needsPermission) {
          await eraseUnusableCredential(scoped, ownerId, connection, "permission_required", now);
          return true;
        }
        const retryNotBefore = new Date(
          now.getTime() +
            Math.max(
              60_000,
              Math.min((hint?.getTime() ?? now.getTime() + 60_000) - now.getTime(), 900_000)
            )
        );
        await scoped
          .update(integrationConnections)
          .set({
            health: "degraded",
            state: "stale",
            statusReason: "credential_refresh_failed",
            retryNotBefore,
            updatedAt: now
          })
          .where(
            and(
              eq(integrationConnections.ownerId, ownerId),
              eq(integrationConnections.id, connectionId),
              eq(integrationConnections.grantRevision, connection.grantRevision)
            )
          );
        await scoped
          .update(linearCredentialRefreshClaims)
          .set({ claimExpiresAt: now, updatedAt: now })
          .where(
            and(
              eq(linearCredentialRefreshClaims.ownerId, ownerId),
              eq(linearCredentialRefreshClaims.connectionId, connectionId),
              eq(linearCredentialRefreshClaims.claimToken, claimToken)
            )
          );
        return true;
      });
    },

    async releaseRefresh(
      ownerIdValue: string,
      connectionIdValue: string,
      claimTokenValue: string
    ): Promise<void> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const claimToken = z.uuid().parse(claimTokenValue);
      // Keep the original attempt and replay deadline after a timeout/crash.
      // A follower replays the same persisted token, never starts a fresh clock.
      await database
        .update(linearCredentialRefreshClaims)
        .set({ claimExpiresAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })
        .where(
          and(
            eq(linearCredentialRefreshClaims.ownerId, ownerId),
            eq(linearCredentialRefreshClaims.connectionId, connectionId),
            eq(linearCredentialRefreshClaims.claimToken, claimToken),
            sql`${linearCredentialRefreshClaims.replayExpiresAt} > clock_timestamp()`
          )
        );
    }
  };
}

export type LinearCredentialRepository = ReturnType<typeof createLinearCredentialRepository>;
