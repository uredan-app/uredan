import { describe, expect, it } from "vitest";

import {
  azureDevOpsDataApiVersion,
  azureDevOpsEntraConfiguredPermissions,
  azureDevOpsGateNames,
  azureDevOpsProviderManifestV1,
  azureDevOpsPullRequestProjectionAdapterV1,
  azureDevOpsReadOperationAllowlist,
  azureDevOpsResourceAreaApiVersion,
  azureDevOpsResourceAreaIds,
  azureDevOpsWorkItemFields,
  azureDevOpsWorkItemProjectionAdapterV1,
  createAzureDevOpsBacklink,
  createAzureDevOpsPullRequestArtifactIdV1,
  integrationProviderRegistry,
  parseAzureDevOpsBacklink,
  parseAzureDevOpsResolvedServiceBase,
  projectAzureDevOpsAccountsV1,
  projectAzureDevOpsProfileV1,
  projectAzureDevOpsProjectsV1,
  projectAzureDevOpsPullRequestV1,
  projectAzureDevOpsPullRequestsV1,
  projectAzureDevOpsRateLimitHeaders,
  projectAzureDevOpsReportingPageV1,
  projectAzureDevOpsRepositoriesV1,
  projectAzureDevOpsResourceAreaV1,
  projectAzureDevOpsWiqlIdsV1,
  projectAzureDevOpsWorkItemStatesV1,
  projectAzureDevOpsWorkItemTypesV1,
  projectAzureDevOpsWorkItemV1,
  projectAzureDevOpsWorkItemsV1,
  WorkSourceAdapterError,
  type AzureDevOpsPullRequestListProjectionContextV1,
  type AzureDevOpsPullRequestProjectionContextV1,
  type AzureDevOpsReportingProjectionContextV1,
  type AzureDevOpsWorkItemProjectionContextV1
} from "../src";

const organizationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const projectId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const repositoryId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const profileId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const otherProfileId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const serviceBase = "https://dev.azure.com/contoso/";

const workItemContext: AzureDevOpsWorkItemProjectionContextV1 = {
  organizationId,
  organizationLabel: "Contoso",
  projectId,
  projectLabel: "Platform Core",
  verifiedProfileId: profileId,
  resolvedServiceBase: serviceBase,
  stateCatalog: [
    { workItemType: "Custom Work", state: "Ready", category: "Proposed" },
    { workItemType: "Custom Work", state: "Doing", category: "InProgress" },
    { workItemType: "Custom Work", state: "Verified", category: "Resolved" },
    { workItemType: "Custom Work", state: "Done", category: "Completed" },
    { workItemType: "Custom Work", state: "Removed", category: "Removed" }
  ],
  expectedWorkItemIds: [42],
  lastConfirmedAt: "2026-08-24T08:10:00.000Z"
};

const reportingContext: AzureDevOpsReportingProjectionContextV1 = {
  organizationId,
  organizationLabel: "Contoso",
  projectId,
  projectLabel: "Platform Core",
  verifiedProfileId: profileId,
  resolvedServiceBase: serviceBase,
  stateCatalog: workItemContext.stateCatalog,
  lastConfirmedAt: "2026-08-24T08:10:00.000Z"
};

const workItemResponse = {
  id: 42,
  rev: 7,
  fields: {
    "System.Id": 42,
    "System.Rev": 7,
    "System.Title": "Ship the Azure adapter contract",
    "System.WorkItemType": "Custom Work",
    "System.State": "Doing",
    "System.TeamProject": "Platform Core",
    "System.ChangedDate": "2026-08-24T08:00:00Z",
    "System.AssignedTo": {
      id: profileId,
      displayName: "Must be discarded",
      uniqueName: "private@example.test"
    },
    "System.CreatedBy": { id: otherProfileId, uniqueName: "private@example.test" },
    "System.Description": "Must never be retained",
    "System.Tags": "private"
  },
  relations: [{ url: "https://evil.example/private" }],
  _links: { html: { href: "https://evil.example/private" } },
  url: "https://evil.example/private"
};

