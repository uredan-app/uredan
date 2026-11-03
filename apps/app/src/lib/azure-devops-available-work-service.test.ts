import { ApplicationError } from "@uredan/application";
import { AzureDevOpsWorkError, type AzureDevOpsWorkRepository } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  createAzureDevOpsAvailableCursors,
  createAzureDevOpsAvailableWorkService
} from "./azure-devops-available-work-service";
import type { AzureDevOpsIntegrationEnvironment } from "./azure-devops-integration-config";

const owner = "11111111-1111-4111-8111-111111111111";
const otherOwner = "11111111-1111-4111-8111-111111111112";
const itemId = "22222222-2222-4222-8222-222222222222";
const organizationId = "33333333-3333-4333-8333-333333333333";
const projectId = "44444444-4444-4444-8444-444444444444";
const repositoryId = "55555555-5555-4555-8555-555555555555";
const connectionId = "66666666-6666-4666-8666-666666666666";
const identityKeyVersion = "sha256-ln6-NZYdlASzk1R7";
const snapshot = "a".repeat(64);
const now = new Date("2026-11-03T10:00:00.000Z");

function environment(
  changes: Partial<AzureDevOpsIntegrationEnvironment> = {}
): AzureDevOpsIntegrationEnvironment {
  return {
    NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
    UREDAN_WORK_SOURCES_ENABLED: "true",
    UREDAN_AZURE_DEVOPS_ENABLED: "true",
    UREDAN_AZURE_DEVOPS_BOARDS_ENABLED: "true",
    UREDAN_AZURE_DEVOPS_REPOS_ENABLED: "true",
    AZURE_DEVOPS_ENTRA_CLIENT_ID: "99999999-9999-4999-8999-999999999999",
    AZURE_DEVOPS_ENTRA_CLIENT_SECRET: "entra-client-secret-value",
    UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY: "sha256-8OOLgw69ilBmFezR",
    UREDAN_WORK_SOURCES_CREDENTIAL_KEYS: JSON.stringify({
      "sha256-8OOLgw69ilBmFezR": Buffer.alloc(32, 11).toString("base64url")
    }),
    UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY: identityKeyVersion,
    UREDAN_WORK_SOURCES_IDENTITY_KEYS: JSON.stringify({
      [identityKeyVersion]: Buffer.alloc(32, 13).toString("base64url")
    }),
    ...changes
  };
}

const keyring = {
  activeKeyVersion: identityKeyVersion,
  keys: new Map([[identityKeyVersion, Buffer.alloc(32, 13)]])
};

function repository(overrides: Partial<Pick<AzureDevOpsWorkRepository, "list" | "facets">> = {}) {
  return {
    facets: vi.fn(async () => ({
      sourcesConfigured: true,
      accounts: [{ connectionId, label: "Work", state: "healthy" as const }],
      organizations: [{ id: organizationId, name: "Contoso" }],
      projects: [{ id: projectId, organizationId, name: "Planner" }],
      repositories: [{ id: repositoryId, projectId, name: "web" }],
      workItemTypes: ["Bug"]
    })),
    list: vi.fn(async () => ({
      snapshot,
      nextPosition: { at: "2026-10-01T10:00:00.000Z", id: itemId },
      items: [
        {
          id: itemId,
          itemKind: "pull_request" as const,
          title: "Ship sign-in",
          number: 41,
          typeLabel: "Pull request",
          stateLabel: "active",
          stateCategory: "active" as const,
          lifecycleState: "draft" as const,
          relationship: "review_requested" as const,
          organization: { id: organizationId, name: "Contoso" },
          project: { id: projectId, name: "Planner" },
          repository: { id: repositoryId, name: "web" },
          accountLabels: ["Work"],
          externalUrl: "https://dev.azure.com/contoso/Planner/_git/web/pullrequest/41",
          providerUpdatedAt: null,
          lastConfirmedAt: now,
          stale: false
        }
      ]
    })),
    ...overrides
  };
}

