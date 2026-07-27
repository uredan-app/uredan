import { asc, eq, isNotNull, lte } from "drizzle-orm";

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
      const [subscription] = await database
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.stripeCustomerId, stripeCustomerId))
        .limit(1);

      return subscription ?? null;
    },

    async getByStripeSubscriptionId(stripeSubscriptionId: string): Promise<Subscription | null> {
      const [subscription] = await database
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.stripeSubscriptionId, stripeSubscriptionId))
        .limit(1);

      return subscription ?? null;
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
  };
}

export type SubscriptionRepository = ReturnType<typeof createSubscriptionRepository>;
