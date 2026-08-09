import { and, asc, eq, gt, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";

import type { Database } from "../client";
import { getDb } from "../client";
import {
  calendarConnections,
  calendarOAuthTransactions,
  calendarProviderSubjectQuarantines
} from "../schema";

const keyVersionSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/);
const base64UrlSchema = z.string().regex(/^[A-Za-z0-9_-]+$/);
const secretEnvelopeSchema = z
  .object({
    ciphertext: base64UrlSchema.min(16).max(32_768),
    nonce: base64UrlSchema.min(16).max(128),
    authTag: base64UrlSchema.min(16).max(128),
    keyVersion: keyVersionSchema
  })
  .strict();

export type CalendarKeyRotationSecretEnvelope = z.infer<typeof secretEnvelopeSchema>;

export type CalendarCredentialRotationCandidate = {
  envelope: CalendarKeyRotationSecretEnvelope;
  id: string;
  kind: "connection" | "oauth_transaction";
  ownerId: string;
};

export type CalendarKeyVersionCount = {
  count: number;
  keyVersion: string;
};

export type CalendarKeyRotationInventory = {
  credentialConnections: CalendarKeyVersionCount[];
  credentialOAuthTransactions: CalendarKeyVersionCount[];
  identityConnections: CalendarKeyVersionCount[];
  identityOAuthExpectedSubjects: CalendarKeyVersionCount[];
  identityOAuthSessions: CalendarKeyVersionCount[];
  identityQuarantines: CalendarKeyVersionCount[];
};

function envelope(row: {
  ciphertext: string;
  nonce: string;
  authTag: string;
  keyVersion: string;
}): CalendarKeyRotationSecretEnvelope {
  return secretEnvelopeSchema.parse({
    ciphertext: row.ciphertext,
    nonce: row.nonce,
    authTag: row.authTag,
    keyVersion: row.keyVersion
  });
}

