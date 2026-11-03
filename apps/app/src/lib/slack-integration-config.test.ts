import { describe, expect, it } from "vitest";

import {
  resolveSlackIntegrationConfig,
  resolveSlackRolloutState
} from "./slack-integration-config";

const owner = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";
const keyring = {
  UREDAN_SLACK_CREDENTIAL_ACTIVE_KEY: "sha256-DJS3gTSlt213d6Yq",
  UREDAN_SLACK_CREDENTIAL_KEYS:
    '{"sha256-DJS3gTSlt213d6Yq":"KSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSk"}',
  UREDAN_SLACK_IDENTITY_ACTIVE_KEY: "sha256-7r1q5-16CIU0E5Lr",
  UREDAN_SLACK_IDENTITY_KEYS:
    '{"sha256-7r1q5-16CIU0E5Lr":"KysrKysrKysrKysrKysrKysrKysrKysrKysrKysrKys"}'
};
const enabled = {
  NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
  UREDAN_SLACK_PLATFORM_ENABLED: "true",
  UREDAN_SLACK_ENABLED: "true",
  UREDAN_SLACK_ROLLOUT_OWNER_IDS: owner,
  SLACK_APP_ID: "A0APPSLACK1",
  SLACK_CLIENT_ID: "1234567890.0987654321",
  SLACK_CLIENT_SECRET: "slackClientSecretValue0001",
  SLACK_SIGNING_SECRET: "slackSigningSecretValue0001",
  ...keyring
};

describe("Slack integration config", () => {
  it("is default-off", () => {
    expect(resolveSlackIntegrationConfig({})).toMatchObject({
      platformEnabled: false,
      providerEnabled: false,
      provider: null,
      secrets: null
    });
    expect(resolveSlackRolloutState({}, owner)).toEqual({ enabled: false, available: false });
  });

  it("requires the platform gate before the provider gate", () => {
    expect(() => resolveSlackIntegrationConfig({ UREDAN_SLACK_ENABLED: "true" })).toThrow(
      "UREDAN_SLACK_PLATFORM_ENABLED"
    );
  });

  it("requires a protected cohort in deployed environments", () => {
    expect(() =>
      resolveSlackIntegrationConfig({
        ...enabled,
        UREDAN_SLACK_ROLLOUT_OWNER_IDS: "",
        VERCEL_ENV: "preview"
      })
    ).toThrow("UREDAN_SLACK_ROLLOUT_OWNER_IDS");
  });

  it("derives the exact callback URL and limits availability to the cohort", () => {
    expect(resolveSlackIntegrationConfig(enabled).provider?.callbackUrl).toBe(
      "https://app.uredan.example/api/integrations/slack/callback"
    );
    expect(resolveSlackRolloutState(enabled, owner)).toEqual({ enabled: true, available: true });
    expect(resolveSlackRolloutState(enabled, "0f3d6a0e-8a4b-4c55-9c39-1b2e5a3f4d61")).toEqual({
      enabled: true,
      available: false
    });
  });

  it("rejects malformed Slack credentials without echoing them", () => {
    expect(() =>
      resolveSlackIntegrationConfig({ ...enabled, SLACK_SIGNING_SECRET: "short secret" })
    ).toThrow("SLACK_SIGNING_SECRET is not valid.");
  });
});
