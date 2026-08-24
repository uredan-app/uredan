import { describe, expect, it } from "vitest";

import {
  azureDevOpsReadOperationAllowlist,
  azureDevOpsResourceAreaIds,
  azureDevOpsWorkItemFields,
  buildAzureDevOpsReadRequestV1,
  type AzureDevOpsReadRequestInputV1,
  type WorkSourceAdapterError
} from "../src";

const organizationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const projectId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const repositoryId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const profileId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const serviceBase = "https://dev.azure.com/contoso/";
const coreService = {
  organizationId,
  resourceAreaId: azureDevOpsResourceAreaIds.core,
  serviceBase
} as const;
const gitService = {
  organizationId,
  resourceAreaId: azureDevOpsResourceAreaIds.git,
  serviceBase
} as const;
const witService = {
  organizationId,
  resourceAreaId: azureDevOpsResourceAreaIds.wit,
  serviceBase
} as const;

function query(url: string): Record<string, string> {
  return Object.fromEntries(new URL(url).searchParams.entries());
}

function expectAdapterError(
  operation: () => unknown,
  code: WorkSourceAdapterError["code"] = "invalid_context"
): void {
  expect(operation).toThrowError(
    expect.objectContaining({
      name: "WorkSourceAdapterError",
      message: "Work-source provider projection failed.",
      code
    })
  );
}

const fixtures: readonly AzureDevOpsReadRequestInputV1[] = [
  { operation: "profile_get" },
  { operation: "accounts_list", memberId: profileId },
  {
    operation: "resource_area_get",
    hostId: organizationId,
    resourceAreaId: azureDevOpsResourceAreaIds.core
  },
  {
    operation: "projects_list",
    resolvedService: coreService,
    continuationToken: 2,
    top: 250
  },
  { operation: "repositories_list", resolvedService: gitService, projectId },
  { operation: "work_item_types_list", resolvedService: witService, projectId },
  {
    operation: "work_item_states_list",
    resolvedService: witService,
    projectId,
    referenceName: "Custom.Work"
  },
  {
    operation: "wiql_query",
    resolvedService: witService,
    projectId,
    stateCatalog: [
      { workItemType: "Custom's Type", state: "Done", category: "Completed" },
      { workItemType: "Custom's Type", state: "Ready", category: "Proposed" },
      { workItemType: "Bug", state: "Doing", category: "InProgress" },
      { workItemType: "Bug", state: "Ready", category: "Proposed" }
    ]
  },
  {
    operation: "work_items_batch",
    resolvedService: witService,
    projectId,
    ids: [73, 42]
  },
  {
    operation: "work_item_get",
    resolvedService: witService,
    projectId,
    workItemId: 42
  },
  {
    operation: "work_item_revisions_list",
    resolvedService: witService,
    projectId,
    workItemTypes: ["Task", "Bug"],
    continuationToken: "revision-page/3"
  },
  {
    operation: "pull_requests_list",
    resolvedService: gitService,
    projectId,
    repositoryId,
    status: "completed",
    skip: 100,
    top: 100,
    minTime: "2026-08-01T00:00:00+00:00",
    maxTime: "2026-08-24T00:00:00Z",
    queryTimeRangeType: "closed"
  },
  {
    operation: "pull_request_get",
    resolvedService: gitService,
    projectId,
    repositoryId,
    pullRequestId: 73
  }
];

