import type * as McpServerModule from "@/lib/mcp-server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const authMcpMocks = vi.hoisted(() => ({
  completeStandaloneConnect: vi.fn(),
  enforceAuthCompletionLimit: vi.fn(),
  enforcePreAuthLimit: vi.fn(),
  getViewerSession: vi.fn(),
  getWorkosAvailability: vi.fn()
}));

vi.mock("@uredan/mcp/server", async (importOriginal) => {
  const original = await importOriginal<typeof import("@uredan/mcp/server")>();
  return {
    ...original,
    completeStandaloneConnect: authMcpMocks.completeStandaloneConnect
  };
});

vi.mock("@/lib/mcp-server", async (importOriginal) => {
  const original = await importOriginal<typeof McpServerModule>();
  return {
    ...original,
    enforceMcpAuthCompletionLimit: authMcpMocks.enforceAuthCompletionLimit,
    enforceMcpPreAuthLimit: authMcpMocks.enforcePreAuthLimit
  };
});

vi.mock("@/lib/mcp-http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mcp-http")>()),
  getWorkosMcpAvailability: authMcpMocks.getWorkosAvailability
}));

vi.mock("@/lib/runtime", () => ({
  getViewerSession: authMcpMocks.getViewerSession
}));

import { createMcpResumeState, mcpResumeContract, readMcpResumeState } from "@/lib/mcp-server";
import { McpProviderError } from "@uredan/mcp/server";

import { GET } from "./route";

const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const config = {
  apiKey: "sk_test",
  appOrigin: "https://app.uredan.test",
  authKitDomain: "https://auth.uredan.test",
  authMode: "workos" as const,
  enabled: true as const,
  grantHashSecret: "g".repeat(32),
  issuer: "https://auth.uredan.test",
  jwksUrl: "https://auth.uredan.test/oauth2/jwks",
  rolloutOwnerIds: null,
  resourceUrl: "https://app.uredan.test/mcp"
};

function cookieValue(response: Response): string {
  const cookie = response.headers.get("set-cookie") ?? "";
  const encoded = cookie.match(/uredan_mcp_resume=([^;]*)/)?.[1];
  if (encoded === undefined) throw new Error("Missing MCP resume cookie.");
  return decodeURIComponent(encoded);
}

