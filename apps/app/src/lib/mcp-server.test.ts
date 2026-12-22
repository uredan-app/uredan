import type * as DbModule from "@uredan/db";
import {
  createTrustedApplicationPrincipal,
  type ApplicationPrincipal,
  type TaskApplication
} from "@uredan/application";
import { invokeTaskCapability } from "@uredan/mcp";
import type * as McpServerModule from "@uredan/mcp/server";
import type * as RateLimitModule from "./rate-limit";
import type * as TaskSystemModule from "./task-system-server";
import type * as PersistenceModule from "./advanced-task-persistence";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mcpServerMocks = vi.hoisted(() => ({
  applicationExecute: vi.fn(),
  advancedExecuteOnce: vi.fn<DbModule.AdvancedMutationReceiptRepository["executeOnce"]>(),
  advancedRepositories: vi.fn(),
  auditFinish: vi.fn(),
  auditStart: vi.fn(),
  calendarApplication: { listEvents: vi.fn() },
  calendarRolloutState: vi.fn(),
  createHandler: vi.fn(),
  enforceRateLimit: vi.fn(),
  gmailRolloutState: vi.fn(),
  grantRegisterOrTouch: vi.fn(),
  getAccess: vi.fn(),
  profileGet: vi.fn(),
  rollover: vi.fn(),
  resolveConfig: vi.fn(),
  verifyMockToken: vi.fn(),
  verifyWorkosToken: vi.fn()
}));

vi.mock("@uredan/db", async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>();
  return {
    ...original,
    createAdvancedMutationReceiptRepository: () => ({
      executeOnce: mcpServerMocks.advancedExecuteOnce
    }),
    createProfileRepository: () => ({ get: mcpServerMocks.profileGet }),
    createMcpAuditEventRepository: () => ({
      finish: mcpServerMocks.auditFinish,
      start: mcpServerMocks.auditStart
    }),
    createMcpOAuthGrantRepository: () => ({
      registerOrTouch: mcpServerMocks.grantRegisterOrTouch
    })
  };
});

vi.mock("@uredan/mcp/config", () => ({
  resolveMcpConfig: mcpServerMocks.resolveConfig
}));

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
    verifyMockMcpToken: mcpServerMocks.verifyMockToken,
    verifyWorkosMcpToken: mcpServerMocks.verifyWorkosToken
  };
});

vi.mock("./application-server", () => ({
  createApplicationServerRuntime: () => ({
    ports: { accounts: { getAccess: mcpServerMocks.getAccess, rollover: mcpServerMocks.rollover } },
    application: {
      execute: mcpServerMocks.applicationExecute
    }
  })
}));

vi.mock("./task-system-server", async (importOriginal) => {
  const original = await importOriginal<typeof TaskSystemModule>();
  return {
    ...original,
    createTaskSystemContextForOwner: (input: { ownerId: string; today: string; now: Date }) => ({
      ...input
    })
  };
});

