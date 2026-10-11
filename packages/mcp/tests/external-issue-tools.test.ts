import {
  ApplicationError,
  type ExternalIssueApplication,
  type ExternalIssueApplicationV2,
  type UredanApplicationService
} from "@uredan/application";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it, vi } from "vitest";
import { registerUredanMcpTools } from "../src/tools";

const owner = "11111111-1111-4111-8111-111111111111",
  taskId = "22222222-2222-4222-8222-222222222222",
  operationId = "33333333-3333-4333-8333-333333333333";
const input = {
  provider: "linear",
  taskId,
  operationId,
  taskVersion: 0,
  connectionId: owner,
  teamId: owner,
  projectId: null,
  fields: { title: "Reviewed issue", description: "" },
  reviewHandle: "opaque-handle".repeat(8),
  confirmation: {
    contentDigest: "a".repeat(64),
    reviewDigest: "b".repeat(64),
    effect: "creates_visible_issue_may_notify"
  }
};
const operationInput = { provider: "linear", taskId, operationId };
const scopes = [
  "external-issues:write",
  "tasks:read",
  "tasks:write",
  "external-issue-reviews:read"
];
function fixture(version: 1 | 2 = 1) {
  const result = {
    provider: "linear",
    taskId,
    operationId,
    status: "checking_creation",
    issue: null,
    linkedSourceId: null,
    recordedAt: new Date().toISOString()
  };
  const execute = vi.fn(async () => result);
  const application = { execute } as unknown as ExternalIssueApplication;
  const factory = vi.fn(async () => application),
    mutation = vi.fn(async () => {}),
    audit = { start: vi.fn(async () => {}), finish: vi.fn(async () => {}) },
    rateLimiter = { consume: vi.fn(async () => {}) };
  const configs = new Map<string, Record<string, unknown>>(),
    callbacks = new Map<
      string,
      (
        value: unknown,
        extra: { authInfo?: AuthInfo }
      ) => Promise<{ isError?: boolean; structuredContent?: unknown; content: unknown }>
    >();
  const server = {
    server: { setRequestHandler: vi.fn() },
    registerTool: vi.fn((name, config, callback) => {
      configs.set(name, config);
      callbacks.set(name, callback);
    })
  } as unknown as McpServer;
  const dependencies = {
    application: {} as UredanApplicationService,
    ...(version === 1
      ? { externalIssueApplicationFor: factory }
      : {
          externalIssueApplicationV2For:
            factory as unknown as () => Promise<ExternalIssueApplicationV2>,
          externalIssueApplicationFor: factory
        }),
    externalIssueMutationLimiter: mutation,
    audit,
    rateLimiter
  };
  registerUredanMcpTools(server, dependencies);
  const authInfo: AuthInfo = {
    token: "opaque",
    clientId: "synthetic-client",
    scopes,
    extra: { ownerId: owner, grantId: "synthetic-grant" }
  };
  return {
    configs,
    callbacks,
    execute,
    factory,
    mutation,
    audit,
    rateLimiter,
    authInfo,
    result,
    server,
    dependencies
  };
}
describe("MCP external issue publication contracts", () => {
  it("registers distinct least-scope versioned tools, honest write/read annotations and standard OAuth metadata", () => {
    const f = fixture();
    expect([...f.callbacks.keys()].filter((x) => x.startsWith("external_issue_"))).toEqual([
      "external_issue_pending_read_v1",
      "external_issue_publish_v1",
      "external_issue_operation_read_v1",
      "external_issue_recover_v1"
    ]);
    expect(f.configs.get("external_issue_publish_v1")).toMatchObject({
      annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: true },
      _meta: {
        "uredan/requiredScopes": scopes,
        securitySchemes: [{ type: "oauth2", scopes: ["openid"] }]
      }
    });
    expect(f.configs.get("external_issue_operation_read_v1")).toMatchObject({
      annotations: { readOnlyHint: true },
      _meta: { "uredan/requiredScopes": ["tasks:read"] }
    });
    expect(f.configs.get("external_issue_recover_v1")).toMatchObject({
      _meta: { "uredan/requiredScopes": ["external-issues:write", "tasks:read", "tasks:write"] }
    });
  });
  it("validates explicit input then calls the shared application with a trusted owner principal and write audit/limits", async () => {
    const f = fixture();
    const result = await f.callbacks.get("external_issue_publish_v1")!(input, {
      authInfo: f.authInfo
    });
    expect(result).toMatchObject({ structuredContent: f.result });
    expect(result.isError).not.toBe(true);
    expect(f.execute).toHaveBeenCalledWith(
      "external_issues.publish_v1",
      expect.objectContaining({ ownerId: owner, transport: "mcp" }),
      input
    );
    expect(f.mutation).toHaveBeenCalledOnce();
    expect(f.audit.start).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "write",
        ownerId: owner,
        tool: "external_issue_publish_v1"
      })
    );
    expect(f.rateLimiter.consume).toHaveBeenCalledWith({
      category: "write",
      clientId: "synthetic-client",
      ownerId: owner
    });
  });
  it.each(scopes)("does not construct a runtime when %s is absent", async (missing) => {
    const f = fixture();
    const result = await f.callbacks.get("external_issue_publish_v1")!(input, {
      authInfo: { ...f.authInfo, scopes: scopes.filter((s) => s !== missing) }
    });
    expect(result.isError).toBe(true);
    expect(f.factory).not.toHaveBeenCalled();
    expect(f.mutation).not.toHaveBeenCalled();
  });
  it("reads retained state with only read permission and no mutation limiter", async () => {
    const f = fixture();
    const result = await f.callbacks.get("external_issue_operation_read_v1")!(operationInput, {
      authInfo: { ...f.authInfo, scopes: ["tasks:read"] }
    });
    expect(result.structuredContent).toEqual(f.result);
    expect(f.execute).toHaveBeenCalledWith(
      "external_issues.operation_read_v1",
      expect.anything(),
      operationInput
    );
    expect(f.mutation).not.toHaveBeenCalled();
    expect(f.audit.start).toHaveBeenCalledWith(expect.objectContaining({ category: "read" }));
  });
  it.each(["pending", "empty"])(
    "discovers %s task receipts with only read permission and no mutation authority",
    async (kind) => {
      const f = fixture();
      const expected = {
        provider: "linear",
        taskId,
        operation: kind === "pending" ? f.result : null
      };
      f.execute.mockResolvedValue(expected as never);
      const result = await f.callbacks.get("external_issue_pending_read_v1")!(
        { provider: "linear", taskId },
        {
          authInfo: { ...f.authInfo, scopes: ["tasks:read"] }
        }
      );
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual(expected);
      expect(f.execute).toHaveBeenCalledWith(
        "external_issues.pending_read_v1",
        expect.objectContaining({ ownerId: owner }),
        { provider: "linear", taskId }
      );
      expect(f.mutation).not.toHaveBeenCalled();
      expect(f.configs.get("external_issue_pending_read_v1")).toMatchObject({
        annotations: { readOnlyHint: true },
        _meta: { "uredan/requiredScopes": ["tasks:read"] }
      });
    }
  );
  it("rejects injected pending-read authority and mismatched task output", async () => {
    const f = fixture();
    const callback = f.callbacks.get("external_issue_pending_read_v1")!;
    expect(
      (await callback({ provider: "linear", taskId, ownerId: owner }, { authInfo: f.authInfo }))
        .isError
    ).toBe(true);
    expect(f.factory).not.toHaveBeenCalled();
    f.execute.mockResolvedValue({
      provider: "linear",
      taskId: owner,
      operation: f.result
    } as never);
    expect((await callback({ provider: "linear", taskId }, { authInfo: f.authInfo })).isError).toBe(
      true
    );
  });
  it("recovers without prep scope but needs the distinct publish permission and canonical limiter", async () => {
    const f = fixture();
    const result = await f.callbacks.get("external_issue_recover_v1")!(operationInput, {
      authInfo: { ...f.authInfo, scopes: ["tasks:read", "tasks:write", "external-issues:write"] }
    });
    expect(result.isError).not.toBe(true);
    expect(f.execute).toHaveBeenCalledWith(
      "external_issues.recover_v1",
      expect.anything(),
      operationInput
    );
    expect(f.mutation).toHaveBeenCalledOnce();
  });
  it("fails closed without the canonical mutation limiter", async () => {
    const f = fixture();
    f.callbacks.clear();
    registerUredanMcpTools(f.server, {
      ...f.dependencies,
      externalIssueMutationLimiter: undefined
    });
    expect(
      (await f.callbacks.get("external_issue_publish_v1")!(input, { authInfo: f.authInfo })).isError
    ).toBe(true);
    expect(f.factory).not.toHaveBeenCalled();
  });
  it.each([
    { ...input, ownerId: owner },
    { ...input, conformanceDigest: "c".repeat(64) },
    { ...input, confirmation: { ...input.confirmation, effect: "create_draft" } }
  ])("rejects injected authority and invalid confirmation", async (value) => {
    const f = fixture();
    expect(
      (await f.callbacks.get("external_issue_publish_v1")!(value, { authInfo: f.authInfo })).isError
    ).toBe(true);
    expect(f.factory).not.toHaveBeenCalled();
  });
  it("fails invalid application output without exposing provider data or server keys", async () => {
    const f = fixture();
    f.execute.mockResolvedValue({
      ...f.result,
      dispatchToken: owner,
      raw: "private provider body"
    } as never);
    const result = await f.callbacks.get("external_issue_publish_v1")!(input, {
      authInfo: f.authInfo
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/private provider body|dispatchToken/);
  });
  it("keeps read-only errors content-free and successful results independent of audit completion", async () => {
    const f = fixture();
    f.execute.mockRejectedValueOnce(new ApplicationError("READ_ONLY", "private notes"));
    const denied = await f.callbacks.get("external_issue_publish_v1")!(input, {
      authInfo: f.authInfo
    });
    expect(denied.isError).toBe(true);
    expect(JSON.stringify(denied)).not.toContain("private notes");
    expect(f.audit.finish).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "denied", reason: "READ_ONLY" })
    );
    f.audit.finish.mockRejectedValue(new Error("Audit unavailable"));
    expect(
      (await f.callbacks.get("external_issue_publish_v1")!(input, { authInfo: f.authInfo }))
        .structuredContent
    ).toEqual(f.result);
  });
});

