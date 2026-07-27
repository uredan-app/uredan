import { and, eq } from "drizzle-orm";

import type { Database } from "../client";
import { getDb } from "../client";
import { billingEvents } from "../schema";

export interface BillingEventClaim {
  eventId: string;
  eventType: string;
  occurredAt: Date;
}

export function createBillingEventRepository(database: Database = getDb()) {
  return {
    async claim(event: BillingEventClaim): Promise<boolean> {
      const inserted = await database
        .insert(billingEvents)
        .values({
          eventId: event.eventId,
          eventType: event.eventType,
          occurredAt: event.occurredAt
        })
        .onConflictDoNothing({ target: billingEvents.eventId })
        .returning({ eventId: billingEvents.eventId });

      if (inserted.length === 1) {
        return true;
      }

      const retried = await database
        .update(billingEvents)
        .set({
          state: "pending",
          lastError: null,
          updatedAt: new Date()
        })
        .where(and(eq(billingEvents.eventId, event.eventId), eq(billingEvents.state, "failed")))
        .returning({ eventId: billingEvents.eventId });

      return retried.length === 1;
    },

    async markProcessed(eventId: string, now = new Date()): Promise<void> {
      await database
        .update(billingEvents)
        .set({
          state: "processed",
          processedAt: now,
          lastError: null,
          updatedAt: now
        })
        .where(and(eq(billingEvents.eventId, eventId), eq(billingEvents.state, "pending")));
    },

    async markFailed(eventId: string, error: unknown, now = new Date()): Promise<void> {
      const message = error instanceof Error ? error.message.slice(0, 1000) : "Unknown error";
      await database
        .update(billingEvents)
        .set({
          state: "failed",
          lastError: message,
          updatedAt: now
        })
        .where(eq(billingEvents.eventId, eventId));
    }
  };
}

export type BillingEventRepository = ReturnType<typeof createBillingEventRepository>;