vi.mock("./advanced-task-persistence", async (importOriginal) => ({
  ...(await importOriginal<typeof PersistenceModule>()),
  createAdvancedRepositories: mcpServerMocks.advancedRepositories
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
  handleMcpPost,
  mcpResumeContract,
  readMcpResumeState
} from "./mcp-server";
import { rateLimitPolicies } from "./rate-limit";
import { POST } from "../app/mcp/route";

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

// Next.js App Routes proxy the request and read its properties with the native receiver.
function proxyRouteRequest(request: Request): Request {
  return new Proxy(request, {
    get: (target, key) => Reflect.get(target, key, target)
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

  it("forwards a proxied initialize request with its bytes, headers and abort signal", async () => {
    const controller = new AbortController();
    const body = JSON.stringify({ jsonrpc: "2.0", id: "č", method: "initialize" });
    const request = new Request(config.resourceUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: "Bearer test-token",
        "mcp-protocol-version": "2025-03-26"
      },
      body,
      signal: controller.signal
    });
    const handler = vi
      .fn<(request: Request) => Promise<Response>>()
      .mockResolvedValue(Response.json({ ok: true }));
    mcpServerMocks.createHandler.mockReturnValueOnce(handler);

    const response = await handleMcpPost(proxyRouteRequest(request));

    expect(response.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
    const [forwarded] = handler.mock.calls[0]!;
    expect(forwarded.url).toBe(request.url);
    expect(forwarded.method).toBe("POST");
    expect([...forwarded.headers]).toEqual([...request.headers]);
    expect(await forwarded.text()).toBe(body);
    expect(forwarded.signal.aborted).toBe(false);
    controller.abort();
    expect(forwarded.signal.aborted).toBe(true);
  });

  it("returns the bearer challenge for a proxied anonymous initialize through the route", async () => {
    const { createUredanMcpPostHandler } =
      await vi.importActual<typeof McpServerModule>("@uredan/mcp/server");
    mcpServerMocks.createHandler.mockImplementationOnce(createUredanMcpPostHandler);

    const response = await POST(proxyRouteRequest(mcpRequest()));

    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("www-authenticate")).toContain(
      `resource_metadata="${config.appOrigin}/.well-known/oauth-protected-resource/mcp"`
    );
    await expect(response.json()).resolves.toMatchObject({ error: "invalid_token" });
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

    const response = await boundedMcpRequest(proxyRouteRequest(request));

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

  describe("MCP task persistence runtime", () => {
    const taskId = "11111111-1111-4111-8111-111111111111";
    const sessionId = "22222222-2222-4222-8222-222222222222";
    const catalogId = "33333333-3333-4333-8333-333333333333";
    const statusId = "44444444-4444-4444-8444-444444444444";
    const completeStatusId = "55555555-5555-4555-8555-555555555555";
    const transaction = {};
    const statuses = [
      {
        id: statusId,
        name: "Doing",
        normalizedName: "doing",
        colorToken: "amber" as const,
        category: "in_progress" as const,
        isDefault: true,
        position: 0
      },
      {
        id: completeStatusId,
        name: "Done",
        normalizedName: "done",
        colorToken: "green" as const,
        category: "complete" as const,
        isDefault: true,
        position: 1
      }
    ];
    const selection = {
      taskId,
      taskVersion: 7,
      catalog: {
        id: catalogId,
        listId: null,
        enabled: true,
        assignByDefault: false,
        inherited: false,
        version: 1,
        privateVersion: 1,
        statuses
      },
      status: statuses[0]!
    };
    const session = {
      id: sessionId,
      ownerId,
      taskId,
      provider: "codex",
      clientName: "Codex",
      role: "worker" as const,
      status: "working" as const,
      referenceId: null,
      referenceUrl: null,
      version: 1,
      startedAt: new Date("2026-10-04T03:00:00.000Z"),
      updatedAt: new Date("2026-10-04T03:00:00.000Z"),
      finishedAt: null
    } satisfies DbModule.TaskWorkSessionView;
    const base = {
      statuses: { getForTasks: vi.fn(), listCatalog: vi.fn() },
      workSessions: { listForTask: vi.fn(), getById: vi.fn() }
    };
    const transactional = {
      statuses: { getForTasks: vi.fn(), assign: vi.fn() },
      tasks: { getById: vi.fn() },
      workSessions: { start: vi.fn(), update: vi.fn() }
    };
    const start = {
      taskId,
      sessionId,
      provider: "codex",
      clientName: "Codex",
      role: "worker",
      idempotencyKey: "session-start-command-0001"
    };
    const principal = (clientId = "client-1", scopes = ["tasks:read", "tasks:write"] as const) =>
      createTrustedApplicationPrincipal({ subject: ownerId, transport: "mcp", clientId, scopes });

    async function applicationFor(candidate = principal()) {
      await handleMcpPost(mcpRequest());
      const dependencies = mcpServerMocks.createHandler.mock.lastCall![0] as {
        taskApplicationFor(principal: ApplicationPrincipal): Promise<TaskApplication>;
      };
      return dependencies.taskApplicationFor(candidate);
    }

    beforeEach(() => {
      mcpServerMocks.getAccess.mockResolvedValue({ timezone: "Pacific/Auckland", canWrite: true });
      mcpServerMocks.profileGet.mockResolvedValue({ timezone: "Pacific/Auckland" });
      mcpServerMocks.rollover.mockResolvedValue(undefined);
      mcpServerMocks.advancedRepositories.mockImplementation((database) =>
        database === transaction ? transactional : base
      );
      base.statuses.getForTasks.mockResolvedValue([selection]);
      base.statuses.listCatalog.mockResolvedValue(selection.catalog);
      base.workSessions.listForTask.mockResolvedValue([session]);
      base.workSessions.getById.mockResolvedValue({ session, taskVersion: 8 });
      transactional.statuses.getForTasks.mockResolvedValue([selection]);
      transactional.statuses.assign.mockResolvedValue({ ...selection, taskVersion: 8 });
      transactional.tasks.getById.mockResolvedValue({ completedAt: null });
      transactional.workSessions.start.mockResolvedValue({ session, taskVersion: 8 });
      transactional.workSessions.update.mockResolvedValue({
        session: {
          ...session,
          status: "completed",
          version: 2,
          finishedAt: new Date("2026-10-04T04:00:00.000Z")
        },
        taskVersion: 9
      });
      const receipts = new Map<
        string,
        {
          fingerprint: string;
          operation: string;
          result: DbModule.AdvancedMutationResult;
        }
      >();
      mcpServerMocks.advancedExecuteOnce.mockImplementation(async (owner, input, mutation) => {
        const key = `${owner}:${input.idempotencyKey}`;
        const existing = receipts.get(key);
        if (existing) {
          if (
            existing.fingerprint !== input.fingerprint ||
            existing.operation !== input.operation
          ) {
            const { AdvancedMutationReplayConflictError } = await import("@uredan/db");
            throw new AdvancedMutationReplayConflictError();
          }
          return { replayed: true, result: existing.result };
        }
        const result = await mutation(transaction as never);
        receipts.set(key, { ...input, result });
        return { replayed: false, result };
      });
    });

    it("resolves Status and session reads through the production MCP composition", async () => {
      const application = await applicationFor();
      await expect(
        invokeTaskCapability("statuses.get_for_tasks_v3", application, principal(), {
          taskIds: [taskId]
        })
      ).resolves.toMatchObject({ structuredContent: { selections: [selection] } });
      await expect(
        invokeTaskCapability("work_sessions.list", application, principal(), {
          taskId
        })
      ).resolves.toMatchObject({ structuredContent: { taskId, sessions: [{ id: sessionId }] } });
      expect(base.statuses.getForTasks).toHaveBeenCalledWith(ownerId, [taskId]);
      expect(base.workSessions.listForTask).toHaveBeenCalledWith(ownerId, taskId);
      expect(mcpServerMocks.advancedExecuteOnce).not.toHaveBeenCalled();
    });

    it("assigns a global Status transactionally and replays v3 without a second write", async () => {
      const application = await applicationFor();
      const input = {
        taskId,
        statusId,
        expectedTaskVersion: 7,
        idempotencyKey: "status-assignment-command-0001"
      };
      await expect(application.assignTaskStatusV3(principal(), input)).resolves.toMatchObject({
        selection: { taskVersion: 8, status: { name: "Doing" } }
      });
      base.statuses.getForTasks.mockResolvedValue([{ ...selection, taskVersion: 8 }]);
      await expect(application.assignTaskStatusV3(principal(), input)).resolves.toEqual({
        selection: { ...selection, taskVersion: 8 }
      });
      expect(transactional.statuses.assign).toHaveBeenCalledExactlyOnceWith(
        ownerId,
        taskId,
        statusId,
        7
      );
      expect(mcpServerMocks.advancedExecuteOnce).toHaveBeenCalledWith(
        ownerId,
        expect.objectContaining({ operation: "statuses.assign_v3" }),
        expect.any(Function)
      );
      expect(mcpServerMocks.advancedRepositories).toHaveBeenCalledWith(transaction);
      expect(base.statuses.getForTasks).toHaveBeenCalledWith(ownerId, [taskId]);
    });

    it("starts and finishes a client-owned session with safe idempotent retries", async () => {
      const application = await applicationFor();
      await expect(application.startWorkSession(principal(), start)).resolves.toMatchObject({
        session: { id: sessionId },
        taskVersion: 8
      });
      await application.startWorkSession(principal(), start);
      expect(transactional.workSessions.start).toHaveBeenCalledExactlyOnceWith(
        ownerId,
        expect.objectContaining({ sessionId, source: "mcp", clientId: "client-1" })
      );
      expect(base.workSessions.getById).toHaveBeenCalledWith(ownerId, sessionId, {
        source: "mcp",
        clientId: "client-1"
      });
      const update = {
        taskId,
        sessionId,
        status: "completed",
        expectedVersion: 1,
        idempotencyKey: "session-finish-command-0001"
      };
      await application.updateWorkSession(principal(), update);
      base.workSessions.getById.mockResolvedValue(
        await transactional.workSessions.update.mock.results[0]!.value
      );
      await expect(application.updateWorkSession(principal(), update)).resolves.toMatchObject({
        session: { status: "completed", version: 2 },
        taskVersion: 9
      });
      expect(transactional.workSessions.update).toHaveBeenCalledExactlyOnceWith(
        ownerId,
        expect.objectContaining({ expectedVersion: 1, source: "mcp", clientId: "client-1" })
      );
      expect(transactional.statuses.assign).not.toHaveBeenCalled();
    });

    it("rejects another client's replay even when the session ID and payload match", async () => {
      const application = await applicationFor();
      await application.startWorkSession(principal(), start);
      const otherClient = principal("client-2");
      const otherApplication = await applicationFor(otherClient);
      // The replay conflict reaches MCP as CONFLICT, carrying the repository's error as its cause.
      await expect(otherApplication.startWorkSession(otherClient, start)).rejects.toMatchObject({
        code: "CONFLICT",
        cause: expect.objectContaining({
          message: expect.stringContaining("idempotency key was already used")
        })
      });
      expect(base.workSessions.getById).not.toHaveBeenCalled();
      expect(transactional.workSessions.start).toHaveBeenCalledTimes(1);
    });

    it("enforces scopes, entitlement, and owner isolation before advanced writes", async () => {
      const application = await applicationFor();
      const reader = createTrustedApplicationPrincipal({
        subject: ownerId,
        transport: "mcp",
        clientId: "client-1",
        scopes: ["tasks:read"]
      });
      await expect(application.startWorkSession(reader, start)).rejects.toMatchObject({
        code: "PERMISSION_DENIED"
      });
      const foreign = createTrustedApplicationPrincipal({
        subject: "66666666-6666-4666-8666-666666666666",
        transport: "mcp",
        clientId: "client-1",
        scopes: ["tasks:read", "tasks:write"]
      });
      await expect(application.startWorkSession(foreign, start)).rejects.toMatchObject({
        code: "NOT_FOUND"
      });
      mcpServerMocks.getAccess.mockResolvedValue({ timezone: "Pacific/Auckland", canWrite: false });
      const readOnly = await applicationFor();
      await expect(readOnly.startWorkSession(principal(), start)).rejects.toMatchObject({
        code: "READ_ONLY"
      });
      await expect(readOnly.listWorkSessions(principal(), { taskId })).resolves.toMatchObject({
        taskId
      });
      expect(mcpServerMocks.advancedExecuteOnce).not.toHaveBeenCalled();
    });

    it("uses the request instant for rollover in the saved timezone", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-10-04T03:00:00.000Z"));
      try {
        const application = await applicationFor();
        await application.getTaskStatusesV3(principal(), { taskIds: [taskId] });
        expect(mcpServerMocks.rollover).toHaveBeenCalledWith(
          ownerId,
          "2026-10-04",
          new Date("2026-10-04T03:00:00.000Z")
        );
      } finally {
        vi.useRealTimers();
      }
    });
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
