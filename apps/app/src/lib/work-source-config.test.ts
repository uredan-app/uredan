import { describe, expect, it } from "vitest";

import {
  GITHUB_CALLBACK_PATH,
  GITHUB_WEBHOOK_PATH,
  resolveWorkSourceConfig,
  resolveWorkSourceRolloutState,
  type WorkSourceEnvironment
} from "./work-source-config";

const credentialKey = Buffer.alloc(32, 11).toString("base64url");
const identityKey = Buffer.alloc(32, 13).toString("base64url");
const credentialKeyVersion = "sha256-8OOLgw69ilBmFezR";
const identityKeyVersion = "sha256-ln6-NZYdlASzk1R7";

function platformEnvironment(changes: Partial<WorkSourceEnvironment> = {}): WorkSourceEnvironment {
  return {
    NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
    UREDAN_WORK_SOURCES_ENABLED: "true",
    UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY: credentialKeyVersion,
    UREDAN_WORK_SOURCES_CREDENTIAL_KEYS: JSON.stringify({
      [credentialKeyVersion]: credentialKey
    }),
    UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY: identityKeyVersion,
    UREDAN_WORK_SOURCES_IDENTITY_KEYS: JSON.stringify({ [identityKeyVersion]: identityKey }),
    ...changes
  };
}

function liveEnvironment(changes: Partial<WorkSourceEnvironment> = {}): WorkSourceEnvironment {
  return platformEnvironment({
    UREDAN_GITHUB_ENABLED: "true",
    UREDAN_GITHUB_MODE: "live",
    GITHUB_APP_ID: "1234567",
    GITHUB_APP_SLUG: "uredan-example",
    GITHUB_APP_CLIENT_ID: "Iv23liExampleClient",
    GITHUB_APP_CLIENT_SECRET: "github-client-secret-value",
    GITHUB_APP_PRIVATE_KEY:
      "-----BEGIN PRIVATE KEY-----\n" + "a".repeat(80) + "\n-----END PRIVATE KEY-----",
    GITHUB_APP_WEBHOOK_SECRET: "github-webhook-secret-value",
    ...changes
  });
}

describe("work-source configuration", () => {
  it("keeps both rollout gates off by default without requiring credentials", () => {
    expect(resolveWorkSourceConfig({ NEXT_PUBLIC_APP_URL: "http://localhost:3000" })).toEqual({
      appOrigin: "http://localhost:3000",
      platformEnabled: false,
      githubEnabled: false,
      githubDiscussionsEnabled: false,
      github: null,
      secrets: null
    });
  });

  it("keeps cleanup configuration available while GitHub is killed", () => {
    const config = resolveWorkSourceConfig(platformEnvironment());

    expect(config.platformEnabled).toBe(true);
    expect(config.githubEnabled).toBe(false);
    expect(config.githubDiscussionsEnabled).toBe(false);
    expect(config.github).toBeNull();
    expect(config.secrets?.credentialKeys.activeKeyVersion).toBe(credentialKeyVersion);
    expect(config.secrets?.identityKeys.activeKeyVersion).toBe(identityKeyVersion);
  });

  it("derives exact same-origin callback and webhook URLs for live mode", () => {
    const config = resolveWorkSourceConfig(liveEnvironment());

    expect(config.githubEnabled).toBe(true);
    expect(config.github).toMatchObject({
      mode: "live",
      appId: "1234567",
      appSlug: "uredan-example",
      callbackUrl: `https://app.uredan.example${GITHUB_CALLBACK_PATH}`,
      webhookUrl: `https://app.uredan.example${GITHUB_WEBHOOK_PATH}`
    });
  });

  it("allows mock mode only outside deployed environments", () => {
    expect(
      resolveWorkSourceConfig(
        platformEnvironment({ UREDAN_GITHUB_ENABLED: "true", UREDAN_GITHUB_MODE: "mock" })
      ).github
    ).toMatchObject({ mode: "mock" });

    expect(() =>
      resolveWorkSourceConfig(
        platformEnvironment({
          UREDAN_GITHUB_ENABLED: "true",
          UREDAN_GITHUB_MODE: "mock",
          VERCEL_ENV: "preview"
        })
      )
    ).toThrow("Mock GitHub integration is not allowed");
  });

  it("fails closed for partial, malformed, or insecure deployed configuration", () => {
    expect(() =>
      resolveWorkSourceConfig({
        NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
        UREDAN_WORK_SOURCES_ENABLED: "true"
      })
    ).toThrow("UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY");

    expect(() =>
      resolveWorkSourceConfig(
        platformEnvironment({
          NEXT_PUBLIC_APP_URL: "http://app.uredan.example",
          NODE_ENV: "production"
        })
      )
    ).toThrow("HTTPS application origin");

    expect(() => resolveWorkSourceConfig(liveEnvironment({ GITHUB_APP_ID: "zero" }))).toThrow();
  });

  it("limits presentation to an explicit owner cohort without pausing the platform", () => {
    const allowedOwnerId = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";
    const otherOwnerId = "c11df663-f531-4d6d-abd9-65d3301b5321";
    const environment = liveEnvironment({ UREDAN_GITHUB_ROLLOUT_OWNER_IDS: allowedOwnerId });

    expect(resolveWorkSourceRolloutState(environment, allowedOwnerId)).toEqual({
      enabled: true,
      available: true,
      discussionsAvailable: false
    });
    expect(resolveWorkSourceRolloutState(environment, otherOwnerId)).toEqual({
      enabled: true,
      available: false,
      discussionsAvailable: false
    });
    expect(resolveWorkSourceRolloutState(environment)).toEqual({
      enabled: true,
      available: true,
      discussionsAvailable: false
    });
  });

  it("makes configured GitHub available to every owner when no cohort is present", () => {
    const firstOwnerId = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";
    const secondOwnerId = "c11df663-f531-4d6d-abd9-65d3301b5321";
    const environment = liveEnvironment();

    expect(resolveWorkSourceRolloutState(environment, firstOwnerId)).toEqual({
      enabled: true,
      available: true,
      discussionsAvailable: false
    });
    expect(resolveWorkSourceRolloutState(environment, secondOwnerId)).toEqual({
      enabled: true,
      available: true,
      discussionsAvailable: false
    });
  });

  it("fails the owner cohort closed when it is malformed or duplicated", () => {
    const ownerId = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";
    expect(
      resolveWorkSourceRolloutState(
        liveEnvironment({ UREDAN_GITHUB_ROLLOUT_OWNER_IDS: "not-an-owner" }),
        ownerId
      )
    ).toEqual({ enabled: true, available: false, discussionsAvailable: false });
    expect(
      resolveWorkSourceRolloutState(
        liveEnvironment({ UREDAN_GITHUB_ROLLOUT_OWNER_IDS: `${ownerId},${ownerId}` }),
        ownerId
      )
    ).toEqual({ enabled: true, available: false, discussionsAvailable: false });
  });

  it("keeps Discussions off until their independent gate is enabled", () => {
    expect(
      resolveWorkSourceRolloutState(liveEnvironment({ UREDAN_GITHUB_DISCUSSIONS_ENABLED: "true" }))
    ).toEqual({ enabled: true, available: true, discussionsAvailable: true });
    expect(
      resolveWorkSourceRolloutState(liveEnvironment({ UREDAN_GITHUB_ENABLED: "false" }))
    ).toEqual({ enabled: true, available: false, discussionsAvailable: false });
  });
});
