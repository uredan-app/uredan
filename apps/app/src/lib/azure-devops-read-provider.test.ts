import { describe, expect, it, vi } from "vitest";

import {
  azureDevOpsReadOperationAllowlist,
  azureDevOpsResourceAreaIds,
  type AzureDevOpsPullRequestListProjectionContextV1,
  type AzureDevOpsReportingProjectionContextV1,
  type AzureDevOpsResolvedServiceV1
} from "@uredan/application";

import {
  AzureDevOpsReadProviderError,
  createAzureDevOpsReadProvider,
  type AzureDevOpsReadProviderErrorCode,
  type AzureDevOpsReadTelemetryEvent
} from "./azure-devops-read-provider";

const organizationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const projectId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const repositoryId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const profileId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const otherProfileId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const serviceBase = "https://dev.azure.com/contoso/";
const accessToken = "access-token-canary";
const now = new Date("2026-08-24T08:00:00.000Z");

const coreService: AzureDevOpsResolvedServiceV1 = {
  organizationId,
  resourceAreaId: azureDevOpsResourceAreaIds.core,
  serviceBase
};
const witService: AzureDevOpsResolvedServiceV1 = {
  organizationId,
  resourceAreaId: azureDevOpsResourceAreaIds.wit,
  serviceBase
};

const reportingContext: AzureDevOpsReportingProjectionContextV1 = {
  organizationId,
  organizationLabel: "Contoso",
  projectId,
  projectLabel: "Platform Core",
  verifiedProfileId: profileId,
  resolvedServiceBase: serviceBase,
  stateCatalog: [
    { workItemType: "Custom Work", state: "Ready", category: "Proposed" },
    { workItemType: "Custom Work", state: "Doing", category: "InProgress" },
    { workItemType: "Custom Work", state: "Done", category: "Completed" }
  ],
  lastConfirmedAt: now.toISOString()
};

const pullRequestContext: AzureDevOpsPullRequestListProjectionContextV1 = {
  organizationId,
  organizationLabel: "Contoso",
  projectId,
  projectLabel: "Platform Core",
  repositoryId,
  repositoryLabel: "Uredan",
  verifiedProfileId: profileId,
  resolvedServiceBase: serviceBase,
  lastConfirmedAt: now.toISOString()
};

const workItemResponse = {
  id: 42,
  rev: 7,
  fields: {
    "System.Id": 42,
    "System.Rev": 7,
    "System.Title": "Ship the Azure adapter",
    "System.WorkItemType": "Custom Work",
    "System.State": "Doing",
    "System.TeamProject": "Platform Core",
    "System.ChangedDate": "2026-08-24T07:55:00Z",
    "System.AssignedTo": { id: profileId, uniqueName: "private@example.test" },
    "System.CreatedBy": { id: otherProfileId, uniqueName: "private@example.test" },
    "System.Description": "forbidden-work-item-canary"
  },
  relations: [{ url: "https://evil.example/private" }]
};

const pullRequestResponse = {
  pullRequestId: 73,
  title: "Ship the Azure transport",
  status: "active",
  isDraft: true,
  creationDate: "2026-08-23T10:00:00Z",
  closedDate: null,
  createdBy: { id: otherProfileId, uniqueName: "private@example.test" },
  reviewers: [{ id: profileId, vote: 0, uniqueName: "private@example.test" }],
  repository: {
    id: repositoryId,
    name: "forbidden-repository-canary",
    project: { id: projectId, name: "forbidden-project-canary" }
  },
  description: "forbidden-pull-request-canary",
  sourceRefName: "refs/heads/private",
  commits: [{ commitId: "forbidden-commit-canary" }]
};

function jsonResponse(
  value: unknown,
  init: ResponseInit & { headers?: Record<string, string> } = {}
): Response {
  return new Response(JSON.stringify(value), {
    ...init,
    headers: { "Content-Type": "application/json; charset=utf-8", ...init.headers }
  });
}

function expectProviderError(
  operation: () => Promise<unknown>,
  code: AzureDevOpsReadProviderErrorCode
): Promise<void> {
  return expect(operation()).rejects.toMatchObject({
    name: "AzureDevOpsReadProviderError",
    message: expect.any(String),
    code
  });
}

