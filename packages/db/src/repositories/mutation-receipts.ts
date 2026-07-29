import { and, eq } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";

import { getDb } from "../client";
import { mutationReceipts, type MutationReceipt, type MutationReceiptResult } from "../schema";
import {
  mutationReceiptKeyInputSchema,
  mutationReceiptResultSchema,
  recordMutationReceiptInputSchema,
  type MutationReceiptKeyInput,
  type RecordMutationReceiptInput
} from "../task-system-inputs";
import {
  lockTaskOwner,
  runTaskTransaction,
  TaskConflictError,
  type TaskRepositoryDatabase
} from "./task-helpers";

export class MutationReceiptConflictError extends TaskConflictError {
  constructor() {
    super("The mutation ID was already used for a different request.");
    this.name = "MutationReceiptConflictError";
  }
}

export interface MutationExecutionResult {
  replayed: boolean;
  result: MutationReceiptResult;
}

function assertReceiptMatches(receipt: MutationReceipt, input: MutationReceiptKeyInput): void {
  if (receipt.requestHash !== input.requestHash || receipt.operation !== input.operation) {
    throw new MutationReceiptConflictError();
  }
}

export function createMutationReceiptRepository<
  TQueryResult extends PgQueryResultHKT = PgQueryResultHKT
>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>
) {
  async function get(
    receiptDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    mutationId: string
  ): Promise<MutationReceipt | null> {
    const [receipt] = await receiptDatabase
      .select()
      .from(mutationReceipts)
      .where(
        and(eq(mutationReceipts.ownerId, ownerId), eq(mutationReceipts.mutationId, mutationId))
      )
      .limit(1);
    return receipt ?? null;
  }

  async function record(
    receiptDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    input: RecordMutationReceiptInput
  ): Promise<MutationReceipt> {
    const parsed = recordMutationReceiptInputSchema.parse(input);
    const [created] = await receiptDatabase
      .insert(mutationReceipts)
      .values({
        ownerId,
        mutationId: parsed.mutationId,
        requestHash: parsed.requestHash,
        operation: parsed.operation,
        result: parsed.result
      })
      .onConflictDoNothing()
      .returning();
    if (created) return created;

    const existing = await get(receiptDatabase, ownerId, parsed.mutationId);
    if (!existing) {
      throw new TaskConflictError("The mutation receipt could not be recorded.");
    }
    assertReceiptMatches(existing, parsed);
    return existing;
  }

  return {
    async get(ownerId: string, mutationId: string): Promise<MutationReceipt | null> {
      return get(database, ownerId, mutationId);
    },

    async record(ownerId: string, input: RecordMutationReceiptInput): Promise<MutationReceipt> {
      return record(database, ownerId, input);
    },

    async executeOnce(
      ownerId: string,
      input: MutationReceiptKeyInput,
      mutation: (
        transaction: TaskRepositoryDatabase<TQueryResult>
      ) => Promise<MutationReceiptResult>
    ): Promise<MutationExecutionResult> {
      const parsed = mutationReceiptKeyInputSchema.parse(input);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const existing = await get(transaction, ownerId, parsed.mutationId);
        if (existing) {
          assertReceiptMatches(existing, parsed);
          return {
            replayed: true,
            result: existing.result
          };
        }

        const result = mutationReceiptResultSchema.parse(await mutation(transaction));
        const receipt = await record(transaction, ownerId, {
          ...parsed,
          result
        });
        return {
          replayed: false,
          result: receipt.result
        };
      });
    }
  };
}

export type MutationReceiptRepository = ReturnType<typeof createMutationReceiptRepository>;
