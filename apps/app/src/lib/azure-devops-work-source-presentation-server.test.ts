import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AzureDevOpsIntegrationEnvironment } from "./azure-devops-integration-config";
import {
  azureDevOpsTaskSourcesVisibleForOwner,
  azureDevOpsWorkSourceAvailableForOwner
} from "./azure-devops-work-source-presentation-server";

const owner = "11111111-1111-4111-8111-111111111111";
const enabled: AzureDevOpsIntegrationEnvironment = {
  NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
  UREDAN_WORK_SOURCES_ENABLED: "true",
  UREDAN_AZURE_DEVOPS_ENABLED: "true",
  UREDAN_AZURE_DEVOPS_BOARDS_ENABLED: "true",
  UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS: owner,
  AZURE_DEVOPS_ENTRA_CLIENT_ID: "99999999-9999-4999-8999-999999999999",
  AZURE_DEVOPS_ENTRA_CLIENT_SECRET: "entra-client-secret-value",
  UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY: "sha256-8OOLgw69ilBmFezR",
  UREDAN_WORK_SOURCES_CREDENTIAL_KEYS: JSON.stringify({
    "sha256-8OOLgw69ilBmFezR": Buffer.alloc(32, 11).toString("base64url")
  }),
  UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY: "sha256-ln6-NZYdlASzk1R7",
  UREDAN_WORK_SOURCES_IDENTITY_KEYS: JSON.stringify({
    "sha256-ln6-NZYdlASzk1R7": Buffer.alloc(32, 13).toString("base64url")
  })
};

describe("Azure DevOps task-source presentation gate", () => {
  it("skips the retained-link lookup for owners inside the rollout", async () => {
    const sources = { ownerHasActiveSources: vi.fn(async () => false) };
    expect(azureDevOpsWorkSourceAvailableForOwner(owner, enabled)).toBe(true);
    await expect(azureDevOpsTaskSourcesVisibleForOwner(owner, enabled, sources)).resolves.toBe(
      true
    );
    expect(sources.ownerHasActiveSources).not.toHaveBeenCalled();
  });

  it("keeps retained links visible after rollback and stays quiet without them", async () => {
    const sources = { ownerHasActiveSources: vi.fn(async () => true) };
    await expect(azureDevOpsTaskSourcesVisibleForOwner(owner, {}, sources)).resolves.toBe(true);
    expect(sources.ownerHasActiveSources).toHaveBeenCalledWith(owner);
    sources.ownerHasActiveSources.mockResolvedValueOnce(false);
    await expect(azureDevOpsTaskSourcesVisibleForOwner(owner, {}, sources)).resolves.toBe(false);
    sources.ownerHasActiveSources.mockRejectedValueOnce(new Error("database unavailable"));
    await expect(azureDevOpsTaskSourcesVisibleForOwner(owner, {}, sources)).resolves.toBe(false);
  });
});
