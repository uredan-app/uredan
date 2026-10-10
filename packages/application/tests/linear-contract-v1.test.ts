import { describe, expect, it } from "vitest";

import {
  assertIntegrationProviderPolicy,
  createIntegrationSourceIdentityDigestV1,
  integrationProviderRegistry,
  isActiveLinearWorkV1,
  linearGrantedScopesSchema,
  linearIdentityV1Schema,
  linearProviderManifestV1,
  linearResourceInSelectedScopeV1,
  linearSelectedScopeV1Schema,
  linearSourceUrlSchema,
  linearWorkResourceV1Schema,
  type LinearWorkResourceV1
} from "../src";

const owner = "10000000-0000-4000-8000-000000000001";
const workspace = "20000000-0000-4000-8000-000000000002";
const team = "30000000-0000-4000-8000-000000000003";
const resource = "40000000-0000-4000-8000-000000000004";
const project = "50000000-0000-4000-8000-000000000005";
const issue: LinearWorkResourceV1 = {
  identity: {
    provider: "linear",
    providerInstanceId: workspace,
    resourceType: "issue",
    immutableResourceId: resource
  },
  title: "Review synthetic design",
  identifier: "SYN-123",
  workspace: { id: workspace, name: "Synthetic workspace" },
  teams: [{ id: team, key: "SYN", name: "Synthetic team" }],
  project: null,
  parentId: null,
  parentIdentifier: null,
  providerState: { id: "60000000-0000-4000-8000-000000000006", name: "Ready", type: "unstarted" },
  relationships: ["assigned"],
  priority: 2,
  estimate: 5,
  dueDate: "2026-10-12",
  startDate: null,
  targetDate: null,
  externalUrl: "https://linear.app/synthetic/issue/SYN-123/review-design",
  archivedAt: null,
  providerUpdatedAt: "2026-10-09T08:00:00.000Z",
  lastConfirmedAt: "2026-10-09T08:05:00.000Z"
};
const projectRow: LinearWorkResourceV1 = {
  ...issue,
  identity: { ...issue.identity, resourceType: "project", immutableResourceId: project },
  title: "Synthetic launch",
  identifier: null,
  estimate: null,
  dueDate: null,
  relationships: ["lead"],
  providerState: { ...issue.providerState, type: "planned" },
  externalUrl: "https://linear.app/synthetic/project/synthetic-launch-abcd/overview",
  targetDate: { kind: "timeframe", label: "Q4 2026", precision: "quarter" }
};

