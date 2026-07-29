import { createHmac, timingSafeEqual } from "node:crypto";

import { createMockAuthSession, type AuthSession } from "@uredan/auth";
import { getAuthSession } from "@uredan/auth/server";
import { z } from "zod";

import { resolveBillingMode, type BillingMode } from "./billing-mode";
import { requestNow } from "./clock";

export const TEST_SESSION_HEADER = "x-uredan-test-session";
export const TEST_SESSION_SIGNATURE_HEADER = "x-uredan-test-session-signature";

const testSessionPayloadSchema = z
  .object({
    userId: z.uuid(),
    email: z.email(),
    name: z.string().trim().min(1).max(200).nullable().optional(),
    image: z.url().nullable().optional(),
    emailVerified: z.boolean().optional(),
    sessionId: z.string().trim().min(1).max(200),
    expiresAt: z.iso.datetime({ offset: true }).nullable().optional()
  })
  .strict();

function isTestAuthMode(): boolean {
  if (process.env.UREDAN_AUTH_MODE !== "test") {
    return false;
  }

  if (process.env.NODE_ENV !== "test" || process.env.VERCEL_ENV) {
    throw new Error("UREDAN_AUTH_MODE=test is only allowed in a test process.");
  }

  return true;
}

function testAuthSecret(): string {
  const secret = process.env.UREDAN_TEST_AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error("UREDAN_TEST_AUTH_SECRET must contain at least 32 characters.");
  }

  return secret;
}

function validTestSignature(payload: string, signature: string | null): boolean {
  if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) {
    return false;
  }

  const expected = createHmac("sha256", testAuthSecret()).update(payload).digest();
  const supplied = Buffer.from(signature, "hex");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function readTestSession(requestHeaders: Headers): AuthSession | null {
  const encodedPayload = requestHeaders.get(TEST_SESSION_HEADER);
  if (!encodedPayload) {
    return null;
  }

  if (!validTestSignature(encodedPayload, requestHeaders.get(TEST_SESSION_SIGNATURE_HEADER))) {
    return null;
  }

  try {
    const payload = testSessionPayloadSchema.parse(
      JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"))
    );
    const expiresAt = payload.expiresAt ? new Date(payload.expiresAt) : null;
    if (expiresAt && expiresAt <= requestNow(requestHeaders)) {
      return null;
    }

    return {
      user: {
        id: payload.userId,
        email: payload.email,
        name: payload.name ?? null,
        image: payload.image ?? null,
        emailVerified: payload.emailVerified ?? true
      },
      session: {
        id: payload.sessionId,
        expiresAt
      }
    };
  } catch {
    return null;
  }
}

export function isMockAuthMode(): boolean {
  if (isTestAuthMode()) {
    return false;
  }

  if (process.env.VERCEL_ENV === "production" && process.env.UREDAN_AUTH_MODE === "mock") {
    throw new Error("UREDAN_AUTH_MODE=mock is not allowed in production.");
  }

  return (
    process.env.UREDAN_AUTH_MODE === "mock" ||
    (!process.env.UREDAN_AUTH_MODE && process.env.NODE_ENV !== "production")
  );
}

export function isMockBillingMode(): boolean {
  return getBillingMode() === "mock";
}

export function getBillingMode(): BillingMode {
  return resolveBillingMode();
}

export function getApplicationUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ?? "http://localhost:3000";
}

export async function getViewerSession(requestHeaders: Headers): Promise<AuthSession | null> {
  if (isTestAuthMode()) {
    return readTestSession(requestHeaders);
  }

  if (isMockAuthMode()) {
    return createMockAuthSession({
      id: "uredan-local-user",
      email: "hello@uredan.local",
      name: "Uredan Explorer"
    });
  }

  return getAuthSession({
    requestHeaders,
    allowDevelopmentFallback: false
  });
}

export type { BillingMode };
