import type * as DbModule from "@uredan/db";
import type * as RateLimitModule from "./rate-limit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mcpServerMocks = vi.hoisted(() => ({
  applicationExecute: vi.fn(),
  auditFinish: vi.fn(),
  auditStart: vi.fn(),
  calendarApplication: { listEvents: vi.fn() },
  calendarRolloutState: vi.fn(),
  createHandler: vi.fn(),
  enforceRateLimit: vi.fn(),
  gmailRolloutState: vi.fn(),
  grantRegisterOrTouch: vi.fn(),
  protectedMetadata: vi.fn(),
  proxyMetadata: vi.fn(),
  resolveConfig: vi.fn(),
  verifyMockToken: vi.fn(),
  verifyWorkosToken: vi.fn()
}));

vi.mock("@uredan/db", async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>();
  return {
    ...original,
    createMcpAuditEventRepository: () => ({
      finish: mcpServerMocks.auditFinish,
      start: mcpServerMocks.auditStart
    }),
    createMcpOAuthGrantRepository: () => ({
      registerOrTouch: mcpServerMocks.grantRegisterOrTouch
    })
  };
});

vi.mock("@uredan/mcp/server", async () => {
  const { z } = await import("zod");
  class McpAuthenticationError extends Error {
    readonly providerOperation: string | null;
    readonly providerStatus: number | null;
    readonly reason: string;

    constructor(
      reason: string,
      details: {
        readonly providerOperation?: string | null;
        readonly providerStatus?: number | null;
      } = {}
    ) {
      super("Invalid bearer token.");
      this.name = "McpAuthenticationError";
      this.providerOperation = details.providerOperation ?? null;
      this.providerStatus = details.providerStatus ?? null;
      this.reason = reason;
    }
  }
  return {
    createUredanMcpPostHandler: mcpServerMocks.createHandler,
    externalAuthIdSchema: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9._~-]+$/),
    McpAuthenticationError,
    protectedResourceMetadata: mcpServerMocks.protectedMetadata,
    proxyAuthorizationServerMetadata: mcpServerMocks.proxyMetadata,
    resolveMcpConfig: mcpServerMocks.resolveConfig,
    verifyMockMcpToken: mcpServerMocks.verifyMockToken,
    verifyWorkosMcpToken: mcpServerMocks.verifyWorkosToken
  };
});

vi.mock("./application-server", () => ({
  createApplicationServerRuntime: () => ({
    application: {
      execute: mcpServerMocks.applicationExecute
    }
  })
}));

vi.mock("./calendar-application-server", () => ({
  createCalendarApplicationRuntime: () => ({
    application: mcpServerMocks.calendarApplication
  })
}));

vi.mock("./calendar-integration-config", () => ({
  resolveCalendarIntegrationRolloutState: mcpServerMocks.calendarRolloutState
}));

vi.mock("./gmail-integration-config", () => ({
  resolveGmailRolloutState: mcpServerMocks.gmailRolloutState
}));

vi.mock("./rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof RateLimitModule>();
  return {
    ...original,
    enforceRateLimit: mcpServerMocks.enforceRateLimit
  };
});

import {
  boundedMcpRequest,
  createMcpResumeState,
  handleAuthorizationServerMetadata,
  handleMcpPost,
  handleProtectedResourceMetadata,
  mcpResumeContract,
  readMcpResumeState
} from "./mcp-server";
import { rateLimitPolicies } from "./rate-limit";

const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const config = {
  appOrigin: "https://app.uredan.test",
  authMode: "mock" as const,
  enabled: true as const,
  grantHashSecret: "g".repeat(32),
  rolloutOwnerIds: null,
  resourceUrl: "https://app.uredan.test/mcp"
};
const workosConfig = {
  ...config,
  apiKey: "sk_test",
  authKitDomain: "https://auth.uredan.test",
  authMode: "workos" as const,
  issuer: "https://auth.uredan.test",
  jwksUrl: "https://auth.uredan.test/oauth2/jwks"
};

