import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  accounts: vi.fn(),
  beginAuthorization: vi.fn(),
  disconnect: vi.fn(),
  enforceRateLimit: vi.fn(),
  refresh: vi.fn(),
  session: vi.fn(),
  setResourceSelection: vi.fn()
}));

vi.mock("@/lib/azure-devops-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/azure-devops-integration-service")>();
  return {
    ...original,
    createAzureDevOpsIntegrationService: () => ({
      accounts: routeMocks.accounts,
      beginAuthorization: routeMocks.beginAuthorization,
      disconnect: routeMocks.disconnect,
      refresh: routeMocks.refresh,
      setResourceSelection: routeMocks.setResourceSelection
    })
  };
});
vi.mock("@/lib/azure-devops-integration-route", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/azure-devops-integration-route")>();
  return { ...original, azureDevOpsSession: routeMocks.session };
});
vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/rate-limit")>();
  return { ...original, enforceRateLimit: routeMocks.enforceRateLimit };
});

import { DELETE } from "./[accountId]/route";
import { POST as reconnect } from "./[accountId]/reconnect/route";
import { POST as refresh } from "./[accountId]/refresh/route";
import { PATCH } from "./[accountId]/resources/[resourceId]/route";
import { GET } from "./route";
import { AzureDevOpsIntegrationServiceError } from "@/lib/azure-devops-integration-service";

const origin = "https://app.uredan.test";
const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const accountId = "5a3990c9-0dd2-4522-9c0f-38f97a7b4f16";
const resourceId = "d0338fd7-91ce-430d-a592-a9225f68b40f";
const accountContext = { params: Promise.resolve({ accountId }) };
const resourceContext = { params: Promise.resolve({ accountId, resourceId }) };

function mutationRequest(path: string, method: string, body?: string): Request {
  return new Request(`${origin}${path}`, {
    method,
    headers: {
      origin,
      ...(body ? { "content-type": "application/json" } : {})
    },
    ...(body ? { body } : {})
  });
}

