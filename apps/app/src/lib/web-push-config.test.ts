import { createECDH } from "node:crypto";

import { describe, expect, it } from "vitest";

import { getWebPushAvailability } from "./web-push-config";

function configuredEnvironment(): NodeJS.ProcessEnv {
  const keys = createECDH("prime256v1");
  keys.setPrivateKey(Buffer.alloc(32, 1));
  return {
    NODE_ENV: "test",
    UREDAN_WEB_PUSH_ENABLED: "true",
    UREDAN_REMINDER_DELIVERY_SCHEDULED: "true",
    CRON_SECRET: "c".repeat(32),
    RATE_LIMIT_SECRET: "r".repeat(32),
    WEB_PUSH_VAPID_PUBLIC_KEY: keys.getPublicKey().toString("base64url"),
    WEB_PUSH_VAPID_PRIVATE_KEY: keys.getPrivateKey().toString("base64url"),
    WEB_PUSH_VAPID_SUBJECT: "mailto:notifications@uredan.example"
  };
}

describe("Web Push deployment gate", () => {
  it("exposes the public key only after every gate and key-pair check passes", () => {
    const environment = configuredEnvironment();
    expect(getWebPushAvailability(environment)).toMatchObject({
      available: true,
      deliveryMode: "scheduled",
      configuration: { publicKey: environment.WEB_PUSH_VAPID_PUBLIC_KEY }
    });
    expect(
      getWebPushAvailability({ ...environment, UREDAN_REMINDER_DELIVERY_SCHEDULED: "false" })
    ).toEqual({ available: false });
    expect(getWebPushAvailability({ ...environment, CRON_SECRET: "short" })).toEqual({
      available: false
    });
    expect(getWebPushAvailability({ ...environment, RATE_LIMIT_SECRET: "short" })).toEqual({
      available: false
    });
    expect(
      getWebPushAvailability({
        ...environment,
        WEB_PUSH_VAPID_PRIVATE_KEY: Buffer.alloc(32, 2).toString("base64url")
      })
    ).toEqual({ available: false });
    expect(
      getWebPushAvailability({
        ...environment,
        WEB_PUSH_VAPID_PUBLIC_KEY: `${environment.WEB_PUSH_VAPID_PUBLIC_KEY}=`
      })
    ).toEqual({ available: false });
    expect(
      getWebPushAvailability({
        ...environment,
        WEB_PUSH_VAPID_PRIVATE_KEY: `${environment.WEB_PUSH_VAPID_PRIVATE_KEY}!`
      })
    ).toEqual({ available: false });
  });

  it("allows isolated manual delivery only on Preview", () => {
    const environment = configuredEnvironment();
    const preview = {
      ...environment,
      VERCEL_ENV: "preview",
      UREDAN_REMINDER_DELIVERY_MANUAL: "true",
      UREDAN_REMINDER_DELIVERY_SCHEDULED: "false"
    };

    expect(getWebPushAvailability(preview)).toMatchObject({
      available: true,
      deliveryMode: "manual_preview",
      configuration: { publicKey: environment.WEB_PUSH_VAPID_PUBLIC_KEY }
    });
    expect(
      getWebPushAvailability({
        ...preview,
        UREDAN_REMINDER_DELIVERY_SCHEDULED: "true"
      })
    ).toEqual({ available: false });
    expect(
      getWebPushAvailability({
        ...preview,
        VERCEL_ENV: "production"
      })
    ).toEqual({ available: false });
    expect(
      getWebPushAvailability({
        ...environment,
        VERCEL_ENV: "preview"
      })
    ).toEqual({ available: false });
  });
});