function mcpRequest(url = config.resourceUrl, headers: Record<string, string> = {}): Request {
  return new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" })
  });
}

describe("MCP server adapter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mcpServerMocks.resolveConfig.mockReturnValue(config);
    mcpServerMocks.calendarRolloutState.mockReturnValue({ enabled: true, available: true });
    mcpServerMocks.gmailRolloutState.mockReturnValue({
      enabled: true,
      available: true,
      draftAvailable: true
    });
    mcpServerMocks.enforceRateLimit.mockResolvedValue(undefined);
    mcpServerMocks.grantRegisterOrTouch.mockResolvedValue({
      id: "grant-1",
      revokedAt: null
    });
    mcpServerMocks.auditStart.mockResolvedValue({});
    mcpServerMocks.auditFinish.mockResolvedValue({});
    mcpServerMocks.applicationExecute.mockResolvedValue({ task: { id: "task-1" } });
    mcpServerMocks.verifyMockToken.mockImplementation(
      async (
        _token: string,
        _config: unknown,
        grantStore: {
          authorize(input: Record<string, unknown>): Promise<{ grantId: string }>;
        }
      ) => {
        const grant = await grantStore.authorize({
          clientId: "client-1",
          ownerId,
          scopes: ["tasks:read"],
          sessionIdHash: "a".repeat(64),
          tokenSubjectHash: "b".repeat(64)
        });
        return {
          authInfo: {
            token: "token",
            clientId: "client-1",
            scopes: ["tasks:read"],
            extra: { ownerId, grantId: grant.grantId }
          }
        };
      }
    );
    mcpServerMocks.createHandler.mockImplementation(
      (dependencies: unknown) => async () =>
        Response.json(
          { ok: true },
          { headers: { "x-dependencies": dependencies ? "ready" : "missing" } }
        )
    );
    mcpServerMocks.protectedMetadata.mockReturnValue({
      resource: workosConfig.resourceUrl,
      authorization_servers: [workosConfig.authKitDomain]
    });
    mcpServerMocks.proxyMetadata.mockResolvedValue({
      issuer: workosConfig.authKitDomain
    });
  });

  it("fails closed when disabled and before auth for a foreign origin", async () => {
    mcpServerMocks.resolveConfig.mockReturnValueOnce({
      appOrigin: config.appOrigin,
      authMode: "disabled",
      enabled: false,
      resourceUrl: config.resourceUrl
    });
    const disabled = await handleMcpPost(mcpRequest());
    const foreign = await handleMcpPost(
      mcpRequest(config.resourceUrl, { origin: "https://attacker.test" })
    );

    expect(disabled.status).toBe(404);
    expect(foreign.status).toBe(403);
    expect(mcpServerMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(mcpServerMocks.createHandler).not.toHaveBeenCalled();
  });

  it("rate-limits before parsing and bounds the body", async () => {
    const tooLarge = await handleMcpPost(
      mcpRequest(config.resourceUrl, { "content-length": String(1_048_577) })
    );

    expect(tooLarge.status).toBe(413);
    expect(mcpServerMocks.enforceRateLimit).toHaveBeenCalledWith({
      request: expect.any(Request),
      policy: rateLimitPolicies.mcpVerification
    });
    expect(mcpServerMocks.createHandler).not.toHaveBeenCalled();
  });

  it("stops reading a chunked body as soon as the byte limit is exceeded", async () => {
    let pullCount = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pullCount += 1;
        if (pullCount <= 2) {
          controller.enqueue(new Uint8Array(600_000));
          return;
        }
        throw new Error("The body reader should have been cancelled.");
      },
      cancel() {
        cancelled = true;
      }
    });
    const request = new Request(config.resourceUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      duplex: "half"
    } as RequestInit & { duplex: "half" });

    const response = await boundedMcpRequest(request);

    expect(response).toBeInstanceOf(Response);
    expect((response as Response).status).toBe(413);
    expect(pullCount).toBe(2);
    expect(cancelled).toBe(true);
  });

  it("accepts JSON parameters but rejects lookalike media types", async () => {
    const accepted = await handleMcpPost(
      mcpRequest(config.resourceUrl, {
        "content-type": "application/json; charset=utf-8"
      })
    );
    const rejected = await handleMcpPost(
      mcpRequest(config.resourceUrl, {
        "content-type": "application/json-seq"
      })
    );

    expect(accepted.status).toBe(200);
    expect(rejected.status).toBe(415);
    expect(mcpServerMocks.createHandler).toHaveBeenCalledTimes(1);
  });

  it("wires grant, audit, owner-client limits, and the canonical task limit", async () => {
    const request = mcpRequest();
    const response = await handleMcpPost(request);
    const dependencies = mcpServerMocks.createHandler.mock.calls[0]![0] as {
      application: {
        execute(
          capabilityId: string,
          principal: { subject: string },
          input: unknown
        ): Promise<unknown>;
      };
      audit: {
        start(input: Record<string, unknown>): Promise<void>;
        finish(input: Record<string, unknown>): Promise<void>;
      };
      calendarApplicationFor(): Promise<unknown>;
      externalDraftMutationLimiter(principal: { subject: string }): Promise<void>;
      rateLimiter: {
        consume(input: { category: "write"; clientId: string; ownerId: string }): Promise<void>;
      };
      verifyToken(request: Request, token: string): Promise<unknown>;
    };

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(dependencies.calendarApplicationFor()).resolves.toBe(
      mcpServerMocks.calendarApplication
    );
    await dependencies.verifyToken(request, "token");
    expect(mcpServerMocks.grantRegisterOrTouch).toHaveBeenCalledWith(ownerId, {
      clientId: "client-1",
      scopes: ["tasks:read"],
      sessionIdHash: "a".repeat(64),
      tokenSubjectHash: "b".repeat(64)
    });

    await dependencies.rateLimiter.consume({
      category: "write",
      clientId: "client-1",
      ownerId
    });
    expect(mcpServerMocks.enforceRateLimit).toHaveBeenCalledWith({
      request,
      policy: rateLimitPolicies.mcpWrite,
      ownerId,
      subjectSuffix: "client-1"
    });

    await dependencies.externalDraftMutationLimiter({ subject: ownerId });
    expect(mcpServerMocks.enforceRateLimit).toHaveBeenCalledWith({
      request,
      policy: rateLimitPolicies.externalDraftMutation,
      ownerId
    });

    await dependencies.audit.start({
      category: "write",
      clientId: "client-1",
      ownerId,
      requestId: "11111111-1111-4111-8111-111111111111",
      tool: "tasks_create"
    });
    expect(mcpServerMocks.auditStart).toHaveBeenCalledWith(ownerId, {
      category: "write",
      clientIdHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      requestId: "11111111-1111-4111-8111-111111111111",
      tool: "tasks_create"
    });
    await dependencies.audit.finish({
      outcome: "denied",
      ownerId,
      requestId: "11111111-1111-4111-8111-111111111111",
      reason: "READ_ONLY"
    });
    expect(mcpServerMocks.auditFinish).toHaveBeenCalledWith(
      ownerId,
      "11111111-1111-4111-8111-111111111111",
      { outcome: "denied", reason: "read_only" }
    );

    await dependencies.application.execute("tasks.create", { subject: ownerId }, {});
    expect(mcpServerMocks.enforceRateLimit).toHaveBeenCalledWith({
      request,
      policy: rateLimitPolicies.taskMutation,
      ownerId
    });
    expect(mcpServerMocks.applicationExecute).toHaveBeenCalledWith(
      "tasks.create",
      { subject: ownerId },
      {}
    );
  });

  it("logs only allowlisted bearer failure diagnostics", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { McpAuthenticationError } = await import("@uredan/mcp/server");
    mcpServerMocks.resolveConfig.mockReturnValue(workosConfig);
    mcpServerMocks.verifyWorkosToken.mockRejectedValue(
      new McpAuthenticationError("provider_authorization_failed", {
        providerOperation: "list-authorized-applications",
        providerStatus: 503
      })
    );
    const request = mcpRequest(workosConfig.resourceUrl, {
      authorization: "Bearer private-token",
      "x-vercel-id": "fra1::safe-request-id"
    });

    await handleMcpPost(request);
    const dependencies = mcpServerMocks.createHandler.mock.calls[0]![0] as {
      verifyToken(request: Request, token: string): Promise<unknown>;
    };
    await expect(dependencies.verifyToken(request, "private-token")).resolves.toBeUndefined();

    expect(errorLog).toHaveBeenCalledWith("mcp_auth_verification_failed", {
      event: "mcp_auth_verification_failed",
      requestId: "fra1::safe-request-id",
      durationMs: expect.any(Number),
      reason: "provider_authorization_failed",
      providerOperation: "list-authorized-applications",
      providerStatus: 503
    });
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("private-token");
  });

  it("does not register a calendar application factory while the platform is disabled", async () => {
    mcpServerMocks.calendarRolloutState.mockReturnValue({ enabled: false, available: false });
    await handleMcpPost(mcpRequest());
    expect(mcpServerMocks.createHandler.mock.calls[0]![0]).not.toHaveProperty(
      "calendarApplicationFor"
    );
  });
});

