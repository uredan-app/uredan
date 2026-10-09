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

  it("combines retained Gmail and Linear v2 sources with an explicit DTO allowlist and ISO times", async () => {
    const taskId = "f6b373e5-7e79-4f5c-bd09-6b5cb903548e";
    const gmail = {
      kind: "gmail" as const,
      linkId: "19c6ab32-0904-4a6d-8e96-7b21cc7112ab",
      taskId,
      resourceId: "d9f95e2e-c261-48f1-819c-ea4f221bc4fd",
      relationshipMode: "created_from" as const,
      externalHref: null,
      accountLabel: null,
      connectionState: "disconnected" as const,
      sourceState: "unavailable" as const,
      draftThreadAvailable: false,
      capturedAt: "2026-09-02 08:15:00+00",
      lastConfirmedAt: "2026-09-02 08:15:00+00",
      linkVersion: 1,
      privateBody: "private retained provider data"
    };
    const linear = {
      kind: "linear" as const,
      linkId: "b3000000-0000-4000-8000-000000000001",
      resourceKind: "project" as const,
      title: "Synthetic project",
      identifier: null,
      workspaceName: null,
      externalHref: null,
      accountLabels: [],
      connectionState: "disconnected" as const,
      sourceState: "unavailable" as const,
      relationshipMode: "created_from" as const,
      capturedAt: "2026-10-09T02:00:00Z",
      lastConfirmedAt: "2026-10-09T02:00:00Z",
      linkVersion: 1
    };
    const tasks = { listTaskIntegrationSources: vi.fn(async () => [gmail]) };
    const linearSources = { listForTask: vi.fn(async () => [linear]) };
    const output = await createWorkSourceProjectionPort(
      {} as WorkSourceRepository,
      tasks,
      linearSources
    ).listTaskSourcesV2!(allowedOwnerId, taskId);
    expect(output.sources).toHaveLength(2);
    expect(output.sources[1]).toEqual(linear);
    expect(output.sources[0]).toMatchObject({
      capturedAt: "2026-09-02T08:15:00.000Z",
      lastConfirmedAt: "2026-09-02T08:15:00.000Z"
    });
    for (const field of ["privateBody", "resourceId", "taskId", "relationshipMode"])
      expect(output.sources[0]).not.toHaveProperty(field);
    expect(linearSources.listForTask).toHaveBeenCalledWith(allowedOwnerId, taskId);
    expect(tasks.listTaskIntegrationSources).toHaveBeenCalledWith(allowedOwnerId, taskId);
  });

  it("projects exact Gmail source links without provider message identifiers", async () => {
    const repository = {} as WorkSourceRepository;
    const tasks = {
      listTaskIntegrationSources: vi.fn(async () => [
        {
          kind: "gmail" as const,
          linkId: "19c6ab32-0904-4a6d-8e96-7b21cc7112ab",
          taskId: "f6b373e5-7e79-4f5c-bd09-6b5cb903548e",
          resourceId: "d9f95e2e-c261-48f1-819c-ea4f221bc4fd",
          relationshipMode: "created_from" as const,
          externalHref: "https://mail.google.com/mail/u/0/?view=pt&th=synthetic_thread_397",
          accountLabel: "work@example.test",
          connectionState: "connected" as const,
          sourceState: "available" as const,
          draftThreadAvailable: true,
          capturedAt: "2026-09-02T08:15:00.000Z",
          lastConfirmedAt: "2026-09-02T08:15:00.000Z",
          linkVersion: 1
        }
      ])
    };

    await expect(
      createWorkSourceProjectionPort(repository, tasks as never).listTaskSources!(
        allowedOwnerId,
        "f6b373e5-7e79-4f5c-bd09-6b5cb903548e"
      )
    ).resolves.toEqual({
      taskId: "f6b373e5-7e79-4f5c-bd09-6b5cb903548e",
      sources: [
        {
          kind: "gmail",
          linkId: "19c6ab32-0904-4a6d-8e96-7b21cc7112ab",
          externalHref: "https://mail.google.com/mail/u/0/?view=pt&th=synthetic_thread_397",
          accountLabel: "work@example.test",
          connectionState: "connected",
          sourceState: "available",
          draftThreadAvailable: true,
          capturedAt: "2026-09-02T08:15:00.000Z",
          lastConfirmedAt: "2026-09-02T08:15:00.000Z",
          linkVersion: 1
        }
      ]
    });
    expect(tasks.listTaskIntegrationSources).toHaveBeenCalledWith(
      allowedOwnerId,
      "f6b373e5-7e79-4f5c-bd09-6b5cb903548e"
    );
  });
});