const pullRequestContext: AzureDevOpsPullRequestProjectionContextV1 = {
  organizationId,
  organizationLabel: "Contoso",
  projectId,
  projectLabel: "Platform Core",
  repositoryId,
  repositoryLabel: "Uredan",
  verifiedProfileId: profileId,
  resolvedServiceBase: serviceBase,
  expectedPullRequestId: 73,
  lastConfirmedAt: "2026-08-24T08:10:00.000Z"
};

const pullRequestListContext: AzureDevOpsPullRequestListProjectionContextV1 = {
  organizationId,
  organizationLabel: "Contoso",
  projectId,
  projectLabel: "Platform Core",
  repositoryId,
  repositoryLabel: "Uredan",
  verifiedProfileId: profileId,
  resolvedServiceBase: serviceBase,
  lastConfirmedAt: "2026-08-24T08:10:00.000Z"
};

const pullRequestResponse = {
  pullRequestId: 73,
  title: "Add Azure DevOps projection",
  status: "active",
  isDraft: true,
  creationDate: "2026-08-23T10:00:00Z",
  closedDate: null,
  createdBy: { id: otherProfileId, uniqueName: "author@example.test" },
  reviewers: [
    { id: otherProfileId, vote: 10, uniqueName: "other@example.test" },
    { id: profileId, vote: 0, uniqueName: "owner@example.test" }
  ],
  repository: {
    id: repositoryId,
    name: "Must be discarded",
    project: { id: projectId, name: "Must be discarded" }
  },
  description: "Must never be retained",
  sourceRefName: "refs/heads/private",
  targetRefName: "refs/heads/main",
  commits: [{ commitId: "secret" }],
  _links: { web: { href: "https://evil.example/private" } }
};

function expectAdapterError(
  operation: () => unknown,
  code: WorkSourceAdapterError["code"]
): WorkSourceAdapterError {
  try {
    operation();
  } catch (error) {
    expect(error).toBeInstanceOf(WorkSourceAdapterError);
    expect(error).toMatchObject({
      name: "WorkSourceAdapterError",
      message: "Work-source provider projection failed.",
      code
    });
    return error as WorkSourceAdapterError;
  }
  throw new Error(`Expected ${code}.`);
}

