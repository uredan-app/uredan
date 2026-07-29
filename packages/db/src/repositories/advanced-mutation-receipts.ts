import { and, eq } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import {
  advancedIdempotencyKeySchema,
  advancedMutationResultSchema,
  advancedOperationFingerprintSchema,
  advancedOperationNameSchema,
  type AdvancedMutationResult
} from "../advanced-task-inputs";
import { getDb } from "../client";
import { advancedMutationReceipts, type AdvancedMutationReceipt } from "../schema";
import { lockTaskOwner, runTaskTransaction, type TaskRepositoryDatabase } from "./task-helpers";
import { AdvancedEntityConflictError } from "./advanced-task-helpers";

const advancedMutationKeySchema = z
  .object({
    idempotencyKey: advancedIdempotencyKeySchema,
    operation: advancedOperationNameSchema,
    fingerprint: advancedOperationFingerprintSchema
  })
  .strict();

export type AdvancedMutationKey = z.output<typeof advancedMutationKeySchema>;

export class AdvancedMutationReplayConflictError extends AdvancedEntityConflictError {
  constructor() {
    super("The idempotency key was already used for a different operation.");
    this.name = "AdvancedMutationReplayConflictError";
  }
}

function assertReceiptMatches(receipt: AdvancedMutationReceipt, input: AdvancedMutationKey): void {
  if (receipt.operation !== input.operation || receipt.fingerprint !== input.fingerprint) {
    throw new AdvancedMutationReplayConflictError();
  }
}

export function createAdvancedMutationReceiptRepository<
  TQueryResult extends PgQueryResultHKT = PgQueryResultHKT
>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>
) {
  async function get(
    receiptDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    idempotencyKey: string
  ): Promise<AdvancedMutationReceipt | null> {
    const [receipt] = await receiptDatabase
      .select()
      .from(advancedMutationReceipts)
      .where(
        and(
          eq(advancedMutationReceipts.ownerId, ownerId),
          eq(advancedMutationReceipts.idempotencyKey, idempotencyKey)
        )
      )
      .limit(1);
    return receipt ?? null;
  }

  return {
    async get(ownerId: string, idempotencyKey: string): Promise<AdvancedMutationReceipt | null> {
      return get(database, ownerId, advancedIdempotencyKeySchema.parse(idempotencyKey));
    },

    async executeOnce(
      ownerId: string,
      inputValue: AdvancedMutationKey,
      mutation: (
        transaction: TaskRepositoryDatabase<TQueryResult>
      ) => Promise<AdvancedMutationResult>
    ): Promise<{ replayed: boolean; result: AdvancedMutationResult }> {
      const input = advancedMutationKeySchema.parse(inputValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const existing = await get(transaction, ownerId, input.idempotencyKey);
        if (existing) {
          assertReceiptMatches(existing, input);
          return { replayed: true, result: existing.result };
        }

        const result = advancedMutationResultSchema.parse(await mutation(transaction));
        const [created] = await transaction
          .insert(advancedMutationReceipts)
          .values({
            ownerId,
            idempotencyKey: input.idempotencyKey,
            operation: input.operation,
            fingerprint: input.fingerprint,
            result
          })
          .returning();
        if (!created) throw new AdvancedEntityConflictError("The mutation could not be recorded.");
        return { replayed: false, result: created.result };
      });
    }
  };
}

export type AdvancedMutationReceiptRepository = ReturnType<
  typeof createAdvancedMutationReceiptRepository
>;
