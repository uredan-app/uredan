import { createMockAuthSession, type AuthSession } from "@nunc/auth";
import { getAuthSession } from "@nunc/auth/server";

export function isMockAuthMode(): boolean {
  if (process.env.VERCEL_ENV === "production" && process.env.NUNC_AUTH_MODE === "mock") {
    throw new Error("NUNC_AUTH_MODE=mock is not allowed in production.");
  }

  return (
    process.env.NUNC_AUTH_MODE === "mock" ||
    (!process.env.NUNC_AUTH_MODE && process.env.NODE_ENV !== "production")
  );
}

export function isMockBillingMode(): boolean {
  if (process.env.VERCEL_ENV === "production" && process.env.NUNC_BILLING_MODE === "mock") {
    throw new Error("NUNC_BILLING_MODE=mock is not allowed in production.");
  }

  return (
    process.env.NUNC_BILLING_MODE === "mock" ||
    (!process.env.NUNC_BILLING_MODE && process.env.NODE_ENV !== "production")
  );
}

export function getApplicationUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ?? "http://localhost:3000";
}

export async function getViewerSession(requestHeaders: Headers): Promise<AuthSession | null> {
  if (isMockAuthMode()) {
    return createMockAuthSession({
      id: "nunc-local-user",
      email: "hello@nunc.local",
      name: "Nunc Explorer"
    });
  }

  return getAuthSession({
    requestHeaders,
    allowDevelopmentFallback: false
  });
}
