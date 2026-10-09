import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  viewer: vi.fn(),
  context: vi.fn(),
  limit: vi.fn(),
  begin: vi.fn(),
  complete: vi.fn(),
  accounts: vi.fn(),
  disconnect: vi.fn()
}));
vi.mock("@/lib/runtime", async (original) => ({
  ...(await original<typeof import("@/lib/runtime")>()),
  getApplicationUrl: () => "https://preview.uredan.test",
  getViewerSession: mocks.viewer
}));
vi.mock("@/lib/planner-server", async (original) => ({
  ...(await original<typeof import("@/lib/planner-server")>()),
  getReadablePlannerContext: mocks.context
}));
vi.mock("@/lib/rate-limit", async (original) => ({
  ...(await original<typeof import("@/lib/rate-limit")>()),
  enforceRateLimit: mocks.limit
}));
vi.mock("@/lib/linear-integration-service", async (original) => ({
  ...(await original<typeof import("@/lib/linear-integration-service")>()),
  createLinearIntegrationService: () => ({
    beginAuthorization: mocks.begin,
    completeAuthorization: mocks.complete,
    accounts: mocks.accounts,
    disconnect: mocks.disconnect
  })
}));

import { POST as connect } from "../app/api/integrations/linear/connect/route";
import { GET as callback } from "../app/api/integrations/linear/callback/route";
import { GET as accounts } from "../app/api/integrations/linear/accounts/route";
import { DELETE as disconnect } from "../app/api/integrations/linear/accounts/[accountId]/route";
import { POST as reconnect } from "../app/api/integrations/linear/accounts/[accountId]/reconnect/route";
import { POST as issuePermission } from "../app/api/integrations/linear/accounts/[accountId]/issue-permission/route";
import { linearCallbackQuery } from "./linear-integration-route";

const origin = "https://preview.uredan.test";
const ownerId = "a1000000-0000-4000-8000-000000000001";
const accountId = "a2000000-0000-4000-8000-000000000001";
const state = "s".repeat(43);
const context = { params: Promise.resolve({ accountId }) };
const request = (path: string, method: string, suppliedOrigin = origin) =>
  new Request(`${origin}/api/integrations/linear/${path}`, {
    method,
    headers: { Origin: suppliedOrigin }
  });

