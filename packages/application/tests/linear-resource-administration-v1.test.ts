import { describe, expect, it } from "vitest";

import {
  linearCatalogInputV1Schema,
  linearCatalogOutputV1Schema,
  linearResourceAdministrationCapabilitySchemasById,
  linearScopeOutputV1Schema,
  linearScopeUpdateInputV1Schema
} from "../src";
import manifest from "../src/capability-manifest.json";

const accountId = "c1000000-0000-4000-8000-000000000001";
const teamId = "c2000000-0000-4000-8000-000000000001";
const selectedScope = { teams: [{ teamId, projectIds: null, includeUnprojected: true }] };

describe("Linear resource-administration contracts", () => {
  it("registers the four bounded Settings operations with the accepted administration exemption", () => {
    const entries = manifest.capabilities.filter(
      (entry) => entry.id in linearResourceAdministrationCapabilitySchemasById
    );
    expect(entries.map(({ id }) => id).sort()).toEqual(
      Object.keys(linearResourceAdministrationCapabilitySchemasById).sort()
    );
    for (const entry of entries) {
      expect(entry.mcp).toBeNull();
      expect(entry.exemption).toMatchObject({
        category: "account-administration",
        adr: "docs/adr/0052-linear-work-sources-and-reviewed-issue-creation.md"
      });
      expect(entry.browser.entrypoint).toContain("/linear/accounts/[accountId]/");
    }
  });
  it("rejects caller ownership, broad scope, duplicated choices and publication fields", () => {
    const inputs = {
      "linear.accounts.scope.read_v1": { accountId },
      "linear.accounts.scope.update_v1": {
        accountId,
        expectedScopeVersion: 1,
        expectedGrantRevision: 1,
        selectedScope
      },
      "linear.accounts.pause.update_v1": {
        accountId,
        expectedScopeVersion: 1,
        expectedGrantRevision: 1,
        paused: true
      },
      "linear.accounts.catalog.read_v1": { accountId, teamIds: [teamId] }
    };
    for (const [key, input] of Object.entries(inputs)) {
      const schema =
        linearResourceAdministrationCapabilitySchemasById[key as keyof typeof inputs].input;
      expect(schema.safeParse(input).success).toBe(true);
      for (const field of ["ownerId", "accessToken", "description", "enableCreate"])
        expect(schema.safeParse({ ...input, [field]: accountId }).success).toBe(false);
    }
    expect(
      linearCatalogInputV1Schema.safeParse({ accountId, teamIds: [teamId, teamId] }).success
    ).toBe(false);
    expect(
      linearScopeUpdateInputV1Schema.safeParse({
        ...inputs["linear.accounts.scope.update_v1"],
        selectedScope: { teams: [{ ...selectedScope.teams[0], projectIds: [teamId, teamId] }] }
      }).success
    ).toBe(false);
  });
  it("keeps resource-choice metadata separate from work content and fences version overflow", () => {
    const scope = {
      accountId,
      workspaceId: accountId,
      scopeVersion: 2_147_483_647,
      grantRevision: 1,
      paused: true,
      selectedScope,
      readOnly: true,
      available: false
    };
    expect(linearScopeOutputV1Schema.safeParse(scope).success).toBe(true);
    expect(
      linearScopeUpdateInputV1Schema.safeParse({
        accountId,
        expectedScopeVersion: scope.scopeVersion,
        expectedGrantRevision: 1,
        selectedScope
      }).success
    ).toBe(false);
    const catalog = {
      accountId,
      scopeVersion: 1,
      grantRevision: 1,
      teams: [{ id: teamId, key: "SYN", name: "Synthetic" }],
      projects: [],
      selectedTeams: [],
      selectedProjects: [],
      teamHasMore: false,
      projectHasMore: false
    };
    expect(linearCatalogOutputV1Schema.safeParse(catalog).success).toBe(true);
    for (const field of ["description", "issues", "token", "state"])
      expect(
        linearCatalogOutputV1Schema.safeParse({ ...catalog, [field]: "private" }).success
      ).toBe(false);
    expect(
      linearCatalogOutputV1Schema.safeParse({
        ...catalog,
        teams: [...catalog.teams, ...catalog.teams]
      }).success
    ).toBe(false);
  });
});
