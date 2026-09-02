import { describe, expect, it } from "vitest";

import {
  resolveGmailIntegrationConfig,
  resolveGmailRolloutState,
  type GmailIntegrationEnvironment
} from "./gmail-integration-config";
import { GMAIL_OAUTH_CALLBACK_PATH } from "./gmail-oauth-provider";
import { gmailKeyVersion } from "./gmail-secret-envelope";

const credential = Buffer.alloc(32, 11);
const identity = Buffer.alloc(32, 13);
const credentialVersion = gmailKeyVersion(credential);
const identityVersion = gmailKeyVersion(identity);

function platformEnvironment(
  changes: Partial<GmailIntegrationEnvironment> = {}
): GmailIntegrationEnvironment {
  return {
    NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
    UREDAN_GMAIL_PLATFORM_ENABLED: "true",
    UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY: credentialVersion,
    UREDAN_GMAIL_CREDENTIAL_KEYS: JSON.stringify({
      [credentialVersion]: credential.toString("base64url")
    }),
    UREDAN_GMAIL_IDENTITY_ACTIVE_KEY: identityVersion,
    UREDAN_GMAIL_IDENTITY_KEYS: JSON.stringify({
      [identityVersion]: identity.toString("base64url")
    }),
    ...changes
  };
}

function enabledEnvironment(
  changes: Partial<GmailIntegrationEnvironment> = {}
): GmailIntegrationEnvironment {
  return platformEnvironment({
    UREDAN_GMAIL_ENABLED: "true",
    UREDAN_GMAIL_MODE: "live",
    GOOGLE_GMAIL_OAUTH_CLIENT_ID: "gmail-client.apps.googleusercontent.com",
    GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID: "gmail-addon.apps.googleusercontent.com",
    GOOGLE_GMAIL_OAUTH_CLIENT_SECRET: "gmail-client-secret-value",
    ...changes
  });
}

describe("Gmail integration configuration", () => {
  it("keeps every Gmail gate off by default without requiring secrets", () => {
    expect(resolveGmailIntegrationConfig({ NEXT_PUBLIC_APP_URL: "http://localhost:3000" })).toEqual(
      {
        appOrigin: "http://localhost:3000",
        appsScript: null,
        platformEnabled: false,
        providerEnabled: false,
        captureEnabled: false,
        draftEnabled: false,
        oauth: null,
        secrets: null
      }
    );
  });

  it("keeps encrypted cleanup material available while the provider is killed", () => {
    const config = resolveGmailIntegrationConfig(platformEnvironment());

    expect(config.platformEnabled).toBe(true);
    expect(config.providerEnabled).toBe(false);
    expect(config.secrets?.credentialKeys.activeKeyVersion).toBe(credentialVersion);
    expect(config.secrets?.identityKeys.activeKeyVersion).toBe(identityVersion);
  });

  it("derives the exact callback and keeps capture and drafts independently disabled", () => {
    const config = resolveGmailIntegrationConfig(enabledEnvironment());

    expect(config.providerEnabled).toBe(true);
    expect(config.captureEnabled).toBe(false);
    expect(config.draftEnabled).toBe(false);
    expect(config.oauth?.callbackUrl).toBe(
      `https://app.uredan.example${GMAIL_OAUTH_CALLBACK_PATH}`
    );
  });

  it("allows the reviewed-draft rollout without enabling capture", () => {
    const config = resolveGmailIntegrationConfig(
      enabledEnvironment({ UREDAN_GMAIL_DRAFT_ENABLED: "true" })
    );

    expect(config.draftEnabled).toBe(true);
    expect(config.captureEnabled).toBe(false);
  });

  it("enables capture only with the exact Apps Script audience and endpoint", () => {
    const config = resolveGmailIntegrationConfig(
      enabledEnvironment({ UREDAN_GMAIL_CAPTURE_ENABLED: "true" })
    );
    expect(config.captureEnabled).toBe(true);
    expect(config.appsScript).toEqual({
      audience: "gmail-addon.apps.googleusercontent.com",
      captureEndpoint: "https://app.uredan.example/api/integrations/gmail/add-on/capture"
    });

    expect(() =>
      resolveGmailIntegrationConfig(
        enabledEnvironment({
          UREDAN_GMAIL_CAPTURE_ENABLED: "true",
          GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID: undefined
        })
      )
    ).toThrow("GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID");
  });

  it("fails closed for partial hierarchy, insecure origins, and malformed cohorts", () => {
    expect(() => resolveGmailIntegrationConfig({ UREDAN_GMAIL_ENABLED: "true" })).toThrow(
      "UREDAN_GMAIL_PLATFORM_ENABLED"
    );
    expect(() =>
      resolveGmailIntegrationConfig(
        enabledEnvironment({
          NEXT_PUBLIC_APP_URL: "http://app.uredan.example",
          VERCEL_ENV: "preview"
        })
      )
    ).toThrow("HTTPS application origin");
    expect(
      resolveGmailRolloutState(
        enabledEnvironment({ UREDAN_GMAIL_ROLLOUT_OWNER_IDS: "not-an-owner" }),
        "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6"
      )
    ).toEqual({
      enabled: true,
      available: false,
      captureAvailable: false,
      draftAvailable: false
    });
  });

  it("limits provider and draft presentation to the explicit owner cohort", () => {
    const allowed = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";
    const denied = "c11df663-f531-4d6d-abd9-65d3301b5321";
    const environment = enabledEnvironment({
      UREDAN_GMAIL_DRAFT_ENABLED: "true",
      UREDAN_GMAIL_CAPTURE_ENABLED: "true",
      UREDAN_GMAIL_ROLLOUT_OWNER_IDS: allowed
    });

    expect(resolveGmailRolloutState(environment, allowed)).toEqual({
      enabled: true,
      available: true,
      captureAvailable: true,
      draftAvailable: true
    });
    expect(resolveGmailRolloutState(environment, denied)).toEqual({
      enabled: true,
      available: false,
      captureAvailable: false,
      draftAvailable: false
    });
  });

  it("refuses an unbounded Gmail cohort in every deployed protected environment", () => {
    for (const deployment of [
      { VERCEL_ENV: "production" },
      { VERCEL_ENV: "preview" },
      { VERCEL_ENV: "development" },
      { NODE_ENV: "production" }
    ]) {
      expect(() => resolveGmailIntegrationConfig(enabledEnvironment(deployment))).toThrow(
        "explicit protected cohort in deployed environments"
      );
    }

    const allowed = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";
    for (const deployment of [{ VERCEL_ENV: "production" }, { NODE_ENV: "production" }]) {
      expect(
        resolveGmailIntegrationConfig(
          enabledEnvironment({
            ...deployment,
            UREDAN_GMAIL_ROLLOUT_OWNER_IDS: allowed
          })
        ).providerEnabled
      ).toBe(true);
    }
  });
});