describe("Linear account-administration HTTP boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.viewer.mockResolvedValue({ user: { id: ownerId }, session: { id: "server-session" } });
    mocks.context.mockResolvedValue({ entitlement: { canWrite: true } });
    mocks.limit.mockResolvedValue(undefined);
    mocks.begin.mockResolvedValue({
      authorizationUrl: "https://linear.app/oauth/authorize?scope=read"
    });
    mocks.complete.mockResolvedValue({ kind: "connected", accountId });
    mocks.accounts.mockResolvedValue({
      enabled: false,
      available: false,
      issueCreateAvailable: false,
      readOnly: false,
      accounts: []
    });
    mocks.disconnect.mockResolvedValue({ remoteRevocation: "unconfirmed" });
  });

  it("derives the owner and session on the server and blocks cross-origin connection changes", async () => {
    expect((await connect(request("connect", "POST", "https://evil.test"))).status).toBe(403);
    expect(mocks.begin).not.toHaveBeenCalled();
    const response = await connect(
      new Request(`${origin}/api/integrations/linear/connect`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ ownerId: "untrusted-owner" })
      })
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.begin).toHaveBeenCalledWith({
      ownerId,
      sessionId: "server-session",
      canWrite: true
    });
    expect(mocks.limit.mock.calls[0]?.[0]).toMatchObject({
      ownerId,
      policy: { scope: "linear-authorization" }
    });
  });

  it("rejects unauthenticated access before any provider coordinator call", async () => {
    mocks.viewer.mockResolvedValue(null);
    expect((await accounts(request("accounts", "GET"))).status).toBe(401);
    expect(mocks.accounts).not.toHaveBeenCalled();
    expect(mocks.limit).not.toHaveBeenCalled();
  });

  it("strictly bounds callback origin, path, keys, duplicates and code/error exclusivity", async () => {
    const valid = `${origin}/api/integrations/linear/callback?state=${state}&code=code`;
    expect(linearCallbackQuery(new Request(valid))).toEqual({ state, code: "code", error: null });
    for (const url of [
      valid.replace(origin, "https://evil.test"),
      valid.replace("/callback", "/other"),
      `${valid}&state=${state}`,
      `${valid}&next=https://evil.test`,
      `${valid}&error=access_denied`,
      `${origin}/api/integrations/linear/callback?state=short&code=code`,
      `${valid}&error_description=${"x".repeat(4_097)}`
    ]) {
      expect(linearCallbackQuery(new Request(url))).toBeNull();
    }
    const response = await callback(new Request(`${valid}&next=evil`));
    expect(new URL(response.headers.get("location")!).searchParams.get("linearOutcome")).toBe(
      "error"
    );
    expect(mocks.complete).not.toHaveBeenCalled();
    const accepted = await callback(new Request(valid));
    expect(mocks.complete).toHaveBeenCalledWith({
      ownerId,
      sessionId: "server-session",
      canWrite: true,
      state,
      code: "code",
      error: null
    });
    expect(new URL(accepted.headers.get("location")!).pathname).toBe("/settings/integrations");
    expect(accepted.headers.get("cache-control")).toBe("no-store");
  });

  it("binds reconnect and targeted permission to the authenticated owner and exact path account", async () => {
    await reconnect(request(`accounts/${accountId}/reconnect`, "POST"), context);
    expect(mocks.begin).toHaveBeenLastCalledWith({
      ownerId,
      sessionId: "server-session",
      canWrite: true,
      connectionId: accountId
    });
    await issuePermission(request(`accounts/${accountId}/issue-permission`, "POST"), context);
    expect(mocks.begin).toHaveBeenLastCalledWith({
      ownerId,
      sessionId: "server-session",
      canWrite: true,
      connectionId: accountId,
      enableCreate: true
    });
    expect(
      mocks.limit.mock.calls.every(
        ([value]) => value.ownerId === ownerId && value.policy.scope === "linear-authorization"
      )
    ).toBe(true);
  });

  it("keeps local cleanup available to a read-only owner and uses a separate mutation budget", async () => {
    mocks.context.mockResolvedValue({ entitlement: { canWrite: false } });
    const response = await disconnect(request(`accounts/${accountId}`, "DELETE"), context);
    expect(mocks.disconnect).toHaveBeenCalledWith(ownerId, accountId);
    expect(await response.json()).toEqual({ disconnected: true, remoteRevocation: "unconfirmed" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.limit.mock.calls[0]?.[0]).toMatchObject({
      ownerId,
      policy: { scope: "linear-mutation" }
    });
    await accounts(request("accounts", "GET"));
    expect(mocks.accounts).toHaveBeenCalledWith(ownerId, true);
    expect(mocks.limit.mock.calls[1]?.[0]).toMatchObject({ policy: { scope: "linear-read" } });
  });

  it("stops account-administration effects when the owner rate budget is exhausted", async () => {
    mocks.limit.mockRejectedValue(new Error("budget unavailable"));
    const responses = [
      await connect(request("connect", "POST")),
      await reconnect(request(`accounts/${accountId}/reconnect`, "POST"), context),
      await issuePermission(request(`accounts/${accountId}/issue-permission`, "POST"), context),
      await disconnect(request(`accounts/${accountId}`, "DELETE"), context),
      await accounts(request("accounts", "GET")),
      await callback(
        new Request(`${origin}/api/integrations/linear/callback?state=${state}&code=code`)
      )
    ];
    expect(
      responses.every(
        (response) => response.status >= 400 && response.headers.get("cache-control") === "no-store"
      )
    ).toBe(true);
    for (const effect of [mocks.begin, mocks.complete, mocks.disconnect, mocks.accounts])
      expect(effect).not.toHaveBeenCalled();
  });
});
