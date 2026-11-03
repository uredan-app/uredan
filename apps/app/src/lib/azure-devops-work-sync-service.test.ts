import { createTrustedAzureDevOpsWorkSyncPrincipal } from "@uredan/application";
import { describe, expect, it, vi } from "vitest";

import type { AzureDevOpsIntegrationEnvironment } from "./azure-devops-integration-config";
import { createAzureDevOpsWorkSyncService } from "./azure-devops-work-sync-service";

const owner = "11111111-1111-4111-8111-111111111111";
const otherOwner = "11111111-1111-4111-8111-111111111112";
const connection = "22222222-2222-4222-8222-222222222222";
const otherConnection = "22222222-2222-4222-8222-222222222223";

function environment(
  changes: Partial<AzureDevOpsIntegrationEnvironment> = {}
): AzureDevOpsIntegrationEnvironment {
  return {
    NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
    UREDAN_WORK_SOURCES_ENABLED: "true",
    UREDAN_AZURE_DEVOPS_ENABLED: "true",
    UREDAN_AZURE_DEVOPS_BOARDS_ENABLED: "true",
    AZURE_DEVOPS_ENTRA_CLIENT_ID: "99999999-9999-4999-8999-999999999999",
    AZURE_DEVOPS_ENTRA_CLIENT_SECRET: "entra-client-secret-value",
    UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY: "sha256-8OOLgw69ilBmFezR",
    UREDAN_WORK_SOURCES_CREDENTIAL_KEYS: JSON.stringify({
      "sha256-8OOLgw69ilBmFezR": Buffer.alloc(32, 11).toString("base64url")
    }),
    UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY: "sha256-ln6-NZYdlASzk1R7",
    UREDAN_WORK_SOURCES_IDENTITY_KEYS: JSON.stringify({
      "sha256-ln6-NZYdlASzk1R7": Buffer.alloc(32, 13).toString("base64url")
    }),
    ...changes
  };
}

describe("Azure DevOps scheduled work sync service", () => {
  it("syncs owner-fair due targets with the configured cohort and aggregates outcomes", async () => {
    const repository = {
      dueSyncTargets: vi.fn(async () => [
        { ownerId: owner, connectionId: connection },
        { ownerId: otherOwner, connectionId: otherConnection }
      ])
    };
    const integration = {
      syncWork: vi.fn(async (_owner: string, connectionId: string) =>
        connectionId === connection
          ? { accountId: connectionId, status: "confirmed" as const, items: 12 }
          : { accountId: connectionId, status: "partial" as const, items: 3 }
      )
    };
    const service = createAzureDevOpsWorkSyncService({
      environment: environment({ UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS: `${owner},${otherOwner}` }),
      repository,
      integration
    });
    await expect(service.run(createTrustedAzureDevOpsWorkSyncPrincipal())).resolves.toEqual({
      configured: true,
      attempted: 2,
      confirmed: 1,
      partial: 1,
      deferred: 0,
      failed: 0,
      items: 15,
      healthy: true
    });
    expect(repository.dueSyncTargets).toHaveBeenCalledWith([owner, otherOwner], {
      limit: 4,
      staleAfterMilliseconds: 300_000
    });
  });

  it("isolates one connection failure and rejects a mismatched result", async () => {
    const service = createAzureDevOpsWorkSyncService({
      environment: environment(),
      repository: {
        dueSyncTargets: vi.fn(async () => [
          { ownerId: owner, connectionId: connection },
          { ownerId: otherOwner, connectionId: otherConnection }
        ])
      },
      integration: {
        syncWork: vi.fn(async (_owner: string, connectionId: string) => {
          if (connectionId === connection) throw new Error("provider body must stay private");
          return { accountId: connection, status: "confirmed" as const, items: 1 };
        })
      }
    });
    await expect(service.run(createTrustedAzureDevOpsWorkSyncPrincipal())).resolves.toMatchObject({
      attempted: 2,
      failed: 2,
      healthy: false
    });
  });

  it("does nothing while the provider or both directions are off", async () => {
    for (const changes of [
      { UREDAN_AZURE_DEVOPS_ENABLED: "false", UREDAN_AZURE_DEVOPS_BOARDS_ENABLED: "false" },
      { UREDAN_AZURE_DEVOPS_BOARDS_ENABLED: "false" }
    ]) {
      const repository = { dueSyncTargets: vi.fn() };
      const service = createAzureDevOpsWorkSyncService({
        environment: environment(changes),
        repository,
        integration: { syncWork: vi.fn() }
      });
      await expect(service.run(createTrustedAzureDevOpsWorkSyncPrincipal())).resolves.toMatchObject(
        { configured: false, attempted: 0, healthy: true }
      );
      expect(repository.dueSyncTargets).not.toHaveBeenCalled();
    }
  });

  it("requires the trusted scheduler principal", async () => {
    const service = createAzureDevOpsWorkSyncService({
      environment: environment(),
      repository: { dueSyncTargets: vi.fn() },
      integration: { syncWork: vi.fn() }
    });
    await expect(service.run({} as never)).rejects.toMatchObject({
      code: "AUTHENTICATION_REQUIRED"
    });
  });
});
