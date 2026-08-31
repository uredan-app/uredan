import { randomUUID } from "node:crypto";

import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNull,
  lt,
  or,
  sql,
  type SQL
} from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  calendarAccountDeletionFences,
  integrationConnectionDiscoveryClaims,
  integrationConnections,
  integrationOAuthTransactions,
  integrationProviderSubjects,
  type IntegrationConnection,
  type IntegrationOAuthTransaction
} from "../schema";

export const INTEGRATION_CONNECTION_LIMIT_PER_PROVIDER = 25;
export const INTEGRATION_OAUTH_TRANSACTION_LIMIT_PER_OWNER = 20;
export const INTEGRATION_OAUTH_TRANSACTION_TTL_MILLISECONDS = 15 * 60_000;
export const INTEGRATION_DISCOVERY_CLAIM_LEASE_MILLISECONDS = 5 * 60_000;

const AZURE_DEVOPS_PROVIDER = "azure_devops" as const;
const AZURE_DEVOPS_GRANTED_SCOPES = ["vso.profile", "vso.work", "vso.code"] as const;
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const keyVersionSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/);
const azureDevOpsProviderInstanceSchema = z
  .string()
  .regex(
    /^https:\/\/login\.microsoftonline\.com\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/v2\.0$/
  );
const integrationProviderSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const secretEnvelopeSchema = z
  .object({
    authTag: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
    ciphertext: z.string().regex(/^[A-Za-z0-9_-]{16,32768}$/),
    keyVersion: keyVersionSchema,
    nonce: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/)
  })
  .strict();
const oauthPayloadEnvelopeSchema = secretEnvelopeSchema.extend({
  ciphertext: z.string().regex(/^[A-Za-z0-9_-]{16,8192}$/)
});
const providerIdentityHashSchema = z
  .object({ hash: digestSchema, keyVersion: keyVersionSchema })
  .strict();
const connectionHealthSchema = z.enum([
  "healthy",
  "degraded",
  "reauthorization_required",
  "revoked"
]);
const connectionStateSchema = z.enum([
  "connecting",
  "syncing",
  "stale",
  "paused",
  "needs_attention",
  "permission_required",
  "disconnected"
]);
const statusReasonSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/);
export type IntegrationSecretEnvelope = Readonly<z.infer<typeof secretEnvelopeSchema>>;
export type IntegrationProviderIdentityHash = Readonly<z.infer<typeof providerIdentityHashSchema>>;

export type IntegrationConnectionProjection = IntegrationConnection &
  Readonly<{
    provider: string;
    providerInstance: string;
    providerSubjectHash: string;
    providerSubjectKeyVersion: string;
    discoveryClaimToken: string | null;
    discoveryClaimExpiresAt: Date | null;
  }>;

export type IntegrationConnectionIdentityClaim = Readonly<{
  connectionId: string | null;
  ownership: "same_owner" | "other_owner";
}>;

export type IntegrationConnectionDiscoveryClaim = Readonly<{
  connection: IntegrationConnectionProjection;
  claimToken: string;
  claimExpiresAt: Date;
}>;

export type IntegrationConnectionDiscoveryClaimResult =
  | Readonly<{ kind: "claimed"; claim: IntegrationConnectionDiscoveryClaim }>
  | Readonly<{ kind: "coalesced"; retryAt: Date }>
  | Readonly<{ kind: "deferred"; retryAt: Date }>;

export type ConfirmIntegrationConnectionInput = Readonly<{
  id: string;
  provider: string;
  providerInstance: string;
  providerSubjectHash: string;
  providerSubjectKeyVersion: string;
  providerSubjectCandidates: readonly IntegrationProviderIdentityHash[];
  providerAccountHash: string;
  providerAccountKeyVersion: string;
  providerAccountCandidates: readonly IntegrationProviderIdentityHash[];
  accountLabel: string;
  grantedScopes: readonly string[];
  secret: IntegrationSecretEnvelope;
  accessTokenExpiresAt: Date;
  refreshTokenExpiresAt: Date | null;
  initialStatus?: Readonly<{
    health: IntegrationConnectionProjection["health"];
    state: IntegrationConnectionProjection["state"];
    statusReason: string | null;
  }>;
  reconnectConnectionId?: string;
  expectedGrantRevision?: number;
  discoveryClaimToken?: string;
  now?: Date;
}>;

export type RefreshIntegrationConnectionCredentialsInput = Readonly<{
  expectedGrantRevision: number;
  expectedGrantedScopes: readonly string[];
  secret: IntegrationSecretEnvelope;
  accessTokenExpiresAt: Date;
  refreshTokenExpiresAt: Date | null;
  confirmedAt?: Date;
  now?: Date;
}>;

export type CreateIntegrationOAuthTransactionInput = Readonly<{
  id: string;
  provider: string;
  stateHash: string;
  sessionIdHash: string;
  sessionIdKeyVersion: string;
  mode: "connect" | "reconnect";
  authorizationIntent: "connect" | "repair_permissions";
  expectedConnectionId?: string;
  payload: IntegrationSecretEnvelope;
  expiresAt: Date;
  now?: Date;
}>;

export type IntegrationOAuthFailureOutcome =
  "cancelled" | "permission_required" | "unsupported_account" | "error";

export type IntegrationConnectionErrorCode =
  | "conflict"
  | "connection_limit"
  | "identity_ownership_conflict"
  | "oauth_transaction_limit"
  | "provider_account_mismatch"
  | "wrong_account";

export class IntegrationConnectionError extends Error {
  constructor(readonly code: IntegrationConnectionErrorCode) {
    super("Integration connection operation failed.");
    this.name = "IntegrationConnectionError";
  }
}

type ParsedConfirmation = Omit<ConfirmIntegrationConnectionInput, "now"> & { now: Date };

export type IntegrationConnectionProviderConfig = Readonly<{
  provider: string;
  providerInstanceSchema: z.ZodType<string>;
  normalizeGrantedScopes: (scopes: readonly string[]) => readonly string[];
}>;

export const azureDevOpsIntegrationConnectionProviderConfig: IntegrationConnectionProviderConfig =
  Object.freeze({
    provider: AZURE_DEVOPS_PROVIDER,
    providerInstanceSchema: azureDevOpsProviderInstanceSchema,
    normalizeGrantedScopes
  });

function normalizeIdentityHashes(
  values: readonly IntegrationProviderIdentityHash[],
  label: "account" | "subject"
): IntegrationProviderIdentityHash[] {
  const parsed = z.array(providerIdentityHashSchema).min(1).max(8).parse(values);
  if (
    new Set(parsed.map(({ hash }) => hash)).size !== parsed.length ||
    new Set(parsed.map(({ keyVersion }) => keyVersion)).size !== parsed.length
  ) {
    throw new RangeError(`Integration provider ${label} identity candidates must be unique.`);
  }
  return parsed;
}

