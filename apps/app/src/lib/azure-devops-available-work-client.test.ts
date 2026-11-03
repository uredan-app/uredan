import { afterEach, describe, expect, it, vi } from "vitest";

import {
  azureDevOpsAvailableWorkClient,
  AzureDevOpsWorkRequestError,
  createAzureDevOpsAvailableWorkSearchParams,
  createAzureDevOpsCaptureRequest,
  parseAzureDevOpsAvailableWorkPage
} from "./azure-devops-available-work-client";

const id = (n: number) => `d${n}000000-0000-4000-8000-000000000001`;
const item = {
  id: id(1),
  provider: "azure_devops" as const,
  itemKind: "pull_request" as const,
  title: "Route expired sessions",
  number: 77,
  typeLabel: "Pull request",
  state: { label: "active", category: "active" as const },
  draft: true,
  relationship: "review_requested" as const,
  organization: { id: id(2), name: "Contoso" },
  project: { id: id(3), name: "Planner" },
  repository: { id: id(4), name: "web" },
  accountLabels: ["Work"],
  externalUrl: "https://dev.azure.com/contoso/Planner/_git/web/pullrequest/77",
  providerUpdatedAt: null,
  lastConfirmedAt: "2026-11-03T10:00:00.000Z",
  stale: false
};
const page = {
  provider: "azure_devops",
  items: [item],
  nextCursor: null,
  sourcesConfigured: true,
  facets: {
    accounts: [],
    organizations: [],
    projects: [],
    repositories: [],
    workItemTypes: [],
    itemKinds: ["pull_request"]
  }
};
const filters = {
  query: "",
  itemKind: "all" as const,
  connectionId: "all",
  organizationId: "all",
  projectId: "all",
  repositoryId: "all",
  workItemType: "all",
  state: "active" as const,
  relationship: "all" as const,
  updated: "any" as const
};
afterEach(() => vi.unstubAllGlobals());

describe("Azure DevOps available work client", () => {
  it("serializes only opaque, bounded refinements", () => {
    const search = createAzureDevOpsAvailableWorkSearchParams(
      {
        ...filters,
        query: " #77 ",
        projectId: id(3),
        itemKind: "pull_request",
        state: "draft",
        updated: "day"
      },
      { referenceTime: new Date("2026-11-03T10:00:00.000Z"), cursor: "next" }
    );
    expect(Object.fromEntries(search)).toEqual({
      provider: "azure_devops",
      pageSize: "25",
      cursor: "next",
      query: "#77",
      projectId: id(3),
      itemKind: "pull_request",
      state: "draft",
      updatedAfter: "2026-11-02T10:00:00.000Z"
    });
    expect(() =>
      createAzureDevOpsAvailableWorkSearchParams(
        { ...filters, organizationId: "contoso" },
        { referenceTime: new Date() }
      )
    ).toThrow(AzureDevOpsWorkRequestError);
  });

  it("rejects unsafe or inconsistent rows before presentation", () => {
    expect(parseAzureDevOpsAvailableWorkPage(page).items).toHaveLength(1);
    for (const changed of [
      { externalUrl: "https://evil.example/Planner/_git/web/pullrequest/77" },
      { externalUrl: `${item.externalUrl}?token=x` },
      { number: 78 },
      { repository: null },
      { extra: true }
    ])
      expect(() =>
        parseAzureDevOpsAvailableWorkPage({ ...page, items: [{ ...item, ...changed }] })
      ).toThrow(AzureDevOpsWorkRequestError);
  });

  it("builds an immutable capture intent only for fresh items", () => {
    const request = createAzureDevOpsCaptureRequest(item, { kind: "braindump" }, id(5));
    expect(request).toEqual({
      provider: "azure_devops",
      itemId: item.id,
      destination: { kind: "braindump" },
      idempotencyKey: id(5)
    });
    expect(Object.isFrozen(request)).toBe(true);
    expect(() =>
      createAzureDevOpsCaptureRequest({ ...item, stale: true }, { kind: "braindump" }, id(5))
    ).toThrow(AzureDevOpsWorkRequestError);
  });

  it("posts the exact intent to v3 and rejects a mismatched acknowledgement", async () => {
    const request = createAzureDevOpsCaptureRequest(item, { kind: "today" }, id(5));
    const result = {
      provider: "azure_devops",
      itemId: item.id,
      taskId: id(6),
      linkId: id(7),
      result: "created",
      requestedDestination: { kind: "today" }
    };
    const fetcher = vi.fn(async () => Response.json(result, { status: 201 }));
    vi.stubGlobal("fetch", fetcher);
    await expect(azureDevOpsAvailableWorkClient.capture(request)).resolves.toEqual(result);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/work-sources/items/v3/task",
      expect.objectContaining({ method: "POST", body: JSON.stringify(request) })
    );
    fetcher.mockImplementationOnce(async () =>
      Response.json({ ...result, itemId: id(8) }, { status: 201 })
    );
    await expect(azureDevOpsAvailableWorkClient.capture(request)).rejects.toMatchObject({
      status: 502
    });
    fetcher.mockImplementationOnce(
      async () =>
        new Response(JSON.stringify({ error: "x" }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "30" }
        })
    );
    await expect(azureDevOpsAvailableWorkClient.capture(request)).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: 30
    });
  });
});
