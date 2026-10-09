import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  viewer: vi.fn(),
  context: vi.fn(),
  limit: vi.fn(),
  scope: vi.fn(),
  catalog: vi.fn(),
  updateScope: vi.fn(),
  updatePause: vi.fn()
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
vi.mock("@/lib/linear-resource-administration-service", () => ({
  createLinearResourceAdministrationService: () => ({
    scope: mocks.scope,
    catalog: mocks.catalog,
    updateScope: mocks.updateScope,
    updatePause: mocks.updatePause
  })
}));

import {
  GET as readScope,
  PUT as updateScope
} from "../app/api/integrations/linear/accounts/[accountId]/scope/route";
import { PUT as updatePause } from "../app/api/integrations/linear/accounts/[accountId]/pause/route";
import { GET as catalog } from "../app/api/integrations/linear/accounts/[accountId]/catalog/route";
import { LinearIntegrationServiceError } from "./linear-integration-service";

const origin = "https://preview.uredan.test";
const ownerId = "a1000000-0000-4000-8000-000000000001";
const accountId = "a2000000-0000-4000-8000-000000000001";
const teamId = "a3000000-0000-4000-8000-000000000001";
const context = { params: Promise.resolve({ accountId }) };
const url = (path: string) => `${origin}/api/integrations/linear/accounts/${accountId}/${path}`;
const selection = {
  expectedScopeVersion: 1,
  expectedGrantRevision: 2,
  selectedScope: { teams: [{ teamId, projectIds: null, includeUnprojected: true }] }
};
const mutation = (path: string, value: unknown, suppliedOrigin = origin) =>
  new Request(url(path), {
    method: "PUT",
    headers: { Origin: suppliedOrigin, "Content-Type": "application/json" },
    body: JSON.stringify(value)
  });

