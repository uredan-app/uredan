import { createECDH } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  canonicalWebPushEndpoint,
  isAllowedWebPushEndpoint,
  persistPushSubscriptionInputSchema
} from "../src/repositories/push-subscriptions";

function publicKey(): string {
  const keys = createECDH("prime256v1");
  keys.generateKeys();
  return keys.getPublicKey().toString("base64url");
}

describe("push subscription boundary", () => {
  it("allows known browser services and rejects SSRF destinations", () => {
    expect(isAllowedWebPushEndpoint("https://fcm.googleapis.com/fcm/send/token")).toBe(true);
    expect(isAllowedWebPushEndpoint("https://updates.push.services.mozilla.com/wpush/token")).toBe(
      true
    );
    expect(isAllowedWebPushEndpoint("https://courier.push.apple.com/token")).toBe(true);
    expect(isAllowedWebPushEndpoint("https://wns2-by3p.notify.windows.com/token")).toBe(true);
    expect(isAllowedWebPushEndpoint("https://127.0.0.1/push")).toBe(false);
    expect(isAllowedWebPushEndpoint("https://metadata.google.internal/push")).toBe(false);
    expect(isAllowedWebPushEndpoint("https://fcm.googleapis.com.attacker.example/push")).toBe(
      false
    );
    expect(isAllowedWebPushEndpoint("https://fcm.googleapis.com/push#same-network-resource")).toBe(
      false
    );
    expect(
      canonicalWebPushEndpoint(
        "https://UPDATES.PUSH.SERVICES.MOZILLA.COM:443/intermediate/../wpush/token"
      )
    ).toBe("https://updates.push.services.mozilla.com/wpush/token");
  });

  it("validates an on-curve p256dh key, 16-byte auth secret, and VAPID key", () => {
    const key = publicKey();
    expect(
      persistPushSubscriptionInputSchema.safeParse({
        endpoint: "https://fcm.googleapis.com/fcm/send/token",
        keys: { p256dh: key, auth: Buffer.alloc(16, 1).toString("base64url") },
        vapidPublicKey: key,
        expirationTime: null
      }).success
    ).toBe(true);
    expect(
      persistPushSubscriptionInputSchema.safeParse({
        endpoint: "https://fcm.googleapis.com/fcm/send/token",
        keys: { p256dh: Buffer.alloc(65, 4).toString("base64url"), auth: "short" },
        vapidPublicKey: key,
        expirationTime: null
      }).success
    ).toBe(false);
    expect(
      persistPushSubscriptionInputSchema.parse({
        endpoint: "https://UPDATES.PUSH.SERVICES.MOZILLA.COM:443/intermediate/../wpush/token",
        keys: { p256dh: key, auth: Buffer.alloc(16, 1).toString("base64url") },
        vapidPublicKey: key,
        expirationTime: null
      }).endpoint
    ).toBe("https://updates.push.services.mozilla.com/wpush/token");
    const canonicalAuth = Buffer.alloc(16, 0).toString("base64url");
    const nonCanonicalAuth = `${canonicalAuth.slice(0, -1)}B`;
    expect(Buffer.from(nonCanonicalAuth, "base64url")).toEqual(
      Buffer.from(canonicalAuth, "base64url")
    );
    expect(
      persistPushSubscriptionInputSchema.safeParse({
        endpoint: "https://fcm.googleapis.com/fcm/send/token",
        keys: { p256dh: key, auth: nonCanonicalAuth },
        vapidPublicKey: key,
        expirationTime: null
      }).success
    ).toBe(false);
  });
});