function containsIdentity(
  candidates: readonly IntegrationProviderIdentityHash[],
  hash: string,
  keyVersion: string
): boolean {
  return candidates.some(
    (candidate) => candidate.hash === hash && candidate.keyVersion === keyVersion
  );
}

function identityCandidateCondition(
  candidates: readonly IntegrationProviderIdentityHash[],
  hashColumn: typeof integrationProviderSubjects.providerSubjectHash,
  keyVersionColumn: typeof integrationProviderSubjects.providerSubjectKeyVersion
): SQL {
  return or(
    ...candidates.map((candidate) =>
      and(eq(hashColumn, candidate.hash), eq(keyVersionColumn, candidate.keyVersion))
    )
  )!;
}

function normalizeGrantedScopes(scopes: readonly string[]): string[] {
  const parsed = z.array(z.enum(AZURE_DEVOPS_GRANTED_SCOPES)).length(3).parse(scopes);
  if (
    new Set(parsed).size !== AZURE_DEVOPS_GRANTED_SCOPES.length ||
    !AZURE_DEVOPS_GRANTED_SCOPES.every((scope) => parsed.includes(scope))
  ) {
    throw new RangeError("The Azure DevOps permission bundle is invalid.");
  }
  return [...AZURE_DEVOPS_GRANTED_SCOPES];
}

function queryResultRows<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (
    typeof result === "object" &&
    result !== null &&
    "rows" in result &&
    Array.isArray((result as { rows: unknown }).rows)
  ) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

async function readDatabaseClock(database: Database): Promise<Date> {
  const [clock] = queryResultRows<{ value: Date }>(
    await database.execute(sql`select clock_timestamp() as value`)
  );
  if (!clock) throw new IntegrationConnectionError("conflict");
  return z.coerce.date().parse(clock.value);
}

function parseConfirmation(
  input: ConfirmIntegrationConnectionInput,
  config: IntegrationConnectionProviderConfig
): ParsedConfirmation {
  if (input.provider !== config.provider) {
    throw new RangeError("The integration provider is invalid.");
  }
  const providerSubjectHash = digestSchema.parse(input.providerSubjectHash);
  const providerSubjectKeyVersion = keyVersionSchema.parse(input.providerSubjectKeyVersion);
  const providerSubjectCandidates = normalizeIdentityHashes(
    input.providerSubjectCandidates,
    "subject"
  );
  if (
    !containsIdentity(providerSubjectCandidates, providerSubjectHash, providerSubjectKeyVersion)
  ) {
    throw new RangeError("The active provider subject must be included in its candidates.");
  }
  const providerAccountHash = digestSchema.parse(input.providerAccountHash);
  const providerAccountKeyVersion = keyVersionSchema.parse(input.providerAccountKeyVersion);
  const providerAccountCandidates = normalizeIdentityHashes(
    input.providerAccountCandidates,
    "account"
  );
  if (
    !containsIdentity(providerAccountCandidates, providerAccountHash, providerAccountKeyVersion)
  ) {
    throw new RangeError("The active provider account must be included in its candidates.");
  }
  const now = z.date().parse(input.now ?? new Date());
  const accessTokenExpiresAt = z.date().parse(input.accessTokenExpiresAt);
  const refreshTokenExpiresAt = input.refreshTokenExpiresAt
    ? z.date().parse(input.refreshTokenExpiresAt)
    : null;
  if (
    accessTokenExpiresAt <= now ||
    (refreshTokenExpiresAt !== null && refreshTokenExpiresAt <= now)
  ) {
    throw new RangeError("The integration grant expiry is invalid.");
  }
  const reconnectConnectionId = input.reconnectConnectionId
    ? z.uuid().parse(input.reconnectConnectionId)
    : undefined;
  const expectedGrantRevision =
    input.expectedGrantRevision === undefined
      ? undefined
      : z.number().int().min(1).parse(input.expectedGrantRevision);
  const discoveryClaimToken = input.discoveryClaimToken
    ? z.uuid().parse(input.discoveryClaimToken)
    : undefined;
  const id = z.uuid().parse(input.id);
  if (reconnectConnectionId && reconnectConnectionId !== id) {
    throw new RangeError("A reconnect must retain the exact connection identity.");
  }
  if ((reconnectConnectionId === undefined) !== (expectedGrantRevision === undefined)) {
    throw new RangeError("A reconnect must name the expected grant revision.");
  }
  if (discoveryClaimToken && !reconnectConnectionId) {
    throw new RangeError("Only a claimed grant refresh may retain a discovery claim.");
  }
  const initialStatus = input.initialStatus
    ? z
        .object({
          health: connectionHealthSchema,
          state: connectionStateSchema.nullable(),
          statusReason: statusReasonSchema.nullable()
        })
        .strict()
        .parse(input.initialStatus)
    : undefined;
  return {
    ...input,
    id,
    providerInstance: config.providerInstanceSchema.parse(input.providerInstance),
    providerSubjectHash,
    providerSubjectKeyVersion,
    providerSubjectCandidates,
    providerAccountHash,
    providerAccountKeyVersion,
    providerAccountCandidates,
    accountLabel: z.string().trim().min(1).max(100).parse(input.accountLabel),
    grantedScopes: [...config.normalizeGrantedScopes(input.grantedScopes)],
    secret: secretEnvelopeSchema.parse(input.secret),
    accessTokenExpiresAt,
    refreshTokenExpiresAt,
    reconnectConnectionId,
    expectedGrantRevision,
    discoveryClaimToken,
    initialStatus,
    now
  };
}

function projectionColumns() {
  return {
    ...getTableColumns(integrationConnections),
    provider: integrationProviderSubjects.provider,
    providerInstance: integrationProviderSubjects.providerInstance,
    providerSubjectHash: integrationProviderSubjects.providerSubjectHash,
    providerSubjectKeyVersion: integrationProviderSubjects.providerSubjectKeyVersion,
    discoveryClaimToken: integrationConnectionDiscoveryClaims.claimToken,
    discoveryClaimExpiresAt: integrationConnectionDiscoveryClaims.claimExpiresAt
  };
}

async function readConnection(
  database: Database,
  ownerId: string,
  connectionId: string,
  provider: string
): Promise<IntegrationConnectionProjection | null> {
  const [connection] = await database
    .select(projectionColumns())
    .from(integrationConnections)
    .innerJoin(
      integrationProviderSubjects,
      and(
        eq(integrationProviderSubjects.ownerId, integrationConnections.ownerId),
        eq(integrationProviderSubjects.id, integrationConnections.providerSubjectId)
      )
    )
    .leftJoin(
      integrationConnectionDiscoveryClaims,
      and(
        eq(integrationConnectionDiscoveryClaims.ownerId, integrationConnections.ownerId),
        eq(integrationConnectionDiscoveryClaims.connectionId, integrationConnections.id)
      )
    )
    .where(
      and(
        eq(integrationConnections.ownerId, ownerId),
        eq(integrationConnections.id, connectionId),
        eq(integrationProviderSubjects.provider, provider)
      )
    )
    .limit(1);
  return (connection as IntegrationConnectionProjection | undefined) ?? null;
}

