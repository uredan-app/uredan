import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rollout: vi.fn(), accounts: vi.fn() }));
vi.mock("./linear-integration-config", () => ({ resolveLinearRolloutState: mocks.rollout }));
vi.mock("./linear-integration-service", () => ({
  createLinearIntegrationService: () => ({ accounts: mocks.accounts })
}));
import { linearSettingsAccounts } from "../../test-fixtures/linear-settings";
import { getSettingsLinearAccess } from "./linear-settings-server";

describe("Linear Settings server presentation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rollout.mockReturnValue({ enabled: true, available: false, issueCreateAvailable: false });
    mocks.accounts.mockResolvedValue(linearSettingsAccounts);
  });
  it("does not require a database or pretend provider access in default mock setup", async () => {
    expect(await getSettingsLinearAccess("owner", true, true, true)).toEqual({
      enabled: true,
      available: false,
      issueCreateAvailable: false,
      readOnly: true,
      accounts: []
    });
    expect(mocks.accounts).not.toHaveBeenCalled();
    await getSettingsLinearAccess("owner", false, false, false);
    expect(mocks.accounts).not.toHaveBeenCalled();
  });
  it("keeps owned cleanup visible when rollout is off and hides empty disabled setup", async () => {
    mocks.rollout.mockReturnValue({
      enabled: false,
      available: false,
      issueCreateAvailable: false
    });
    mocks.accounts.mockResolvedValue({
      ...linearSettingsAccounts,
      enabled: false,
      available: false
    });
    expect((await getSettingsLinearAccess("owner", true, true, false))?.accounts).toHaveLength(1);
    expect(mocks.accounts).toHaveBeenCalledWith("owner", true);
    mocks.accounts.mockResolvedValue({ ...linearSettingsAccounts, enabled: false, accounts: [] });
    expect(await getSettingsLinearAccess("owner", true, true, false)).toBeUndefined();
  });
  it("reports a failed account load and disables consent instead of claiming an empty account list", async () => {
    mocks.accounts.mockRejectedValue(new Error("database-private-content"));
    expect(await getSettingsLinearAccess("owner", false, true, false)).toMatchObject({
      enabled: true,
      available: false,
      initialLoadError: true
    });
  });
});