describe("inert Azure DevOps provider manifest", () => {
  it("records the exact read-only bundle and remains outside the production registry", () => {
    expect(azureDevOpsEntraConfiguredPermissions).toEqual(["vso.profile", "vso.work", "vso.code"]);
    expect(azureDevOpsGateNames).toEqual({
      platform: "UREDAN_WORK_SOURCES_ENABLED",
      provider: "UREDAN_AZURE_DEVOPS_ENABLED",
      boards: "UREDAN_AZURE_DEVOPS_BOARDS_ENABLED",
      repos: "UREDAN_AZURE_DEVOPS_REPOS_ENABLED",
      prepare: "UREDAN_AZURE_DEVOPS_PREPARE_ENABLED",
      rolloutOwners: "UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS"
    });
    expect(azureDevOpsProviderManifestV1).toMatchObject({
      provider: "azure_devops",
      manifestVersion: 1,
      surfaces: ["work"],
      gates: {
        platform: "UREDAN_WORK_SOURCES_ENABLED",
        provider: "UREDAN_AZURE_DEVOPS_ENABLED"
      },
      delivery: {
        inbound: {
          mechanisms: ["polling", "manual_refresh"],
          webhookVerification: "not_applicable",
          authoritativeRefetch: true
        },
        outbound: { defaultEnabled: false }
      },
      privacy: {
        rawPayloadRetention: "none",
        tokenLogging: false,
        taskContentLogging: false,
        providerContentLogging: false
      },
      selectableResources: [
        { type: "organization", cardinality: "many", lifecycleScope: "connection" },
        { type: "project", cardinality: "many", lifecycleScope: "connection" },
        { type: "repository", cardinality: "many", lifecycleScope: "connection" }
      ]
    });
    expect(
      azureDevOpsProviderManifestV1.capabilities.map(({ id, resourceTypes }) => ({
        id,
        resourceTypes
      }))
    ).toEqual([
      { id: "available_boards_work", resourceTypes: ["work_item"] },
      { id: "available_repos_work", resourceTypes: ["pull_request"] }
    ]);
    const capabilityMinimums = azureDevOpsProviderManifestV1.capabilities.flatMap(
      ({ directions }) => {
        expect(directions.observe.support).toBe("supported");
        expect(directions.capture_link.support).toBe("supported");
        if (
          directions.observe.support !== "supported" ||
          directions.capture_link.support !== "supported"
        ) {
          return [];
        }
        expect(directions.capture_link.minimumScopes).toEqual(directions.observe.minimumScopes);
        return directions.observe.minimumScopes;
      }
    );
    expect([...new Set(capabilityMinimums)].sort()).toEqual(
      [...azureDevOpsEntraConfiguredPermissions].sort()
    );
    const configuredPermissions = new Set<string>(azureDevOpsEntraConfiguredPermissions);
    expect(capabilityMinimums.every((scope) => configuredPermissions.has(scope))).toBe(true);
    expect(integrationProviderRegistry.getExact("azure_devops", 1)).toBeNull();
    expect(integrationProviderRegistry.manifests.map(({ provider }) => provider)).toEqual([
      "github",
      "github",
      "gmail",
      "google_calendar",
      "linear"
    ]);
    expect(Object.isFrozen(azureDevOpsProviderManifestV1)).toBe(true);
  });

  it("contains only the reviewed read operations and API versions", () => {
    expect(azureDevOpsDataApiVersion).toBe("7.1");
    expect(azureDevOpsResourceAreaApiVersion).toBe("5.0-preview.1");
    expect(azureDevOpsWorkItemFields).toEqual([
      "System.Id",
      "System.Rev",
      "System.Title",
      "System.WorkItemType",
      "System.State",
      "System.TeamProject",
      "System.ChangedDate",
      "System.AssignedTo",
      "System.CreatedBy"
    ]);
    expect(azureDevOpsReadOperationAllowlist).toHaveLength(13);
    expect(
      azureDevOpsReadOperationAllowlist.filter(({ apiVersion }) => apiVersion.includes("preview"))
    ).toEqual([
      expect.objectContaining({
        id: "resource_area_get",
        method: "GET",
        apiVersion: "5.0-preview.1"
      })
    ]);
    expect(
      azureDevOpsReadOperationAllowlist.every(({ method }) => ["GET", "POST"].includes(method))
    ).toBe(true);
    expect(
      azureDevOpsReadOperationAllowlist.some(({ pathTemplate }) =>
        /\/(?:blobs?|commits?|diffs?|threads?|comments?|policies|builds?|pipelines?)(?:\/|$)/i.test(
          pathTemplate
        )
      )
    ).toBe(false);

    const operations = Object.fromEntries(
      azureDevOpsReadOperationAllowlist.map((operation) => [operation.id, operation])
    );
    expect(operations.work_items_batch).toMatchObject({
      method: "POST",
      pathTemplate: "/{project-guid}/_apis/wit/workitemsbatch",
      body: {
        kind: "exact_work_item_batch",
        maximumIds: 200,
        fields: azureDevOpsWorkItemFields,
        expand: "none",
        errorPolicy: "fail",
        asOf: "forbidden"
      },
      redirect: "error"
    });
    expect(operations.work_item_revisions_list).toMatchObject({
      method: "GET",
      pathTemplate: "/{project-guid}/_apis/wit/reporting/workitemrevisions",
      query: expect.arrayContaining([
        { name: "includeIdentityRef", rule: "fixed", value: "true", required: true },
        { name: "includeLatestOnly", rule: "fixed", value: "true", required: true },
        { name: "$expand", rule: "fixed", value: "none", required: true },
        { name: "$maxPageSize", rule: "fixed", value: "200", required: true }
      ]),
      redirect: "error"
    });
    expect(operations.repositories_list.query.map(({ name }) => name)).not.toContain(
      "continuationToken"
    );
    expect(operations.pull_requests_list).toMatchObject({
      query: expect.arrayContaining([
        {
          name: "searchCriteria.status",
          rule: "fixed_enum",
          values: ["active", "completed", "abandoned"],
          required: true
        },
        {
          name: "searchCriteria.queryTimeRangeType",
          rule: "fixed_enum",
          values: ["created", "closed"],
          required: false,
          dependency: "required_with_min_or_max_time"
        },
        { name: "$top", rule: "bounded_integer", minimum: 1, maximum: 100, required: true }
      ]),
      redirect: "error"
    });
    expect(
      azureDevOpsReadOperationAllowlist.every(
        ({ query, redirect }) =>
          query.some(
            (parameter) =>
              parameter.name === "api-version" && parameter.rule === "fixed" && parameter.required
          ) && redirect === "error"
      )
    ).toBe(true);
  });
});

