import { azureDevOpsResourceAreaIds, type NormalizedWorkSourceItem } from "@uredan/application";
import { IntegrationItemError } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import { AzureDevOpsReadProviderError } from "./azure-devops-read-provider";
import {
  synchronizeAzureDevOpsScopes,
  type AzureDevOpsSyncReadPort,
  type AzureDevOpsSyncScope
} from "./azure-devops-work-sync";

const organization = { azureId: "11111111-1111-4111-8111-111111111111", label: "Contoso" };
const project = { azureId: "22222222-2222-4222-8222-222222222222", label: "Planner" };
const otherProject = { azureId: "44444444-4444-4444-8444-444444444444", label: "Ops" };
const repository = { azureId: "33333333-3333-4333-8333-333333333333", label: "web" };
const profileId = "55555555-5555-4555-8555-555555555555";
const now = new Date("2026-11-03T10:00:00.000Z");

const projectScope: AzureDevOpsSyncScope = {
  kind: "project",
  organization,
  project,
  repository: null
};
const otherProjectScope: AzureDevOpsSyncScope = { ...projectScope, project: otherProject };
const repositoryScope: AzureDevOpsSyncScope = {
  kind: "repository",
  organization,
  project,
  repository
};

function result<T>(value: T, nextRequestNotBefore: Date | null = null) {
  return {
    value,
    rateLimit: { delay: null, limit: null, remaining: null, reset: null, resource: null },
    nextRequestNotBefore
  } as never;
}

function item(
  kind: "work_item" | "pull_request",
  number: number,
  availableForCapture = true
): NormalizedWorkSourceItem {
  return {
    identity: {
      provider: "azure_devops",
      providerInstanceId: organization.azureId,
      resourceType: kind,
      immutableResourceId: String(number)
    },
    itemKind: kind,
    sourceNumber: number,
    title: `Item ${number}`,
    providerTypeLabel: kind === "work_item" ? "Task" : "Pull request",
    providerState: { label: "Active", category: kind === "work_item" ? "in_progress" : "active" },
    lifecycleState: availableForCapture ? "open" : "closed",
    relationship: "none",
    containers: [],
    externalUrl: `https://dev.azure.com/contoso/Planner/_workitems/edit/${number}`,
    revision: "rev:1",
    projectionDigest: `sha256:${"a".repeat(64)}`,
    providerCreatedAt: null,
    providerUpdatedAt: null,
    providerClosedAt: null,
    lastConfirmedAt: now.toISOString(),
    stale: false,
    availableForCapture
  } as unknown as NormalizedWorkSourceItem;
}

function fakePort(overrides: Partial<AzureDevOpsSyncReadPort> = {}) {
  const port: AzureDevOpsSyncReadPort = {
    resolveResourceArea: vi.fn(async ({ organizationId, resourceAreaId }) =>
      result({ organizationId, resourceAreaId, serviceBase: "https://dev.azure.com/contoso/" })
    ),
    listWorkItemTypes: vi.fn(async () =>
      result([
        { name: "Task", referenceName: "Microsoft.VSTS.WorkItemTypes.Task" },
        { name: "Bug", referenceName: "Microsoft.VSTS.WorkItemTypes.Bug" }
      ])
    ),
    listWorkItemStates: vi.fn(async () =>
      result([
        { name: "New", category: "Proposed" },
        { name: "Active", category: "InProgress" },
        { name: "Closed", category: "Completed" }
      ])
    ),
    queryActiveWorkItemIds: vi.fn(async () => result([1, 2, 3])),
    readWorkItemsBatch: vi.fn(async ({ ids }) =>
      result(ids.map((id: number) => item("work_item", id)))
    ),
    listPullRequestsPage: vi.fn(async () =>
      result({ items: [item("pull_request", 9)], nextSkip: null, complete: true })
    ),
    ...overrides
  };
  return port;
}

function run(
  port: AzureDevOpsSyncReadPort,
  scopes: readonly AzureDevOpsSyncScope[],
  options: {
    persist?: (
      scope: AzureDevOpsSyncScope,
      items: readonly NormalizedWorkSourceItem[]
    ) => Promise<void>;
    limits?: Parameters<typeof synchronizeAzureDevOpsScopes>[0]["limits"];
  } = {}
) {
  const persist = vi.fn(options.persist ?? (async () => {}));
  const renew = vi.fn(async () => {});
  return {
    persist,
    renew,
    promise: synchronizeAzureDevOpsScopes({
      port,
      scopes,
      verifiedProfileId: profileId,
      now: () => now,
      renew,
      persist,
      limits: options.limits
    })
  };
}

