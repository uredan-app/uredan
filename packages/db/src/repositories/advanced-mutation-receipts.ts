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

/**
 * Versions that a browser route moved between, each added beside its predecessor with only
 * optional new fields. A request sent before the deploy and retried after it keeps its
 * idempotency key and payload, so both names must settle as one operation: the later
 * version's receipt fingerprint uses the earlier name, and a receipt of either name matches.
 */
const RECEIPT_OPERATION_PREDECESSORS: Readonly<Record<string, string>> = {
  "list_labels.assign_v2": "list_labels.assign",
  "statuses.assign_v4": "statuses.assign_v3"
};

/** The operation name a receipt fingerprint and replay match use for `operation`. */
export function advancedReceiptOperation(operation: string): string {
  return RECEIPT_OPERATION_PREDECESSORS[operation] ?? operation;
}

function assertReceiptMatches(receipt: AdvancedMutationReceipt, input: AdvancedMutationKey): void {
  if (
    advancedReceiptOperation(receipt.operation) !== advancedReceiptOperation(input.operation) ||
    receipt.fingerprint !== input.fingerprint
  ) {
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
