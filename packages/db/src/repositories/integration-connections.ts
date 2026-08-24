import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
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
  integrationConnections,
  integrationOAuthTransactions,
  integrationProviderSubjects,
  type IntegrationConnection,
  type IntegrationOAuthTransaction
} from "../schema";

export const INTEGRATION_CONNECTION_LIMIT_PER_PROVIDER = 25;
export const INTEGRATION_OAUTH_TRANSACTION_TTL_MILLISECONDS = 15 * 60_000;

const AZURE_DEVOPS_PROVIDER = "azure_devops" as const;
const AZURE_DEVOPS_GRANTED_SCOPES = ["vso.profile", "vso.work", "vso.code"] as const;
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const keyVersionSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/);
const azureDevOpsProviderInstanceSchema = z
  .string()
  .regex(
    /^https:\/\/login\.microsoftonline\.com\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/v2\.0$/
  );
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
export type IntegrationSecretEnvelope = Readonly<z.infer<typeof secretEnvelopeSchema>>;
export type IntegrationProviderIdentityHash = Readonly<z.infer<typeof providerIdentityHashSchema>>;

export type IntegrationConnectionProjection = IntegrationConnection &
  Readonly<{
    provider: typeof AZURE_DEVOPS_PROVIDER;
    providerInstance: string;
    providerSubjectHash: string;
    providerSubjectKeyVersion: string;
  }>;

export type IntegrationConnectionIdentityClaim = Readonly<{
  connectionId: string | null;
  ownership: "same_owner" | "other_owner";
}>;

export type ConfirmIntegrationConnectionInput = Readonly<{
  id: string;
  provider: typeof AZURE_DEVOPS_PROVIDER;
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
  reconnectConnectionId?: string;
  expectedGrantRevision?: number;
  now?: Date;
}>;

export type CreateIntegrationOAuthTransactionInput = Readonly<{
  id: string;
  provider: typeof AZURE_DEVOPS_PROVIDER;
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
  | "provider_account_mismatch"
  | "wrong_account";

export class IntegrationConnectionError extends Error {
  constructor(readonly code: IntegrationConnectionErrorCode) {
    super("Integration connection operation failed.");
    this.name = "IntegrationConnectionError";
  }
}

type ParsedConfirmation = Omit<ConfirmIntegrationConnectionInput, "now"> & { now: Date };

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

function parseConfirmation(input: ConfirmIntegrationConnectionInput): ParsedConfirmation {
  if (input.provider !== AZURE_DEVOPS_PROVIDER) {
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
  const id = z.uuid().parse(input.id);
  if (reconnectConnectionId && reconnectConnectionId !== id) {
    throw new RangeError("A reconnect must retain the exact connection identity.");
  }
  if ((reconnectConnectionId === undefined) !== (expectedGrantRevision === undefined)) {
    throw new RangeError("A reconnect must name the expected grant revision.");
  }
  return {
    ...input,
    id,
    providerInstance: azureDevOpsProviderInstanceSchema.parse(input.providerInstance),
    providerSubjectHash,
    providerSubjectKeyVersion,
    providerSubjectCandidates,
    providerAccountHash,
    providerAccountKeyVersion,
    providerAccountCandidates,
    accountLabel: z.string().trim().min(1).max(100).parse(input.accountLabel),
    grantedScopes: normalizeGrantedScopes(input.grantedScopes),
    secret: secretEnvelopeSchema.parse(input.secret),
    accessTokenExpiresAt,
    refreshTokenExpiresAt,
    reconnectConnectionId,
    expectedGrantRevision,
    now
  };
}

function projectionColumns() {
  return {
    ...getTableColumns(integrationConnections),
    provider: integrationProviderSubjects.provider,
    providerInstance: integrationProviderSubjects.providerInstance,
    providerSubjectHash: integrationProviderSubjects.providerSubjectHash,
    providerSubjectKeyVersion: integrationProviderSubjects.providerSubjectKeyVersion
  };
}

async function readConnection(
  database: Database,
  ownerId: string,
  connectionId: string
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
    .where(
      and(
        eq(integrationConnections.ownerId, ownerId),
        eq(integrationConnections.id, connectionId),
        eq(integrationProviderSubjects.provider, AZURE_DEVOPS_PROVIDER)
      )
    )
    .limit(1);
  return (connection as IntegrationConnectionProjection | undefined) ?? null;
}

async function saveConnection(
  database: Database,
  ownerId: string,
  input: ParsedConfirmation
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
      const replayed = await readConnection(database, ownerId, existing.id);
      if (!replayed) throw new IntegrationConnectionError("conflict");
      return { connection: replayed, replayed: true };
    }
    if (!input.reconnectConnectionId) {
      const replayed = await readConnection(database, ownerId, existing.id);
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
    health: "healthy" as const,
    state: null,
    statusReason: null,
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
          eq(integrationConnections.grantRevision, input.expectedGrantRevision)
        )
      )
      .returning({ id: integrationConnections.id });
    if (!updated) throw new IntegrationConnectionError("conflict");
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
  const connection = await readConnection(database, ownerId, input.id);
  if (!connection) throw new IntegrationConnectionError("conflict");
  return { connection, replayed: false };
}