describe("gated Linear v1 contract", () => {
  it("separates exact workspace/kind/UUID identity from team, title and connection presentation", () => {
    const identity = linearIdentityV1Schema.parse(issue.identity);
    const digest = createIntegrationSourceIdentityDigestV1({ ownerId: owner, identity });
    const moved = linearWorkResourceV1Schema.parse({
      ...issue,
      title: "Renamed",
      identifier: "NEW-321",
      teams: [{ id: project, key: "NEW", name: "Other team" }],
      externalUrl: "https://linear.app/synthetic/issue/NEW-321/renamed"
    });
    expect(
      createIntegrationSourceIdentityDigestV1({ ownerId: owner, identity: moved.identity })
    ).toBe(digest);
    for (const changed of [
      { ...identity, resourceType: "project" },
      { ...identity, providerInstanceId: team },
      { ...identity, immutableResourceId: project }
    ]) {
      expect(
        createIntegrationSourceIdentityDigestV1({ ownerId: owner, identity: changed })
      ).not.toBe(digest);
    }
    expect(createIntegrationSourceIdentityDigestV1({ ownerId: workspace, identity })).not.toBe(
      digest
    );
  });

  it("admits unprojected issues explicitly and evaluates multi-team projects without duplicate identities", () => {
    const scope = { teams: [{ teamId: team, projectIds: [project], includeUnprojected: true }] };
    expect(linearResourceInSelectedScopeV1(issue, scope)).toBe(true);
    expect(
      linearResourceInSelectedScopeV1({ ...issue, project: { id: project, name: "Launch" } }, scope)
    ).toBe(true);
    expect(
      linearResourceInSelectedScopeV1(
        { ...issue, project: { id: resource, name: "Excluded" } },
        scope
      )
    ).toBe(false);
    expect(
      linearResourceInSelectedScopeV1(issue, {
        teams: [{ ...scope.teams[0]!, includeUnprojected: false }]
      })
    ).toBe(false);
    expect(
      linearResourceInSelectedScopeV1(
        { ...projectRow, teams: [...issue.teams, { id: resource, key: "OTH", name: "Other" }] },
        scope
      )
    ).toBe(true);
    expect(linearResourceInSelectedScopeV1(projectRow, { teams: [] })).toBe(false);
    expect(
      linearSelectedScopeV1Schema.safeParse({ teams: [scope.teams[0], scope.teams[0]] }).success
    ).toBe(false);
  });

  it("keeps points/timeframes contextual and rejects descriptions or cross-kind relationships", () => {
    expect(linearWorkResourceV1Schema.parse(issue).estimate).toBe(5);
    expect(linearWorkResourceV1Schema.parse(projectRow).targetDate).toEqual(projectRow.targetDate);
    for (const unsafe of [
      { ...issue, description: "Must not be observed" },
      { ...issue, notes: "Must not be observed" },
      { ...issue, relationships: ["lead"] },
      { ...projectRow, relationships: ["assigned"] },
      { ...projectRow, dueDate: "2026-12-31" },
      { ...issue, workspace: { id: team, name: "Wrong workspace" } },
      { ...issue, identifier: "SYN-124" },
      { ...issue, parentId: resource },
      { ...issue, providerState: { ...issue.providerState, type: "planned" } }
    ])
      expect(linearWorkResourceV1Schema.safeParse(unsafe).success).toBe(false);
    for (const type of ["completed", "canceled", "unknown"] as const) {
      expect(
        isActiveLinearWorkV1({ ...issue, providerState: { ...issue.providerState, type } })
      ).toBe(false);
    }
    expect(isActiveLinearWorkV1({ ...issue, archivedAt: issue.providerUpdatedAt })).toBe(false);
  });

  it("rejects unsafe or noncanonical links and mismatched resource kinds", () => {
    for (const url of [
      "https://linear.app.evil.example/synthetic/issue/SYN-123",
      "https://user:secret@linear.app/synthetic/issue/SYN-123",
      "https://linear.app/synthetic/issue/SYN-123?token=secret",
      "https://linear.app/synthetic/issue/SYN-123#content",
      "https://linear.app/synthetic/new",
      "http://linear.app/synthetic/issue/SYN-123",
      "https://LINEAR.APP/synthetic/issue/SYN-123",
      "https://linear.app/synthetic/issue/SYN-123/%2e%2e"
    ])
      expect(linearSourceUrlSchema.safeParse(url).success).toBe(false);
    expect(
      linearWorkResourceV1Schema.safeParse({ ...issue, externalUrl: projectRow.externalUrl })
        .success
    ).toBe(false);
  });

  it("registers the exact manifest without permitting outbound through read consent", () => {
    expect(integrationProviderRegistry.getExact("linear", 1)).toStrictEqual(
      linearProviderManifestV1
    );
    expect(Object.isFrozen(linearProviderManifestV1)).toBe(true);
    expect(linearGrantedScopesSchema.parse(["issues:create", "read"])).toEqual([
      "read",
      "issues:create"
    ]);
    for (const scopes of [["write"], ["read", "admin"], ["issues:create"], ["read", "read"]]) {
      expect(linearGrantedScopesSchema.safeParse(scopes).success).toBe(false);
    }
    const request = {
      provider: "linear",
      manifestVersion: 1,
      grantedScopes: ["read"],
      enabledCapabilities: [
        {
          capabilityId: "reviewed_issue_creation",
          resourceType: "issue",
          direction: "publish_after_review"
        }
      ]
    };
    expect(() => assertIntegrationProviderPolicy(linearProviderManifestV1, request)).toThrow();
    expect(() =>
      assertIntegrationProviderPolicy(linearProviderManifestV1, {
        ...request,
        grantedScopes: ["read", "issues:create"]
      })
    ).not.toThrow();
  });
});
