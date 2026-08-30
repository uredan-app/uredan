import { describe, expect, it } from "vitest";

import {
  resolveAzureDevOpsIntegrationConfig,
  resolveAzureDevOpsRolloutState,
  type AzureDevOpsIntegrationEnvironment
} from "./azure-devops-integration-config";

const credentialKeyVersion = "sha256-8OOLgw69ilBmFezR";
const identityKeyVersion = "sha256-ln6-NZYdlASzk1R7";
const ownerId = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";

function environment(
  changes: Partial<AzureDevOpsIntegrationEnvironment> = {}
): AzureDevOpsIntegrationEnvironment {
  return {
    NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
    UREDAN_WORK_SOURCES_ENABLED: "true",
    UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY: credentialKeyVersion,
    UREDAN_WORK_SOURCES_CREDENTIAL_KEYS: JSON.stringify({
      [credentialKeyVersion]: Buffer.alloc(32, 11).toString("base64url")
    }),
    UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY: identityKeyVersion,
    UREDAN_WORK_SOURCES_IDENTITY_KEYS: JSON.stringify({
      [identityKeyVersion]: Buffer.alloc(32, 13).toString("base64url")
    }),
    ...changes
  };
}

function enabledEnvironment(
  changes: Partial<AzureDevOpsIntegrationEnvironment> = {}
): AzureDevOpsIntegrationEnvironment {
  return environment({
    UREDAN_AZURE_DEVOPS_ENABLED: "true",
    AZURE_DEVOPS_ENTRA_CLIENT_ID: "11111111-1111-4111-8111-111111111111",
    AZURE_DEVOPS_ENTRA_CLIENT_SECRET: "entra-client-secret-value",
    ...changes
  });
}

describe("Azure DevOps integration configuration", () => {
  it("keeps every Azure gate disabled by default without provider credentials", () => {
    expect(resolveAzureDevOpsIntegrationConfig(environment())).toMatchObject({
      platformEnabled: true,
      providerEnabled: false,
      boardsEnabled: false,
      reposEnabled: false,
      prepareEnabled: false,
      oauth: null
    });
  });

  it("derives the exact same-origin callback and independent direction gates", () => {
    expect(
      resolveAzureDevOpsIntegrationConfig(
        enabledEnvironment({ UREDAN_AZURE_DEVOPS_BOARDS_ENABLED: "true" })
      )
    ).toMatchObject({
      providerEnabled: true,
      boardsEnabled: true,
      reposEnabled: false,
      prepareEnabled: false,
      oauth: {
        callbackUrl: "https://app.uredan.example/api/integrations/azure-devops/callback",
        clientId: "11111111-1111-4111-8111-111111111111"
      }
    });
  });

  it("does not couple Azure availability to malformed GitHub provider configuration", () => {
    expect(
      resolveAzureDevOpsIntegrationConfig(
        enabledEnvironment({
          UREDAN_GITHUB_ENABLED: "true",
          UREDAN_GITHUB_MODE: "not-a-mode",
          GITHUB_APP_ID: "not-an-id"
        })
      )
    ).toMatchObject({ providerEnabled: true, oauth: { clientId: expect.any(String) } });
  });

  it("fails closed for partial gates, credentials, and future prepare", () => {
    expect(() =>
      resolveAzureDevOpsIntegrationConfig(
        environment({ UREDAN_AZURE_DEVOPS_BOARDS_ENABLED: "true" })
      )
    ).toThrow("UREDAN_AZURE_DEVOPS_ENABLED");
    expect(() =>
      resolveAzureDevOpsIntegrationConfig(
        enabledEnvironment({ AZURE_DEVOPS_ENTRA_CLIENT_ID: "not-a-guid" })
      )
    ).toThrow();
    expect(() =>
      resolveAzureDevOpsIntegrationConfig(
        enabledEnvironment({ AZURE_DEVOPS_ENTRA_CLIENT_SECRET: "s".repeat(513) })
      )
    ).toThrow("16 to 512");
    expect(() =>
      resolveAzureDevOpsIntegrationConfig(
        enabledEnvironment({ UREDAN_AZURE_DEVOPS_PREPARE_ENABLED: "true" })
      )
    ).toThrow("must remain disabled");
  });

  it("restricts presentation to the explicit owner cohort", () => {
    const env = enabledEnvironment({ UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS: ownerId });
    expect(resolveAzureDevOpsRolloutState(env, ownerId)).toEqual({
      enabled: true,
      available: true
    });
    expect(resolveAzureDevOpsRolloutState(env, "c11df663-f531-4d6d-abd9-65d3301b5321")).toEqual({
      enabled: true,
      available: false
    });
  });
});
