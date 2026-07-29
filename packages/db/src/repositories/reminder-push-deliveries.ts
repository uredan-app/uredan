import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import type { Database } from "../client";
import { getDb } from "../client";
import { reminderPushDeliveries } from "../schema";

const deliveryAttemptSchema = z
  .object({
    reminderId: z.uuid(),
    deliveryKey: z.string().min(16).max(256),
    subscriptionId: z.uuid(),
    attemptedAt: z.date(),
    accepted: z.boolean(),
    terminal: z.boolean()
  })
  .strict();

export function createReminderPushDeliveryRepository(database: Database = getDb()) {
  return {
    async listSubscriptionStates(
      ownerId: string,
      reminderId: string,
      deliveryKey: string
    ): Promise<
      Array<{
        subscriptionId: string;
        accepted: boolean;
        terminal: boolean;
        acceptedAt: Date | null;
        terminalAt: Date | null;
      }>
    > {
      const rows = await database
        .select({
          subscriptionId: reminderPushDeliveries.subscriptionId,
          acceptedAt: reminderPushDeliveries.acceptedAt,
          terminalAt: reminderPushDeliveries.terminalAt
        })
        .from(reminderPushDeliveries)
        .where(
          and(
            eq(reminderPushDeliveries.ownerId, z.uuid().parse(ownerId)),
            eq(reminderPushDeliveries.reminderId, z.uuid().parse(reminderId)),
            eq(reminderPushDeliveries.deliveryKey, z.string().min(16).max(256).parse(deliveryKey))
          )
        );
      return rows.map(({ subscriptionId, acceptedAt, terminalAt }) => ({
        subscriptionId,
        accepted: acceptedAt !== null,
        terminal: terminalAt !== null,
        acceptedAt,
        terminalAt
      }));
    },

    async recordAttempt(ownerId: string, inputValue: unknown): Promise<void> {
      const input = deliveryAttemptSchema.parse(inputValue);
      const parsedOwnerId = z.uuid().parse(ownerId);
      await database
        .insert(reminderPushDeliveries)
        .values({
          ownerId: parsedOwnerId,
          reminderId: input.reminderId,
          deliveryKey: input.deliveryKey,
          subscriptionId: input.subscriptionId,
          attempts: 1,
          acceptedAt: input.accepted ? input.attemptedAt : null,
          terminalAt: input.terminal ? input.attemptedAt : null,
          lastAttemptAt: input.attemptedAt,
          createdAt: input.attemptedAt,
          updatedAt: input.attemptedAt
        })
        .onConflictDoUpdate({
          target: [
            reminderPushDeliveries.ownerId,
            reminderPushDeliveries.deliveryKey,
            reminderPushDeliveries.subscriptionId
          ],
          set: {
            attempts: sql`${reminderPushDeliveries.attempts} + 1`,
            ...(input.accepted
              ? {
                  acceptedAt: sql`least(
                    coalesce(${reminderPushDeliveries.acceptedAt}, ${input.attemptedAt}),
                    ${input.attemptedAt}
                  )`
                }
              : {}),
            ...(input.terminal
              ? {
                  terminalAt: sql`coalesce(${reminderPushDeliveries.terminalAt}, ${input.attemptedAt})`
                }
              : {}),
            lastAttemptAt: input.attemptedAt,
            updatedAt: input.attemptedAt
          }
        });
    }
  };
}

export type ReminderPushDeliveryRepository = ReturnType<
  typeof createReminderPushDeliveryRepository
>;
