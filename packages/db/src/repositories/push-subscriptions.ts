import { createECDH } from "node:crypto";

import { and, asc, count, eq, isNotNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";

import type { Database } from "../client";
import { getDb } from "../client";
import { pushSubscriptions, type PushSubscription } from "../schema";

const base64UrlSchema = z
  .string()
  .min(16)
  .max(120)
  .regex(/^[A-Za-z0-9_-]+$/)
  .refine(
    (value) => Buffer.from(value, "base64url").toString("base64url") === value,
    "The value must use canonical unpadded base64url encoding."
  );

const deleteUnchangedSubscriptionInputSchema = z
  .object({
    id: z.uuid(),
    p256dh: base64UrlSchema,
    auth: base64UrlSchema,
    vapidPublicKey: base64UrlSchema,
    updatedAt: z.date()
  })
  .strict();

function isP256PublicKey(value: string): boolean {
  const bytes = Buffer.from(value, "base64url");
  if (bytes.length !== 65 || bytes[0] !== 4) return false;
  try {
    const verifier = createECDH("prime256v1");
    verifier.generateKeys();
    verifier.computeSecret(bytes);
    return true;
  } catch {
    return false;
  }
}

export function canonicalWebPushEndpoint(value: string): string | null {
  try {
    const endpoint = new URL(value);
    if (
      endpoint.protocol !== "https:" ||
      endpoint.username ||
      endpoint.password ||
      endpoint.hash ||
      (endpoint.port && endpoint.port !== "443")
    ) {
      return null;
    }
    const hostname = endpoint.hostname.toLowerCase();
    const allowed =
      hostname === "fcm.googleapis.com" ||
      hostname === "android.googleapis.com" ||
      hostname === "updates.push.services.mozilla.com" ||
      hostname === "web.push.apple.com" ||
      hostname.endsWith(".push.apple.com") ||
      hostname.endsWith(".notify.windows.com");
    return allowed ? endpoint.href : null;
  } catch {
    return null;
  }
}

export function isAllowedWebPushEndpoint(value: string): boolean {
  return canonicalWebPushEndpoint(value) !== null;
}

export const persistPushSubscriptionInputSchema = z
  .object({
    endpoint: z
      .url()
      .min(20)
      .max(4096)
      .transform((value, context) => {
        const endpoint = canonicalWebPushEndpoint(value);
        if (endpoint) return endpoint;
        context.addIssue({
          code: "custom",
          message: "The endpoint is not a supported browser push service."
        });
        return z.NEVER;
      }),
    keys: z
      .object({
        p256dh: base64UrlSchema.refine(
          isP256PublicKey,
          "The p256dh key must be an uncompressed P-256 public key."
        ),
        auth: base64UrlSchema.refine(
          (value) => Buffer.from(value, "base64url").length === 16,
          "The auth secret must contain 16 bytes."
        )
      })
      .strict(),
    vapidPublicKey: base64UrlSchema.refine(
      isP256PublicKey,
      "The VAPID public key must be an uncompressed P-256 public key."
    ),
    expirationTime: z.date().nullable()
  })
  .strict();

export type PersistPushSubscriptionInput = z.output<typeof persistPushSubscriptionInputSchema>;

export class PushSubscriptionOwnershipConflictError extends Error {
  constructor() {
    super("This browser subscription belongs to another account.");
    this.name = "PushSubscriptionOwnershipConflictError";
  }
}

export class PushSubscriptionLimitError extends Error {
  constructor() {
    super("This account already has the maximum number of subscribed browsers.");
    this.name = "PushSubscriptionLimitError";
  }
}

export function createPushSubscriptionRepository(database: Database = getDb()) {
  return {
    async listForOwner(ownerId: string): Promise<PushSubscription[]> {
      return database
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.ownerId, z.uuid().parse(ownerId)))
        .orderBy(asc(pushSubscriptions.createdAt), asc(pushSubscriptions.id));
    },

    async upsertForOwner(
      ownerId: string,
      inputValue: PersistPushSubscriptionInput
    ): Promise<PushSubscription> {
      const parsedOwnerId = z.uuid().parse(ownerId);
      const input = persistPushSubscriptionInputSchema.parse(inputValue);
      const now = new Date();
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${parsedOwnerId}::text, 0))`
        );
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${input.endpoint}::text, 1))`
        );
        const [existing] = await transaction
          .select()
          .from(pushSubscriptions)
          .where(eq(pushSubscriptions.endpoint, input.endpoint))
          .for("update")
          .limit(1);
        if (existing && existing.ownerId !== parsedOwnerId) {
          throw new PushSubscriptionOwnershipConflictError();
        }
        const identityChanged =
          existing !== undefined &&
          (existing.p256dh !== input.keys.p256dh ||
            existing.auth !== input.keys.auth ||
            existing.vapidPublicKey !== input.vapidPublicKey);
        if (existing && identityChanged) {
          await transaction
            .delete(pushSubscriptions)
            .where(
              and(
                eq(pushSubscriptions.id, existing.id),
                eq(pushSubscriptions.ownerId, parsedOwnerId)
              )
            );
          const [replacement] = await transaction
            .insert(pushSubscriptions)
            .values({
              ownerId: parsedOwnerId,
              endpoint: input.endpoint,
              p256dh: input.keys.p256dh,
              auth: input.keys.auth,
              vapidPublicKey: input.vapidPublicKey,
              expirationTime: input.expirationTime,
              createdAt: now,
              updatedAt: now
            })
            .returning();
          if (!replacement) {
            throw new Error("The browser subscription could not be replaced.");
          }
          return replacement;
        }
        if (!existing) {
          await transaction
            .delete(pushSubscriptions)
            .where(
              and(
                eq(pushSubscriptions.ownerId, parsedOwnerId),
                or(
                  ne(pushSubscriptions.vapidPublicKey, input.vapidPublicKey),
                  and(
                    isNotNull(pushSubscriptions.expirationTime),
                    lte(pushSubscriptions.expirationTime, now)
                  )
                )
              )
            );
          const [ownerCount] = await transaction
            .select({ value: count() })
            .from(pushSubscriptions)
            .where(eq(pushSubscriptions.ownerId, parsedOwnerId));
          if ((ownerCount?.value ?? 0) >= 10) throw new PushSubscriptionLimitError();
        }
        const [subscription] = existing
          ? await transaction
              .update(pushSubscriptions)
              .set({
                p256dh: input.keys.p256dh,
                auth: input.keys.auth,
                vapidPublicKey: input.vapidPublicKey,
                expirationTime: input.expirationTime,
                updatedAt: now
              })
              .where(
                and(
                  eq(pushSubscriptions.id, existing.id),
                  eq(pushSubscriptions.ownerId, parsedOwnerId)
                )
              )
              .returning()
          : await transaction
              .insert(pushSubscriptions)
              .values({
                ownerId: parsedOwnerId,
                endpoint: input.endpoint,
                p256dh: input.keys.p256dh,
                auth: input.keys.auth,
                vapidPublicKey: input.vapidPublicKey,
                expirationTime: input.expirationTime,
                createdAt: now,
                updatedAt: now
              })
              .returning();
        if (!subscription) throw new Error("The browser subscription could not be saved.");
        return subscription;
      });
    },

    async deleteForOwner(ownerId: string, endpoint: string): Promise<boolean> {
      const removed = await database
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.ownerId, z.uuid().parse(ownerId)),
            eq(
              pushSubscriptions.endpoint,
              persistPushSubscriptionInputSchema.shape.endpoint.parse(endpoint)
            )
          )
        )
        .returning({ id: pushSubscriptions.id });
      return removed.length > 0;
    },

    async deleteIfUnchanged(ownerId: string, inputValue: unknown): Promise<boolean> {
      const input = deleteUnchangedSubscriptionInputSchema.parse(inputValue);
      const removed = await database
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.ownerId, z.uuid().parse(ownerId)),
            eq(pushSubscriptions.id, input.id),
            eq(pushSubscriptions.p256dh, input.p256dh),
            eq(pushSubscriptions.auth, input.auth),
            eq(pushSubscriptions.vapidPublicKey, input.vapidPublicKey),
            eq(pushSubscriptions.updatedAt, input.updatedAt)
          )
        )
        .returning({ id: pushSubscriptions.id });
      return removed.length > 0;
    }
  };
}

export type PushSubscriptionRepository = ReturnType<typeof createPushSubscriptionRepository>;