describe("Azure DevOps work synchronization", () => {
  it("confirms Boards scopes through category-aware WIQL and bounded batch reads", async () => {
    const ids = Array.from({ length: 450 }, (_, index) => index + 1);
    const port = fakePort({ queryActiveWorkItemIds: vi.fn(async () => result(ids)) });
    const { promise, persist, renew } = run(port, [projectScope]);
    expect(await promise).toEqual({ confirmedScopes: 1, failures: [], items: 450, stop: null });
    expect(port.listWorkItemStates).toHaveBeenCalledTimes(2);
    expect(port.queryActiveWorkItemIds).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: project.azureId,
        stateCatalog: expect.arrayContaining([
          { workItemType: "Bug", state: "Closed", category: "Completed" },
          { workItemType: "Task", state: "New", category: "Proposed" }
        ])
      })
    );
    const batches = vi.mocked(port.readWorkItemsBatch).mock.calls.map(([call]) => call.ids.length);
    expect(batches).toEqual([200, 200, 50]);
    expect(vi.mocked(port.readWorkItemsBatch).mock.calls[0]![0].context).toMatchObject({
      organizationId: organization.azureId,
      projectLabel: "Planner",
      verifiedProfileId: profileId
    });
    expect(persist).toHaveBeenCalledWith(projectScope, expect.any(Array), now);
    expect(persist.mock.calls[0]![1]).toHaveLength(450);
    expect(renew.mock.calls.length).toBeGreaterThan(5);
    expect(port.resolveResourceArea).toHaveBeenCalledWith({
      organizationId: organization.azureId,
      resourceAreaId: azureDevOpsResourceAreaIds.wit
    });
  });

  it("confirms a project with no active states as an empty set without WIQL", async () => {
    const port = fakePort({
      listWorkItemStates: vi.fn(async () => result([{ name: "Done", category: "Completed" }]))
    });
    const { promise, persist } = run(port, [projectScope]);
    expect(await promise).toMatchObject({ confirmedScopes: 1, items: 0 });
    expect(port.queryActiveWorkItemIds).not.toHaveBeenCalled();
    expect(persist).toHaveBeenCalledWith(projectScope, [], now);
  });

  it("drops items that left their active category between WIQL and hydration", async () => {
    const port = fakePort({
      readWorkItemsBatch: vi.fn(async () =>
        result([item("work_item", 1), item("work_item", 2, false), item("work_item", 3)])
      )
    });
    const { promise, persist } = run(port, [projectScope]);
    expect(await promise).toMatchObject({ items: 2 });
    expect(persist.mock.calls[0]![1].map(({ sourceNumber }) => sourceNumber)).toEqual([1, 3]);
  });

  it("pages every active pull request and keeps one observation per exact identity", async () => {
    const page = (start: number, count: number) =>
      Array.from({ length: count }, (_, index) => item("pull_request", start + index));
    const listPullRequestsPage = vi
      .fn()
      .mockResolvedValueOnce(result({ items: page(1, 100), nextSkip: 100, complete: false }))
      // A pull request closed mid-scan shifts the next page by one.
      .mockResolvedValueOnce(result({ items: page(100, 100), nextSkip: 200, complete: false }))
      .mockResolvedValueOnce(result({ items: page(200, 37), nextSkip: null, complete: true }));
    const port = fakePort({ listPullRequestsPage });
    const { promise, persist } = run(port, [repositoryScope]);
    expect(await promise).toMatchObject({ confirmedScopes: 1, items: 236, stop: null });
    expect(
      listPullRequestsPage.mock.calls.map(([call]) => [call.skip, call.top, call.status])
    ).toEqual([
      [0, 100, "active"],
      [100, 100, "active"],
      [200, 100, "active"]
    ]);
    expect(listPullRequestsPage.mock.calls[0]![0].context).toMatchObject({
      repositoryId: repository.azureId,
      repositoryLabel: "web"
    });
    expect(new Set(persist.mock.calls[0]![1].map(({ sourceNumber }) => sourceNumber)).size).toBe(
      236
    );
  });

  it("fails an oversized scope closed instead of persisting a silently capped set", async () => {
    const port = fakePort({
      queryActiveWorkItemIds: vi.fn(async () =>
        result(Array.from({ length: 11 }, (_, index) => index + 1))
      ),
      listPullRequestsPage: vi.fn(async ({ skip }) =>
        result({
          items: Array.from({ length: 10 }, (_, index) => item("pull_request", skip + index + 1)),
          nextSkip: skip + 10,
          complete: false
        })
      )
    });
    const { promise, persist } = run(port, [projectScope, repositoryScope], {
      limits: { itemsPerScope: 10, pullRequestPageSize: 10 }
    });
    expect(await promise).toEqual({
      confirmedScopes: 0,
      failures: [
        { scope: projectScope, reason: "limit_exceeded" },
        { scope: repositoryScope, reason: "limit_exceeded" }
      ],
      items: 0,
      stop: null
    });
    expect(persist).not.toHaveBeenCalled();
  });

  it("keeps permission loss, removed resources and fenced writes source-scoped", async () => {
    const port = fakePort({
      listWorkItemTypes: vi.fn(async ({ projectId }) => {
        if (projectId === otherProject.azureId)
          throw new AzureDevOpsReadProviderError("permission_required", "work_item_types_list");
        return result([{ name: "Task", referenceName: "Task" }]);
      }),
      listPullRequestsPage: vi.fn(async () => {
        throw new AzureDevOpsReadProviderError("resource_unavailable", "pull_requests_list");
      })
    });
    const { promise, persist } = run(port, [otherProjectScope, repositoryScope, projectScope], {
      persist: async () => {
        throw new IntegrationItemError("scope_unavailable");
      }
    });
    expect(await promise).toEqual({
      confirmedScopes: 0,
      failures: [
        { scope: otherProjectScope, reason: "permission_required" },
        { scope: repositoryScope, reason: "resource_unavailable" },
        { scope: projectScope, reason: "conflict" }
      ],
      items: 0,
      stop: null
    });
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("stops before another request when a successful response carries Retry-After", async () => {
    const retryAt = new Date(now.getTime() + 30_000);
    const port = fakePort({
      queryActiveWorkItemIds: vi.fn(async () => result([1], retryAt))
    });
    const { promise, persist } = run(port, [projectScope, repositoryScope]);
    expect(await promise).toEqual({
      confirmedScopes: 0,
      failures: [],
      items: 0,
      stop: { reason: "rate_limited", retryAt }
    });
    expect(port.readWorkItemsBatch).not.toHaveBeenCalled();
    expect(port.listPullRequestsPage).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
  });

  it("retains completed scopes and stops on throttling, reauthorization and outages", async () => {
    for (const [error, reason] of [
      [new AzureDevOpsReadProviderError("rate_limited", "pull_requests_list", now), "rate_limited"],
      [
        new AzureDevOpsReadProviderError("reconnect_required", "pull_requests_list"),
        "reconnect_required"
      ],
      [
        new AzureDevOpsReadProviderError("provider_unavailable", "pull_requests_list"),
        "provider_unavailable"
      ]
    ] as const) {
      const port = fakePort({
        listPullRequestsPage: vi.fn(async () => {
          throw error;
        })
      });
      const { promise, persist } = run(port, [projectScope, repositoryScope, otherProjectScope]);
      const outcome = await promise;
      expect(outcome).toMatchObject({ confirmedScopes: 1, items: 3, stop: { reason } });
      expect(persist).toHaveBeenCalledTimes(1);
      expect(port.listWorkItemTypes).toHaveBeenCalledTimes(1);
    }
  });

  it("bounds one run by an aggregate item quota so later scopes wait their turn", async () => {
    const { promise, persist } = run(fakePort(), [projectScope, otherProjectScope], {
      limits: { itemsPerRun: 3 }
    });
    expect(await promise).toEqual({
      confirmedScopes: 1,
      failures: [],
      items: 3,
      stop: { reason: "item_quota", retryAt: null }
    });
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("propagates an unclassified failure instead of recording false progress", async () => {
    const { promise } = run(fakePort(), [projectScope], {
      persist: async () => {
        throw new Error("database offline");
      }
    });
    await expect(promise).rejects.toThrow("database offline");
  });
});
