import { asc, eq, isNotNull, lte, sql } from "drizzle-orm";

import type { Database } from "../client";
import { getDb } from "../client";
import { subscriptions, type Subscription } from "../schema";

export type SubscriptionPlan = NonNullable<Subscription["plan"]>;
export type ReconciledSubscription = Subscription & {
  stripeSubscriptionId: string;
};

export interface UpsertSubscriptionInput {
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  plan?: SubscriptionPlan | null;
  providerStatus: string;
  currentPeriodEnd?: Date | null;
  cancelAtPeriodEnd?: boolean;
  pastDueSince?: Date | null;
  occurredAt?: Date;
}

export interface ProviderSubscriptionLocator {
  ownerId: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  occurredAt: Date;
}

export type ProviderSubscriptionOutcome =
  | { status: "applied"; ownerId: string; subscription: Subscription }
  | { status: "unchanged"; ownerId: string; subscription: Subscription | null };

export class SubscriptionOwnerUnresolvedError extends Error {
  constructor() {
    super("The provider event does not resolve to a Uredan owner.");
    this.name = "SubscriptionOwnerUnresolvedError";
  }
}

/**
 * Serializes provider writes for one owner. Webhook deliveries arrive
 * concurrently, and each projection must read the record it replaces.
 */
const SUBSCRIPTION_LOCK_SALT = 53;

async function findSubscription(
  database: Database,
  column: typeof subscriptions.stripeSubscriptionId | typeof subscriptions.stripeCustomerId,
  value: string
): Promise<Subscription | null> {
  const [subscription] = await database
    .select()
    .from(subscriptions)
    .where(eq(column, value))
    .limit(1);

  return subscription ?? null;
}

async function upsert(
  database: Database,
  ownerId: string,
  input: UpsertSubscriptionInput
): Promise<Subscription> {
  const now = input.occurredAt ?? new Date();
  const [subscription] = await database
    .insert(subscriptions)
    .values({
      ownerId,
      stripeCustomerId: input.stripeCustomerId,
      stripeSubscriptionId: input.stripeSubscriptionId,
      plan: input.plan,
      providerStatus: input.providerStatus,
      currentPeriodEnd: input.currentPeriodEnd,
      cancelAtPeriodEnd: input.cancelAtPeriodEnd ?? false,
      pastDueSince: input.pastDueSince,
      createdAt: now,
      updatedAt: now
    })
    .onConflictDoUpdate({
      target: subscriptions.ownerId,
      set: {
        stripeCustomerId: input.stripeCustomerId,
        stripeSubscriptionId: input.stripeSubscriptionId,
        plan: input.plan,
        providerStatus: input.providerStatus,
        currentPeriodEnd: input.currentPeriodEnd,
        cancelAtPeriodEnd: input.cancelAtPeriodEnd ?? false,
        pastDueSince: input.pastDueSince,
        updatedAt: now
      },
      setWhere: lte(subscriptions.updatedAt, now)
    })
    .returning();

  if (subscription) return subscription;

  const [newerSubscription] = await database
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.ownerId, ownerId))
    .limit(1);

  if (newerSubscription) return newerSubscription;
  throw new Error("Subscription upsert did not return a record.");
}

export function createSubscriptionRepository(database: Database = getDb()) {
  return {
    async getForOwner(ownerId: string): Promise<Subscription | null> {
      const [subscription] = await database
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.ownerId, ownerId))
        .limit(1);

      return subscription ?? null;
    },

    async getByStripeCustomerId(stripeCustomerId: string): Promise<Subscription | null> {
      return findSubscription(database, subscriptions.stripeCustomerId, stripeCustomerId);
    },

    async getByStripeSubscriptionId(stripeSubscriptionId: string): Promise<Subscription | null> {
      return findSubscription(database, subscriptions.stripeSubscriptionId, stripeSubscriptionId);
    },

    async listWithStripeSubscriptionIds(limit = 100): Promise<ReconciledSubscription[]> {
      if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
        throw new RangeError("Reconciliation limit must be between 1 and 500.");
      }

      const records = await database
        .select()
        .from(subscriptions)
        .where(isNotNull(subscriptions.stripeSubscriptionId))
        .orderBy(asc(subscriptions.updatedAt))
        .limit(limit);

      return records.filter(
        (record): record is ReconciledSubscription => record.stripeSubscriptionId !== null
      );
    },

    async upsertForOwner(ownerId: string, input: UpsertSubscriptionInput): Promise<Subscription> {
      return upsert(database, ownerId, input);
    },

    /**
     * Resolves the owner of a verified provider event, then projects it onto
     * that owner's current record under an owner lock. A provider-supplied
     * owner reference wins over identifier lookup; an event that resolves to
     * no owner fails so the provider retries it.
     *
     * An event older than the stored record leaves it unchanged.
     */
    async applyProviderEvent(
      locator: ProviderSubscriptionLocator,
      project: (existing: Subscription | null) => UpsertSubscriptionInput | null
    ): Promise<ProviderSubscriptionOutcome> {
      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        let ownerId = locator.ownerId;
        if (!ownerId && locator.stripeSubscriptionId) {
          ownerId =
            (
              await findSubscription(
                scoped,
                subscriptions.stripeSubscriptionId,
                locator.stripeSubscriptionId
              )
            )?.ownerId ?? null;
        }
        if (!ownerId && locator.stripeCustomerId) {
          ownerId =
            (
              await findSubscription(
                scoped,
                subscriptions.stripeCustomerId,
                locator.stripeCustomerId
              )
            )?.ownerId ?? null;
        }
        if (!ownerId) throw new SubscriptionOwnerUnresolvedError();

        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, ${SUBSCRIPTION_LOCK_SALT}))`
        );
        const [existing] = await scoped
          .select()
          .from(subscriptions)
          .where(eq(subscriptions.ownerId, ownerId))
          .for("update")
          .limit(1);

        if (existing && existing.updatedAt > locator.occurredAt) {
          return { status: "unchanged", ownerId, subscription: existing };
        }
        const input = project(existing ?? null);
        if (!input) return { status: "unchanged", ownerId, subscription: existing ?? null };

        return {
          status: "applied",
          ownerId,
          subscription: await upsert(scoped, ownerId, { ...input, occurredAt: locator.occurredAt })
        };
      });
    }
  };
}

export type SubscriptionRepository = ReturnType<typeof createSubscriptionRepository>;