describe("inert Azure DevOps read provider", () => {
  it("implements exactly the 13-operation read port and projects every response before return", async () => {
    const telemetry: AzureDevOpsReadTelemetryEvent[] = [];
    const responses = [
      jsonResponse(
        { id: profileId, displayName: "Owner", emailAddress: "forbidden@example.test" },
        { headers: { "Retry-After": "17", "X-RateLimit-Remaining": "10" } }
      ),
      jsonResponse({
        count: 1,
        value: [
          {
            accountId: organizationId,
            accountName: "Contoso",
            accountStatus: "enabled",
            accountUri: "forbidden-account-canary"
          }
        ]
      }),
      jsonResponse({
        id: azureDevOpsResourceAreaIds.core,
        locationUrl: serviceBase,
        clientVersion: "forbidden-version-canary"
      }),
      jsonResponse({ id: azureDevOpsResourceAreaIds.git, locationUrl: serviceBase }),
      jsonResponse({ id: azureDevOpsResourceAreaIds.wit, locationUrl: serviceBase }),
      jsonResponse(
        { count: 1, value: [{ id: projectId, name: "Platform Core", state: "wellFormed" }] },
        { headers: { "X-MS-ContinuationToken": "2" } }
      ),
      jsonResponse({
        count: 1,
        value: [
          {
            id: repositoryId,
            name: "Uredan",
            project: { id: projectId, name: "Platform Core" },
            webUrl: "https://evil.example/private",
            defaultBranch: "forbidden-branch-canary"
          }
        ]
      }),
      jsonResponse({
        count: 1,
        value: [
          {
            name: "Custom Work",
            referenceName: "Contoso.CustomWork",
            fields: [{ name: "forbidden-field-canary" }]
          }
        ]
      }),
      jsonResponse({
        count: 2,
        value: [
          { name: "Doing", category: "InProgress", color: "forbidden-color-canary" },
          { name: "Done", category: "Completed" }
        ]
      }),
      jsonResponse({ queryType: "flat", workItems: [{ id: 42 }], queryResultType: "workItem" }),
      jsonResponse({ count: 1, value: [workItemResponse] }),
      jsonResponse(workItemResponse),
      jsonResponse({ values: [workItemResponse], isLastBatch: true }),
      jsonResponse({ count: 1, value: [pullRequestResponse] }),
      jsonResponse(pullRequestResponse)
    ];
    const fetchProvider = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) =>
      responses.shift()!
    );
    const provider = createAzureDevOpsReadProvider({
      accessToken,
      fetch: fetchProvider,
      now: () => new Date(now),
      observe: (event) => telemetry.push(event)
    });

    expect(Object.keys(provider).sort()).toEqual(
      [
        "getProfile",
        "listAccounts",
        "listProjectsPage",
        "listPullRequestsPage",
        "listRepositories",
        "listWorkItemStates",
        "listWorkItemTypes",
        "queryActiveWorkItemIds",
        "readPullRequest",
        "readWorkItem",
        "readWorkItemRevisionsPage",
        "readWorkItemsBatch",
        "resolveResourceArea"
      ].sort()
    );
    expect(Object.isFrozen(provider)).toBe(true);

    const profile = await provider.getProfile();
    const accounts = await provider.listAccounts({ memberId: profileId });
    const resourceArea = await provider.resolveResourceArea({
      organizationId,
      resourceAreaId: azureDevOpsResourceAreaIds.core
    });
    const resolvedGit = await provider.resolveResourceArea({
      organizationId,
      resourceAreaId: azureDevOpsResourceAreaIds.git
    });
    const resolvedWit = await provider.resolveResourceArea({
      organizationId,
      resourceAreaId: azureDevOpsResourceAreaIds.wit
    });
    const projects = await provider.listProjectsPage({
      resolvedService: resourceArea.value,
      continuationToken: 1,
      top: 100
    });
    const repositories = await provider.listRepositories({
      resolvedService: resolvedGit.value,
      projectId
    });
    const types = await provider.listWorkItemTypes({
      resolvedService: resolvedWit.value,
      projectId
    });
    const states = await provider.listWorkItemStates({
      resolvedService: resolvedWit.value,
      projectId,
      referenceName: "Contoso.CustomWork"
    });
    const ids = await provider.queryActiveWorkItemIds({
      resolvedService: resolvedWit.value,
      projectId,
      stateCatalog: reportingContext.stateCatalog
    });
    const workItems = await provider.readWorkItemsBatch({
      resolvedService: resolvedWit.value,
      context: reportingContext,
      ids: [42]
    });
    const workItem = await provider.readWorkItem({
      resolvedService: resolvedWit.value,
      context: reportingContext,
      workItemId: 42
    });
    const revisions = await provider.readWorkItemRevisionsPage({
      resolvedService: resolvedWit.value,
      context: reportingContext,
      workItemTypes: ["Custom Work"]
    });
    const pullRequests = await provider.listPullRequestsPage({
      resolvedService: resolvedGit.value,
      context: pullRequestContext,
      status: "active",
      skip: 0,
      top: 100
    });
    const pullRequest = await provider.readPullRequest({
      resolvedService: resolvedGit.value,
      context: pullRequestContext,
      pullRequestId: 73
    });

    expect(fetchProvider).toHaveBeenCalledTimes(15);
    expect([...new Set(telemetry.map(({ operation }) => operation))].sort()).toEqual(
      azureDevOpsReadOperationAllowlist.map(({ id }) => id).sort()
    );
    for (const [url, init] of fetchProvider.mock.calls) {
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe(`Bearer ${accessToken}`);
      expect(headers.get("Accept")).toBe("application/json");
      expect(headers.get("User-Agent")).toBe("Uredan-Azure-DevOps-Integration");
      expect(init?.cache).toBe("no-store");
      expect(init?.redirect).toBe("error");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(String(url)).not.toContain(accessToken);
      expect(String(init?.body ?? "")).not.toContain(accessToken);
    }

    expect(profile).toMatchObject({
      value: { id: profileId, displayName: "Owner" },
      nextRequestNotBefore: new Date("2026-08-24T08:00:17.000Z")
    });
    expect(accounts.value).toEqual([
      { id: organizationId, label: "Contoso", status: "enabled", selectable: true }
    ]);
    expect(resourceArea.value).toEqual(coreService);
    expect(projects.value).toEqual({
      projects: [{ id: projectId, label: "Platform Core", state: "wellFormed", selectable: true }],
      continuationToken: 2,
      complete: false
    });
    expect(repositories.value).toEqual([
      {
        id: repositoryId,
        label: "Uredan",
        project: { id: projectId, label: "Platform Core" },
        selectable: true
      }
    ]);
    expect(types.value).toEqual([{ name: "Custom Work", referenceName: "Contoso.CustomWork" }]);
    expect(states.value).toEqual([
      { name: "Doing", category: "InProgress" },
      { name: "Done", category: "Completed" }
    ]);
    expect(ids.value).toEqual([42]);
    expect(workItems.value).toHaveLength(1);
    expect(workItem.value.identity.immutableResourceId).toBe("42");
    expect(revisions.value).toMatchObject({ isLastBatch: true, continuationToken: null });
    expect(pullRequests.value).toMatchObject({ complete: true, nextSkip: null });
    expect(pullRequest.value.identity.resourceType).toBe("pull_request");

    const safeOutput = JSON.stringify({
      profile,
      accounts,
      resourceArea,
      resolvedGit,
      resolvedWit,
      projects,
      repositories,
      types,
      states,
      ids,
      workItems,
      workItem,
      revisions,
      pullRequests,
      pullRequest,
      telemetry
    });
    for (const forbidden of [
      accessToken,
      "private@example.test",
      "forbidden-work-item-canary",
      "forbidden-pull-request-canary",
      "forbidden-commit-canary",
      "forbidden-branch-canary",
      "https://evil.example/private"
    ]) {
      expect(safeOutput).not.toContain(forbidden);
    }
    expect(telemetry.every(Object.isFrozen)).toBe(true);
    expect(telemetry[0]).toMatchObject({
      operation: "profile_get",
      outcome: "success",
      httpClass: "2xx",
      rateState: "delayed"
    });
  });

  it.each([
    [401, "reconnect_required"],
    [403, "permission_required"],
    [404, "resource_unavailable"],
    [410, "resource_unavailable"],
    [429, "rate_limited"],
    [500, "provider_unavailable"],
    [400, "provider_response"]
  ] as const)(
    "maps HTTP %s to the static %s outcome without parsing its body",
    async (status, code) => {
      const telemetry: AzureDevOpsReadTelemetryEvent[] = [];
      const provider = createAzureDevOpsReadProvider({
        accessToken,
        fetch: async () =>
          jsonResponse(
            { message: "provider-error-canary", token: accessToken },
            { status, headers: { "Retry-After": "19" } }
          ),
        now: () => new Date(now),
        observe: (event) => telemetry.push(event)
      });

      await expectProviderError(() => provider.getProfile(), code);
      const serialized = JSON.stringify(telemetry);
      expect(serialized).not.toContain(accessToken);
      expect(serialized).not.toContain("provider-error-canary");
      expect(telemetry).toEqual([
        expect.objectContaining({
          operation: "profile_get",
          outcome: code,
          httpClass: status >= 500 ? "5xx" : "4xx",
          rateState: "delayed"
        })
      ]);
    }
  );

  it("rejects malformed credentials and forged service handles before fetch", async () => {
    const invalidTokenFetch = vi.fn();
    const invalidTokenProvider = createAzureDevOpsReadProvider({
      accessToken: "secret token canary",
      fetch: invalidTokenFetch
    });
    await expectProviderError(() => invalidTokenProvider.getProfile(), "invalid_configuration");
    expect(invalidTokenFetch).not.toHaveBeenCalled();

    const crossedFetch = vi.fn();
    const crossedProvider = createAzureDevOpsReadProvider({
      accessToken,
      fetch: crossedFetch
    });
    await expectProviderError(
      () => crossedProvider.listRepositories({ resolvedService: witService, projectId }),
      "invalid_configuration"
    );
    expect(crossedFetch).not.toHaveBeenCalled();
  });

  it("attests resolved services to one provider instance, organization, and resource area", async () => {
    const providerAFetch = vi.fn(async () =>
      jsonResponse({ id: azureDevOpsResourceAreaIds.git, locationUrl: serviceBase })
    );
    const providerA = createAzureDevOpsReadProvider({ accessToken, fetch: providerAFetch });
    const resolvedGit = await providerA.resolveResourceArea({
      organizationId,
      resourceAreaId: azureDevOpsResourceAreaIds.git
    });

    await expectProviderError(
      () =>
        providerA.listRepositories({
          resolvedService: { ...resolvedGit.value, serviceBase: "https://dev.azure.com/other/" },
          projectId
        }),
      "invalid_configuration"
    );
    await expectProviderError(
      () =>
        providerA.readPullRequest({
          resolvedService: resolvedGit.value,
          context: { ...pullRequestContext, organizationId: otherProfileId },
          pullRequestId: 73
        }),
      "invalid_configuration"
    );

    const providerBFetch = vi.fn();
    const providerB = createAzureDevOpsReadProvider({ accessToken, fetch: providerBFetch });
    await expectProviderError(
      () =>
        providerB.listRepositories({
          resolvedService: resolvedGit.value,
          projectId
        }),
      "invalid_configuration"
    );
    expect(providerAFetch).toHaveBeenCalledTimes(1);
    expect(providerBFetch).not.toHaveBeenCalled();
  });

  it("snapshots the credential when the provider is constructed", async () => {
    const fetchProvider = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) =>
      jsonResponse({ id: profileId, displayName: "Owner" })
    );
    const configuration = { accessToken, fetch: fetchProvider };
    const provider = createAzureDevOpsReadProvider(configuration);
    configuration.accessToken = "replacement-token-canary";

    await provider.getProfile();
    const headers = new Headers(fetchProvider.mock.calls[0]?.[1]?.headers);
    expect(headers.get("Authorization")).toBe(`Bearer ${accessToken}`);
  });

  it("snapshots projection inputs and the caller signal before awaiting the provider", async () => {
    let releaseResponse!: (response: Response) => void;
    let callCount = 0;
    const fetchProvider = vi.fn(
      async (_input: string | URL | Request, _init?: RequestInit): Promise<Response> => {
        callCount += 1;
        if (callCount === 1) {
          return jsonResponse({ id: azureDevOpsResourceAreaIds.wit, locationUrl: serviceBase });
        }
        return new Promise((resolve) => {
          releaseResponse = resolve;
        });
      }
    );
    const provider = createAzureDevOpsReadProvider({ accessToken, fetch: fetchProvider });
    const resolvedWit = await provider.resolveResourceArea({
      organizationId,
      resourceAreaId: azureDevOpsResourceAreaIds.wit
    });
    const originalController = new AbortController();
    const replacementController = new AbortController();
    const context = {
      ...reportingContext,
      stateCatalog: reportingContext.stateCatalog.map((entry) => ({ ...entry }))
    };
    const input = {
      resolvedService: resolvedWit.value,
      context,
      workItemId: 42,
      signal: originalController.signal
    };

    const pending = provider.readWorkItem(input);
    context.organizationId = otherProfileId;
    context.projectLabel = "Mutated Project";
    input.workItemId = 73;
    input.signal = replacementController.signal;
    replacementController.abort();
    releaseResponse(jsonResponse(workItemResponse));

    await expect(pending).resolves.toMatchObject({
      value: {
        sourceNumber: 42,
        identity: { providerInstanceId: organizationId }
      }
    });
    expect(String(fetchProvider.mock.calls[1]?.[0])).toContain("/workitems/42?");
  });

  it("preserves the WIQL truncation sentinel as a static limit outcome", async () => {
    const telemetry: AzureDevOpsReadTelemetryEvent[] = [];
    const responses = [
      jsonResponse({ id: azureDevOpsResourceAreaIds.wit, locationUrl: serviceBase }),
      jsonResponse({
        queryType: "flat",
        workItems: Array.from({ length: 7_501 }, (_, index) => ({ id: index + 1 }))
      })
    ];
    const provider = createAzureDevOpsReadProvider({
      accessToken,
      fetch: async () => responses.shift()!,
      observe: (event) => telemetry.push(event)
    });
    const resolvedWit = await provider.resolveResourceArea({
      organizationId,
      resourceAreaId: azureDevOpsResourceAreaIds.wit
    });

    await expectProviderError(
      () =>
        provider.queryActiveWorkItemIds({
          resolvedService: resolvedWit.value,
          projectId,
          stateCatalog: reportingContext.stateCatalog
        }),
      "limit_exceeded"
    );
    expect(telemetry.at(-1)).toMatchObject({
      operation: "wiql_query",
      outcome: "limit_exceeded"
    });
  });

  it.each([
    ["wrong content type", () => new Response("{}", { headers: { "Content-Type": "text/plain" } })],
    ["invalid JSON", () => new Response("{", { headers: { "Content-Type": "application/json" } })],
    [
      "invalid UTF-8",
      () =>
        new Response(new Uint8Array([0xff]), {
          headers: { "Content-Type": "application/json" }
        })
    ],
    [
      "declared oversize",
      () =>
        new Response("{}", {
          headers: {
            "Content-Type": "application/json",
            "Content-Length": String(5 * 1024 * 1024 + 1)
          }
        })
    ],
    [
      "missing body",
      () => new Response(null, { status: 200, headers: { "Content-Type": "application/json" } })
    ]
  ])("fails closed for a %s response", async (_label, response) => {
    const provider = createAzureDevOpsReadProvider({ accessToken, fetch: async () => response() });
    await expectProviderError(() => provider.getProfile(), "provider_response");
  });

  it("best-effort cancels a rejected response stream", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("private-stream-canary"));
      },
      cancel() {
        cancelled = true;
      }
    });
    const provider = createAzureDevOpsReadProvider({
      accessToken,
      fetch: async () => new Response(stream, { headers: { "Content-Type": "text/plain" } })
    });

    await expectProviderError(() => provider.getProfile(), "provider_response");
    expect(cancelled).toBe(true);
  });

  it("cancels a chunked response immediately after the decoded byte ceiling", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < 6; index += 1) controller.enqueue(chunk);
        controller.close();
      }
    });
    const provider = createAzureDevOpsReadProvider({
      accessToken,
      fetch: async () => new Response(stream, { headers: { "Content-Type": "application/json" } })
    });
    await expectProviderError(() => provider.getProfile(), "provider_response");
  });

  it("combines caller cancellation with the request timeout and emits a static cancellation", async () => {
    const controller = new AbortController();
    const fetchProvider = vi.fn(
      async (_input: string | URL | Request, init?: RequestInit): Promise<Response> =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("token-and-content-canary", "AbortError")),
            { once: true }
          );
        })
    );
    const provider = createAzureDevOpsReadProvider({ accessToken, fetch: fetchProvider });
    const pending = provider.getProfile({ signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    expect(fetchProvider).toHaveBeenCalledTimes(1);
  });

  it("classifies an internal timeout after response headers as provider unavailability", async () => {
    const provider = createAzureDevOpsReadProvider({
      accessToken,
      requestTimeoutMilliseconds: 5,
      fetch: async (_input, init) => {
        const signal = init?.signal;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            signal?.addEventListener(
              "abort",
              () => controller.error(new DOMException("timeout-canary", "AbortError")),
              { once: true }
            );
          }
        });
        return new Response(stream, { headers: { "Content-Type": "application/json" } });
      }
    });

    await expectProviderError(() => provider.getProfile(), "provider_unavailable");
  });

  it("rejects non-progressing project and reporting cursors and never follows nextLink", async () => {
    const responses = [
      jsonResponse({ id: azureDevOpsResourceAreaIds.core, locationUrl: serviceBase }),
      jsonResponse({ id: azureDevOpsResourceAreaIds.wit, locationUrl: serviceBase }),
      jsonResponse(
        { count: 0, value: [], nextLink: "https://evil.example/private" },
        { headers: { "X-MS-ContinuationToken": "2" } }
      ),
      jsonResponse({
        values: [],
        continuationToken: "same-reporting-token",
        isLastBatch: false,
        nextLink: "https://evil.example/private"
      }),
      jsonResponse({
        values: [],
        continuationToken: " private-reporting-token ",
        isLastBatch: false
      }),
      jsonResponse({ count: 0, value: [] }, { headers: { "X-MS-ContinuationToken": "02" } })
    ];
    const fetchProvider = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) =>
      responses.shift()!
    );
    const provider = createAzureDevOpsReadProvider({ accessToken, fetch: fetchProvider });
    const resolvedCore = await provider.resolveResourceArea({
      organizationId,
      resourceAreaId: azureDevOpsResourceAreaIds.core
    });
    const resolvedWit = await provider.resolveResourceArea({
      organizationId,
      resourceAreaId: azureDevOpsResourceAreaIds.wit
    });
    await expectProviderError(
      () =>
        provider.listProjectsPage({
          resolvedService: resolvedCore.value,
          continuationToken: 2
        }),
      "provider_response"
    );
    await expectProviderError(
      () =>
        provider.readWorkItemRevisionsPage({
          resolvedService: resolvedWit.value,
          context: reportingContext,
          workItemTypes: ["Custom Work"],
          continuationToken: "same-reporting-token"
        }),
      "provider_response"
    );
    await expectProviderError(
      () =>
        provider.readWorkItemRevisionsPage({
          resolvedService: resolvedWit.value,
          context: reportingContext,
          workItemTypes: ["Custom Work"]
        }),
      "provider_response"
    );
    await expectProviderError(
      () =>
        provider.listProjectsPage({
          resolvedService: resolvedCore.value,
          continuationToken: 2
        }),
      "provider_response"
    );
    expect(fetchProvider).toHaveBeenCalledTimes(6);
    expect(fetchProvider.mock.calls.slice(2).map(([url]) => new URL(String(url)).pathname)).toEqual(
      [
        "/contoso/_apis/projects",
        `/contoso/${projectId}/_apis/wit/reporting/workitemrevisions`,
        `/contoso/${projectId}/_apis/wit/reporting/workitemrevisions`,
        "/contoso/_apis/projects"
      ]
    );
    expect(fetchProvider.mock.calls.map(([url]) => String(url))).not.toContain(
      "https://evil.example/private"
    );
  });

  it("swallows telemetry observer failures without changing a successful projection", async () => {
    const provider = createAzureDevOpsReadProvider({
      accessToken,
      fetch: async () => jsonResponse({ id: profileId, displayName: "Owner" }),
      observe: () => {
        throw new Error("observer-canary");
      }
    });
    await expect(provider.getProfile()).resolves.toMatchObject({
      value: { id: profileId, displayName: "Owner" }
    });
  });

  it("uses content-free static error instances", () => {
    const error = new AzureDevOpsReadProviderError("provider_response", "profile_get");
    expect(error).toEqual(
      expect.objectContaining({
        name: "AzureDevOpsReadProviderError",
        message: "Azure DevOps returned an invalid response.",
        code: "provider_response",
        operation: "profile_get",
        retryAt: null
      })
    );
    expect(error).not.toHaveProperty("cause");
  });
});