describe("MCP publication v2 separation", () => {
  it("registers and invokes v2 without falling back to v1", async () => {
    const f = fixture(2);
    const result = await f.callbacks.get("external_issue_publish_v2")!(input, {
      authInfo: f.authInfo
    });
    expect(result.isError).not.toBe(true);
    expect(f.execute).toHaveBeenCalledWith(
      "external_issues.publish_v2",
      expect.objectContaining({ transport: "mcp", ownerId: owner }),
      input
    );
    expect(f.configs.get("external_issue_publish_v2")).toMatchObject({
      annotations: { readOnlyHint: false, idempotentHint: true },
      _meta: { "uredan/requiredScopes": scopes }
    });
    expect(f.audit.start).toHaveBeenCalledWith(
      expect.objectContaining({ tool: "external_issue_publish_v2", category: "write" })
    );
    expect(f.mutation).toHaveBeenCalledOnce();
  });
  it.each(scopes)("rejects absent %s before constructing v2", async (missing) => {
    const f = fixture(2);
    const result = await f.callbacks.get("external_issue_publish_v2")!(input, {
      authInfo: { ...f.authInfo, scopes: scopes.filter((s) => s !== missing) }
    });
    expect(result.isError).toBe(true);
    expect(f.factory).not.toHaveBeenCalled();
  });
  it("does not register v2 with only a v1 factory", () => {
    expect(fixture().callbacks.has("external_issue_publish_v2")).toBe(false);
  });
});