export function createCalendarKeyRotationRepository(database: Database = getDb()) {
  return {
    async listCredentialRotationCandidates(input: {
      historicalKeyVersions: readonly string[];
      limit: number;
      now: Date;
    }): Promise<CalendarCredentialRotationCandidate[]> {
      const historicalKeyVersions = [
        ...z
          .array(keyVersionSchema)
          .min(1)
          .max(7)
          .refine((versions) => new Set(versions).size === versions.length)
          .parse(input.historicalKeyVersions)
      ].sort();
      const limit = z.number().int().min(1).max(100).parse(input.limit);
      const now = z.date().parse(input.now);
      const candidates: CalendarCredentialRotationCandidate[] = [];
      // Query one exact historical key at a time so each LIMIT can stop on the
      // matching btree instead of sorting every historical row across an IN
      // list. Seven configured historical keys bounds this to fourteen indexed
      // candidate queries in the empty/backlog-free case.
      for (const keyVersion of historicalKeyVersions) {
        const connections = await database
          .select({
            ownerId: calendarConnections.ownerId,
            id: calendarConnections.id,
            ciphertext: calendarConnections.secretCiphertext,
            nonce: calendarConnections.secretNonce,
            authTag: calendarConnections.secretAuthTag,
            keyVersion: calendarConnections.secretKeyVersion
          })
          .from(calendarConnections)
          .where(eq(calendarConnections.secretKeyVersion, keyVersion))
          .orderBy(asc(calendarConnections.ownerId), asc(calendarConnections.id))
          .limit(limit - candidates.length);
        candidates.push(
          ...connections.map((connection) => ({
            kind: "connection" as const,
            ownerId: connection.ownerId,
            id: connection.id,
            envelope: envelope(connection)
          }))
        );
        if (candidates.length >= limit) return candidates;
      }

      for (const keyVersion of historicalKeyVersions) {
        const transactions = await database
          .select({
            ownerId: calendarOAuthTransactions.ownerId,
            id: calendarOAuthTransactions.id,
            ciphertext: calendarOAuthTransactions.payloadCiphertext,
            nonce: calendarOAuthTransactions.payloadNonce,
            authTag: calendarOAuthTransactions.payloadAuthTag,
            keyVersion: calendarOAuthTransactions.payloadKeyVersion
          })
          .from(calendarOAuthTransactions)
          .where(
            and(
              gt(calendarOAuthTransactions.expiresAt, now),
              eq(calendarOAuthTransactions.payloadKeyVersion, keyVersion)
            )
          )
          .orderBy(
            asc(calendarOAuthTransactions.expiresAt),
            asc(calendarOAuthTransactions.ownerId),
            asc(calendarOAuthTransactions.id)
          )
          .limit(limit - candidates.length);
        candidates.push(
          ...transactions.map((transaction) => ({
            kind: "oauth_transaction" as const,
            ownerId: transaction.ownerId,
            id: transaction.id,
            envelope: envelope(transaction)
          }))
        );
        if (candidates.length >= limit) return candidates;
      }
      return candidates;
    },

    async replaceCredentialRotationCandidate(input: {
      candidate: CalendarCredentialRotationCandidate;
      replacement: CalendarKeyRotationSecretEnvelope;
      now: Date;
    }): Promise<boolean> {
      const ownerId = z.uuid().parse(input.candidate.ownerId);
      const id = z.uuid().parse(input.candidate.id);
      const current = secretEnvelopeSchema.parse(input.candidate.envelope);
      const replacement = secretEnvelopeSchema.parse(input.replacement);
      const now = z.date().parse(input.now);
      if (input.candidate.kind === "connection") {
        const updated = await database
          .update(calendarConnections)
          .set({
            secretCiphertext: replacement.ciphertext,
            secretNonce: replacement.nonce,
            secretAuthTag: replacement.authTag,
            secretKeyVersion: replacement.keyVersion,
            updatedAt: now
          })
          .where(
            and(
              eq(calendarConnections.ownerId, ownerId),
              eq(calendarConnections.id, id),
              eq(calendarConnections.secretCiphertext, current.ciphertext),
              eq(calendarConnections.secretNonce, current.nonce),
              eq(calendarConnections.secretAuthTag, current.authTag),
              eq(calendarConnections.secretKeyVersion, current.keyVersion)
            )
          )
          .returning({ id: calendarConnections.id });
        return updated.length > 0;
      }

      const updated = await database
        .update(calendarOAuthTransactions)
        .set({
          payloadCiphertext: replacement.ciphertext,
          payloadNonce: replacement.nonce,
          payloadAuthTag: replacement.authTag,
          payloadKeyVersion: replacement.keyVersion,
          updatedAt: now
        })
        .where(
          and(
            eq(calendarOAuthTransactions.ownerId, ownerId),
            eq(calendarOAuthTransactions.id, id),
            eq(calendarOAuthTransactions.payloadCiphertext, current.ciphertext),
            eq(calendarOAuthTransactions.payloadNonce, current.nonce),
            eq(calendarOAuthTransactions.payloadAuthTag, current.authTag),
            eq(calendarOAuthTransactions.payloadKeyVersion, current.keyVersion),
            gt(calendarOAuthTransactions.expiresAt, now)
          )
        )
        .returning({ id: calendarOAuthTransactions.id });
      return updated.length > 0;
    },

    async keyRotationInventory(nowValue = new Date()): Promise<CalendarKeyRotationInventory> {
      const now = z.date().parse(nowValue);
      return database.transaction(
        async (transaction) => {
          // One transaction owns one pg client. Keep the coherent inventory
          // sequential instead of relying on pg's deprecated concurrent-query
          // queueing behavior for a single client.
          const credentialConnections = await transaction
            .select({
              keyVersion: calendarConnections.secretKeyVersion,
              count: sql<number>`count(*)::integer`
            })
            .from(calendarConnections)
            .groupBy(calendarConnections.secretKeyVersion)
            .orderBy(asc(calendarConnections.secretKeyVersion));
          const credentialOAuthTransactions = await transaction
            .select({
              keyVersion: calendarOAuthTransactions.payloadKeyVersion,
              count: sql<number>`count(*)::integer`
            })
            .from(calendarOAuthTransactions)
            .where(gt(calendarOAuthTransactions.expiresAt, now))
            .groupBy(calendarOAuthTransactions.payloadKeyVersion)
            .orderBy(asc(calendarOAuthTransactions.payloadKeyVersion));
          const identityConnections = await transaction
            .select({
              keyVersion: calendarConnections.providerSubjectKeyVersion,
              count: sql<number>`count(*)::integer`
            })
            .from(calendarConnections)
            .groupBy(calendarConnections.providerSubjectKeyVersion)
            .orderBy(asc(calendarConnections.providerSubjectKeyVersion));
          const identityOAuthExpectedSubjects = await transaction
            .select({
              keyVersion: calendarOAuthTransactions.expectedSubjectKeyVersion,
              count: sql<number>`count(*)::integer`
            })
            .from(calendarOAuthTransactions)
            .where(
              and(
                gt(calendarOAuthTransactions.expiresAt, now),
                isNotNull(calendarOAuthTransactions.expectedSubjectKeyVersion)
              )
            )
            .groupBy(calendarOAuthTransactions.expectedSubjectKeyVersion)
            .orderBy(asc(calendarOAuthTransactions.expectedSubjectKeyVersion));
          const identityOAuthSessions = await transaction
            .select({
              keyVersion: calendarOAuthTransactions.sessionIdKeyVersion,
              count: sql<number>`count(*)::integer`
            })
            .from(calendarOAuthTransactions)
            .where(gt(calendarOAuthTransactions.expiresAt, now))
            .groupBy(calendarOAuthTransactions.sessionIdKeyVersion)
            .orderBy(asc(calendarOAuthTransactions.sessionIdKeyVersion));
          const identityQuarantines = await transaction
            .select({
              keyVersion: calendarProviderSubjectQuarantines.providerSubjectKeyVersion,
              count: sql<number>`count(*)::integer`
            })
            .from(calendarProviderSubjectQuarantines)
            .where(gt(calendarProviderSubjectQuarantines.expiresAt, now))
            .groupBy(calendarProviderSubjectQuarantines.providerSubjectKeyVersion)
            .orderBy(calendarProviderSubjectQuarantines.providerSubjectKeyVersion);
          return {
            credentialConnections,
            credentialOAuthTransactions,
            identityConnections,
            identityOAuthExpectedSubjects: identityOAuthExpectedSubjects.flatMap((entry) =>
              entry.keyVersion ? [{ count: entry.count, keyVersion: entry.keyVersion }] : []
            ),
            identityOAuthSessions,
            identityQuarantines
          };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" }
      );
    }
  };
}

export type CalendarKeyRotationRepository = ReturnType<typeof createCalendarKeyRotationRepository>;