describe("WorkOS MCP completion route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMcpMocks.getWorkosAvailability.mockReturnValue({
      status: "enabled",
      config
    });
    authMcpMocks.enforcePreAuthLimit.mockResolvedValue(null);
    authMcpMocks.enforceAuthCompletionLimit.mockResolvedValue(null);
    authMcpMocks.getViewerSession.mockResolvedValue(null);
    authMcpMocks.completeStandaloneConnect.mockResolvedValue(
      "https://auth.uredan.test/oauth/authorize/complete?state=provider"
    );
  });

  it("moves an unauthenticated external ID into a signed HttpOnly cookie", async () => {
    const response = await GET(
      new Request("https://app.uredan.test/auth/mcp?external_auth_id=ext_auth_123")
    );

    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location")!);
    expect(location.origin).toBe(config.appOrigin);
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("returnTo")).toBe("/settings?resumeMcp=1");
    expect(location.toString()).not.toContain("ext_auth_123");
    expect(response.headers.get("set-cookie")).toContain("Path=/auth/mcp");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=600");
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("SameSite=Lax");
    expect(response.headers.get("set-cookie")).toContain("Secure");
    expect(readMcpResumeState(cookieValue(response), config.grantHashSecret)).toBe("ext_auth_123");
    expect(authMcpMocks.completeStandaloneConnect).not.toHaveBeenCalled();
  });

  it("completes an authenticated resume and clears its one-time browser state", async () => {
    authMcpMocks.getViewerSession.mockResolvedValue({
      user: {
        id: ownerId,
        email: "person@example.com",
        name: "Person",
        image: null
      },
      session: { id: "session-1", expiresAt: null }
    });
    const state = createMcpResumeState("ext_auth_123", config.grantHashSecret);
    const response = await GET(
      new Request(`https://app.uredan.test/auth/mcp?${mcpResumeContract.callbackQuery}`, {
        headers: {
          cookie: `${mcpResumeContract.cookieName}=${encodeURIComponent(state)}`
        }
      })
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://auth.uredan.test/oauth/authorize/complete?state=provider"
    );
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(authMcpMocks.completeStandaloneConnect).toHaveBeenCalledWith(config, {
      externalAuthId: "ext_auth_123",
      ownerId,
      email: "person@example.com"
    });
    expect(authMcpMocks.enforceAuthCompletionLimit).toHaveBeenCalledWith(
      expect.any(Request),
      ownerId
    );
  });

  it("rejects an authenticated owner outside the protected rollout without calling WorkOS", async () => {
    authMcpMocks.getWorkosAvailability.mockReturnValue({
      status: "enabled",
      config: {
        ...config,
        rolloutOwnerIds: ["7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6"]
      }
    });
    authMcpMocks.getViewerSession.mockResolvedValue({
      user: {
        id: ownerId,
        email: "person@example.com",
        name: "Person",
        image: null
      },
      session: { id: "session-1", expiresAt: null }
    });

    const response = await GET(
      new Request("https://app.uredan.test/auth/mcp?external_auth_id=ext_auth_123")
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(authMcpMocks.completeStandaloneConnect).not.toHaveBeenCalled();
  });

  it("rejects tampered, expired, duplicated, and external-host resume requests", async () => {
    const state = createMcpResumeState("ext_auth_123", config.grantHashSecret);
    const tampered = await GET(
      new Request("https://app.uredan.test/auth/mcp?resume=1", {
        headers: {
          cookie: `${mcpResumeContract.cookieName}=${encodeURIComponent(`${state}x`)}`
        }
      })
    );
    const duplicated = await GET(
      new Request("https://app.uredan.test/auth/mcp?resume=1&external_auth_id=ext_auth_123")
    );
    const externalHost = await GET(new Request("https://attacker.test/auth/mcp?resume=1"));

    expect(tampered.status).toBe(400);
    expect(tampered.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(duplicated.status).toBe(400);
    expect(externalHost.status).toBe(404);
    expect(authMcpMocks.completeStandaloneConnect).not.toHaveBeenCalled();
  });

  it("keeps disabled and partially configured environments closed", async () => {
    authMcpMocks.getWorkosAvailability.mockReturnValueOnce({ status: "disabled" });
    const disabled = await GET(
      new Request("https://app.uredan.test/auth/mcp?external_auth_id=ext_auth_123")
    );
    authMcpMocks.getWorkosAvailability.mockReturnValueOnce({ status: "unavailable" });
    const unavailable = await GET(
      new Request("https://app.uredan.test/auth/mcp?external_auth_id=ext_auth_123")
    );

    expect(disabled.status).toBe(404);
    expect(unavailable.status).toBe(503);
    expect(authMcpMocks.getViewerSession).not.toHaveBeenCalled();
  });

  it("records privacy-safe provider failure diagnostics", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    authMcpMocks.getViewerSession.mockResolvedValue({
      user: {
        id: ownerId,
        email: "person@example.com",
        name: null,
        image: null
      },
      session: { id: "session-1", expiresAt: null }
    });
    authMcpMocks.completeStandaloneConnect.mockRejectedValue(
      new McpProviderError("complete", 400, {
        code: "user_consent_options_not_supported",
        requestId: "request_01KZXQSAFE"
      })
    );
    const response = await GET(
      new Request("https://app.uredan.test/auth/mcp?external_auth_id=ext_auth_123", {
        headers: { "x-vercel-id": "fra1::safe-request-id" }
      })
    );

    expect(response.status).toBe(503);
    expect(errorLog).toHaveBeenCalledWith("mcp_auth_completion_failed", {
      event: "mcp_auth_completion_failed",
      requestId: "fra1::safe-request-id",
      durationMs: expect.any(Number),
      providerOperation: "complete",
      providerStatus: 400,
      providerCode: "user_consent_options_not_supported",
      providerRequestId: "request_01KZXQSAFE"
    });
    const logged = JSON.stringify(errorLog.mock.calls);
    expect(logged).not.toContain(ownerId);
    expect(logged).not.toContain("person@example.com");
    expect(logged).not.toContain("ext_auth_123");
  });

  it("does not disclose unexpected provider failures", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    authMcpMocks.getViewerSession.mockResolvedValue({
      user: {
        id: ownerId,
        email: "person@example.com",
        name: null,
        image: null
      },
      session: { id: "session-1", expiresAt: null }
    });
    authMcpMocks.completeStandaloneConnect.mockRejectedValue(new Error("raw provider response"));
    const response = await GET(
      new Request("https://app.uredan.test/auth/mcp?external_auth_id=ext_auth_123", {
        headers: { "x-vercel-id": "invalid request id" }
      })
    );

    expect(response.status).toBe(503);
    await expect(response.text()).resolves.not.toContain("raw provider response");
    expect(errorLog).toHaveBeenCalledWith("mcp_auth_completion_failed", {
      event: "mcp_auth_completion_failed",
      requestId: null,
      durationMs: expect.any(Number),
      providerOperation: "unknown",
      providerStatus: null,
      providerCode: null,
      providerRequestId: null
    });
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("raw provider response");
  });

  it("rejects unrecognized provider metadata from diagnostics", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    authMcpMocks.getViewerSession.mockResolvedValue({
      user: {
        id: ownerId,
        email: "person@example.com",
        name: null,
        image: null
      },
      session: { id: "session-1", expiresAt: null }
    });
    authMcpMocks.completeStandaloneConnect.mockRejectedValue(
      new McpProviderError("secret-person-example-com", 700, {
        code: "secret_person_example_com",
        requestId: "secret.person@example.com"
      })
    );
    const response = await GET(
      new Request("https://app.uredan.test/auth/mcp?external_auth_id=ext_auth_123")
    );

    expect(response.status).toBe(503);
    expect(errorLog).toHaveBeenCalledWith("mcp_auth_completion_failed", {
      event: "mcp_auth_completion_failed",
      requestId: null,
      durationMs: expect.any(Number),
      providerOperation: "unknown",
      providerStatus: null,
      providerCode: null,
      providerRequestId: null
    });
    const logged = JSON.stringify(errorLog.mock.calls);
    expect(logged).not.toContain("secret-person-example-com");
    expect(logged).not.toContain("secret_person_example_com");
    expect(logged).not.toContain("secret.person@example.com");
  });
});
