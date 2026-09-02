import { and, asc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  calendarAccountDeletionFences,
  externalDraftCommands,
  externalDraftReceipts,
  gmailCaptureReceipts,
  gmailMessageSourceProjections,
  integrationConnections,
  integrationOAuthTransactions,
  integrationProviderSubjects,
  integrationSourceResources,
  integrationSourceMutationReceipts,
  taskIntegrationSourceLinks,
  tasks,
  type ExternalDraftCommand,
  type ExternalDraftReceipt
} from "../schema";

export const EXTERNAL_DRAFT_COMMAND_RETENTION_MAX_MILLISECONDS = 7 * 24 * 60 * 60_000;
export const EXTERNAL_DRAFT_COMMAND_PURGE_LIMIT = 500;
// Base64url without padding needs 1,398,102 characters for the application
// contract's maximum 1,048,576-byte encrypted plaintext.
export const EXTERNAL_DRAFT_COMMAND_CIPHERTEXT_MAX_CHARACTERS = 1_398_102;

const uuidSchema = z.uuid().transform((value) => value.toLowerCase());
const providerSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const keyVersionSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/);
const encryptedCommandSchema = z
  .object({
    ciphertext: z
      .string()
      .min(16)
      .max(EXTERNAL_DRAFT_COMMAND_CIPHERTEXT_MAX_CHARACTERS)
      .regex(/^[A-Za-z0-9_-]+$/),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
    authTag: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
    keyVersion: keyVersionSchema
  })
  .strict();

function isSafeProviderDraftUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port
    );
  } catch {
    return false;
  }
}

function containsUnsafeProviderDraftIdCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    if (codePoint <= 0x1f || codePoint === 0x7f) return true;
  }
  return false;
}

const providerDraftUrlSchema = z
  .url()
  .max(2_048)
  .refine(isSafeProviderDraftUrl, "Expected a safe provider-owned draft URL.");

const prepareExternalDraftCommandInputSchema = z
  .object({
    idempotencyKey: uuidSchema,
    requestDigest: digestSchema,
    provider: providerSchema,
    providerSubjectId: uuidSchema,
    connectionId: uuidSchema,
    connectionGrantRevision: z.number().int().positive(),
    taskId: uuidSchema,
    taskVersion: z.number().int().nonnegative(),
    previewRevision: z.number().int().positive(),
    previewDigest: digestSchema,
    contentDigest: digestSchema,
    encryptedCommand: encryptedCommandSchema,
    payloadExpiresAt: z.date(),
    now: z.date()
  })
  .strict()
  .superRefine(({ now, payloadExpiresAt }, context) => {
    const retentionMilliseconds = payloadExpiresAt.getTime() - now.getTime();
    if (
      retentionMilliseconds < 60_000 ||
      retentionMilliseconds > EXTERNAL_DRAFT_COMMAND_RETENTION_MAX_MILLISECONDS
    ) {
      context.addIssue({
        code: "custom",
        message: "The encrypted draft command retention window is invalid.",
        path: ["payloadExpiresAt"]
      });
    }
  });

const externalDraftCommandKeySchema = z
  .object({
    idempotencyKey: uuidSchema,
    requestDigest: digestSchema,
    now: z.date()
  })
  .strict();

const lookupExternalDraftCommandInputSchema = z
  .object({
    idempotencyKey: uuidSchema,
    requestDigest: digestSchema,
    taskId: uuidSchema,
    taskVersion: z.number().int().nonnegative(),
    connectionId: uuidSchema,
    connectionGrantRevision: z.number().int().positive(),
    previewRevision: z.number().int().positive(),
    previewDigest: digestSchema
  })
  .strict();

const acknowledgeExternalDraftCommandInputSchema = externalDraftCommandKeySchema
  .omit({ now: true })
  .extend({
    providerDraftId: z
      .string()
      .trim()
      .min(1)
      .max(512)
      .refine((value) => !containsUnsafeProviderDraftIdCharacter(value)),
    externalUrl: providerDraftUrlSchema.nullable(),
    recordedAt: z.date()
  })
  .strict();

const uncertainExternalDraftCommandInputSchema = externalDraftCommandKeySchema
  .omit({ now: true })
  .extend({ recordedAt: z.date() })
  .strict();

export type PrepareExternalDraftCommandInput = z.output<
  typeof prepareExternalDraftCommandInputSchema
>;
export type AcknowledgeExternalDraftCommandInput = z.output<
  typeof acknowledgeExternalDraftCommandInputSchema
>;
export type UncertainExternalDraftCommandInput = z.output<
  typeof uncertainExternalDraftCommandInputSchema
>;
export type LookupExternalDraftCommandInput = z.output<
  typeof lookupExternalDraftCommandInputSchema