describe("Azure DevOps account administration routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.session.mockResolvedValue({ ownerId, sessionId: "session", canWrite: true });
    routeMocks.enforceRateLimit.mockResolvedValue(undefined);
    routeMocks.accounts.mockResolvedValue({
      enabled: true,
      available: true,
      readOnly: false,
      boardsEnabled: true,
      reposEnabled: false,
      accounts: []
    });
    routeMocks.beginAuthorization.mockResolvedValue({
      authorizationUrl: "https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize"
    });
    routeMocks.disconnect.mockResolvedValue({ remoteRevocation: "unconfirmed" });
    routeMocks.refresh.mockResolvedValue({ refreshed: true, coalesced: false });
    routeMocks.setResourceSelection.mockResolvedValue({ selected: true, version: 3 });
  });

  it("returns the owner-scoped account state without caching", async () => {
    const response = await GET(new Request(`${origin}/api/integrations/azure-devops/accounts`));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toMatchObject({ enabled: true, accounts: [] });
    expect(routeMocks.accounts).toHaveBeenCalledWith(ownerId, false);
  });

  it("rejects cross-origin administration before reading the session", async () => {
    const response = await DELETE(
      new Request(`${origin}/api/integrations/azure-devops/accounts/${accountId}`, {
        method: "DELETE"
      }),
      accountContext
    );

    expect(response.status).toBe(403);
    expect(routeMocks.session).not.toHaveBeenCalled();
    expect(routeMocks.disconnect).not.toHaveBeenCalled();
  });

  it("disconnects locally and reports remote revocation truthfully", async () => {
    const response = await DELETE(
      mutationRequest(`/api/integrations/azure-devops/accounts/${accountId}`, "DELETE"),
      accountContext
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      disconnected: true,
      remoteRevocation: "unconfirmed"
    });
    expect(routeMocks.disconnect).toHaveBeenCalledWith(ownerId, accountId);
  });

  it("starts reconnect for the exact retained account identity", async () => {
    const response = await reconnect(
      mutationRequest(`/api/integrations/azure-devops/accounts/${accountId}/reconnect`, "POST"),
      accountContext
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain("login.microsoftonline.com/organizations");
    expect(routeMocks.beginAuthorization).toHaveBeenCalledWith({
      ownerId,
      sessionId: "session",
      canWrite: true,
      connectionId: accountId
    });
  });

  it("refreshes resources only while the owner can write", async () => {
    const request = mutationRequest(
      `/api/integrations/azure-devops/accounts/${accountId}/refresh`,
      "POST"
    );
    routeMocks.session.mockResolvedValueOnce({ ownerId, sessionId: "session", canWrite: false });
    const denied = await refresh(request, accountContext);
    expect(denied.status).toBe(403);
    expect(routeMocks.refresh).not.toHaveBeenCalled();

    const response = await refresh(
      mutationRequest(`/api/integrations/azure-devops/accounts/${accountId}/refresh`, "POST"),
      accountContext
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ refreshed: true, coalesced: false });
    expect(routeMocks.refresh).toHaveBeenCalledWith(ownerId, accountId);
  });

  it("returns accepted when a concurrent refresh is already in progress", async () => {
    routeMocks.refresh.mockResolvedValueOnce({ refreshed: false, coalesced: true });

    const response = await refresh(
      mutationRequest(`/api/integrations/azure-devops/accounts/${accountId}/refresh`, "POST"),
      accountContext
    );

    expect(response.status).toBe(202);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ refreshed: false, coalesced: true });
  });

  it("returns a bounded retry response while Azure's persisted delay is active", async () => {
    const retryAt = new Date(Date.now() + 30_000);
    routeMocks.refresh.mockRejectedValueOnce(
      new AzureDevOpsIntegrationServiceError(
        "rate_limited",
        "Azure DevOps asked Uredan to wait before retrying.",
        { retryAt }
      )
    );

    const response = await refresh(
      mutationRequest(`/api/integrations/azure-devops/accounts/${accountId}/refresh`, "POST"),
      accountContext
    );

    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("validates and forwards versioned resource selection", async () => {
    const response = await PATCH(
      mutationRequest(
        `/api/integrations/azure-devops/accounts/${accountId}/resources/${resourceId}`,
        "PATCH",
        JSON.stringify({ selected: true, expectedVersion: 2 })
      ),
      resourceContext
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ selected: true, version: 3 });
    expect(routeMocks.setResourceSelection).toHaveBeenCalledWith(ownerId, accountId, resourceId, {
      selected: true,
      expectedVersion: 2
    });

    const invalid = await PATCH(
      mutationRequest(
        `/api/integrations/azure-devops/accounts/${accountId}/resources/${resourceId}`,
        "PATCH",
        "not-json"
      ),
      resourceContext
    );
    expect(invalid.status).toBe(400);
  });

  it("fails a direct selection closed when the connection is unavailable", async () => {
    routeMocks.setResourceSelection.mockRejectedValueOnce(
      new AzureDevOpsIntegrationServiceError(
        "unavailable",
        "This Azure DevOps connection is unavailable."
      )
    );

    const response = await PATCH(
      mutationRequest(
        `/api/integrations/azure-devops/accounts/${accountId}/resources/${resourceId}`,
        "PATCH",
        JSON.stringify({ selected: true, expectedVersion: 2 })
      ),
      resourceContext
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: "Azure DevOps integration is temporarily unavailable."
    });
  });

  it("rejects an oversized streamed JSON body without buffering it into the service", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("{" + '"padding":"'));
        controller.enqueue(new Uint8Array(4_096).fill(97));
        controller.enqueue(new TextEncoder().encode('"}'));
        controller.close();
      }
    });
    const request = new Request(
      `${origin}/api/integrations/azure-devops/accounts/${accountId}/resources/${resourceId}`,
      {
        method: "PATCH",
        headers: { origin, "content-type": "application/json" },
        body: stream,
        duplex: "half"
      } as RequestInit & { duplex: "half" }
    );

    const response = await PATCH(request, resourceContext);

    expect(response.status).toBe(400);
    expect(routeMocks.setResourceSelection).not.toHaveBeenCalled();
  });
});
