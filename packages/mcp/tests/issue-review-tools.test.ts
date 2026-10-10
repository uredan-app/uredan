import {
  ApplicationError,
  createIssueReviewApplication,
  createIssueReviewApplicationV2,
  resolveLinearIssueDestinationContextV2,
  type IssueReviewApplicationPorts,
  resolveLinearIssueDestinationContextV1,
  type UredanApplicationService
} from "@uredan/application";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it, vi } from "vitest";

import { registerUredanMcpTools } from "../src/tools";

const owner = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const account = "33333333-3333-4333-8333-333333333333";
const teamId = "44444444-4444-4444-8444-444444444444";
const now = new Date("2026-10-09T18:00:00.000Z");
const input = {
  provider: "linear",
  taskId,
  taskVersion: 0,
  connectionId: account,
  teamId,
  projectId: null,
  fields: { title: "Reviewed title", description: "Explicit content" }
};
function setup(version: 1 | 2 = 1) {
  const destination = resolveLinearIssueDestinationContextV1({
    workspace: { id: owner, name: "Workspace" },
    viewerId: owner,
    team: { id: teamId, key: "ENG", name: "Engineering" },
    teamUpdatedAt: now.toISOString(),
    selectedTeam: { teamId, projectIds: null, includeUnprojected: true },
    triageEnabled: false,
    triageState: null,
    states: [
      {
        id: taskId,
        name: "Backlog",
        type: "backlog",
        position: 1,
        updatedAt: now.toISOString(),
        teamId
      }
    ],
    lastConfirmedAt: now.toISOString()
  });
  const read = vi.fn(async () => ({ destination, project: null }));
  const ports: IssueReviewApplicationPorts = {
    appOrigin: "https://app.uredan.test",
    clock: () => now,
    assertAvailable: async () => {},
    entitlements: { canWrite: async () => true },
    tasks: {
      getTask: async (id, task) =>
        id === owner && task === taskId
          ? { id: task, version: 0, state: "active", hasLinearSource: false }
          : null
    },
    connections: {
      getConnection: async (id, connection) =>
        id === owner && connection === account
          ? {
              id: account,
              providerSubjectId: owner,
              workspaceId: owner,
              viewerId: owner,
              grantRevision: 1,
              scopeVersion: 1,
              policyDigest: "a".repeat(64),
              accountLabel: "Account",
              grantedScopes: ["read"],
              selectedScope: { teams: [destination.selectedTeam] }
            }
          : null
    },
    destinations: { read },
    handles: {
      seal: async () => "opaque-review".repeat(8),
      open: async () => {
        throw new Error();
      }
    }
  };
  const applicationV1 = createIssueReviewApplication(ports);
  const readV2 = vi.fn(async () => ({
    destination: resolveLinearIssueDestinationContextV2({
      workspace: destination.workspace,
      viewerId: destination.viewerId,
      team: destination.team,
      teamUpdatedAt: destination.teamUpdatedAt,
      selectedTeam: destination.selectedTeam,
      lastConfirmedAt: destination.lastConfirmedAt,
      triageEnabled: false,
      triageState: null,
      defaultState: {
        id: taskId,
        name: "Todo",
        type: "unstarted",
        position: 1,
        updatedAt: now.toISOString(),
        teamId
      },
      states: [
        {
          id: taskId,
          name: "Todo",
          type: "unstarted",
          position: 1,
          updatedAt: now.toISOString(),
          teamId
        }
      ]
    }),
    project: null
  }));
  const applicationV2 = createIssueReviewApplicationV2({
    ...ports,
    destinations: { read: readV2 },
    handles: {
      seal: async () => "opaque-v2-review".repeat(8),
      open: async () => {
        throw new Error();
      }
    }
  });
  const application = version === 1 ? applicationV1 : applicationV2;
  const factoryV1 = vi.fn(async (_principal: unknown) => applicationV1);
  const factoryV2 = vi.fn(async (_principal: unknown) => applicationV2);
  const factory = version === 1 ? factoryV1 : factoryV2;
  const audit = { start: vi.fn(async () => {}), finish: vi.fn(async () => {}) };
  const limiter = { consume: vi.fn(async () => {}) };
  const configs = new Map<string, Record<string, unknown>>();
  const callbacks = new Map<
    string,
    (
      input: unknown,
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
  registerUredanMcpTools(server, {
    application: { execute: vi.fn() } as unknown as UredanApplicationService,
    audit,
    rateLimiter: limiter,
    issueReviewApplicationFor: factoryV1,
    issueReviewApplicationV2For: factoryV2
  });
  const authInfo: AuthInfo = {
    token: "opaque",
    clientId: "synthetic-client",
    scopes: ["tasks:read", "external-issue-reviews:read"],
    extra: { ownerId: owner, grantId: "grant" }
  };
  return {
    callback: callbacks.get(`external_issue_review_prepare_v${version}`)!,
    configs,
    callbacks,
    application,
    factory,
    audit,
    limiter,
    authInfo,
    read: version === 1 ? read : readV2
  };
}
describe.each([1, 2] as const)("MCP issue-review adapter v%s", (version) => {
  it("uses the same application review and validates its complete output", async () => {
    const x = setup(version);
    const result = await x.callback(input, { authInfo: x.authInfo });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      taskId,
      taskVersion: 0,
      fields: input.fields,
      publicationAuthorized: false,
      creationPermission: "required"
    });
    const principal = x.factory.mock.calls[0]?.[0] as unknown as {
      transport: string;
      ownerId: string;
    };
    expect(principal).toMatchObject({ transport: "mcp", ownerId: owner });
    expect(x.configs.get(`external_issue_review_prepare_v${version}`)).toMatchObject({
      annotations: { readOnlyHint: true, destructiveHint: false },
      _meta: { "uredan/requiredScopes": ["external-issue-reviews:read", "tasks:read"] }
    });
    expect(x.audit.finish).toHaveBeenCalledWith(expect.objectContaining({ outcome: "succeeded" }));
    expect(JSON.stringify(x.audit.start.mock.calls)).not.toContain(input.fields.title);
    expect(JSON.stringify(x.audit.finish.mock.calls)).not.toContain(input.fields.description);
    expect(x.callbacks.has("external_issue_publication_create_v1")).toBe(false);
  });
  it.each(["missing_auth", "task_only", "review_only", "gmail_permission", "task_write"])(
    "rejects %s before application construction",
    async (kind) => {
      const x = setup(version);
      const scopes =
        kind === "review_only"
          ? ["external-issue-reviews:read"]
          : kind === "gmail_permission"
            ? ["tasks:read", "external-drafts:write"]
            : kind === "task_write"
              ? ["tasks:read", "tasks:write"]
              : ["tasks:read"];
      const result = await x.callback(
        input,
        kind === "missing_auth" ? {} : { authInfo: { ...x.authInfo, scopes } }
      );
      expect(result.isError).toBe(true);
      expect(x.factory).not.toHaveBeenCalled();
      expect(x.read).not.toHaveBeenCalled();
    }
  );
  it("rejects foreign owner task using the application owner predicate", async () => {
    const x = setup(version);
    const result = await x.callback(input, {
      authInfo: { ...x.authInfo, extra: { ownerId: account, grantId: "other-grant" } }
    });
    expect(result.isError).toBe(true);
    expect(x.read).not.toHaveBeenCalled();
  });
  it("rejects unsupported exported fields and sanitizes raw errors", async () => {
    const x = setup(version);
    expect(
      (
        await x.callback(
          { ...input, fields: { ...input.fields, labelIds: [taskId] } },
          { authInfo: x.authInfo }
        )
      ).isError
    ).toBe(true);
    expect(x.factory).not.toHaveBeenCalled();
    x.factory.mockRejectedValue(new ApplicationError("UNAVAILABLE", "private raw provider token"));
    const result = await x.callback(input, { authInfo: x.authInfo });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain("private raw");
  });
  it("rejects invalid output rather than claiming a prepared review", async () => {
    const x = setup(version);
    vi.spyOn(x.application, "prepare").mockResolvedValue({ publicationAuthorized: true } as never);
    expect((await x.callback(input, { authInfo: x.authInfo })).isError).toBe(true);
  });
});
