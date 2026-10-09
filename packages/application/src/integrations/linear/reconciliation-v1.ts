import { z } from "zod";
import { ApplicationError } from "../../errors";

const uuid = z.uuid().transform((value) => value.toLowerCase());
const count = z.number().int().min(0).max(4);
const backlogSchema = z
  .object({
    pendingConnections: z.number().int().min(0).max(1000),
    oldestSyncSeconds: z.number().int().min(0).max(2147483647),
    oldestReconciliationSeconds: z.number().int().min(0).max(2147483647),
    backlogLimited: z.boolean()
  })
  .strict();
export const linearReconciliationInputV1Schema = z.object({}).strict();
export const linearReconciliationOutputV1Schema = z
  .object({
    configured: z.boolean(),
    attempted: count,
    confirmed: count,
    deferred: count,
    failed: count,
    resources: z.number().int().min(0).max(30_000),
    ...backlogSchema.shape,
    healthy: z.boolean()
  })
  .strict()
  .refine((value) => value.attempted === value.confirmed + value.deferred + value.failed);
const targetsSchema = z
  .array(z.object({ ownerId: uuid, connectionId: uuid }).strict())
  .max(4)
  .refine((items) => new Set(items.map((item) => item.connectionId)).size === items.length);
const refreshSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("confirmed"),
      accountId: uuid,
      resourceCount: z.number().int().min(0).max(7_500),
      confirmedAt: z.iso.datetime({ offset: true })
    })
    .strict(),
  z
    .object({
      status: z.enum(["coalesced", "deferred"]),
      accountId: uuid,
      retryAt: z.iso.datetime({ offset: true })
    })
    .strict(),
  z.object({ status: z.literal("not_configured"), accountId: uuid }).strict()
]);
export class LinearReconciliationPrincipal {
  readonly #trusted = true;
  private constructor() {
    Object.freeze(this);
  }
  static fromTrustedScheduler() {
    return new LinearReconciliationPrincipal();
  }
  isTrusted() {
    return this.#trusted;
  }
}
export const createTrustedLinearReconciliationPrincipal = () =>
  LinearReconciliationPrincipal.fromTrustedScheduler();
export interface LinearReconciliationPort {
  configured(): boolean;
  claimDueConnections(limit: number): Promise<unknown>;
  refresh(ownerId: string, connectionId: string): Promise<unknown>;
  backlog(): Promise<unknown>;
}
export function createLinearReconciliationApplication(port: LinearReconciliationPort) {
  return {
    async run(principal: LinearReconciliationPrincipal, input: unknown = {}) {
      if (!(principal instanceof LinearReconciliationPrincipal) || !principal.isTrusted())
        throw new ApplicationError(
          "AUTHENTICATION_REQUIRED",
          "A trusted scheduled-operation principal is required."
        );
      linearReconciliationInputV1Schema.parse(input);
      const configured = z.boolean().parse(port.configured());
      const targets = configured ? targetsSchema.parse(await port.claimDueConnections(4)) : [];
      const results = await Promise.all(
        targets.map(async (target) => {
          try {
            const result = refreshSchema.parse(
              await port.refresh(target.ownerId, target.connectionId)
            );
            if (result.accountId !== target.connectionId) throw new Error();
            return {
              confirmed: result.status === "confirmed" ? 1 : 0,
              deferred: result.status === "confirmed" ? 0 : 1,
              failed: 0,
              resources: result.status === "confirmed" ? result.resourceCount : 0
            };
          } catch {
            return { confirmed: 0, deferred: 0, failed: 1, resources: 0 };
          }
        })
      );
      const totals = results.reduce(
        (total, result) => ({
          confirmed: total.confirmed + result.confirmed,
          deferred: total.deferred + result.deferred,
          failed: total.failed + result.failed,
          resources: total.resources + result.resources
        }),
        { confirmed: 0, deferred: 0, failed: 0, resources: 0 }
      );
      const backlog = backlogSchema.parse(
        configured
          ? await port.backlog()
          : {
              pendingConnections: 0,
              oldestSyncSeconds: 0,
              oldestReconciliationSeconds: 0,
              backlogLimited: false
            }
      );
      return linearReconciliationOutputV1Schema.parse({
        configured,
        attempted: targets.length,
        ...totals,
        ...backlog,
        healthy:
          totals.failed === 0 &&
          !backlog.backlogLimited &&
          backlog.oldestSyncSeconds < 3600 &&
          backlog.oldestReconciliationSeconds < 14400
      });
    }
  };
}
export const linearReconciliationCapabilitySchemasById = {
  "linear.reconciliation.run_v1": {
    input: linearReconciliationInputV1Schema,
    output: linearReconciliationOutputV1Schema
  }
} as const;