async function lockIntegrationConnection(
  database: Database,
  ownerId: string,
  connectionId: string,
  provider: string,
  expectedGrantRevision?: number
): Promise<IntegrationConnection> {
  const [connection] = await database
    .select(getTableColumns(integrationConnections))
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
        eq(integrationProviderSubjects.provider, provider)
      )
    )
    .for("update")
    .limit(1);
  if (
    !connection ||
    (expectedGrantRevision !== undefined && connection.grantRevision !== expectedGrantRevision)
  ) {
    throw new IntegrationConnectionError("conflict");
  }
  return connection;
}

async function assertOwnerDeletionInactive(database: Database, ownerId: string): Promise<void> {
  await database.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`);
  const [deletionFence] = await database
    .select({ ownerId: calendarAccountDeletionFences.ownerId })
    .from(calendarAccountDeletionFences)
    .where(
      and(
        eq(calendarAccountDeletionFences.ownerId, ownerId),
        sql`${calendarAccountDeletionFences.claimExpiresAt} > clock_timestamp()`
      )
    )
    .limit(1);
  if (deletionFence) throw new IntegrationConnectionError("conflict");
}

async function saveConnection(
  database: Database,
  ownerId: string,
  input: ParsedConfirmation,
  provider: string
): Promise<{ connection: IntegrationConnectionProjection; replayed: boolean }> {
  await database.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`);
  for (const candidate of [...input.providerSubjectCandidates].sort((left, right) =>
    left.hash.localeCompare(right.hash)
  )) {
    await database.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify([
        input.providerInstance,
        candidate.hash
      ])}::text, 32))`
    );
  }

  const subjects = await database
    .select()
    .from(integrationProviderSubjects)
    .where(
      and(
        eq(integrationProviderSubjects.provider, input.provider),
        eq(integrationProviderSubjects.providerInstance, input.providerInstance),
        identityCandidateCondition(
          input.providerSubjectCandidates,
          integrationProviderSubjects.providerSubjectHash,
          integrationProviderSubjects.providerSubjectKeyVersion
        )
      )
    )
    .for("update")
    .limit(2);
  if (subjects.length > 1) throw new IntegrationConnectionError("conflict");
  let subject = subjects[0];
  if (subject && subject.ownerId !== ownerId) {
    throw new IntegrationConnectionError("identity_ownership_conflict");
  }

  const [connectionById] = await database
    .select()
    .from(integrationConnections)
    .where(
      and(eq(integrationConnections.ownerId, ownerId), eq(integrationConnections.id, input.id))
    )
    .for("update")
    .limit(1);
  const [connectionBySubject] = subject
    ? await database
        .select()
        .from(integrationConnections)
        .where(eq(integrationConnections.providerSubjectId, subject.id))
        .for("update")
        .limit(1)
    : [];

  if (connectionById && subject && connectionById.providerSubjectId !== subject.id) {
    throw new IntegrationConnectionError(
      input.reconnectConnectionId ? "wrong_account" : "conflict"
    );
  }
  if (connectionBySubject && connectionById && connectionBySubject.id !== connectionById.id) {
    throw new IntegrationConnectionError("conflict");
  }
  const existing = connectionBySubject ?? connectionById;
  if (existing) {
    if (!subject) {
      const [boundSubject] = await database
        .select()
        .from(integrationProviderSubjects)
        .where(eq(integrationProviderSubjects.id, existing.providerSubjectId))
        .for("update")
        .limit(1);
      if (
        !boundSubject ||
        boundSubject.ownerId !== ownerId ||
        boundSubject.provider !== input.provider ||
        boundSubject.providerInstance !== input.providerInstance ||
        !containsIdentity(
          input.providerSubjectCandidates,
          boundSubject.providerSubjectHash,
          boundSubject.providerSubjectKeyVersion
        )
      ) {
        throw new IntegrationConnectionError(
          input.reconnectConnectionId ? "wrong_account" : "conflict"
        );
      }
      subject = boundSubject;
    }
    if (
      !containsIdentity(
        input.providerAccountCandidates,
        existing.providerAccountHash,
        existing.providerAccountKeyVersion
      )
    ) {
      throw new IntegrationConnectionError(
        input.reconnectConnectionId ? "wrong_account" : "provider_account_mismatch"
      );
    }
    if (input.reconnectConnectionId && existing.id !== input.reconnectConnectionId) {
      throw new IntegrationConnectionError("wrong_account");
    }
    if (existing.id !== input.id) {
      const replayed = await readConnection(database, ownerId, existing.id, provider);
      if (!replayed) throw new IntegrationConnectionError("conflict");
      return { connection: replayed, replayed: true };
    }
    if (!input.reconnectConnectionId) {
      const replayed = await readConnection(database, ownerId, existing.id, provider);
      if (!replayed) throw new IntegrationConnectionError("conflict");
      return { connection: replayed, replayed: true };
    }
  } else if (input.reconnectConnectionId) {
    throw new IntegrationConnectionError("wrong_account");
  }

  if (!subject) {
    const [createdSubject] = await database
      .insert(integrationProviderSubjects)
      .values({
        ownerId,
        provider: input.provider,
        providerInstance: input.providerInstance,
        providerSubjectHash: input.providerSubjectHash,
        providerSubjectKeyVersion: input.providerSubjectKeyVersion,
        createdAt: input.now,
        updatedAt: input.now
      })
      .returning();
    if (!createdSubject) throw new IntegrationConnectionError("conflict");
    subject = createdSubject;
  } else {
    const [updatedSubject] = await database
      .update(integrationProviderSubjects)
      .set({
        providerSubjectHash: input.providerSubjectHash,
        providerSubjectKeyVersion: input.providerSubjectKeyVersion,
        updatedAt: input.now
      })
      .where(
        and(
          eq(integrationProviderSubjects.ownerId, ownerId),
          eq(integrationProviderSubjects.id, subject.id),
          eq(integrationProviderSubjects.provider, input.provider),
          eq(integrationProviderSubjects.providerInstance, input.providerInstance)
        )
      )
      .returning();
    if (!updatedSubject) throw new IntegrationConnectionError("conflict");
    subject = updatedSubject;
  }

  const [discoveryClaim] = existing
    ? await database
        .select()
        .from(integrationConnectionDiscoveryClaims)
        .where(
          and(
            eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
            eq(integrationConnectionDiscoveryClaims.connectionId, existing.id)
          )
        )
        .for("update")
        .limit(1)
    : [];
  const discoveryClaimCheckedAt = input.discoveryClaimToken
    ? await readDatabaseClock(database)
    : null;
  if (
    input.discoveryClaimToken &&
    (!discoveryClaim ||
      discoveryClaim.claimToken !== input.discoveryClaimToken ||
      !discoveryClaimCheckedAt ||
      discoveryClaim.claimExpiresAt <= discoveryClaimCheckedAt)
  ) {
    throw new IntegrationConnectionError("conflict");
  }

  const initialStatus = input.initialStatus ?? {
    health: "healthy" as const,
    state: null,
    statusReason: null
  };
  const values = {
    providerAccountHash: input.providerAccountHash,
    providerAccountKeyVersion: input.providerAccountKeyVersion,
    accountLabel: input.accountLabel,
    grantedScopes: [...input.grantedScopes],
    secretCiphertext: input.secret.ciphertext,
    secretNonce: input.secret.nonce,
    secretAuthTag: input.secret.authTag,
    secretKeyVersion: input.secret.keyVersion,
    accessTokenExpiresAt: input.accessTokenExpiresAt,
    refreshTokenExpiresAt: input.refreshTokenExpiresAt,
    health: initialStatus.health,
    state: initialStatus.state,
    statusReason: initialStatus.statusReason,
    consecutiveFailures: 0,
    retryNotBefore: null,
    lastConfirmedAt: input.now,
    updatedAt: input.now
  };
  if (existing) {
    if (input.expectedGrantRevision === undefined) {
      throw new IntegrationConnectionError("conflict");
    }
    const [updated] = await database
      .update(integrationConnections)
      .set({
        ...values,
        grantRevision: sql`${integrationConnections.grantRevision} + 1`
      })
      .where(
        and(
          eq(integrationConnections.ownerId, ownerId),
          eq(integrationConnections.id, existing.id),
          eq(integrationConnections.providerSubjectId, subject.id),
          eq(integrationConnections.grantRevision, input.expectedGrantRevision),
          input.discoveryClaimToken
            ? sql`exists (
                select 1
                  from ${integrationConnectionDiscoveryClaims} discovery_claim
                 where discovery_claim.owner_id = ${ownerId}
                   and discovery_claim.connection_id = ${existing.id}
                   and discovery_claim.claim_token = ${input.discoveryClaimToken}
                   and discovery_claim.claim_expires_at > clock_timestamp()
              )`
            : undefined
        )
      )
      .returning({ id: integrationConnections.id });
    if (!updated) throw new IntegrationConnectionError("conflict");
    if (!input.discoveryClaimToken && discoveryClaim) {
      await database
        .delete(integrationConnectionDiscoveryClaims)
        .where(
          and(
            eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
            eq(integrationConnectionDiscoveryClaims.connectionId, existing.id),
            eq(integrationConnectionDiscoveryClaims.claimToken, discoveryClaim.claimToken)
          )
        );
    }
  } else {
    const [count] = await database
      .select({ count: sql<number>`count(*)::integer` })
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
          eq(integrationProviderSubjects.provider, input.provider)
        )
      );
    if ((count?.count ?? 0) >= INTEGRATION_CONNECTION_LIMIT_PER_PROVIDER) {
      throw new IntegrationConnectionError("connection_limit");
    }
    const [created] = await database
      .insert(integrationConnections)
      .values({
        id: input.id,
        ownerId,
        providerSubjectId: subject.id,
        grantRevision: 1,
        ...values,
        connectedAt: input.now,
        createdAt: input.now
      })
      .returning({ id: integrationConnections.id });
    if (!created) throw new IntegrationConnectionError("conflict");
  }
  const connection = await readConnection(database, ownerId, input.id, provider);
  if (!connection) throw new IntegrationConnectionError("conflict");
  return { connection, replayed: false };
}

export function createIntegrationConnectionRepository(
  database: Database = getDb(),
  configValue: IntegrationConnectionProviderConfig = azureDevOpsIntegrationConnectionProviderConfig
) {
  const config = Object.freeze({
    ...configValue,
    provider: integrationProviderSchema.parse(configValue.provider)
  });
  const provider = config.provider;
  return {
    async listConnections(ownerIdValue: string): Promise<IntegrationConnectionProjection[]> {
      const ownerId = z.uuid().parse(ownerIdValue);
      return database
        .select(projectionColumns())
        .from(integrationConnections)
        .innerJoin(
          integrationProviderSubjects,
          and(
            eq(integrationProviderSubjects.ownerId, integrationConnections.ownerId),
            eq(integrationProviderSubjects.id, integrationConnections.providerSubjectId)
          )
        )
        .leftJoin(
          integrationConnectionDiscoveryClaims,
          and(
            eq(integrationConnectionDiscoveryClaims.ownerId, integrationConnections.ownerId),
            eq(integrationConnectionDiscoveryClaims.connectionId, integrationConnections.id)
          )
        )
        .where(
          and(
            eq(integrationConnections.ownerId, ownerId),
            eq(integrationProviderSubjects.provider, provider)
          )
        )
        .orderBy(
          desc(integrationConnections.connectedAt),
          desc(integrationConnections.id)
        ) as Promise<IntegrationConnectionProjection[]>;
    },

    async getConnection(
      ownerIdValue: string,
      connectionIdValue: string
    ): Promise<IntegrationConnectionProjection | null> {
      return readConnection(
        database,
        z.uuid().parse(ownerIdValue),
        z.uuid().parse(connectionIdValue),
        provider
      );
    },

    async refreshConnectionCredentials(
      ownerIdValue: string,
      connectionIdValue: string,
      input: RefreshIntegrationConnectionCredentialsInput
    ): Promise<IntegrationConnectionProjection | null> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const expectedGrantRevision = z.number().int().min(1).parse(input.expectedGrantRevision);
      const expectedGrantedScopes = [...config.normalizeGrantedScopes(input.expectedGrantedScopes)];
      const secret = secretEnvelopeSchema.parse(input.secret);
      const now = z.date().parse(input.now ?? new Date());
      const confirmedAt = z.date().parse(input.confirmedAt ?? now);
      const accessTokenExpiresAt = z.date().parse(input.accessTokenExpiresAt);
      const refreshTokenExpiresAt = input.refreshTokenExpiresAt
        ? z.date().parse(input.refreshTokenExpiresAt)
        : null;
      if (
        confirmedAt > now ||
        accessTokenExpiresAt <= now ||
        (refreshTokenExpiresAt !== null && refreshTokenExpiresAt <= now)
      ) {
        throw new RangeError("The refreshed integration grant timing is invalid.");
      }

      const [updated] = await database
        .update(integrationConnections)
        .set({
          secretCiphertext: secret.ciphertext,
          secretNonce: secret.nonce,
          secretAuthTag: secret.authTag,
          secretKeyVersion: secret.keyVersion,
          accessTokenExpiresAt,
          refreshTokenExpiresAt,
          health: "healthy",
          state: null,
          statusReason: null,
          consecutiveFailures: 0,
          retryNotBefore: null,
          lastConfirmedAt: confirmedAt,
          updatedAt: now
        })
        .where(
          and(
            eq(integrationConnections.ownerId, ownerId),
            eq(integrationConnections.id, connectionId),
            eq(integrationConnections.grantRevision, expectedGrantRevision),
            eq(integrationConnections.grantedScopes, expectedGrantedScopes),
            sql`exists (
              select 1 from ${integrationProviderSubjects} subject
               where subject.owner_id = ${ownerId}
                 and subject.id = ${integrationConnections.providerSubjectId}
                 and subject.provider = ${provider}
            )`
          )
        )
        .returning({ id: integrationConnections.id });
      if (!updated) return null;
      return readConnection(database, ownerId, connectionId, provider);
    },

    async claimConnectionDiscovery(
      ownerIdValue: string,
      connectionIdValue: string,
      input: {
        expectedGrantRevision: number;
        now?: Date;
        leaseMilliseconds?: number;
      }
    ): Promise<IntegrationConnectionDiscoveryClaimResult> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const expectedGrantRevision = z.number().int().min(1).parse(input.expectedGrantRevision);
      z.date().parse(input.now ?? new Date());
      const leaseMilliseconds = z
        .number()
        .int()
        .min(10_000)
        .max(10 * 60_000)
        .parse(input.leaseMilliseconds ?? INTEGRATION_DISCOVERY_CLAIM_LEASE_MILLISECONDS);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        const current = await lockIntegrationConnection(scoped, ownerId, connectionId, provider);
        const [currentClaim] = await scoped
          .select()
          .from(integrationConnectionDiscoveryClaims)
          .where(
            and(
              eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
              eq(integrationConnectionDiscoveryClaims.connectionId, connectionId)
            )
          )
          .for("update")
          .limit(1);
        const claimedAt = await readDatabaseClock(scoped);
        if (currentClaim && currentClaim.claimExpiresAt > claimedAt) {
          return { kind: "coalesced", retryAt: currentClaim.claimExpiresAt };
        }
        if (current.grantRevision !== expectedGrantRevision) {
          throw new IntegrationConnectionError("conflict");
        }
        if (current.retryNotBefore && current.retryNotBefore > claimedAt) {
          return { kind: "deferred", retryAt: current.retryNotBefore };
        }
        const claimToken = randomUUID();
        const claimExpiresAt = new Date(claimedAt.getTime() + leaseMilliseconds);
        const [claimed] = currentClaim
          ? await scoped
              .update(integrationConnectionDiscoveryClaims)
              .set({
                claimToken,
                claimExpiresAt,
                updatedAt: claimedAt
              })
              .where(
                and(
                  eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
                  eq(integrationConnectionDiscoveryClaims.connectionId, connectionId),
                  eq(integrationConnectionDiscoveryClaims.claimToken, currentClaim.claimToken)
                )
              )
              .returning({
                connectionId: integrationConnectionDiscoveryClaims.connectionId,
                claimExpiresAt: integrationConnectionDiscoveryClaims.claimExpiresAt
              })
          : await scoped
              .insert(integrationConnectionDiscoveryClaims)
              .values({
                ownerId,
                connectionId,
                claimToken,
                claimExpiresAt,
                createdAt: claimedAt,
                updatedAt: claimedAt
              })
              .returning({
                connectionId: integrationConnectionDiscoveryClaims.connectionId,
                claimExpiresAt: integrationConnectionDiscoveryClaims.claimExpiresAt
              });
        if (!claimed) throw new IntegrationConnectionError("conflict");
        const connection = await readConnection(scoped, ownerId, connectionId, provider);
        if (!connection) throw new IntegrationConnectionError("conflict");
        return {
          kind: "claimed",
          claim: { connection, claimToken, claimExpiresAt: claimed.claimExpiresAt }
        };
      });
    },

    async completeConnectionDiscoveryClaim(
      ownerIdValue: string,
      connectionIdValue: string,
      input: {
        claimToken: string;
        expectedGrantRevision: number;
        health: IntegrationConnectionProjection["health"];
        state: IntegrationConnectionProjection["state"];
        statusReason: string | null;
        consecutiveFailures: number;
        retryNotBefore: Date | null;
        confirmedAt?: Date;
        now?: Date;
      }
    ): Promise<IntegrationConnectionProjection | null> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const claimToken = z.uuid().parse(input.claimToken);
      const expectedGrantRevision = z.number().int().min(1).parse(input.expectedGrantRevision);
      const health = connectionHealthSchema.parse(input.health);
      const state = input.state === null ? null : connectionStateSchema.parse(input.state);
      const statusReason =
        input.statusReason === null ? null : statusReasonSchema.parse(input.statusReason);
      const consecutiveFailures = z
        .number()
        .int()
        .min(0)
        .max(1_000)
        .parse(input.consecutiveFailures);
      const retryNotBefore = input.retryNotBefore ? z.date().parse(input.retryNotBefore) : null;
      const confirmedAt = input.confirmedAt ? z.date().parse(input.confirmedAt) : undefined;
      const now = z.date().parse(input.now ?? new Date());
      if (retryNotBefore && retryNotBefore <= now) {
        throw new RangeError("An integration retry time must be in the future.");
      }
      if (confirmedAt && confirmedAt > now) {
        throw new RangeError("An integration confirmation cannot be in the future.");
      }
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        await lockIntegrationConnection(
          scoped,
          ownerId,
          connectionId,
          provider,
          expectedGrantRevision
        );
        const [claim] = await scoped
          .select()
          .from(integrationConnectionDiscoveryClaims)
          .where(
            and(
              eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
              eq(integrationConnectionDiscoveryClaims.connectionId, connectionId),
              eq(integrationConnectionDiscoveryClaims.claimToken, claimToken)
            )
          )
          .for("update")
          .limit(1);
        const claimCheckedAt = await readDatabaseClock(scoped);
        if (!claim || claim.claimExpiresAt <= claimCheckedAt) return null;
        const [updated] = await scoped
          .update(integrationConnections)
          .set({
            health,
            state,
            statusReason,
            consecutiveFailures,
            retryNotBefore,
            ...(confirmedAt ? { lastConfirmedAt: confirmedAt } : {}),
            updatedAt: now
          })
          .where(
            and(
              eq(integrationConnections.ownerId, ownerId),
              eq(integrationConnections.id, connectionId),
              eq(integrationConnections.grantRevision, expectedGrantRevision),
              sql`exists (
                select 1 from ${integrationProviderSubjects} subject
                 where subject.owner_id = ${ownerId}
                   and subject.id = ${integrationConnections.providerSubjectId}
                   and subject.provider = ${provider}
              )`
            )
          )
          .returning({ id: integrationConnections.id });
        if (!updated) return null;
        const [released] = await scoped
          .delete(integrationConnectionDiscoveryClaims)
          .where(
            and(
              eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
              eq(integrationConnectionDiscoveryClaims.connectionId, connectionId),
              eq(integrationConnectionDiscoveryClaims.claimToken, claimToken),
              gt(integrationConnectionDiscoveryClaims.claimExpiresAt, sql`clock_timestamp()`)
            )
          )
          .returning({ connectionId: integrationConnectionDiscoveryClaims.connectionId });
        if (!released) throw new IntegrationConnectionError("conflict");
        return readConnection(scoped, ownerId, connectionId, provider);
      });
    },

    async renewConnectionDiscoveryClaim(
      ownerIdValue: string,
      connectionIdValue: string,
      input: {
        claimToken: string;
        expectedGrantRevision: number;
        now?: Date;
        leaseMilliseconds?: number;
      }
    ): Promise<Date | null> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const claimToken = z.uuid().parse(input.claimToken);
      const expectedGrantRevision = z.number().int().min(1).parse(input.expectedGrantRevision);
      z.date().parse(input.now ?? new Date());
      const leaseMilliseconds = z
        .number()
        .int()
        .min(10_000)
        .max(10 * 60_000)
        .parse(input.leaseMilliseconds ?? INTEGRATION_DISCOVERY_CLAIM_LEASE_MILLISECONDS);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        await lockIntegrationConnection(
          scoped,
          ownerId,
          connectionId,
          provider,
          expectedGrantRevision
        );
        const [claim] = await scoped
          .select()
          .from(integrationConnectionDiscoveryClaims)
          .where(
            and(
              eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
              eq(integrationConnectionDiscoveryClaims.connectionId, connectionId),
              eq(integrationConnectionDiscoveryClaims.claimToken, claimToken)
            )
          )
          .for("update")
          .limit(1);
        const renewedAt = await readDatabaseClock(scoped);
        if (!claim || claim.claimExpiresAt <= renewedAt) return null;
        const claimExpiresAt = new Date(renewedAt.getTime() + leaseMilliseconds);
        const [renewed] = await scoped
          .update(integrationConnectionDiscoveryClaims)
          .set({
            claimExpiresAt,
            updatedAt: renewedAt
          })
          .where(
            and(
              eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
              eq(integrationConnectionDiscoveryClaims.connectionId, connectionId),
              eq(integrationConnectionDiscoveryClaims.claimToken, claimToken),
              gt(integrationConnectionDiscoveryClaims.claimExpiresAt, sql`clock_timestamp()`)
            )
          )
          .returning({ claimExpiresAt: integrationConnectionDiscoveryClaims.claimExpiresAt });
        return renewed?.claimExpiresAt ?? null;
      });
    },

    async releaseConnectionDiscoveryClaim(
      ownerIdValue: string,
      connectionIdValue: string,
      input: { claimToken: string; now?: Date }
    ): Promise<boolean> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const claimToken = z.uuid().parse(input.claimToken);
      z.date().parse(input.now ?? new Date());
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        try {
          await lockIntegrationConnection(scoped, ownerId, connectionId, provider);
        } catch (error) {
          if (error instanceof IntegrationConnectionError && error.code === "conflict")
            return false;
          throw error;
        }
        const [released] = await scoped
          .delete(integrationConnectionDiscoveryClaims)
          .where(
            and(
              eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
              eq(integrationConnectionDiscoveryClaims.connectionId, connectionId),
              eq(integrationConnectionDiscoveryClaims.claimToken, claimToken)
            )
          )
          .returning({ connectionId: integrationConnectionDiscoveryClaims.connectionId });
        return Boolean(released);
      });
    },

    async updateConnectionHealth(
      ownerIdValue: string,
      connectionIdValue: string,
      input: {
        expectedGrantRevision: number;
        health: IntegrationConnectionProjection["health"];
        state: IntegrationConnectionProjection["state"];
        statusReason: string | null;
        consecutiveFailures: number;
        retryNotBefore: Date | null;
        confirmedAt?: Date;
        now?: Date;
      }
    ): Promise<IntegrationConnectionProjection | null> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const expectedGrantRevision = z.number().int().min(1).parse(input.expectedGrantRevision);
      const health = connectionHealthSchema.parse(input.health);
      const state = input.state === null ? null : connectionStateSchema.parse(input.state);
      const statusReason =
        input.statusReason === null ? null : statusReasonSchema.parse(input.statusReason);
      const consecutiveFailures = z
        .number()
        .int()
        .min(0)
        .max(1_000)
        .parse(input.consecutiveFailures);
      const retryNotBefore = input.retryNotBefore ? z.date().parse(input.retryNotBefore) : null;
      const confirmedAt = input.confirmedAt ? z.date().parse(input.confirmedAt) : undefined;
      const now = z.date().parse(input.now ?? new Date());
      if (retryNotBefore && retryNotBefore <= now) {
        throw new RangeError("An integration retry time must be in the future.");
      }
      if (confirmedAt && confirmedAt > now) {
        throw new RangeError("An integration confirmation cannot be in the future.");
      }
      const [updated] = await database
        .update(integrationConnections)
        .set({
          health,
          state,
          statusReason,
          consecutiveFailures,
          retryNotBefore,
          ...(confirmedAt ? { lastConfirmedAt: confirmedAt } : {}),
          updatedAt: now
        })
        .where(
          and(
            eq(integrationConnections.ownerId, ownerId),
            eq(integrationConnections.id, connectionId),
            eq(integrationConnections.grantRevision, expectedGrantRevision),
            sql`exists (
              select 1 from ${integrationProviderSubjects} subject
               where subject.owner_id = ${ownerId}
                 and subject.id = ${integrationConnections.providerSubjectId}
                 and subject.provider = ${provider}
            )`
          )
        )
        .returning({ id: integrationConnections.id });
      if (!updated) return null;
      return readConnection(database, ownerId, connectionId, provider);
    },

    async findConnectionByProviderSubjectHashes(input: {
      ownerId: string;
      provider: string;
      providerInstance: string;
      providerSubjectCandidates: readonly IntegrationProviderIdentityHash[];
    }): Promise<IntegrationConnectionIdentityClaim | null> {
      if (input.provider !== provider) {
        throw new RangeError("The integration provider is invalid.");
      }
      const ownerId = z.uuid().parse(input.ownerId);
      const providerInstance = config.providerInstanceSchema.parse(input.providerInstance);
      const candidates = normalizeIdentityHashes(input.providerSubjectCandidates, "subject");
      const connections = await database
        .select({
          id: integrationConnections.id,
          ownerId: integrationConnections.ownerId
        })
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
            eq(integrationProviderSubjects.provider, input.provider),
            eq(integrationProviderSubjects.providerInstance, providerInstance),
            identityCandidateCondition(
              candidates,
              integrationProviderSubjects.providerSubjectHash,
              integrationProviderSubjects.providerSubjectKeyVersion
            )
          )
        )
        .limit(2);
      if (connections.length > 1) throw new IntegrationConnectionError("conflict");
      const connection = connections[0];
      if (!connection) return null;
      const sameOwner = connection.ownerId === ownerId;
      return {
        connectionId: sameOwner ? connection.id : null,
        ownership: sameOwner ? "same_owner" : "other_owner"
      };
    },

    async confirmConnection(
      ownerIdValue: string,
      input: ConfirmIntegrationConnectionInput
    ): Promise<{ connection: IntegrationConnectionProjection; replayed: boolean }> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const parsed = parseConfirmation(input, config);
      return database.transaction((transaction) =>
        saveConnection(transaction as unknown as Database, ownerId, parsed, provider)
      );
    },

    async createOAuthTransaction(
      ownerIdValue: string,
      input: CreateIntegrationOAuthTransactionInput
    ): Promise<IntegrationOAuthTransaction> {
      const ownerId = z.uuid().parse(ownerIdValue);
      if (input.provider !== provider) {
        throw new RangeError("The integration provider is invalid.");
      }
      const now = z.date().parse(input.now ?? new Date());
      const expiresAt = z.date().parse(input.expiresAt);
      if (
        expiresAt <= now ||
        expiresAt.getTime() - now.getTime() > INTEGRATION_OAUTH_TRANSACTION_TTL_MILLISECONDS
      ) {
        throw new RangeError("An integration OAuth transaction must expire within 15 minutes.");
      }
      const mode = z.enum(["connect", "reconnect"]).parse(input.mode);
      const expectedConnectionId = input.expectedConnectionId
        ? z.uuid().parse(input.expectedConnectionId)
        : null;
      if ((mode === "connect") === (expectedConnectionId !== null)) {
        throw new RangeError("The integration OAuth transaction mode is inconsistent.");
      }
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        await assertOwnerDeletionInactive(scoped, ownerId);
        await scoped
          .delete(integrationOAuthTransactions)
          .where(
            and(
              eq(integrationOAuthTransactions.ownerId, ownerId),
              eq(integrationOAuthTransactions.provider, provider),
              sql`${integrationOAuthTransactions.expiresAt} <= ${now}`
            )
          );
        const [transactionCount] = await scoped
          .select({ count: sql<number>`count(*)::integer` })
          .from(integrationOAuthTransactions)
          .where(
            and(
              eq(integrationOAuthTransactions.ownerId, ownerId),
              eq(integrationOAuthTransactions.provider, provider)
            )
          );
        if ((transactionCount?.count ?? 0) >= INTEGRATION_OAUTH_TRANSACTION_LIMIT_PER_OWNER) {
          throw new IntegrationConnectionError("oauth_transaction_limit");
        }
        const expected = expectedConnectionId
          ? await readConnection(scoped, ownerId, expectedConnectionId, provider)
          : null;
        if (expectedConnectionId && !expected) throw new IntegrationConnectionError("conflict");
        const payload = oauthPayloadEnvelopeSchema.parse(input.payload);
        const [created] = await scoped
          .insert(integrationOAuthTransactions)
          .values({
            id: z.uuid().parse(input.id),
            ownerId,
            provider: input.provider,
            stateHash: digestSchema.parse(input.stateHash),
            sessionIdHash: digestSchema.parse(input.sessionIdHash),
            sessionIdKeyVersion: keyVersionSchema.parse(input.sessionIdKeyVersion),
            mode,
            authorizationIntent: z
              .enum(["connect", "repair_permissions"])
              .parse(input.authorizationIntent),
            expectedConnectionId,
            expectedProviderSubjectId: expected?.providerSubjectId ?? null,
            expectedGrantRevision: expected?.grantRevision ?? null,
            payloadCiphertext: payload.ciphertext,
            payloadNonce: payload.nonce,
            payloadAuthTag: payload.authTag,
            payloadKeyVersion: payload.keyVersion,
            expiresAt,
            createdAt: now,
            updatedAt: now
          })
          .returning();
        if (!created) throw new IntegrationConnectionError("conflict");
        return created;
      });
    },

    async consumeOAuthTransaction(input: {
      stateHash: string;
      ownerId: string;
      sessionIdCandidates: readonly IntegrationProviderIdentityHash[];
      now?: Date;
    }): Promise<IntegrationOAuthTransaction | null> {
      const now = z.date().parse(input.now ?? new Date());
      const candidates = normalizeIdentityHashes(input.sessionIdCandidates, "subject");
      const [transaction] = await database
        .update(integrationOAuthTransactions)
        .set({ consumedAt: now, updatedAt: now })
        .where(
          and(
            eq(integrationOAuthTransactions.provider, provider),
            eq(integrationOAuthTransactions.stateHash, digestSchema.parse(input.stateHash)),
            eq(integrationOAuthTransactions.ownerId, z.uuid().parse(input.ownerId)),
            or(
              ...candidates.map((candidate) =>
                and(
                  eq(integrationOAuthTransactions.sessionIdHash, candidate.hash),
                  eq(integrationOAuthTransactions.sessionIdKeyVersion, candidate.keyVersion)
                )
              )
            ),
            isNull(integrationOAuthTransactions.consumedAt),
            sql`${integrationOAuthTransactions.expiresAt} > ${now}`
          )
        )
        .returning();
      return transaction ?? null;
    },

    async finalizeOAuthConnection(
      ownerIdValue: string,
      transactionIdValue: string,
      input: ConfirmIntegrationConnectionInput
    ): Promise<IntegrationOAuthTransaction> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const transactionId = z.uuid().parse(transactionIdValue);
      const confirmation = parseConfirmation(input, config);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        // Account deletion owns salt 19 for the lifetime of its durable fence.
        // Taking the same lock after the generic integration lock closes the
        // callback-precheck race: a callback that reached Google before the
        // claim cannot persist or reconnect a provider row after local purge.
        await assertOwnerDeletionInactive(scoped, ownerId);
        const [oauth] = await scoped
          .select()
          .from(integrationOAuthTransactions)
          .where(
            and(
              eq(integrationOAuthTransactions.ownerId, ownerId),
              eq(integrationOAuthTransactions.id, transactionId),
              eq(integrationOAuthTransactions.provider, provider)
            )
          )
          .for("update")
          .limit(1);
        if (!oauth?.consumedAt) throw new IntegrationConnectionError("conflict");
        if (oauth.outcome) return oauth;
        if (
          (oauth.mode === "connect" && confirmation.reconnectConnectionId) ||
          (oauth.mode === "reconnect" &&
            (confirmation.reconnectConnectionId !== oauth.expectedConnectionId ||
              confirmation.expectedGrantRevision !== oauth.expectedGrantRevision))
        ) {
          throw new IntegrationConnectionError("conflict");
        }
        if (oauth.expectedProviderSubjectId) {
          const [expectedSubject] = await scoped
            .select()
            .from(integrationProviderSubjects)
            .where(
              and(
                eq(integrationProviderSubjects.ownerId, ownerId),
                eq(integrationProviderSubjects.id, oauth.expectedProviderSubjectId)
              )
            )
            .for("update")
            .limit(1);
          if (
            !expectedSubject ||
            expectedSubject.provider !== confirmation.provider ||
            expectedSubject.providerInstance !== confirmation.providerInstance ||
            !containsIdentity(
              confirmation.providerSubjectCandidates,
              expectedSubject.providerSubjectHash,
              expectedSubject.providerSubjectKeyVersion
            )
          ) {
            const [completed] = await scoped
              .update(integrationOAuthTransactions)
              .set({ outcome: "wrong_account", updatedAt: confirmation.now })
              .where(
                and(
                  eq(integrationOAuthTransactions.ownerId, ownerId),
                  eq(integrationOAuthTransactions.id, transactionId),
                  isNull(integrationOAuthTransactions.outcome)
                )
              )
              .returning();
            if (!completed) throw new IntegrationConnectionError("conflict");
            return completed;
          }
        }
        let saved: Awaited<ReturnType<typeof saveConnection>>;
        try {
          saved = await saveConnection(scoped, ownerId, confirmation, provider);
        } catch (error) {
          if (
            error instanceof IntegrationConnectionError &&
            (error.code === "wrong_account" || error.code === "provider_account_mismatch")
          ) {
            const [completed] = await scoped
              .update(integrationOAuthTransactions)
              .set({ outcome: "wrong_account", updatedAt: confirmation.now })
              .where(
                and(
                  eq(integrationOAuthTransactions.ownerId, ownerId),
                  eq(integrationOAuthTransactions.id, transactionId),
                  isNull(integrationOAuthTransactions.outcome)
                )
              )
              .returning();
            if (!completed) throw new IntegrationConnectionError("conflict");
            return completed;
          }
          throw error;
        }
        const outcome = saved.replayed ? "already_connected" : "connected";
        const [completed] = await scoped
          .update(integrationOAuthTransactions)
          .set({
            outcome,
            resultingConnectionId: saved.connection.id,
            updatedAt: confirmation.now
          })
          .where(
            and(
              eq(integrationOAuthTransactions.ownerId, ownerId),
              eq(integrationOAuthTransactions.id, transactionId),
              isNull(integrationOAuthTransactions.outcome)
            )
          )
          .returning();
        if (!completed) throw new IntegrationConnectionError("conflict");
        return completed;
      });
    },

    async completeOAuthTransaction(
      ownerIdValue: string,
      transactionIdValue: string,
      outcomeValue: IntegrationOAuthFailureOutcome,
      nowValue = new Date()
    ): Promise<IntegrationOAuthTransaction> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const transactionId = z.uuid().parse(transactionIdValue);
      const outcome = z
        .enum(["cancelled", "permission_required", "unsupported_account", "error"])
        .parse(outcomeValue);
      const now = z.date().parse(nowValue);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        const [existing] = await scoped
          .select()
          .from(integrationOAuthTransactions)
          .where(
            and(
              eq(integrationOAuthTransactions.ownerId, ownerId),
              eq(integrationOAuthTransactions.id, transactionId),
              eq(integrationOAuthTransactions.provider, provider)
            )
          )
          .for("update")
          .limit(1);
        if (!existing?.consumedAt) throw new IntegrationConnectionError("conflict");
        if (existing.outcome) {
          if (existing.outcome !== outcome) throw new IntegrationConnectionError("conflict");
          return existing;
        }
        const [completed] = await scoped
          .update(integrationOAuthTransactions)
          .set({ outcome, updatedAt: now })
          .where(
            and(
              eq(integrationOAuthTransactions.ownerId, ownerId),
              eq(integrationOAuthTransactions.id, transactionId),
              eq(integrationOAuthTransactions.provider, provider),
              isNull(integrationOAuthTransactions.outcome)
            )
          )
          .returning();
        if (!completed) throw new IntegrationConnectionError("conflict");
        return completed;
      });
    },

    async getOAuthTransactionResult(input: {
      stateHash: string;
      ownerId: string;
      sessionIdCandidates: readonly IntegrationProviderIdentityHash[];
    }): Promise<IntegrationOAuthTransaction | null> {
      const candidates = normalizeIdentityHashes(input.sessionIdCandidates, "subject");
      const [transaction] = await database
        .select()
        .from(integrationOAuthTransactions)
        .where(
          and(
            eq(integrationOAuthTransactions.provider, provider),
            eq(integrationOAuthTransactions.stateHash, digestSchema.parse(input.stateHash)),
            eq(integrationOAuthTransactions.ownerId, z.uuid().parse(input.ownerId)),
            or(
              ...candidates.map((candidate) =>
                and(
                  eq(integrationOAuthTransactions.sessionIdHash, candidate.hash),
                  eq(integrationOAuthTransactions.sessionIdKeyVersion, candidate.keyVersion)
                )
              )
            ),
            sql`${integrationOAuthTransactions.outcome} is not null`
          )
        )
        .limit(1);
      return transaction ?? null;
    },

    async deleteExpiredOAuthTransactions(nowValue = new Date(), limitValue = 100): Promise<number> {
      const now = z.date().parse(nowValue);
      const limit = z.number().int().min(1).max(500).parse(limitValue);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        const candidates = await scoped
          .select({ id: integrationOAuthTransactions.id })
          .from(integrationOAuthTransactions)
          .where(
            and(
              eq(integrationOAuthTransactions.provider, provider),
              lt(integrationOAuthTransactions.expiresAt, now)
            )
          )
          .orderBy(
            asc(integrationOAuthTransactions.expiresAt),
            asc(integrationOAuthTransactions.id)
          )
          .limit(limit);
        if (candidates.length === 0) return 0;
        const deleted = await scoped
          .delete(integrationOAuthTransactions)
          .where(
            and(
              eq(integrationOAuthTransactions.provider, provider),
              inArray(
                integrationOAuthTransactions.id,
                candidates.map(({ id }) => id)
              )
            )
          )
          .returning({ id: integrationOAuthTransactions.id });
        return deleted.length;
      });
    },

    async purgeConnection(ownerIdValue: string, connectionIdValue: string): Promise<boolean> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        const [deleted] = await scoped
          .delete(integrationConnections)
          .where(
            and(
              eq(integrationConnections.ownerId, ownerId),
              eq(integrationConnections.id, connectionId),
              sql`exists (
                select 1 from ${integrationProviderSubjects} subject
                 where subject.owner_id = ${ownerId}
                   and subject.id = ${integrationConnections.providerSubjectId}
                   and subject.provider = ${provider}
              )`
            )
          )
          .returning({ providerSubjectId: integrationConnections.providerSubjectId });
        if (!deleted) return false;
        await scoped.delete(integrationProviderSubjects).where(
          and(
            eq(integrationProviderSubjects.ownerId, ownerId),
            eq(integrationProviderSubjects.id, deleted.providerSubjectId),
            eq(integrationProviderSubjects.provider, provider),
            sql`not exists (
                select 1 from ${integrationConnections} connection
                 where connection.provider_subject_id = ${deleted.providerSubjectId}
              )`
          )
        );
        return true;
      });
    }
  };
}

export type IntegrationConnectionRepository = ReturnType<
  typeof createIntegrationConnectionRepository
>;