describe("MCP metadata adapter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mcpServerMocks.resolveConfig.mockReturnValue(workosConfig);
    mcpServerMocks.protectedMetadata.mockReturnValue({
      resource: workosConfig.resourceUrl,
      authorization_servers: [workosConfig.authKitDomain]
    });
    mcpServerMocks.proxyMetadata.mockResolvedValue({
      issuer: workosConfig.authKitDomain
    });
  });

  it("serves public no-store protected-resource metadata with CORS", async () => {
    const response = await handleProtectedResourceMetadata(
      new Request("https://app.uredan.test/.well-known/oauth-protected-resource/mcp", {
        headers: { origin: "https://connector.example" }
      }),
      "/.well-known/oauth-protected-resource/mcp"
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      resource: workosConfig.resourceUrl,
      authorization_servers: [workosConfig.authKitDomain]
    });
  });

  it("proxies provider metadata without exposing provider failures", async () => {
    const request = new Request("https://app.uredan.test/.well-known/oauth-authorization-server");
    const response = await handleAuthorizationServerMetadata(request);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      issuer: workosConfig.authKitDomain
    });

    mcpServerMocks.proxyMetadata.mockRejectedValue(new Error("provider detail"));
    const failed = await handleAuthorizationServerMetadata(request);
    expect(failed.status).toBe(503);
    await expect(failed.text()).resolves.not.toContain("provider detail");
  });
});

describe("MCP signed resume state", () => {
  it("round-trips only inside the ten-minute window and rejects tampering", () => {
    const now = new Date("2026-07-29T10:00:00.000Z");
    const state = createMcpResumeState("ext_auth_123", config.grantHashSecret, now);

    expect(
      readMcpResumeState(
        state,
        config.grantHashSecret,
        new Date(now.getTime() + mcpResumeContract.ttlSeconds * 1_000 - 1)
      )
    ).toBe("ext_auth_123");
    expect(readMcpResumeState(`${state.slice(0, -1)}x`, config.grantHashSecret, now)).toBeNull();
    expect(
      readMcpResumeState(
        state,
        config.grantHashSecret,
        new Date(now.getTime() + mcpResumeContract.ttlSeconds * 1_000)
      )
    ).toBeNull();
  });
});