describe("Azure DevOps identity and URL policy", () => {
  it("accepts only reviewed current and legacy Resource Areas bases", () => {
    expect(parseAzureDevOpsResolvedServiceBase("https://dev.azure.com/contoso")).toBe(serviceBase);
    expect(
      parseAzureDevOpsResolvedServiceBase("https://contoso.visualstudio.com/DefaultCollection")
    ).toBe("https://contoso.visualstudio.com/DefaultCollection/");
    for (const invalid of [
      "http://dev.azure.com/contoso/",
      "https://user:secret@dev.azure.com/contoso/",
      "https://dev.azure.com:8443/contoso/",
      "https://dev.azure.com/contoso/project/",
      "https://evil.example/contoso/",
      "https://nested.contoso.visualstudio.com/",
      "https://contoso.visualstudio.com/OtherCollection/",
      "https://dev.azure.com/contoso/?token=secret",
      "https://dev.azure.com/contoso/#secret"
    ]) {
      expectAdapterError(() => parseAzureDevOpsResolvedServiceBase(invalid), "unsafe_url");
    }
  });

  it("builds and validates bounded backlinks without treating labels as identity", () => {
    const workItemUrl = createAzureDevOpsBacklink({
      resolvedServiceBase: serviceBase,
      kind: "work_item",
      projectLabel: "Platform Core",
      number: 42
    });
    const pullRequestUrl = createAzureDevOpsBacklink({
      resolvedServiceBase: serviceBase,
      kind: "pull_request",
      projectLabel: "Platform Core",
      repositoryLabel: "Uredan",
      number: 73
    });
    expect(workItemUrl).toBe("https://dev.azure.com/contoso/Platform%20Core/_workitems/edit/42");
    expect(pullRequestUrl).toBe(
      "https://dev.azure.com/contoso/Platform%20Core/_git/Uredan/pullrequest/73"
    );
    expect(
      parseAzureDevOpsBacklink({
        value: workItemUrl,
        resolvedServiceBase: serviceBase,
        kind: "work_item",
        expectedNumber: 42
      })
    ).toBe(workItemUrl);
    expectAdapterError(
      () =>
        parseAzureDevOpsBacklink({
          value: `${workItemUrl}?token=secret`,
          resolvedServiceBase: serviceBase,
          kind: "work_item",
          expectedNumber: 42
        }),
      "unsafe_url"
    );
  });

  it("validates only the three fixed Resource Area IDs", () => {
    expect(
      projectAzureDevOpsResourceAreaV1(
        {
          id: azureDevOpsResourceAreaIds.git,
          locationUrl: serviceBase,
          accessMappings: [{ accessPoint: "must be discarded" }]
        },
        azureDevOpsResourceAreaIds.git
      )
    ).toEqual({ id: azureDevOpsResourceAreaIds.git, serviceBase });
    expectAdapterError(
      () =>
        projectAzureDevOpsResourceAreaV1(
          { id: azureDevOpsResourceAreaIds.core, locationUrl: serviceBase },
          azureDevOpsResourceAreaIds.git
        ),
      "identity_mismatch"
    );
    expectAdapterError(
      () =>
        projectAzureDevOpsResourceAreaV1(
          { id: organizationId, locationUrl: serviceBase },
          organizationId
        ),
      "invalid_context"
    );
  });
});