>;

export type ExternalDraftCommandDecision =
  | Readonly<{ kind: "command"; state: ExternalDraftCommand["state"] }>
  | Readonly<{ kind: "receipt"; receipt: ExternalDraftReceipt }>
  | Readonly<{ kind: "conflict" }>;

export type ExternalDraftDispatchDecision =
  Readonly<{ kind: "dispatch" }> | ExternalDraftCommandDecision;

export type ExternalDraftPersistenceErrorCode =
  "conflict" | "connection_not_found" | "invalid_state" | "task_not_found";

export class ExternalDraftPersistenceError extends Error {
  constructor(readonly code: ExternalDraftPersistenceErrorCode) {
    super("External draft persistence operation failed.");
    this.name = "ExternalDraftPersistenceError";
  }
}

type ExternalDraftRepositoryTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type ExternalDraftRepositoryDatabase = Database | ExternalDraftRepositoryTransaction;

async function lockOwner(
  database: ExternalDraftRepositoryDatabase,
  ownerId: string
): Promise<void> {
  await database.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 47))`);
}

async function lockIntegrationOwner(
  database: ExternalDraftRepositoryDatabase,
  ownerId: string
): Promise<void> {
  await database.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`);
}

async function assertNoActiveOwnerDeletionFence(
  database: ExternalDraftRepositoryDatabase,
  ownerId: string,
  now: Date
): Promise<void> {
  // Calendar owns the durable account-deletion fence and serializes changes to
  // it with salt 19. Holding the same lock through command insertion closes the
  // gap between a service precheck and the durable write.
  await database.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`);
  const [fence] = await database
    .select({ ownerId: calendarAccountDeletionFences.ownerId })
    .from(calendarAccountDeletionFences)
    .where(
      and(
        eq(calendarAccountDeletionFences.ownerId, ownerId),
        gt(calendarAccountDeletionFences.claimExpiresAt, now)
      )
    )
    .limit(1);
  if (fence) throw new ExternalDraftPersistenceError("conflict");
}

async function readCommand(
  database: ExternalDraftRepositoryDatabase,
  ownerId: string,
  idempotencyKey: string,
  lock = false
): Promise<ExternalDraftCommand | null> {
  let query = database
    .select()
    .from(externalDraftCommands)
    .where(
      and(
        eq(externalDraftCommands.ownerId, ownerId),
        eq(externalDraftCommands.idempotencyKey, idempotencyKey)
      )
    )
    .limit(1);
  if (lock) query = query.for("update") as typeof query;
  const [command] = await query;
  return command ?? null;
}

async function readReceipt(
  database: ExternalDraftRepositoryDatabase,
  ownerId: string,
  idempotencyKey: string
): Promise<ExternalDraftReceipt | null> {
  const [receipt] = await database
    .select()
    .from(externalDraftReceipts)
    .where(
      and(
        eq(externalDraftReceipts.ownerId, ownerId),
        eq(externalDraftReceipts.idempotencyKey, idempotencyKey)
      )
    )
    .limit(1);
  return receipt ?? null;
}

function sameCommandBinding(
  retained: ExternalDraftCommand | ExternalDraftReceipt,
  input: {
    requestDigest: string;
    provider?: string;
    providerSubjectId?: string;
    connectionId?: string;
    connectionGrantRevision?: number;
    taskId?: string;
    taskVersion?: number;
    previewRevision?: number;
    previewDigest?: string;
    contentDigest?: string;
  }
): boolean {
  return (
    retained.requestDigest === input.requestDigest &&
    (input.provider === undefined || retained.provider === input.provider) &&
    (input.providerSubjectId === undefined ||
      retained.providerSubjectId === input.providerSubjectId) &&
    (input.connectionId === undefined || retained.connectionId === input.connectionId) &&
    (input.connectionGrantRevision === undefined ||
      retained.connectionGrantRevision === input.connectionGrantRevision) &&
    (input.taskId === undefined || retained.taskId === input.taskId) &&
    (input.taskVersion === undefined || retained.taskVersion === input.taskVersion) &&
    (input.previewRevision === undefined || retained.previewRevision === input.previewRevision) &&
    (input.previewDigest === undefined || retained.previewDigest === input.previewDigest) &&
    (input.contentDigest === undefined || retained.contentDigest === input.contentDigest)
  );
}

function monotonicCommandTimestamp(command: ExternalDraftCommand, candidate: Date): Date {
  const lowerBound = Math.max(
    command.createdAt.getTime(),
    command.updatedAt.getTime(),
    command.dispatchStartedAt?.getTime() ?? Number.NEGATIVE_INFINITY
  );
  return candidate.getTime() >= lowerBound ? candidate : new Date(lowerBound);
}

function existingDecision(
  command: ExternalDraftCommand | null,
  receipt: ExternalDraftReceipt | null,
  input: { requestDigest: string } & Partial<PrepareExternalDraftCommandInput>
): ExternalDraftCommandDecision | null {
  if (receipt) {
    return sameCommandBinding(receipt, input) ? { kind: "receipt", receipt } : { kind: "conflict" };
  }
  if (!command) return null;
  return sameCommandBinding(command, input)
    ? { kind: "command", state: command.state }
    : { kind: "conflict" };
}

async function insertReceipt(
  database: ExternalDraftRepositoryDatabase,
  command: ExternalDraftCommand,
  input:
    | Readonly<{
        status: "creation_uncertain";
        providerDraftId: null;
        providerDraftUrl: null;
        recordedAt: Date;
      }>
    | Readonly<{
        status: "provider_acknowledged";
        providerDraftId: string;
        providerDraftUrl: string | null;
        recordedAt: Date;
      }>
): Promise<ExternalDraftReceipt> {
  const [created] = await database
    .insert(externalDraftReceipts)
    .values({
      ownerId: command.ownerId,
      idempotencyKey: command.idempotencyKey,
      provider: command.provider,
      providerSubjectId: command.providerSubjectId,
      connectionId: command.connectionId,
      connectionGrantRevision: command.connectionGrantRevision,
      taskId: command.taskId,
      taskVersion: command.taskVersion,
      previewRevision: command.previewRevision,
      previewDigest: command.previewDigest,
      contentDigest: command.contentDigest,
      requestDigest: command.requestDigest,
      status: input.status,
      providerDraftId: input.providerDraftId,
      providerDraftUrl: input.providerDraftUrl,
      recordedAt: input.recordedAt,
      createdAt: input.recordedAt
    })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  const retained = await readReceipt(database, command.ownerId, command.idempotencyKey);
  if (!retained || !sameCommandBinding(retained, command)) {
    throw new ExternalDraftPersistenceError("conflict");
  }
  return retained;
}

async function assertOwnedBinding(
  database: ExternalDraftRepositoryDatabase,
  ownerId: string,
  input: PrepareExternalDraftCommandInput
): Promise<void> {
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
        eq(integrationConnections.id, input.connectionId),
        eq(integrationConnections.providerSubjectId, input.providerSubjectId),
        eq(integrationConnections.grantRevision, input.connectionGrantRevision),
        eq(integrationProviderSubjects.provider, input.provider)
      )
    )
    .limit(1);
  if (!connection) throw new ExternalDraftPersistenceError("connection_not_found");

  const [task] = await database
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.ownerId, ownerId),
        eq(tasks.id, input.taskId),
        eq(tasks.version, input.taskVersion)
      )
    )
    // Linearize the reviewed task version with command insertion. Without a
    // row lock, a concurrent task mutation could commit after this version
    // check but before the encrypted command becomes durable.
    .for("update")
    .limit(1);
  if (!task) throw new ExternalDraftPersistenceError("task_not_found");
}

export function createExternalDraftRepository(database: Database = getDb()) {
  return {
    async getReceipt(
      ownerIdValue: string,
      idempotencyKeyValue: string
    ): Promise<ExternalDraftReceipt | null> {
      return readReceipt(
        database,
        uuidSchema.parse(ownerIdValue),
        uuidSchema.parse(idempotencyKeyValue)
      );
    },

    async lookup(
      ownerIdValue: string,
      inputValue: LookupExternalDraftCommandInput
    ): Promise<ExternalDraftCommandDecision | null> {
      const ownerId = uuidSchema.parse(ownerIdValue);
      const input = lookupExternalDraftCommandInputSchema.parse(inputValue);
      const receipt = await readReceipt(database, ownerId, input.idempotencyKey);
      const command = receipt ? null : await readCommand(database, ownerId, input.idempotencyKey);
      return existingDecision(command, receipt, input);
    },

    async prepare(
      ownerIdValue: string,
      inputValue: PrepareExternalDraftCommandInput
    ): Promise<ExternalDraftCommandDecision> {
      const ownerId = uuidSchema.parse(ownerIdValue);
      const input = prepareExternalDraftCommandInputSchema.parse(inputValue);
      return database.transaction(async (transaction) => {
        await lockOwner(transaction, ownerId);
        await assertNoActiveOwnerDeletionFence(transaction, ownerId, input.now);
        const receipt = await readReceipt(transaction, ownerId, input.idempotencyKey);
        const command = await readCommand(transaction, ownerId, input.idempotencyKey, true);
        const retained = existingDecision(command, receipt, input);
        if (retained) return retained;

        await assertOwnedBinding(transaction, ownerId, input);
        const [created] = await transaction
          .insert(externalDraftCommands)
          .values({
            ownerId,
            idempotencyKey: input.idempotencyKey,
            provider: input.provider,
            providerSubjectId: input.providerSubjectId,
            connectionId: input.connectionId,
            connectionGrantRevision: input.connectionGrantRevision,
            taskId: input.taskId,
            taskVersion: input.taskVersion,
            previewRevision: input.previewRevision,
            previewDigest: input.previewDigest,
            contentDigest: input.contentDigest,
            requestDigest: input.requestDigest,
            state: "retryable_before_dispatch",
            commandCiphertext: input.encryptedCommand.ciphertext,
            commandNonce: input.encryptedCommand.nonce,
            commandAuthTag: input.encryptedCommand.authTag,
            commandKeyVersion: input.encryptedCommand.keyVersion,
            payloadExpiresAt: input.payloadExpiresAt,
            createdAt: input.now,
            updatedAt: input.now
          })
          .onConflictDoNothing()
          .returning({ state: externalDraftCommands.state });
        if (!created) {
          const concurrentReceipt = await readReceipt(transaction, ownerId, input.idempotencyKey);
          const concurrentCommand = await readCommand(
            transaction,
            ownerId,
            input.idempotencyKey,
            true
          );
          return (
            existingDecision(concurrentCommand, concurrentReceipt, input) ?? { kind: "conflict" }
          );
        }
        return { kind: "command", state: created.state };
      });
    },

    async beginDispatch(
      ownerIdValue: string,
      inputValue: { idempotencyKey: string; requestDigest: string; now: Date }
    ): Promise<ExternalDraftDispatchDecision> {
      const ownerId = uuidSchema.parse(ownerIdValue);
      const input = externalDraftCommandKeySchema.parse(inputValue);
      return database.transaction(async (transaction) => {
        await lockOwner(transaction, ownerId);
        const receipt = await readReceipt(transaction, ownerId, input.idempotencyKey);
        const command = await readCommand(transaction, ownerId, input.idempotencyKey, true);
        const retained = existingDecision(command, receipt, input);
        if (retained?.kind === "conflict") return retained;
        if (receipt) return { kind: "receipt", receipt };
        if (!command) return { kind: "conflict" };
        if (command.state !== "retryable_before_dispatch") {
          return { kind: "command", state: command.state };
        }
        if (command.payloadExpiresAt <= input.now) {
          await transaction
            .delete(externalDraftCommands)
            .where(
              and(
                eq(externalDraftCommands.ownerId, ownerId),
                eq(externalDraftCommands.idempotencyKey, input.idempotencyKey),
                eq(externalDraftCommands.requestDigest, input.requestDigest),
                eq(externalDraftCommands.state, "retryable_before_dispatch")
              )
            );
          return { kind: "conflict" };
        }

        const dispatchStartedAt = monotonicCommandTimestamp(command, input.now);

        const [started] = await transaction
          .update(externalDraftCommands)
          .set({ state: "dispatching", dispatchStartedAt, updatedAt: dispatchStartedAt })
          .where(
            and(
              eq(externalDraftCommands.ownerId, ownerId),
              eq(externalDraftCommands.idempotencyKey, input.idempotencyKey),
              eq(externalDraftCommands.requestDigest, input.requestDigest),
              eq(externalDraftCommands.state, "retryable_before_dispatch")
            )
          )
          .returning({ idempotencyKey: externalDraftCommands.idempotencyKey });
        return started ? { kind: "dispatch" } : { kind: "conflict" };
      });
    },

    async acknowledge(
      ownerIdValue: string,
      inputValue: AcknowledgeExternalDraftCommandInput
    ): Promise<ExternalDraftReceipt> {
      const ownerId = uuidSchema.parse(ownerIdValue);
      const input = acknowledgeExternalDraftCommandInputSchema.parse(inputValue);
      return database.transaction(async (transaction) => {
        await lockOwner(transaction, ownerId);
        const retained = await readReceipt(transaction, ownerId, input.idempotencyKey);
        if (retained) {
          if (!sameCommandBinding(retained, input)) {
            throw new ExternalDraftPersistenceError("conflict");
          }
          return retained;
        }
        const command = await readCommand(transaction, ownerId, input.idempotencyKey, true);
        if (!command || !sameCommandBinding(command, input)) {
          throw new ExternalDraftPersistenceError("conflict");
        }
        if (command.state !== "dispatching") {
          throw new ExternalDraftPersistenceError("invalid_state");
        }
        const recordedAt = monotonicCommandTimestamp(command, input.recordedAt);
        const receipt = await insertReceipt(transaction, command, {
          status: "provider_acknowledged",
          providerDraftId: input.providerDraftId,
          providerDraftUrl: input.externalUrl,
          recordedAt
        });
        await transaction
          .update(externalDraftCommands)
          .set({ state: "provider_acknowledged", updatedAt: recordedAt })
          .where(
            and(
              eq(externalDraftCommands.ownerId, ownerId),
              eq(externalDraftCommands.idempotencyKey, input.idempotencyKey),
              eq(externalDraftCommands.state, "dispatching")
            )
          );
        return receipt;
      });
    },

    async markCreationUncertain(
      ownerIdValue: string,
      inputValue: UncertainExternalDraftCommandInput
    ): Promise<ExternalDraftReceipt> {
      const ownerId = uuidSchema.parse(ownerIdValue);
      const input = uncertainExternalDraftCommandInputSchema.parse(inputValue);
      return database.transaction(async (transaction) => {
        await lockOwner(transaction, ownerId);
        const retained = await readReceipt(transaction, ownerId, input.idempotencyKey);
        if (retained) {
          if (!sameCommandBinding(retained, input)) {
            throw new ExternalDraftPersistenceError("conflict");
          }
          return retained;
        }
        const command = await readCommand(transaction, ownerId, input.idempotencyKey, true);
        if (!command || !sameCommandBinding(command, input)) {
          throw new ExternalDraftPersistenceError("conflict");
        }
        if (command.state !== "dispatching") {
          throw new ExternalDraftPersistenceError("invalid_state");
        }
        const recordedAt = monotonicCommandTimestamp(command, input.recordedAt);
        const receipt = await insertReceipt(transaction, command, {
          status: "creation_uncertain",
          providerDraftId: null,
          providerDraftUrl: null,
          recordedAt
        });
        await transaction
          .update(externalDraftCommands)
          .set({ state: "creation_uncertain", updatedAt: recordedAt })
          .where(
            and(
              eq(externalDraftCommands.ownerId, ownerId),
              eq(externalDraftCommands.idempotencyKey, input.idempotencyKey),
              eq(externalDraftCommands.state, "dispatching")
            )
          );
        return receipt;
      });
    },

    async markRetryableBeforeDispatch(
      ownerIdValue: string,
      inputValue: { idempotencyKey: string; requestDigest: string; now: Date }
    ): Promise<boolean> {
      const ownerId = uuidSchema.parse(ownerIdValue);
      const input = externalDraftCommandKeySchema.parse(inputValue);
      return database.transaction(async (transaction) => {
        await lockOwner(transaction, ownerId);
        if (await readReceipt(transaction, ownerId, input.idempotencyKey)) return false;
        const command = await readCommand(transaction, ownerId, input.idempotencyKey, true);
        if (
          !command ||
          command.requestDigest !== input.requestDigest ||
          command.state !== "dispatching"
        ) {
          return false;
        }
        const updatedAt = monotonicCommandTimestamp(command, input.now);
        const [released] = await transaction
          .update(externalDraftCommands)
          .set({
            state: "retryable_before_dispatch",
            dispatchStartedAt: null,
            updatedAt
          })
          .where(
            and(
              eq(externalDraftCommands.ownerId, ownerId),
              eq(externalDraftCommands.idempotencyKey, input.idempotencyKey),
              eq(externalDraftCommands.requestDigest, input.requestDigest),
              eq(externalDraftCommands.state, "dispatching")
            )
          )
          .returning({ idempotencyKey: externalDraftCommands.idempotencyKey });
        return Boolean(released);
      });
    },

    async purgeExpiredCommands(
      ownerIdValue: string,
      inputValue: { now: Date; limit?: number }
    ): Promise<{ purged: number; settledUncertain: number }> {
      const ownerId = uuidSchema.parse(ownerIdValue);
      const input = z
        .object({
          now: z.date(),
          limit: z.number().int().min(1).max(EXTERNAL_DRAFT_COMMAND_PURGE_LIMIT).default(100)
        })
        .strict()
        .parse(inputValue);
      return database.transaction(async (transaction) => {
        await lockOwner(transaction, ownerId);
        const expired = await transaction
          .select()
          .from(externalDraftCommands)
          .where(
            and(
              eq(externalDraftCommands.ownerId, ownerId),
              lte(externalDraftCommands.payloadExpiresAt, input.now)
            )
          )
          .orderBy(
            asc(externalDraftCommands.payloadExpiresAt),
            asc(externalDraftCommands.idempotencyKey)
          )
          .limit(input.limit)
          .for("update");

        let settledUncertain = 0;
        for (const command of expired) {
          const retained = await readReceipt(transaction, ownerId, command.idempotencyKey);
          if (retained && !sameCommandBinding(retained, command)) {
            throw new ExternalDraftPersistenceError("conflict");
          }
          if (command.state !== "retryable_before_dispatch" && !retained) {
            await insertReceipt(transaction, command, {
              status: "creation_uncertain",
              providerDraftId: null,
              providerDraftUrl: null,
              recordedAt: input.now
            });
            settledUncertain += 1;
          }
        }

        const idempotencyKeys = expired.map(({ idempotencyKey }) => idempotencyKey);
        if (idempotencyKeys.length > 0) {
          await transaction
            .delete(externalDraftCommands)
            .where(
              and(
                eq(externalDraftCommands.ownerId, ownerId),
                inArray(externalDraftCommands.idempotencyKey, idempotencyKeys)
              )
            );
        }
        return { purged: idempotencyKeys.length, settledUncertain };
      });
    },

    async purgeExpiredCommandsGlobally(inputValue: {
      now: Date;
      limit?: number;
    }): Promise<{ purged: number; settledUncertain: number }> {
      const input = z
        .object({
          now: z.date(),
          limit: z.number().int().min(1).max(EXTERNAL_DRAFT_COMMAND_PURGE_LIMIT).default(100)
        })
        .strict()
        .parse(inputValue);
      return database.transaction(async (transaction) => {
        const expired = await transaction
          .select()
          .from(externalDraftCommands)
          .where(lte(externalDraftCommands.payloadExpiresAt, input.now))
          .orderBy(
            asc(externalDraftCommands.payloadExpiresAt),
            asc(externalDraftCommands.ownerId),
            asc(externalDraftCommands.idempotencyKey)
          )
          .limit(input.limit)
          .for("update", { skipLocked: true });

        let purged = 0;
        let settledUncertain = 0;
        for (const command of expired) {
          const retained = await readReceipt(transaction, command.ownerId, command.idempotencyKey);
          if (retained && !sameCommandBinding(retained, command)) {
            throw new ExternalDraftPersistenceError("conflict");
          }
          if (command.state !== "retryable_before_dispatch" && !retained) {
            await insertReceipt(transaction, command, {
              status: "creation_uncertain",
              providerDraftId: null,
              providerDraftUrl: null,
              recordedAt: input.now
            });
            settledUncertain += 1;
          }
          const [deleted] = await transaction
            .delete(externalDraftCommands)
            .where(
              and(
                eq(externalDraftCommands.ownerId, command.ownerId),
                eq(externalDraftCommands.idempotencyKey, command.idempotencyKey)
              )
            )
            .returning({ idempotencyKey: externalDraftCommands.idempotencyKey });
          if (deleted) purged += 1;
        }
        return { purged, settledUncertain };
      });
    },

    async purgeConnectionCommands(
      ownerIdValue: string,
      connectionIdValue: string,
      nowValue: Date
    ): Promise<{ purged: number; settledUncertain: number }> {
      const ownerId = uuidSchema.parse(ownerIdValue);
      const connectionId = uuidSchema.parse(connectionIdValue);
      const now = z.date().parse(nowValue);
      return database.transaction(async (transaction) => {
        await lockOwner(transaction, ownerId);
        const commands = await transaction
          .select()
          .from(externalDraftCommands)
          .where(
            and(
              eq(externalDraftCommands.ownerId, ownerId),
              eq(externalDraftCommands.connectionId, connectionId)
            )
          )
          .orderBy(asc(externalDraftCommands.idempotencyKey))
          .for("update");

        let settledUncertain = 0;
        for (const command of commands) {
          const retained = await readReceipt(transaction, ownerId, command.idempotencyKey);
          if (retained && !sameCommandBinding(retained, command)) {
            throw new ExternalDraftPersistenceError("conflict");
          }
          if (command.state !== "retryable_before_dispatch" && !retained) {
            await insertReceipt(transaction, command, {
              status: "creation_uncertain",
              providerDraftId: null,
              providerDraftUrl: null,
              recordedAt: now
            });
            settledUncertain += 1;
          }
        }

        const idempotencyKeys = commands.map(({ idempotencyKey }) => idempotencyKey);
        if (idempotencyKeys.length > 0) {
          await transaction
            .delete(externalDraftCommands)
            .where(
              and(
                eq(externalDraftCommands.ownerId, ownerId),
                inArray(externalDraftCommands.idempotencyKey, idempotencyKeys)
              )
            );
        }
        return { purged: idempotencyKeys.length, settledUncertain };
      });
    },

    async purgeConnectionWithCommands(
      ownerIdValue: string,
      connectionIdValue: string,
      providerValue: string,
      nowValue: Date
    ): Promise<{
      connectionDeleted: boolean;
      purged: number;
      settledUncertain: number;
    }> {
      const ownerId = uuidSchema.parse(ownerIdValue);
      const connectionId = uuidSchema.parse(connectionIdValue);
      const provider = providerSchema.parse(providerValue);
      const now = z.date().parse(nowValue);
      return database.transaction(async (transaction) => {
        // Command preparation uses this same owner lock. Holding it through
        // connection deletion closes the cleanup/delete insertion window.
        await lockOwner(transaction, ownerId);
        const [connection] = await transaction
          .select({ providerSubjectId: integrationConnections.providerSubjectId })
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
          .limit(1)
          .for("update", { of: integrationConnections });
        if (!connection) {
          return { connectionDeleted: false, purged: 0, settledUncertain: 0 };
        }

        const commands = await transaction
          .select()
          .from(externalDraftCommands)
          .where(
            and(
              eq(externalDraftCommands.ownerId, ownerId),
              eq(externalDraftCommands.connectionId, connectionId)
            )
          )
          .orderBy(asc(externalDraftCommands.idempotencyKey))
          .for("update");

        let settledUncertain = 0;
        for (const command of commands) {
          const retained = await readReceipt(transaction, ownerId, command.idempotencyKey);
          if (retained && !sameCommandBinding(retained, command)) {
            throw new ExternalDraftPersistenceError("conflict");
          }
          if (command.state !== "retryable_before_dispatch" && !retained) {
            await insertReceipt(transaction, command, {
              status: "creation_uncertain",
              providerDraftId: null,
              providerDraftUrl: null,
              recordedAt: now
            });
            settledUncertain += 1;
          }
        }

        const idempotencyKeys = commands.map(({ idempotencyKey }) => idempotencyKey);
        if (idempotencyKeys.length > 0) {
          await transaction
            .delete(externalDraftCommands)
            .where(
              and(
                eq(externalDraftCommands.ownerId, ownerId),
                inArray(externalDraftCommands.idempotencyKey, idempotencyKeys)
              )
            );
        }
        if (provider === "gmail") {
          await transaction
            .update(gmailMessageSourceProjections)
            .set({
              accountLabel: null,
              subject: "Gmail message",
              replyTo: null,
              rfcMessageId: null,
              references: [],
              backlinkState: "unavailable",
              backlinkUnavailableReason: "account_disconnected",
              version: sql`${gmailMessageSourceProjections.version} + 1`,
              updatedAt: now
            })
            .where(
              and(
                eq(gmailMessageSourceProjections.ownerId, ownerId),
                eq(gmailMessageSourceProjections.connectionId, connectionId),
                eq(gmailMessageSourceProjections.provider, "gmail")
              )
            );
        }
        const [deleted] = await transaction
          .delete(integrationConnections)
          .where(
            and(
              eq(integrationConnections.ownerId, ownerId),
              eq(integrationConnections.id, connectionId),
              eq(integrationConnections.providerSubjectId, connection.providerSubjectId)
            )
          )
          .returning({ providerSubjectId: integrationConnections.providerSubjectId });
        if (!deleted) throw new ExternalDraftPersistenceError("conflict");

        await transaction.delete(integrationProviderSubjects).where(
          and(
            eq(integrationProviderSubjects.ownerId, ownerId),
            eq(integrationProviderSubjects.id, deleted.providerSubjectId),
            eq(integrationProviderSubjects.provider, provider),
            sql`not exists (
              select 1 from ${integrationConnections} connection
               where connection.provider_subject_id = ${deleted.providerSubjectId}
            )`,
            sql`not exists (
              select 1 from ${gmailMessageSourceProjections} projection
               where projection.owner_id = ${ownerId}
                 and projection.provider_subject_id = ${deleted.providerSubjectId}
            )`
          )
        );
        return {
          connectionDeleted: true,
          purged: idempotencyKeys.length,
          settledUncertain
        };
      });
    },

    async purgeOwnerProviderData(
      ownerIdValue: string,
      providerValue: string,
      nowValue: Date
    ): Promise<{
      commandsPurged: number;
      receiptsPurged: number;
      oauthTransactionsPurged: number;
      connectionsPurged: number;
      providerSubjectsPurged: number;
      sourceResourcesPurged: number;
      settledUncertain: number;
    }> {
      const ownerId = uuidSchema.parse(ownerIdValue);
      const provider = providerSchema.parse(providerValue);
      const now = z.date().parse(nowValue);
      return database.transaction(async (transaction) => {
        // Command preparation and exact-connection deletion use this same lock.
        // Holding it until every provider-owned row is gone prevents a new
        // encrypted command from entering the account-deletion transaction.
        await lockOwner(transaction, ownerId);
        // Generic connection and OAuth writes use salt 31. Taking that lock as
        // well makes their already-started transactions serialize before this
        // owner/provider snapshot is deleted.
        await lockIntegrationOwner(transaction, ownerId);
        const commands = await transaction
          .select()
          .from(externalDraftCommands)
          .where(
            and(
              eq(externalDraftCommands.ownerId, ownerId),
              eq(externalDraftCommands.provider, provider)
            )
          )
          .orderBy(asc(externalDraftCommands.idempotencyKey))
          .for("update");

        let settledUncertain = 0;
        for (const command of commands) {
          const retained = await readReceipt(transaction, ownerId, command.idempotencyKey);
          if (retained && !sameCommandBinding(retained, command)) {
            throw new ExternalDraftPersistenceError("conflict");
          }
          if (command.state !== "retryable_before_dispatch" && !retained) {
            await insertReceipt(transaction, command, {
              status: "creation_uncertain",
              providerDraftId: null,
              providerDraftUrl: null,
              recordedAt: monotonicCommandTimestamp(command, now)
            });
            settledUncertain += 1;
          }
        }

        const purgedCommands = await transaction
          .delete(externalDraftCommands)
          .where(
            and(
              eq(externalDraftCommands.ownerId, ownerId),
              eq(externalDraftCommands.provider, provider)
            )
          )
          .returning({ idempotencyKey: externalDraftCommands.idempotencyKey });
        const purgedReceipts = await transaction
          .delete(externalDraftReceipts)
          .where(
            and(
              eq(externalDraftReceipts.ownerId, ownerId),
              eq(externalDraftReceipts.provider, provider)
            )
          )
          .returning({ idempotencyKey: externalDraftReceipts.idempotencyKey });
        const purgedOAuthTransactions = await transaction
          .delete(integrationOAuthTransactions)
          .where(
            and(
              eq(integrationOAuthTransactions.ownerId, ownerId),
              eq(integrationOAuthTransactions.provider, provider)
            )
          )
          .returning({ id: integrationOAuthTransactions.id });
        const purgedConnections = await transaction
          .delete(integrationConnections)
          .where(
            and(
              eq(integrationConnections.ownerId, ownerId),
              sql`exists (
                select 1 from ${integrationProviderSubjects} subject
                 where subject.owner_id = ${ownerId}
                   and subject.id = ${integrationConnections.providerSubjectId}
                   and subject.provider = ${provider}
              )`
            )
          )
          .returning({ id: integrationConnections.id });
        if (provider === "gmail") {
          await transaction.delete(integrationSourceMutationReceipts).where(
            and(
              eq(integrationSourceMutationReceipts.ownerId, ownerId),
              sql`exists (
                  select 1 from ${taskIntegrationSourceLinks} source_link
                   where source_link.owner_id = ${ownerId}
                     and source_link.id = ${integrationSourceMutationReceipts.linkId}
                     and source_link.provider = 'gmail'
                )`
            )
          );
          await transaction
            .delete(gmailCaptureReceipts)
            .where(eq(gmailCaptureReceipts.ownerId, ownerId));
          await transaction
            .delete(taskIntegrationSourceLinks)
            .where(
              and(
                eq(taskIntegrationSourceLinks.ownerId, ownerId),
                eq(taskIntegrationSourceLinks.provider, "gmail")
              )
            );
        }
        const purgedSourceResources = await transaction
          .delete(integrationSourceResources)
          .where(
            and(
              eq(integrationSourceResources.ownerId, ownerId),
              eq(integrationSourceResources.provider, provider)
            )
          )
          .returning({ id: integrationSourceResources.id });
        const purgedProviderSubjects = await transaction
          .delete(integrationProviderSubjects)
          .where(
            and(
              eq(integrationProviderSubjects.ownerId, ownerId),
              eq(integrationProviderSubjects.provider, provider),
              sql`not exists (
                select 1 from ${integrationConnections} connection
                 where connection.owner_id = ${ownerId}
                   and connection.provider_subject_id = ${integrationProviderSubjects.id}
              )`
            )
          )
          .returning({ id: integrationProviderSubjects.id });

        return {
          commandsPurged: purgedCommands.length,
          receiptsPurged: purgedReceipts.length,
          oauthTransactionsPurged: purgedOAuthTransactions.length,
          connectionsPurged: purgedConnections.length,
          providerSubjectsPurged: purgedProviderSubjects.length,
          sourceResourcesPurged: purgedSourceResources.length,
          settledUncertain
        };
      });
    }
  };
}

export type ExternalDraftRepository = ReturnType<typeof createExternalDraftRepository>;