describe("Azure DevOps read-request compiler v1", () => {
  it("exhaustively compiles the accepted operation inventory and no extra operation", () => {
    expect(fixtures.map(({ operation }) => operation).sort()).toEqual(
      azureDevOpsReadOperationAllowlist.map(({ id }) => id).sort()
    );

    const compiled = fixtures.map((fixture) => buildAzureDevOpsReadRequestV1(fixture));
    expect(compiled.every(Object.isFrozen)).toBe(true);
    expect(
      compiled.map(({ operation, method, url, body }) => ({
        operation,
        method,
        origin: new URL(url).origin,
        pathname: new URL(url).pathname,
        query: query(url),
        body: body === null ? null : JSON.parse(body)
      }))
    ).toEqual([
      {
        operation: "profile_get",
        method: "GET",
        origin: "https://app.vssps.visualstudio.com",
        pathname: "/_apis/profile/profiles/me",
        query: { details: "false", withAttributes: "false", "api-version": "7.1" },
        body: null
      },
      {
        operation: "accounts_list",
        method: "GET",
        origin: "https://app.vssps.visualstudio.com",
        pathname: "/_apis/accounts",
        query: { memberId: profileId, "api-version": "7.1" },
        body: null
      },
      {
        operation: "resource_area_get",
        method: "GET",
        origin: "https://dev.azure.com",
        pathname: `/_apis/resourceAreas/${azureDevOpsResourceAreaIds.core}`,
        query: { hostId: organizationId, "api-version": "5.0-preview.1" },
        body: null
      },
      {
        operation: "projects_list",
        method: "GET",
        origin: "https://dev.azure.com",
        pathname: "/contoso/_apis/projects",
        query: {
          continuationToken: "2",
          $top: "250",
          "api-version": "7.1"
        },
        body: null
      },
      {
        operation: "repositories_list",
        method: "GET",
        origin: "https://dev.azure.com",
        pathname: `/contoso/${projectId}/_apis/git/repositories`,
        query: {
          includeLinks: "false",
          includeAllUrls: "false",
          includeHidden: "false",
          "api-version": "7.1"
        },
        body: null
      },
      {
        operation: "work_item_types_list",
        method: "GET",
        origin: "https://dev.azure.com",
        pathname: `/contoso/${projectId}/_apis/wit/workitemtypes`,
        query: { "api-version": "7.1" },
        body: null
      },
      {
        operation: "work_item_states_list",
        method: "GET",
        origin: "https://dev.azure.com",
        pathname: `/contoso/${projectId}/_apis/wit/workitemtypes/Custom.Work/states`,
        query: { "api-version": "7.1" },
        body: null
      },
      {
        operation: "wiql_query",
        method: "POST",
        origin: "https://dev.azure.com",
        pathname: `/contoso/${projectId}/_apis/wit/wiql`,
        query: { $top: "7501", "api-version": "7.1" },
        body: {
          query:
            "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND (([System.WorkItemType] = 'Bug' AND [System.State] IN ('Doing', 'Ready')) OR ([System.WorkItemType] = 'Custom''s Type' AND [System.State] IN ('Ready'))) ORDER BY [System.Id] ASC"
        }
      },
      {
        operation: "work_items_batch",
        method: "POST",
        origin: "https://dev.azure.com",
        pathname: `/contoso/${projectId}/_apis/wit/workitemsbatch`,
        query: { "api-version": "7.1" },
        body: {
          ids: [42, 73],
          fields: azureDevOpsWorkItemFields,
          $expand: "none",
          errorPolicy: "fail"
        }
      },
      {
        operation: "work_item_get",
        method: "GET",
        origin: "https://dev.azure.com",
        pathname: `/contoso/${projectId}/_apis/wit/workitems/42`,
        query: {
          fields: azureDevOpsWorkItemFields.join(","),
          $expand: "none",
          "api-version": "7.1"
        },
        body: null
      },
      {
        operation: "work_item_revisions_list",
        method: "GET",
        origin: "https://dev.azure.com",
        pathname: `/contoso/${projectId}/_apis/wit/reporting/workitemrevisions`,
        query: {
          fields: azureDevOpsWorkItemFields.join(","),
          types: "Bug,Task",
          continuationToken: "revision-page/3",
          includeIdentityRef: "true",
          includeDeleted: "false",
          includeTagRef: "false",
          includeLatestOnly: "true",
          $expand: "none",
          $maxPageSize: "200",
          "api-version": "7.1"
        },
        body: null
      },
      {
        operation: "pull_requests_list",
        method: "GET",
        origin: "https://dev.azure.com",
        pathname: `/contoso/${projectId}/_apis/git/repositories/${repositoryId}/pullrequests`,
        query: {
          "searchCriteria.status": "completed",
          "searchCriteria.includeLinks": "false",
          "searchCriteria.minTime": "2026-08-01T00:00:00.000Z",
          "searchCriteria.maxTime": "2026-08-24T00:00:00.000Z",
          "searchCriteria.queryTimeRangeType": "closed",
          $skip: "100",
          $top: "100",
          "api-version": "7.1"
        },
        body: null
      },
      {
        operation: "pull_request_get",
        method: "GET",
        origin: "https://dev.azure.com",
        pathname: `/contoso/${projectId}/_apis/git/repositories/${repositoryId}/pullrequests/73`,
        query: {
          includeCommits: "false",
          includeWorkItemRefs: "false",
          "api-version": "7.1"
        },
        body: null
      }
    ]);
  });

  it("keeps caller-owned URLs, methods, bodies, and unknown operations unreachable", () => {
    expect(
      buildAzureDevOpsReadRequestV1({
        operation: "profile_get",
        url: "https://evil.example/private",
        method: "DELETE",
        body: "private"
      } as AzureDevOpsReadRequestInputV1)
    ).toMatchObject({
      operation: "profile_get",
      method: "GET",
      url: expect.stringContaining("https://app.vssps.visualstudio.com/"),
      body: null
    });
    expectAdapterError(() =>
      buildAzureDevOpsReadRequestV1({ operation: "source_download" } as never)
    );
  });

  it("preserves reviewed current and legacy service paths and binds each operation to its area", () => {
    expect(
      new URL(
        buildAzureDevOpsReadRequestV1({
          operation: "projects_list",
          resolvedService: coreService
        }).url
      ).pathname
    ).toBe("/contoso/_apis/projects");
    expect(
      new URL(
        buildAzureDevOpsReadRequestV1({
          operation: "projects_list",
          resolvedService: {
            ...coreService,
            serviceBase: "https://contoso.visualstudio.com/DefaultCollection/"
          }
        }).url
      ).pathname
    ).toBe("/DefaultCollection/_apis/projects");
    expectAdapterError(() =>
      buildAzureDevOpsReadRequestV1({
        operation: "repositories_list",
        resolvedService: witService,
        projectId
      })
    );
    expectAdapterError(() =>
      buildAzureDevOpsReadRequestV1({
        operation: "work_item_types_list",
        resolvedService: gitService,
        projectId
      })
    );
  });

  it("fails closed for unsafe service bases, cursors, IDs, body inputs, and time ranges", () => {
    for (const unsafeServiceBase of [
      "http://dev.azure.com/contoso/",
      "https://user:secret@dev.azure.com/contoso/",
      "https://dev.azure.com:444/contoso/",
      "https://evil.example/contoso/",
      "https://dev.azure.com/contoso/?private=true"
    ]) {
      expectAdapterError(
        () =>
          buildAzureDevOpsReadRequestV1({
            operation: "projects_list",
            resolvedService: { ...coreService, serviceBase: unsafeServiceBase }
          }),
        "unsafe_url"
      );
    }
    expectAdapterError(() =>
      buildAzureDevOpsReadRequestV1({
        operation: "projects_list",
        resolvedService: coreService,
        continuationToken: "private\nheader" as unknown as number
      })
    );
    for (const continuationToken of [-1, 1.5, 2_147_483_648]) {
      expectAdapterError(() =>
        buildAzureDevOpsReadRequestV1({
          operation: "projects_list",
          resolvedService: coreService,
          continuationToken
        })
      );
    }
    expectAdapterError(() =>
      buildAzureDevOpsReadRequestV1({
        operation: "work_items_batch",
        resolvedService: witService,
        projectId,
        ids: [42, 42]
      })
    );
    expectAdapterError(() =>
      buildAzureDevOpsReadRequestV1({
        operation: "wiql_query",
        resolvedService: witService,
        projectId,
        stateCatalog: [{ workItemType: "Bug", state: "Done", category: "Completed" }]
      })
    );
    expectAdapterError(() =>
      buildAzureDevOpsReadRequestV1({
        operation: "wiql_query",
        resolvedService: witService,
        projectId,
        stateCatalog: [{ workItemType: "<script>", state: "Ready", category: "Proposed" }]
      })
    );
    expectAdapterError(() =>
      buildAzureDevOpsReadRequestV1({
        operation: "pull_requests_list",
        resolvedService: gitService,
        projectId,
        repositoryId,
        status: "active",
        skip: 0,
        top: 100,
        minTime: "2026-08-24T00:00:00Z"
      })
    );
    expectAdapterError(() =>
      buildAzureDevOpsReadRequestV1({
        operation: "pull_requests_list",
        resolvedService: gitService,
        projectId,
        repositoryId,
        status: "active",
        skip: 0,
        top: 100,
        minTime: "2026-08-24T00:00:00Z",
        maxTime: "2026-08-01T00:00:00Z",
        queryTimeRangeType: "created"
      })
    );
  });
});