describe("Azure DevOps response projection", () => {
  it("strips profile, account, project, repository, type, state, and WIQL overfetch", () => {
    expect(
      projectAzureDevOpsProfileV1({
        id: "AAAAAAAA-AAAA-0AAA-0AAA-AAAAAAAAAAAA",
        displayName: "Opaque provider GUID"
      })
    ).toEqual({ id: "aaaaaaaa-aaaa-0aaa-0aaa-aaaaaaaaaaaa", displayName: "Opaque provider GUID" });
    expect(
      projectAzureDevOpsProfileV1({
        id: profileId,
        displayName: "Ada Owner",
        emailAddress: "private@example.test",
        avatar: "private"
      })
    ).toEqual({ id: profileId, displayName: "Ada Owner" });
    expect(
      projectAzureDevOpsAccountsV1({
        count: 1,
        value: [
          {
            accountId: organizationId,
            accountName: "Contoso",
            accountStatus: "enabled",
            accountUri: "private",
            properties: { secret: true }
          }
        ]
      })
    ).toEqual([{ id: organizationId, label: "Contoso", status: "enabled", selectable: true }]);
    expect(
      projectAzureDevOpsProjectsV1({
        count: 1,
        value: [{ id: projectId, name: "Platform Core", state: "wellFormed", description: "x" }]
      })
    ).toEqual([{ id: projectId, label: "Platform Core", state: "wellFormed", selectable: true }]);
    expect(
      projectAzureDevOpsRepositoriesV1(
        {
          count: 1,
          value: [
            {
              id: repositoryId,
              name: "Uredan",
              project: { id: projectId, name: "Platform Core", description: "x" },
              isDisabled: false,
              isInMaintenance: false,
              remoteUrl: "private",
              defaultBranch: "private"
            }
          ]
        },
        projectId
      )
    ).toEqual([
      {
        id: repositoryId,
        label: "Uredan",
        project: { id: projectId, label: "Platform Core" },
        selectable: true
      }
    ]);
    expect(
      projectAzureDevOpsWorkItemTypesV1({
        count: 1,
        value: [{ name: "Custom Work", referenceName: "Contoso.CustomWork", xmlForm: "private" }]
      })
    ).toEqual([{ name: "Custom Work", referenceName: "Contoso.CustomWork" }]);
    expect(
      projectAzureDevOpsWorkItemStatesV1({
        count: 1,
        value: [{ name: "Doing", category: "InProgress", color: "ff0000" }]
      })
    ).toEqual([{ name: "Doing", category: "InProgress" }]);
    expect(
      projectAzureDevOpsWiqlIdsV1({
        queryType: "flat",
        workItems: [
          { id: 42, url: "private" },
          { id: 43, url: "private" }
        ],
        columns: [{ referenceName: "private" }],
        asOf: "private"
      })
    ).toEqual([42, 43]);
  });

  it("normalizes a custom active work item and discards all forbidden content", () => {
    const item = projectAzureDevOpsWorkItemV1(workItemResponse, workItemContext);
    expect(item).toMatchObject({
      identity: {
        provider: "azure_devops",
        providerInstanceId: organizationId,
        resourceType: "work_item",
        immutableResourceId: "42"
      },
      itemKind: "work_item",
      sourceNumber: 42,
      title: "Ship the Azure adapter contract",
      providerTypeLabel: "Custom Work",
      providerState: { label: "Doing", category: "in_progress" },
      lifecycleState: "open",
      relationship: "assigned",
      revision: "rev:7",
      providerCreatedAt: null,
      providerUpdatedAt: "2026-08-24T08:00:00.000Z",
      providerClosedAt: null,
      availableForCapture: true,
      stale: false
    });
    expect(item.externalUrl).toBe(
      "https://dev.azure.com/contoso/Platform%20Core/_workitems/edit/42"
    );
    expect(JSON.stringify(item)).not.toMatch(
      /Description|"relations"|private@example|evil\.example|System\.Tags/
    );
    expect(Object.isFrozen(item)).toBe(true);
    expect(
      azureDevOpsWorkItemProjectionAdapterV1.project(workItemResponse, workItemContext)
    ).toEqual(item);
  });

  it("keeps identity stable across observations and closes non-active categories", () => {
    const first = projectAzureDevOpsWorkItemV1(workItemResponse, workItemContext);
    const renamed = projectAzureDevOpsWorkItemV1(
      {
        ...workItemResponse,
        fields: { ...workItemResponse.fields, "System.TeamProject": "Platform Renamed" }
      },
      {
        ...workItemContext,
        organizationLabel: "Contoso Renamed",
        projectLabel: "Platform Renamed"
      }
    );
    expect(renamed.identity).toEqual(first.identity);

    const completed = projectAzureDevOpsWorkItemV1(
      {
        ...workItemResponse,
        fields: { ...workItemResponse.fields, "System.State": "Done" }
      },
      workItemContext
    );
    expect(completed).toMatchObject({
      providerState: { label: "Done", category: "completed" },
      lifecycleState: "closed",
      availableForCapture: false
    });
  });

  it("normalizes every accepted Azure Boards state category", () => {
    const expectedCategories = {
      Ready: "proposed",
      Doing: "in_progress",
      Verified: "resolved",
      Done: "completed",
      Removed: "removed"
    } as const;

    for (const [label, category] of Object.entries(expectedCategories)) {
      const item = projectAzureDevOpsWorkItemV1(
        {
          ...workItemResponse,
          fields: { ...workItemResponse.fields, "System.State": label }
        },
        workItemContext
      );
      expect(item.providerState).toEqual({ label, category });
    }
  });

  it("projects bounded work-item batches and rejects duplicate identities", () => {
    expect(
      projectAzureDevOpsWorkItemsV1({ count: 1, value: [workItemResponse] }, workItemContext)
    ).toHaveLength(1);
    expectAdapterError(
      () =>
        projectAzureDevOpsWorkItemsV1(
          { count: 2, value: [workItemResponse, workItemResponse] },
          workItemContext
        ),
      "identity_mismatch"
    );
    expectAdapterError(
      () =>
        projectAzureDevOpsWorkItemsV1(
          { count: 1, value: [workItemResponse] },
          { ...workItemContext, expectedWorkItemIds: [43] }
        ),
      "identity_mismatch"
    );
    expectAdapterError(
      () =>
        projectAzureDevOpsWorkItemsV1(
          { count: 0, value: [] },
          {} as AzureDevOpsWorkItemProjectionContextV1
        ),
      "invalid_context"
    );
  });

  it("rejects malformed work-item identity, state, and retained text with static errors", () => {
    expectAdapterError(
      () => projectAzureDevOpsWorkItemV1({ ...workItemResponse, id: 41 }, workItemContext),
      "identity_mismatch"
    );
    expectAdapterError(
      () =>
        projectAzureDevOpsWorkItemV1(
          {
            ...workItemResponse,
            id: 43,
            fields: { ...workItemResponse.fields, "System.Id": 43 }
          },
          workItemContext
        ),
      "identity_mismatch"
    );
    expectAdapterError(
      () =>
        projectAzureDevOpsWorkItemV1(
          {
            ...workItemResponse,
            fields: { ...workItemResponse.fields, "System.State": "Unknown private state" }
          },
          workItemContext
        ),
      "unsupported_state"
    );
    expectAdapterError(
      () =>
        projectAzureDevOpsWorkItemV1(
          {
            ...workItemResponse,
            fields: { ...workItemResponse.fields, "System.TeamProject": "Moved Project" }
          },
          workItemContext
        ),
      "identity_mismatch"
    );
    const privateValue = `Private${"x".repeat(500)}`;
    const error = expectAdapterError(
      () =>
        projectAzureDevOpsWorkItemV1(
          {
            ...workItemResponse,
            fields: { ...workItemResponse.fields, "System.Title": privateValue }
          },
          workItemContext
        ),
      "invalid_response"
    );
    expect(error.message).not.toContain(privateValue);
    expectAdapterError(
      () =>
        projectAzureDevOpsWorkItemV1(
          {
            ...workItemResponse,
            fields: { ...workItemResponse.fields, "System.Title": "Unsafe\u202esecret" }
          },
          workItemContext
        ),
      "invalid_response"
    );
  });

  it("normalizes active draft pull requests with deterministic identity and digest", () => {
    const item = projectAzureDevOpsPullRequestV1(pullRequestResponse, pullRequestContext);
    const artifactId = createAzureDevOpsPullRequestArtifactIdV1(projectId, repositoryId, 73);
    expect(artifactId).toBe(`vstfs:///Git/PullRequestId/${projectId}%2f${repositoryId}%2f73`);
    expect(item).toMatchObject({
      identity: {
        provider: "azure_devops",
        providerInstanceId: organizationId,
        resourceType: "pull_request",
        immutableResourceId: artifactId
      },
      itemKind: "pull_request",
      sourceNumber: 73,
      providerState: { label: "active", category: "active" },
      lifecycleState: "draft",
      relationship: "review_requested",
      providerCreatedAt: "2026-08-23T10:00:00.000Z",
      providerUpdatedAt: null,
      providerClosedAt: null,
      availableForCapture: true
    });
    expect(item.revision).toBe(item.projectionDigest);
    expect(JSON.stringify(item)).not.toMatch(
      /description|sourceRefName|refs\/heads|commit|vote|private@example|evil\.example/i
    );
    expect(
      azureDevOpsPullRequestProjectionAdapterV1.project(pullRequestResponse, pullRequestContext)
    ).toEqual(item);
  });

  it("normalizes every accepted Azure Repos pull-request state", () => {
    const expectedCategories = {
      active: "active",
      completed: "completed",
      abandoned: "abandoned"
    } as const;

    for (const [status, category] of Object.entries(expectedCategories)) {
      const item = projectAzureDevOpsPullRequestV1(
        {
          ...pullRequestResponse,
          status,
          isDraft: false,
          closedDate: status === "active" ? null : "2026-08-24T08:05:00Z"
        },
        pullRequestContext
      );
      expect(item.providerState).toEqual({ label: status, category });
    }
  });

  it("keeps the PR digest stable when disallowed fields or key order change", () => {
    const first = projectAzureDevOpsPullRequestV1(pullRequestResponse, pullRequestContext);
    const reordered = projectAzureDevOpsPullRequestV1(
      {
        extraNewProviderField: { secret: true },
        repository: pullRequestResponse.repository,
        reviewers: [...pullRequestResponse.reviewers].reverse(),
        createdBy: pullRequestResponse.createdBy,
        closedDate: null,
        creationDate: pullRequestResponse.creationDate,
        isDraft: true,
        status: "active",
        title: pullRequestResponse.title,
        pullRequestId: 73,
        description: "different forbidden content"
      },
      pullRequestContext
    );
    expect(reordered.projectionDigest).toBe(first.projectionDigest);
    expect(reordered.identity).toEqual(first.identity);
  });

  it("validates optional artifact identity, route context, statuses, pages, and duplicates", () => {
    const artifactId = createAzureDevOpsPullRequestArtifactIdV1(projectId, repositoryId, 73);
    expect(
      projectAzureDevOpsPullRequestV1(
        { ...pullRequestResponse, artifactId: artifactId.replaceAll("%2f", "/") },
        pullRequestContext
      ).identity.immutableResourceId
    ).toBe(artifactId);
    expectAdapterError(
      () =>
        projectAzureDevOpsPullRequestV1(
          { ...pullRequestResponse, artifactId: artifactId.replace("%2f73", "%2f72") },
          pullRequestContext
        ),
      "identity_mismatch"
    );
    expectAdapterError(
      () =>
        projectAzureDevOpsPullRequestV1(
          { ...pullRequestResponse, pullRequestId: 74 },
          pullRequestContext
        ),
      "identity_mismatch"
    );
    expectAdapterError(
      () =>
        projectAzureDevOpsPullRequestV1(pullRequestResponse, {
          ...pullRequestContext,
          repositoryId: otherProfileId
        }),
      "identity_mismatch"
    );
    expectAdapterError(
      () =>
        projectAzureDevOpsPullRequestV1(
          { ...pullRequestResponse, status: "notSet" },
          pullRequestContext
        ),
      "unsupported_state"
    );
    expect(
      projectAzureDevOpsPullRequestsV1(
        { count: 1, value: [pullRequestResponse], description: "discard" },
        pullRequestListContext
      )
    ).toHaveLength(1);
    expectAdapterError(
      () =>
        projectAzureDevOpsPullRequestsV1(
          { count: 2, value: [pullRequestResponse, pullRequestResponse] },
          pullRequestListContext
        ),
      "identity_mismatch"
    );
    expectAdapterError(
      () =>
        projectAzureDevOpsPullRequestsV1(
          { count: 0, value: [] },
          {} as AzureDevOpsPullRequestListProjectionContextV1
        ),
      "invalid_context"
    );
  });

  it("projects latest-only reporting rows and never follows provider nextLink", () => {
    const latestRevision = {
      ...workItemResponse,
      rev: 8,
      fields: {
        ...workItemResponse.fields,
        "System.Rev": 8,
        "System.Title": "Ship the corrected Azure adapter contract",
        "System.ChangedDate": "2026-08-24T08:05:00Z"
      }
    };
    const page = projectAzureDevOpsReportingPageV1(
      {
        values: [latestRevision],
        continuationToken: "opaque-watermark",
        isLastBatch: false,
        nextLink:
          "https://dev.azure.com/contoso/_apis/wit/reporting/workitemrevisions?api-version=2.0",
        rawRevisions: [{ private: true }]
      },
      reportingContext
    );
    expect(page).toMatchObject({
      continuationToken: "opaque-watermark",
      isLastBatch: false
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      sourceNumber: 42,
      revision: "rev:8",
      title: "Ship the corrected Azure adapter contract",
      providerUpdatedAt: "2026-08-24T08:05:00.000Z"
    });
    expect(JSON.stringify(page)).not.toContain("api-version=2.0");
    expectAdapterError(
      () =>
        projectAzureDevOpsReportingPageV1(
          {
            values: [workItemResponse, latestRevision],
            continuationToken: "opaque-watermark",
            isLastBatch: false
          },
          reportingContext
        ),
      "identity_mismatch"
    );
    expectAdapterError(
      () =>
        projectAzureDevOpsReportingPageV1(
          { values: [], isLastBatch: false, nextLink: "https://example.test/private" },
          reportingContext
        ),
      "invalid_response"
    );
    for (const continuationToken of [" private-watermark ", "private\u202ewatermark"]) {
      expectAdapterError(
        () =>
          projectAzureDevOpsReportingPageV1(
            { values: [], continuationToken, isLastBatch: false },
            reportingContext
          ),
        "invalid_response"
      );
    }
    expectAdapterError(
      () =>
        projectAzureDevOpsReportingPageV1(
          { values: [], isLastBatch: true },
          {} as AzureDevOpsReportingProjectionContextV1
        ),
      "invalid_context"
    );
  });

  it("rejects count mismatches and duplicate provider identities", () => {
    expectAdapterError(
      () =>
        projectAzureDevOpsAccountsV1({
          count: 2,
          value: [{ accountId: organizationId, accountName: "Contoso" }]
        }),
      "invalid_response"
    );
    expectAdapterError(
      () =>
        projectAzureDevOpsWiqlIdsV1({
          queryType: "flat",
          workItems: [{ id: 42 }, { id: 42 }]
        }),
      "identity_mismatch"
    );
    expectAdapterError(
      () =>
        projectAzureDevOpsWiqlIdsV1({
          queryType: "flat",
          workItems: Array.from({ length: 7_501 }, (_, index) => ({ id: index + 1 }))
        }),
      "limit_exceeded"
    );
  });
});