export function createIntegrationConnectionRepository(database: Database = getDb()) {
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
        .where(
          and(
            eq(integrationConnections.ownerId, ownerId),
            eq(integrationProviderSubjects.provider, AZURE_DEVOPS_PROVIDER)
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
        z.uuid().parse(connectionIdValue)
      );
    },

    async findConnectionByProviderSubjectHashes(input: {
      ownerId: string;
      provider: typeof AZURE_DEVOPS_PROVIDER;
      providerInstance: string;
      providerSubjectCandidates: readonly IntegrationProviderIdentityHash[];
    }): Promise<IntegrationConnectionIdentityClaim | null> {
      if (input.provider !== AZURE_DEVOPS_PROVIDER) {
        throw new RangeError("The integration provider is invalid.");
      }
      const ownerId = z.uuid().parse(input.ownerId);
      const providerInstance = azureDevOpsProviderInstanceSchema.parse(input.providerInstance);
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
      const parsed = parseConfirmation(input);
      return database.transaction((transaction) =>
        saveConnection(transaction as unknown as Database, ownerId, parsed)
      );
    },

    async createOAuthTransaction(
      ownerIdValue: string,
      input: CreateIntegrationOAuthTransactionInput
    ): Promise<IntegrationOAuthTransaction> {
      const ownerId = z.uuid().parse(ownerIdValue);
      if (input.provider !== AZURE_DEVOPS_PROVIDER) {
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
        const expected = expectedConnectionId
          ? await readConnection(scoped, ownerId, expectedConnectionId)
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
            eq(integrationOAuthTransactions.provider, AZURE_DEVOPS_PROVIDER),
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
      const confirmation = parseConfirmation(input);
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        const [oauth] = await scoped
          .select()
          .from(integrationOAuthTransactions)
          .where(
            and(
              eq(integrationOAuthTransactions.ownerId, ownerId),
              eq(integrationOAuthTransactions.id, transactionId),
              eq(integrationOAuthTransactions.provider, AZURE_DEVOPS_PROVIDER)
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
          saved = await saveConnection(scoped, ownerId, confirmation);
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
              eq(integrationOAuthTransactions.provider, AZURE_DEVOPS_PROVIDER)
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
              eq(integrationOAuthTransactions.provider, AZURE_DEVOPS_PROVIDER),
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
            eq(integrationOAuthTransactions.provider, AZURE_DEVOPS_PROVIDER),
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
          .where(lt(integrationOAuthTransactions.expiresAt, now))
          .orderBy(
            asc(integrationOAuthTransactions.expiresAt),
            asc(integrationOAuthTransactions.id)
          )
          .limit(limit);
        if (candidates.length === 0) return 0;
        const deleted = await scoped
          .delete(integrationOAuthTransactions)
          .where(
            inArray(
              integrationOAuthTransactions.id,
              candidates.map(({ id }) => id)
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
                   and subject.provider = ${AZURE_DEVOPS_PROVIDER}
              )`
            )
          )
          .returning({ providerSubjectId: integrationConnections.providerSubjectId });
        if (!deleted) return false;
        await scoped.delete(integrationProviderSubjects).where(
          and(
            eq(integrationProviderSubjects.ownerId, ownerId),
            eq(integrationProviderSubjects.id, deleted.providerSubjectId),
            eq(integrationProviderSubjects.provider, AZURE_DEVOPS_PROVIDER),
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
