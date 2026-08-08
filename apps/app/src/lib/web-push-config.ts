import { createECDH } from "node:crypto";

import type { WebPushConfiguration } from "./web-push";

export type WebPushAvailability =
  | Readonly<{ available: false }>
  | Readonly<{
      available: true;
      deliveryMode: "manual_preview" | "scheduled";
      configuration: WebPushConfiguration;
    }>;

function canonicalBase64Url(value: string, length: number): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const bytes = Buffer.from(value, "base64url");
  return bytes.length === length && bytes.toString("base64url") === value ? bytes : null;
}

function validSubject(value: string): boolean {
  if (value.startsWith("mailto:")) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.slice("mailto:".length));
  }
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function getWebPushAvailability(
  environment: NodeJS.ProcessEnv = process.env
): WebPushAvailability {
  const scheduled = environment.UREDAN_REMINDER_DELIVERY_SCHEDULED === "true";
  const manualPreview =
    environment.VERCEL_ENV === "preview" && environment.UREDAN_REMINDER_DELIVERY_MANUAL === "true";
  if (
    environment.UREDAN_WEB_PUSH_ENABLED !== "true" ||
    scheduled === manualPreview ||
    (environment.VERCEL_ENV === "preview" && scheduled) ||
    (environment.VERCEL_ENV !== "preview" &&
      environment.UREDAN_REMINDER_DELIVERY_MANUAL === "true") ||
    !environment.CRON_SECRET?.trim() ||
    environment.CRON_SECRET.trim().length < 32 ||
    !environment.RATE_LIMIT_SECRET?.trim() ||
    environment.RATE_LIMIT_SECRET.trim().length < 32
  ) {
    return { available: false };
  }
  const publicKey = environment.WEB_PUSH_VAPID_PUBLIC_KEY?.trim();
  const privateKey = environment.WEB_PUSH_VAPID_PRIVATE_KEY?.trim();
  const subject = environment.WEB_PUSH_VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject || !validSubject(subject)) {
    return { available: false };
  }
  try {
    const publicBytes = canonicalBase64Url(publicKey, 65);
    const privateBytes = canonicalBase64Url(privateKey, 32);
    if (!publicBytes || publicBytes[0] !== 4 || !privateBytes) {
      return { available: false };
    }
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(privateBytes);
    if (!ecdh.getPublicKey().equals(publicBytes)) return { available: false };
  } catch {
    return { available: false };
  }
  return {
    available: true,
    deliveryMode: manualPreview ? "manual_preview" : "scheduled",
    configuration: { publicKey, privateKey, subject }
  };
}