describe("Azure DevOps rate-limit projection", () => {
  it("honors Retry-After independently from response status and strips other headers", () => {
    expect(
      projectAzureDevOpsRateLimitHeaders(
        {
          "Retry-After": "17",
          "X-RateLimit-Limit": "200",
          "X-RateLimit-Remaining": "10",
          "X-RateLimit-Reset": "1787558520",
          "X-RateLimit-Delay": "1.5",
          "X-RateLimit-Cost": "4",
          Authorization: "must be discarded"
        },
        new Date("2026-08-24T08:00:00.000Z")
      )
    ).toEqual({
      retryAfterSeconds: 17,
      limit: 200,
      remaining: 10,
      resetUnixTime: 1787558520,
      delaySeconds: 1.5,
      cost: 4
    });
    expect(
      projectAzureDevOpsRateLimitHeaders(
        { "retry-after": "Sun, 24 Aug 2026 08:00:10 GMT" },
        new Date("2026-08-24T08:00:00.000Z")
      ).retryAfterSeconds
    ).toBe(10);
    expectAdapterError(
      () =>
        projectAzureDevOpsRateLimitHeaders(
          { "retry-after": "private-invalid-value" },
          new Date("2026-08-24T08:00:00.000Z")
        ),
      "invalid_response"
    );
  });
});
