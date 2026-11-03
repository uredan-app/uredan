import { z } from "zod";

import { ApplicationError } from "../../errors";

const uuid = z.uuid().transform((value) => value.toLowerCase());
const count = z.number().int().min(0).max(8);

export const AZURE_DEVOPS_WORK_SYNC_BATCH_LIMIT = 4;

export const azureDevOpsWorkSyncInputV1Schema = z.object({}).strict();
export const azureDevOpsWorkSyncOutputV1Schema = z
  .object({
    configured: z.boolean(),
    attempted: count,
    confirmed: count,
    partial: count,
    deferred: count,
    failed: count,
    items: z.number().int().min(0).max(100_000),
    healthy: z.boolean()
  })
  .strict()
  .refine(
    (value) => value.attempted === value.confirmed + value.partial + value.deferred + value.failed
  );

const targetsSchema = z
  .array(z.object({ ownerId: uuid, connectionId: uuid }).strict())
  .max(AZURE_DEVOPS_WORK_SYNC_BATCH_LIMIT)
  .refine((items) => new Set(items.map((item) => item.ownerId)).size === items.length)
  .refine((items) => new Set(items.map((item) => item.connectionId)).size === items.length);

const syncResultSchema = z
  .object({
    accountId: uuid,
    status: z.enum(["confirmed", "partial", "coalesced", "deferred", "failed"]),
    items: z.number().int().min(0).max(25_000)
  })
  .strict();

export class AzureDevOpsWorkSyncPrincipal {
  readonly #trusted = true;
  private constructor() {
    Object.freeze(this);
  }
  static fromTrustedScheduler() {
    return new AzureDevOpsWorkSyncPrincipal();
  }
  isTrusted() {
    return this.#trusted;
  }
}

export const createTrustedAzureDevOpsWorkSyncPrincipal = () =>
  AzureDevOpsWorkSyncPrincipal.fromTrustedScheduler();

export interface AzureDevOpsWorkSyncPort {
  configured(): boolean;
  dueTargets(limit: number): Promise<unknown>;
  sync(ownerId: string, connectionId: string): Promise<unknown>;
}

/**
 * Scheduled Azure DevOps observation refresh. It may replace bounded source
 * projections only; it has no task, link, or provider-write authority.
 */
export function createAzureDevOpsWorkSyncApplication(port: AzureDevOpsWorkSyncPort) {
  return {
    async run(principal: AzureDevOpsWorkSyncPrincipal, input: unknown = {}) {
      if (!(principal instanceof AzureDevOpsWorkSyncPrincipal) || !principal.isTrusted())
        throw new ApplicationError(
          "AUTHENTICATION_REQUIRED",
          "A trusted scheduled-operation principal is required."
        );
      azureDevOpsWorkSyncInputV1Schema.parse(input);
      const configured = z.boolean().parse(port.configured());
      const targets = configured
        ? targetsSchema.parse(await port.dueTargets(AZURE_DEVOPS_WORK_SYNC_BATCH_LIMIT))
        : [];
      const totals = { confirmed: 0, partial: 0, deferred: 0, failed: 0, items: 0 };
      // Connections are processed sequentially: each one already serializes its
      // own provider calls, and one bounded worker keeps bursts smooth.
      for (const target of targets) {
        try {
          const result = syncResultSchema.parse(
            await port.sync(target.ownerId, target.connectionId)
          );
          if (result.accountId !== target.connectionId) throw new Error();
          if (result.status === "confirmed") totals.confirmed += 1;
          else if (result.status === "partial") totals.partial += 1;
          else if (result.status === "failed") totals.failed += 1;
          else totals.deferred += 1;
          totals.items += result.items;
        } catch {
          totals.failed += 1;
        }
      }
      return azureDevOpsWorkSyncOutputV1Schema.parse({
        configured,
        attempted: targets.length,
        ...totals,
        healthy: totals.failed === 0
      });
    }
  };
}

export const azureDevOpsWorkSyncCapabilitySchemasById = {
  "azure_devops.work_sync.run_v1": {
    input: azureDevOpsWorkSyncInputV1Schema,
    output: azureDevOpsWorkSyncOutputV1Schema
  }
} as const;
