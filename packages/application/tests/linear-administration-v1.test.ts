import { describe, expect, it } from "vitest";

import { linearAdministrationCapabilitySchemasById, linearAccountsOutputV1Schema } from "../src";
import manifest from "../src/capability-manifest.json";

const id = "b1000000-0000-4000-8000-000000000001";
describe("Linear account-administration contracts", () => {
  it("exempts only the six versioned Settings operations under the accepted ADR", () => {
    const entries = manifest.capabilities.filter(
      (capability) => capability.id in linearAdministrationCapabilitySchemasById
    );
    expect(entries.map((entry) => entry.id).sort()).toEqual(
      Object.keys(linearAdministrationCapabilitySchemasById).sort()
    );
    for (const entry of entries) {
      expect(entry.mcp).toBeNull();
      expect(entry.exemption).toMatchObject({
        category: "account-administration",
        adr: "docs/adr/0052-linear-work-sources-and-reviewed-issue-creation.md"
      });
      expect(entry.browser.entrypoint).toContain("/api/integrations/linear/");
    }
  });

  it("never accepts a caller-selected owner in an account-administration input", () => {
    const inputs = {
      "linear.accounts.read_v1": {},
      "linear.accounts.authorize_v1": {},
      "linear.accounts.reconnect_v1": { accountId: id },
      "linear.accounts.issue_permission_v1": { accountId: id },
      "linear.accounts.callback_v1": { state: "s".repeat(43), code: "code", error: null },
      "linear.accounts.disconnect_v1": { accountId: id }
    };
    for (const [key, value] of Object.entries(inputs)) {
      const schema = linearAdministrationCapabilitySchemasById[key as keyof typeof inputs].input;
      expect(schema.safeParse(value).success).toBe(true);
      const result = schema.safeParse({ ...value, ownerId: id });
      expect(result.success).toBe(false);
      if (!result.success)
        expect(result.error.issues.some((issue) => issue.code === "unrecognized_keys")).toBe(true);
    }
  });

  it("rejects credential or identity-hash additions to the account presentation", () => {
    const account = {
      id,
      provider: "linear",
      label: "Synthetic account",
      workspaceId: id,
      workspaceName: "Synthetic",
      workspaceUrlKey: "synthetic",
      health: "degraded",
      state: "syncing",
      statusReason: "resource_selection_pending",
      issueCreateGranted: false,
      selectedTeamCount: 0,
      scopeVersion: 1,
      lastConfirmedAt: null
    };
    const base = {
      enabled: true,
      available: true,
      issueCreateAvailable: false,
      readOnly: false,
      accounts: [account]
    };
    expect(linearAccountsOutputV1Schema.safeParse(base).success).toBe(true);
    for (const field of [
      "accessToken",
      "refreshToken",
      "secretCiphertext",
      "providerSubjectHash"
    ]) {
      expect(
        linearAccountsOutputV1Schema.safeParse({
          ...base,
          accounts: [{ ...account, [field]: "private-value" }]
        }).success
      ).toBe(false);
    }
  });
});
