import { z } from "zod";

import { ApplicationError } from "../../errors";

export const LINEAR_RETENTION_OWNER_LIMIT = 4;
export const LINEAR_RETENTION_ROW_LIMIT = 100;
const uuid = z.uuid().transform((value) => value.toLowerCase());
const count = z.number().int().min(0);
export const linearRetentionInputV1Schema = z.object({}).strict();
const claimSchema = z.object({ ownerId: uuid, claimToken: uuid }).strict();
const claimsSchema = z
  .array(claimSchema)
  .max(LINEAR_RETENTION_OWNER_LIMIT)
  .refine((claims) => new Set(claims.map(({ ownerId }) => ownerId)).size === claims.length);
const ownerResultSchema = z
  .object({
    skipped: z.boolean(),
    expiredOAuthTransactions: count.max(LINEAR_RETENTION_ROW_LIMIT),
    expiredObservations: count.max(LINEAR_RETENTION_ROW_LIMIT),
    expiredUnlinkedMetadata: count.max(LINEAR_RETENTION_ROW_LIMIT)
  })
  .strict()
  .refine(
    (value) =>
      !value.skipped ||
      (value.expiredOAuthTransactions === 0 &&
        value.expiredObservations === 0 &&
        value.expiredUnlinkedMetadata === 0)
  );
const backlogSchema = z
  .object({
    pendingOwners: count.max(1000),
    backlogLimited: z.boolean(),
    oldestPendingSeconds: count.max(2147483647)
  })
  .strict();
export const linearRetentionOutputV1Schema = backlogSchema
  .extend({
    claimed: count.max(LINEAR_RETENTION_OWNER_LIMIT),
    processed: count.max(LINEAR_RETENTION_OWNER_LIMIT),
    skipped: count.max(LINEAR_RETENTION_OWNER_LIMIT),
    failed: count.max(LINEAR_RETENTION_OWNER_LIMIT),
    expiredOAuthTransactions: count.max(LINEAR_RETENTION_OWNER_LIMIT * LINEAR_RETENTION_ROW_LIMIT),
    expiredObservations: count.max(LINEAR_RETENTION_OWNER_LIMIT * LINEAR_RETENTION_ROW_LIMIT),
    expiredUnlinkedMetadata: count.max(LINEAR_RETENTION_OWNER_LIMIT * LINEAR_RETENTION_ROW_LIMIT),
    healthy: z.boolean()
  })
  .strict()
  .refine((value) => value.processed + value.skipped + value.failed === value.claimed);

/** Separate from user/browser/MCP authority. Construct only after internal
 * scheduler authentication; this principal authorizes no provider operation. */
export class LinearRetentionPrincipal {
  readonly #trusted = true;
  private constructor() {
    Object.freeze(this);
  }
  static fromTrustedScheduler(): LinearRetentionPrincipal {
    return new LinearRetentionPrincipal();
  }
  isTrusted(): boolean {
    return this.#trusted;
  }
}
export const createTrustedLinearRetentionPrincipal = () =>
  LinearRetentionPrincipal.fromTrustedScheduler();

export interface LinearRetentionPort {
  claimDueOwners(limit: number): Promise<unknown>;
  purgeExpired(ownerId: string, limit: number): Promise<unknown>;
  completeOwner(ownerId: string, claimToken: string): Promise<boolean>;
  backlog(): Promise<unknown>;
}

export function createLinearRetentionApplication(port: LinearRetentionPort) {
  return {
    async run(principal: LinearRetentionPrincipal, input: unknown = {}) {
      if (!(principal instanceof LinearRetentionPrincipal) || !principal.isTrusted()) {
        throw new ApplicationError(
          "AUTHENTICATION_REQUIRED",
          "A trusted scheduled-operation principal is required."
        );
      }
      linearRetentionInputV1Schema.parse(input);
      const claims = claimsSchema.parse(await port.claimDueOwners(LINEAR_RETENTION_OWNER_LIMIT));
      // Independent owner transactions run with fixed concurrency, not one
      // unbounded batch/transaction. No provider adapter or credential port exists.
      const results = await Promise.all(
        claims.map(async ({ ownerId, claimToken }) => {
          let result: z.output<typeof ownerResultSchema> | null = null;
          let failed = false;
          try {
            result = ownerResultSchema.parse(
              await port.purgeExpired(ownerId, LINEAR_RETENTION_ROW_LIMIT)
            );
          } catch {
            failed = true;
          }
          try {
            if (!(await port.completeOwner(ownerId, claimToken))) failed = true;
          } catch {
            failed = true;
          }
          return {
            processed: !failed && result && !result.skipped ? 1 : 0,
            skipped: !failed && result?.skipped ? 1 : 0,
            failed: failed ? 1 : 0,
            expiredOAuthTransactions: result?.expiredOAuthTransactions ?? 0,
            expiredObservations: result?.expiredObservations ?? 0,
            expiredUnlinkedMetadata: result?.expiredUnlinkedMetadata ?? 0
          };
        })
      );
      const totals = results.reduce(
        (total, result) => ({
          processed: total.processed + result.processed,
          skipped: total.skipped + result.skipped,
          failed: total.failed + result.failed,
          expiredOAuthTransactions:
            total.expiredOAuthTransactions + result.expiredOAuthTransactions,
          expiredObservations: total.expiredObservations + result.expiredObservations,
          expiredUnlinkedMetadata: total.expiredUnlinkedMetadata + result.expiredUnlinkedMetadata
        }),
        {
          processed: 0,
          skipped: 0,
          failed: 0,
          expiredOAuthTransactions: 0,
          expiredObservations: 0,
          expiredUnlinkedMetadata: 0
        }
      );
      const backlog = backlogSchema.parse(await port.backlog());
      return linearRetentionOutputV1Schema.parse({
        claimed: claims.length,
        ...totals,
        ...backlog,
        healthy:
          totals.failed === 0 && !backlog.backlogLimited && backlog.oldestPendingSeconds < 86400
      });
    }
  };
}

export const linearRetentionCapabilitySchemasById = {
  "linear.retention.run_v1": {
    input: linearRetentionInputV1Schema,
    output: linearRetentionOutputV1Schema
  }
} as const;