describe("Linear resource-administration HTTP boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.viewer.mockResolvedValue({ user: { id: ownerId }, session: { id: "server-session" } });
    mocks.context.mockResolvedValue({ entitlement: { canWrite: true } });
    mocks.limit.mockResolvedValue(undefined);
    for (const effect of [mocks.scope, mocks.catalog, mocks.updateScope, mocks.updatePause])
      effect.mockResolvedValue({ accountId });
  });
  afterEach(() => vi.useRealTimers());

  it("derives the owner and account from authenticated session and path, with private read budgets", async () => {
    const response = await readScope(new Request(url("scope")), context);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.scope).toHaveBeenCalledWith(ownerId, { accountId }, false);
    await catalog(
      new Request(url(`catalog?teamIds=${teamId}&teamSearch=Team&projectSearch=Project`)),
      context
    );
    expect(mocks.catalog).toHaveBeenCalledWith(ownerId, {
      accountId,
      teamIds: [teamId],
      teamSearch: "Team",
      projectSearch: "Project"
    });
    expect(
      mocks.limit.mock.calls.every(
        ([value]) => value.ownerId === ownerId && value.policy.scope === "linear-read"
      )
    ).toBe(true);
  });

  it("passes validated revision fences and entitlement to mutations", async () => {
    const response = await updateScope(mutation("scope", selection), context);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.updateScope).toHaveBeenCalledWith(ownerId, { ...selection, accountId }, true);
    mocks.context.mockResolvedValue({ entitlement: { canWrite: false } });
    const pause = { expectedScopeVersion: 1, expectedGrantRevision: 2, paused: true };
    expect((await updatePause(mutation("pause", pause), context)).status).toBe(200);
    expect(mocks.updatePause).toHaveBeenCalledWith(ownerId, { ...pause, accountId }, false);
    await readScope(new Request(url("scope")), context);
    expect(mocks.scope).toHaveBeenLastCalledWith(ownerId, { accountId }, true);
    expect(mocks.limit.mock.calls[0]?.[0]).toMatchObject({ policy: { scope: "linear-mutation" } });
  });

  it("rejects cross-origin changes and unauthenticated reads before side effects", async () => {
    expect(
      (await updateScope(mutation("scope", selection, "https://evil.test"), context)).status
    ).toBe(403);
    expect(mocks.updateScope).not.toHaveBeenCalled();
    mocks.viewer.mockResolvedValue(null);
    expect((await catalog(new Request(url("catalog")), context)).status).toBe(401);
    expect(mocks.catalog).not.toHaveBeenCalled();
    expect(mocks.limit).not.toHaveBeenCalled();
  });

  it("rejects owner/account overrides, unknown fields and unrepresentable revision changes", async () => {
    for (const body of [
      { ...selection, ownerId },
      { ...selection, accountId },
      { ...selection, accessToken: "secret" },
      { ...selection, expectedScopeVersion: 2_147_483_647 },
      {
        ...selection,
        selectedScope: {
          teams: [{ teamId, projectIds: null, includeUnprojected: true, issueCreate: true }]
        }
      }
    ]) {
      const response = await updateScope(mutation("scope", body), context);
      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(mocks.updateScope).not.toHaveBeenCalled();
    expect(
      (
        await updatePause(
          mutation("pause", {
            expectedScopeVersion: 1,
            expectedGrantRevision: 2,
            paused: true,
            selectedScope: {}
          }),
          context
        )
      ).status
    ).toBe(400);
    expect(mocks.updatePause).not.toHaveBeenCalled();
  });

  it("strictly limits catalog query keys and duplicates and rejects scope query input", async () => {
    for (const query of [
      "ownerId=other",
      "after=raw-provider-cursor",
      "teamSearch=one&teamSearch=two",
      `projectSearch=${"x".repeat(4_097)}`
    ])
      expect((await catalog(new Request(url(`catalog?${query}`)), context)).status).toBe(400);
    expect(mocks.catalog).not.toHaveBeenCalled();
    expect((await readScope(new Request(url("scope?accountId=other")), context)).status).toBe(400);
    expect(mocks.scope).not.toHaveBeenCalled();
  });

  it("bounds malformed JSON, content types, UTF-8 and streamed request sizes", async () => {
    for (const request of [
      new Request(url("scope"), {
        method: "PUT",
        headers: { Origin: origin, "Content-Type": "text/plain" },
        body: JSON.stringify(selection)
      }),
      new Request(url("scope"), {
        method: "PUT",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: "{"
      }),
      new Request(url("scope"), {
        method: "PUT",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: new Uint8Array([0xff])
      }),
      new Request(url("scope"), {
        method: "PUT",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: " ".repeat(65_537)
      }),
      new Request(url("scope"), {
        method: "PUT",
        headers: { Origin: origin, "Content-Type": "application/json", "Content-Length": "65537" },
        body: JSON.stringify(selection)
      })
    ])
      expect((await updateScope(request, context)).status).toBe(400);
    expect(mocks.updateScope).not.toHaveBeenCalled();
  });

  it("cancels a stalled body after ten seconds without invoking the mutation", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const pending = updateScope(
      new Request(url("scope"), {
        method: "PUT",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: new ReadableStream({ cancel }),
        duplex: "half"
      } as RequestInit),
      context
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await pending).status).toBe(400);
    expect(cancel).toHaveBeenCalled();
    expect(mocks.updateScope).not.toHaveBeenCalled();
  });

  it("stops provider effects on exhausted budgets and returns safe no-store failures", async () => {
    mocks.limit.mockRejectedValue(new Error("private-token-provider-content"));
    const limited = await catalog(new Request(url("catalog")), context);
    expect(limited.status).toBeGreaterThanOrEqual(400);
    expect(await limited.text()).not.toContain("private-token-provider-content");
    expect(limited.headers.get("cache-control")).toBe("no-store");
    expect(mocks.catalog).not.toHaveBeenCalled();
    mocks.limit.mockResolvedValue(undefined);
    mocks.updateScope.mockRejectedValue(new LinearIntegrationServiceError("conflict"));
    const conflict = await updateScope(mutation("scope", selection), context);
    expect(conflict.status).toBe(409);
    expect(conflict.headers.get("cache-control")).toBe("no-store");
  });
});
