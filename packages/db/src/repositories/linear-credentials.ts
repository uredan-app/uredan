import { createHash, randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  calendarAccountDeletionFences,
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
        )
          return { kind: "recovery_required" };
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
        await scoped
          .update(integrationConnections)
          .set({
            secretCiphertext: secret.ciphertext,
            secretNonce: secret.nonce,
            secretAuthTag: secret.authTag,
            secretKeyVersion: secret.keyVersion,
            accessTokenExpiresAt,
            updatedAt: now
          })
          .where(
            and(
              eq(integrationConnections.ownerId, ownerId),
              eq(integrationConnections.id, connectionId),
              eq(integrationConnections.grantRevision, expectedGrantRevision),
              eq(integrationConnections.secretCiphertext, connection.secretCiphertext)
            )
          );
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
