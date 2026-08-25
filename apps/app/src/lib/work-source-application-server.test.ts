import type { WorkSourceRepository } from "@uredan/db";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createWorkSourceProjectionPort } from "./work-source-application-server";

const allowedOwnerId = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";
const excludedOwnerId = "c11df663-f531-4d6d-abd9-65d3301b5321";

function enableOwnerRollout() {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
  vi.stubEnv("UREDAN_WORK_SOURCES_ENABLED", "true");
  vi.stubEnv("UREDAN_GITHUB_ENABLED", "true");
  vi.stubEnv("UREDAN_GITHUB_MODE", "mock");
  vi.stubEnv("UREDAN_GITHUB_ROLLOUT_OWNER_IDS", allowedOwnerId);
  vi.stubEnv("UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY", "sha256-8OOLgw69ilBmFezR");
  vi.stubEnv(
    "UREDAN_WORK_SOURCES_CREDENTIAL_KEYS",
    JSON.stringify({
      "sha256-8OOLgw69ilBmFezR": Buffer.alloc(32, 11).toString("base64url")
    })
  );
  vi.stubEnv("UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY", "sha256-ln6-NZYdlASzk1R7");
  vi.stubEnv(
    "UREDAN_WORK_SOURCES_IDENTITY_KEYS",
    JSON.stringify({
      "sha256-ln6-NZYdlASzk1R7": Buffer.alloc(32, 13).toString("base64url")
    })
  );
}

describe("work-source application rollout", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("rejects available-work reads outside the explicit owner cohort", async () => {
    enableOwnerRollout();
    const listAvailable = vi.fn();
    const repository = {
      listAvailable,
      hasUsableConnection: vi.fn()
    } as unknown as WorkSourceRepository;

    await expect(
      createWorkSourceProjectionPort(repository).listAvailable(excludedOwnerId, { pageSize: 25 })
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(listAvailable).not.toHaveBeenCalled();
  });

  it("keeps exact storage identity out of the available-work projection", async () => {
    enableOwnerRollout();
    const providerUpdatedAt = new Date("2026-08-24T08:00:00.000Z");
    const lastConfirmedAt = new Date("2026-08-24T08:01:00.000Z");
    const repository = {
      listAvailable: vi.fn().mockResolvedValue({
        nextCursor: null,
        facets: {
          organizations: ["uredan-app"],
          repositories: [
            { owner: "uredan-app", name: "uredan", sourceContainer: "uredan-app/uredan" }
          ]
        },
        items: [
          {
            id: "8ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6",
            ownerId: allowedOwnerId,
            provider: "github",
            providerInstance: "github.com",
            resourceType: "issue",
            providerResourceId: "I_storage_only",
            repositoryNodeId: "R_storage_only",
            itemNodeId: "I_storage_only",
            repositoryOwner: "uredan-app",
            repositoryName: "uredan",
            itemNumber: 193,
            itemKind: "issue",
            title: "Integration roadmap",
            lifecycleState: "open",
            relationship: "assigned",
            accountLabels: ["uredan-app"],
            externalUrl: "https://github.com/uredan-app/uredan/issues/193",
            providerUpdatedAt,
            lastConfirmedAt,
            stale: false,
            createdAt: providerUpdatedAt,
            updatedAt: lastConfirmedAt,
            sourceIdentityDigest: "f".repeat(64)
          }
        ]
      }),
      hasUsableConnection: vi.fn().mockResolvedValue(true)
    } as unknown as WorkSourceRepository;

    await expect(
      createWorkSourceProjectionPort(repository).listAvailable(allowedOwnerId, { pageSize: 25 })
    ).resolves.toEqual({
      nextCursor: null,
      sourcesConfigured: true,
      facets: {
        organizations: ["uredan-app"],
        repositories: [
          { owner: "uredan-app", name: "uredan", sourceContainer: "uredan-app/uredan" }
        ]
      },
      items: [
        {
          id: "8ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6",
          provider: "github",
          title: "Integration roadmap",
          itemKind: "issue",
          lifecycleState: "open",
          relationship: "assigned",
          repository: { owner: "uredan-app", name: "uredan", number: 193 },
          accountLabels: ["uredan-app"],
          externalUrl: "https://github.com/uredan-app/uredan/issues/193",
          providerUpdatedAt: "2026-08-24T08:00:00.000Z",
          lastConfirmedAt: "2026-08-24T08:01:00.000Z",
          stale: false
        }
      ]
    });
  });
});
