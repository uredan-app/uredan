import { describe, expect, it } from "vitest";

import {
  GOOGLE_CALENDAR_CALLBACK_PATH,
  GOOGLE_CALENDAR_WEBHOOK_PATH,
  resolveCalendarIntegrationConfig,
  resolveCalendarIntegrationRolloutState,
  type CalendarIntegrationEnvironment
} from "./calendar-integration-config";

const credentialKey = Buffer.alloc(32, 7).toString("base64url");
const identitySecret = Buffer.alloc(32, 9).toString("base64url");
const credentialKeyVersion = "sha256-S7Bvjk46dxXSAdVz";
const identityKeyVersion = "sha256-jAzBegSULMT44P4L";

function platformEnvironment(
  changes: Partial<CalendarIntegrationEnvironment> = {}
): CalendarIntegrationEnvironment {
  return {
    NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
    UREDAN_CALENDAR_PLATFORM_ENABLED: "true",
    UREDAN_CALENDAR_CREDENTIAL_ACTIVE_KEY: credentialKeyVersion,
    UREDAN_CALENDAR_CREDENTIAL_KEYS: JSON.stringify({ [credentialKeyVersion]: credentialKey }),
    UREDAN_CALENDAR_IDENTITY_ACTIVE_KEY: identityKeyVersion,
    UREDAN_CALENDAR_IDENTITY_KEYS: JSON.stringify({ [identityKeyVersion]: identitySecret }),
    ...changes
  };
}

describe("calendar integration configuration", () => {
  it("keeps both rollout gates off by default without requiring credentials", () => {
    expect(
      resolveCalendarIntegrationConfig({ NEXT_PUBLIC_APP_URL: "http://localhost:3000" })
    ).toEqual({
      appOrigin: "http://localhost:3000",
      platformEnabled: false,
      googleEnabled: false,
      google: null,
      secrets: null
    });
  });

  it("keeps platform cleanup configuration available while Google is killed", () => {
    const config = resolveCalendarIntegrationConfig(platformEnvironment());

    expect(config.platformEnabled).toBe(true);
    expect(config.googleEnabled).toBe(false);
    expect(config.google).toBeNull();
    expect(config.secrets?.credentialKeys.activeKeyVersion).toBe(credentialKeyVersion);
    expect(config.secrets?.identityKeys.activeKeyVersion).toBe(identityKeyVersion);
    expect(config.secrets?.identityKeys.keys.get(identityKeyVersion)).toEqual(Buffer.alloc(32, 9));
  });

  it("derives the exact same-origin callback and webhook URLs", () => {
    const config = resolveCalendarIntegrationConfig(
      platformEnvironment({
        UREDAN_GOOGLE_CALENDAR_ENABLED: "true",
        UREDAN_GOOGLE_CALENDAR_MODE: "live",
        GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "calendar-client.apps.googleusercontent.com",
        GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "calendar-client-secret-value"
      })
    );

    expect(config.googleEnabled).toBe(true);
    if (!config.googleEnabled) throw new Error("Expected Google configuration.");
    expect(config.google).toEqual({
      mode: "live",
      clientId: "calendar-client.apps.googleusercontent.com",
      clientSecret: "calendar-client-secret-value",
      callbackUrl: `https://app.uredan.example${GOOGLE_CALENDAR_CALLBACK_PATH}`,
      webhookUrl: `https://app.uredan.example${GOOGLE_CALENDAR_WEBHOOK_PATH}`
    });
  });

  it("allows deterministic mock mode only outside deployed environments", () => {
    const config = resolveCalendarIntegrationConfig(
      platformEnvironment({
        UREDAN_GOOGLE_CALENDAR_ENABLED: "true",
        UREDAN_GOOGLE_CALENDAR_MODE: "mock"
      })
    );
    expect(config.googleEnabled && config.google.mode).toBe("mock");

    expect(() =>
      resolveCalendarIntegrationConfig(
        platformEnvironment({
          UREDAN_GOOGLE_CALENDAR_ENABLED: "true",
          UREDAN_GOOGLE_CALENDAR_MODE: "mock",
          VERCEL_ENV: "preview"
        })
      )
    ).toThrow("Mock Google Calendar is not allowed");
  });

  it("fails closed for partial, malformed, or insecure deployed configuration", () => {
    expect(() =>
      resolveCalendarIntegrationConfig({
        NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
        UREDAN_CALENDAR_PLATFORM_ENABLED: "true"
      })
    ).toThrow("UREDAN_CALENDAR_CREDENTIAL_ACTIVE_KEY");

    expect(() =>
      resolveCalendarIntegrationConfig(
        platformEnvironment({
          NEXT_PUBLIC_APP_URL: "http://app.uredan.example",
          NODE_ENV: "production"
        })
      )
    ).toThrow("HTTPS application origin");

    expect(() =>
      resolveCalendarIntegrationConfig(
        platformEnvironment({
          UREDAN_GOOGLE_CALENDAR_ENABLED: "true",
          UREDAN_GOOGLE_CALENDAR_MODE: "live",
          GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "calendar client with spaces",
          GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "calendar-client-secret-value"
        })
      )
    ).toThrow("GOOGLE_CALENDAR_OAUTH_CLIENT_ID is not valid");
  });

  it("keeps Planner and cleanup presentation isolated from provider misconfiguration", () => {
    expect(
      resolveCalendarIntegrationRolloutState({
        NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
        UREDAN_CALENDAR_PLATFORM_ENABLED: "true",
        UREDAN_GOOGLE_CALENDAR_ENABLED: "true",
        UREDAN_GOOGLE_CALENDAR_MODE: "live"
      })
    ).toEqual({ enabled: true, available: false });
    expect(
      resolveCalendarIntegrationRolloutState({
        UREDAN_CALENDAR_PLATFORM_ENABLED: "true",
        UREDAN_GOOGLE_CALENDAR_ENABLED: "false"
      })
    ).toEqual({ enabled: true, available: false });
  });

  it("limits presentation to an explicit verification cohort without pausing workers", () => {
    const allowedOwnerId = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";
    const otherOwnerId = "c11df663-f531-4d6d-abd9-65d3301b5321";
    const environment = platformEnvironment({
      UREDAN_GOOGLE_CALENDAR_ENABLED: "true",
      UREDAN_GOOGLE_CALENDAR_MODE: "live",
      UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS: allowedOwnerId,
      GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "calendar-client.apps.googleusercontent.com",
      GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "calendar-client-secret-value"
    });

    expect(resolveCalendarIntegrationRolloutState(environment, allowedOwnerId)).toEqual({
      enabled: true,
      available: true
    });
    expect(resolveCalendarIntegrationRolloutState(environment, otherOwnerId)).toEqual({
      enabled: true,
      available: false
    });
    expect(resolveCalendarIntegrationRolloutState(environment)).toEqual({
      enabled: true,
      available: true
    });
  });

  it("fails the rollout closed for a malformed or duplicate verification cohort", () => {
    const environment = platformEnvironment({
      UREDAN_GOOGLE_CALENDAR_ENABLED: "true",
      UREDAN_GOOGLE_CALENDAR_MODE: "live",
      UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS: "not-an-owner",
      GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "calendar-client.apps.googleusercontent.com",
      GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "calendar-client-secret-value"
    });

    expect(
      resolveCalendarIntegrationRolloutState(environment, "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6")
    ).toEqual({ enabled: true, available: false });
  });
});