describe("Azure DevOps Available work service", () => {
  it("projects the strict Azure contract and continues with a fenced, owner-bound cursor", async () => {
    const repo = repository();
    const service = createAzureDevOpsAvailableWorkService({
      repository: repo,
      environment: environment(),
      now: () => now
    });
    const first = await service.list(owner, {
      provider: "azure_devops",
      itemKind: "pull_request",
      state: "active",
      pageSize: 1
    });
    expect(first).toMatchObject({
      provider: "azure_devops",
      sourcesConfigured: true,
      facets: { itemKinds: ["work_item", "pull_request"], workItemTypes: ["Bug"] },
      items: [
        {
          id: itemId,
          itemKind: "pull_request",
          number: 41,
          draft: true,
          state: { label: "active", category: "active" },
          repository: { id: repositoryId, name: "web" },
          providerUpdatedAt: null,
          lastConfirmedAt: now.toISOString(),
          stale: false
        }
      ]
    });
    expect(repo.list).toHaveBeenCalledWith(owner, {
      itemKind: "pull_request",
      state: "active",
      pageSize: 1,
      allowedItemKinds: ["work_item", "pull_request"]
    });
    await service.list(owner, {
      provider: "azure_devops",
      itemKind: "pull_request",
      state: "active",
      pageSize: 1,
      cursor: first.nextCursor!
    });
    expect(repo.list).toHaveBeenLastCalledWith(
      owner,
      expect.objectContaining({
        position: { at: "2026-10-01T10:00:00.000Z", id: itemId },
        expectedSnapshot: snapshot
      })
    );
  });

  it("rejects a cursor from another owner, query, deadline, or tampered body as a reload", async () => {
    const service = createAzureDevOpsAvailableWorkService({
      repository: repository(),
      environment: environment(),
      now: () => now
    });
    const input = { provider: "azure_devops" as const, state: "active" as const, pageSize: 1 };
    const { nextCursor } = await service.list(owner, input);
    const cursors = createAzureDevOpsAvailableCursors(keyring, () => now);
    const expired = cursors.seal(
      owner,
      cursors.open(owner, nextCursor!) as never,
      now.getTime() - 1
    );
    const [version, body, signature] = nextCursor!.split(".");
    for (const [ownerId, cursor, changes] of [
      [otherOwner, nextCursor!, {}],
      [owner, nextCursor!, { itemKind: "work_item" as const }],
      [owner, expired, {}],
      [owner, `${version}.${body}x.${signature}`, {}],
      [owner, "not-a-cursor", {}]
    ] as const) {
      await expect(service.list(ownerId, { ...input, ...changes, cursor })).rejects.toMatchObject({
        code: "CONFLICT"
      });
    }
  });

  it("maps a changed snapshot to a reload and an invalid repository query to invalid input", async () => {
    for (const [code, expected] of [
      ["conflict", "CONFLICT"],
      ["invalid_input", "INVALID_INPUT"]
    ] as const) {
      const service = createAzureDevOpsAvailableWorkService({
        repository: repository({
          list: vi.fn(async () => {
            throw new AzureDevOpsWorkError(code);
          })
        }),
        environment: environment(),
        now: () => now
      });
      await expect(
        service.list(owner, { provider: "azure_devops", state: "active", pageSize: 50 })
      ).rejects.toMatchObject({ code: expected });
    }
  });

  it("stops at provider, cohort, and direction gates before reading storage", async () => {
    for (const changes of [
      { UREDAN_AZURE_DEVOPS_ENABLED: "false" },
      { UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS: otherOwner },
      { UREDAN_AZURE_DEVOPS_BOARDS_ENABLED: "false", UREDAN_AZURE_DEVOPS_REPOS_ENABLED: "false" }
    ]) {
      const repo = repository();
      const service = createAzureDevOpsAvailableWorkService({
        repository: repo,
        environment: environment(changes),
        now: () => now
      });
      await expect(
        service.list(owner, { provider: "azure_devops", state: "active", pageSize: 50 })
      ).rejects.toBeInstanceOf(ApplicationError);
      expect(repo.list).not.toHaveBeenCalled();
    }

    const repo = repository();
    const boardsOnly = createAzureDevOpsAvailableWorkService({
      repository: repo,
      environment: environment({ UREDAN_AZURE_DEVOPS_REPOS_ENABLED: "false" }),
      now: () => now
    });
    await expect(
      boardsOnly.list(owner, {
        provider: "azure_devops",
        itemKind: "pull_request",
        state: "active",
        pageSize: 50
      })
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(repo.list).not.toHaveBeenCalled();
  });
});
