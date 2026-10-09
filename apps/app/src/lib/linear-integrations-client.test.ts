import { afterEach, describe, expect, it, vi } from "vitest";

import {
  linearSettingsAccounts,
  linearAccountId,
  linearSettingsScope,
  linearSettingsCatalog,
  linearTeamId
} from "../../test-fixtures/linear-settings";
import {
  linearClientAccountsSchema,
  linearClientCatalogSchema,
  linearClientScopeSchema,
  linearSettingsClient
} from "./linear-integrations-client";

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
afterEach(() => vi.unstubAllGlobals());

describe("Linear Settings client boundary", () => {
  it("uses owned relative routes and exact reviewed versions without owner or credential fields", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json(linearSettingsScope))
      .mockResolvedValueOnce(json(linearSettingsCatalog))
      .mockResolvedValueOnce(json({ ...linearSettingsScope, scopeVersion: 2 }));
    vi.stubGlobal("fetch", fetch);
    const scope = await linearSettingsClient.scope(linearAccountId);
    await linearSettingsClient.catalog(linearAccountId, {
      teamIds: [linearTeamId],
      teamSearch: "Eng & Product"
    });
    await linearSettingsClient.save(scope, scope.selectedScope);
    expect(fetch.mock.calls[0]![0]).toBe(
      `/api/integrations/linear/accounts/${linearAccountId}/scope`
    );
    expect(fetch.mock.calls[0]![1]?.cache).toBe("no-store");
    expect(String(fetch.mock.calls[1]![0])).toContain("teamSearch=Eng+%26+Product");
    expect(JSON.parse(fetch.mock.calls[2]![1]!.body as string)).toEqual({
      expectedScopeVersion: 1,
      expectedGrantRevision: 2,
      selectedScope: scope.selectedScope
    });
  });

  it("rejects mismatched accounts, private fields, duplicate choices and unsafe labels", async () => {
    expect(linearClientAccountsSchema.safeParse(linearSettingsAccounts).success).toBe(true);
    expect(
      linearClientScopeSchema.safeParse({ ...linearSettingsScope, accessToken: "private" }).success
    ).toBe(false);
    expect(
      linearClientCatalogSchema.safeParse({
        ...linearSettingsCatalog,
        teams: [...linearSettingsCatalog.teams, linearSettingsCatalog.teams[0]]
      }).success
    ).toBe(false);
    expect(
      linearClientAccountsSchema.safeParse({
        ...linearSettingsAccounts,
        accounts: [{ ...linearSettingsAccounts.accounts[0], workspaceName: "Unsafe\u202ename" }]
      }).success
    ).toBe(false);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(json({ ...linearSettingsScope, accountId: linearTeamId }))
    );
    await expect(linearSettingsClient.scope(linearAccountId)).rejects.toMatchObject({
      status: 502
    });
  });

  it("does not show raw provider errors or automatically repeat a failed mutation", async () => {
    const fetch = vi.fn().mockResolvedValue(json({ error: "private provider content" }, 409));
    vi.stubGlobal("fetch", fetch);
    await expect(
      linearSettingsClient.save(linearSettingsScope, linearSettingsScope.selectedScope)
    ).rejects.toMatchObject({
      status: 409,
      message: "This account changed. Reload choices before saving again."
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
