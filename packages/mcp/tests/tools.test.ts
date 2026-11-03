import {
  ApplicationError,
  ApplicationPrincipal,
  calendarCapabilityRegistry,
  mcpCapabilityRegistrations,
  taskCapabilityIds,
  taskCapabilityRegistry,
  workSourceCapabilityRegistry,
  type AccountExportApplication,
  type UredanApplicationService,
  type CalendarApplication,
  type ExternalDraftApplication,
  type TaskApplication,
  type WorkSourceApplication
} from "@uredan/application";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  registerUredanMcpTools,
  type McpToolAuditSink,
  type McpToolRateLimiter
} from "../src/tools";

const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const authInfo: AuthInfo = {
  token: "opaque-access-token",
  clientId: "client_123",
  scopes: ["preferences:read"],
  extra: {
    ownerId,
    grantId: "grant_123"
  }
};

type CapturedTool = (
  input: unknown,
  extra: { readonly authInfo?: AuthInfo }
) => Promise<{
  readonly content: readonly { readonly type: "text"; readonly text: string }[];
  readonly _meta?: Record<string, unknown>;
  readonly isError?: boolean;
  readonly structuredContent?: unknown;
}>;

function captureTools(): {
  readonly callbacks: Map<string, CapturedTool>;
  readonly configs: Map<string, Record<string, unknown>>;
  readonly server: McpServer;
} {
  const callbacks = new Map<string, CapturedTool>();
  const configs = new Map<string, Record<string, unknown>>();
  const server = {
    server: { setRequestHandler: vi.fn() },
    registerTool: vi.fn((name: string, config: Record<string, unknown>, callback: CapturedTool) => {
      callbacks.set(name, callback);
      configs.set(name, config);
    })
  } as unknown as McpServer;
  return { callbacks, configs, server };
}

function applicationReturningPreferences(): UredanApplicationService {
  return {
    execute: vi.fn(async () => ({
      preferences: {
        timezone: "Europe/Zagreb",
        colorMode: "system",
        visualTheme: "neutral"
      }
    }))
  } as unknown as UredanApplicationService;
}

function auditSink(overrides: Partial<McpToolAuditSink> = {}): McpToolAuditSink {
  return {
    start: vi.fn(async () => undefined),
    finish: vi.fn(async () => undefined),
    ...overrides
  };
}

function rateLimiter(
  implementation: McpToolRateLimiter["consume"] = async () => undefined
): McpToolRateLimiter {
  return { consume: vi.fn(implementation) };
}

describe("MCP tool enforcement", () => {
  it("registers and invokes the calendar read capability with provider-neutral metadata", async () => {
    const events = {
      projectionEpoch: "7:33333333-3333-4333-8333-333333333333",
      events: [
        {
          id: "5a3990c9-0dd2-4522-9c0f-38f97a7b4f16",
          provider: "google" as const,
          title: "Planning review",
          visibility: "details" as const,
          interval: {
            kind: "timed" as const,
            startsAt: "2026-08-10T08:00:00.000Z",
            endsAt: "2026-08-10T08:30:00.000Z",
            sourceTimezone: "Europe/Zagreb"
          },
          source: {
            calendarLabel: "Work",
            accountLabel: "alex@example.test",
            availableViaAccounts: 1,
            externalUrl: "https://calendar.google.com/calendar/event?eid=opaque"
          },
          stale: false,
          lastConfirmedAt: "2026-08-09T10:00:00.000Z"
        }
      ]
    };
    const listEvents = vi.fn(async () => events);
    const calendarApplication = { listEvents } as unknown as CalendarApplication;
    const calendarApplicationFor = vi.fn(
      async (_principal: ApplicationPrincipal) => calendarApplication
    );
    const audit = auditSink();
    const limiter = rateLimiter();
    const { callbacks, configs, server } = captureTools();

    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit,
      calendarApplicationFor,
      rateLimiter: limiter
    });

    const capability = calendarCapabilityRegistry["calendar.events.list"];
    expect(configs.get("calendar_events_list")).toMatchObject({
      title: "List calendar events",
      description: capability.description,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      },
      _meta: {
        securitySchemes: [{ type: "oauth2", scopes: ["openid"] }],
        "uredan/capability": "calendar.events.list",
        "uredan/inputSchema": capability.inputSchema,
        "uredan/outputSchema": capability.outputSchema,
        "uredan/requiredPermission": "calendar:read",
        "uredan/requiredScope": "calendar:read"
      }
    });

    const result = await callbacks.get("calendar_events_list")!(
      { startDate: "2026-08-10", endDate: "2026-08-16" },
      { authInfo: { ...authInfo, scopes: ["calendar:read"] } }
    );

    const principal = calendarApplicationFor.mock.calls[0]![0];
    expect(principal).toMatchObject({
      subject: ownerId,
      transport: "mcp",
      clientId: "client_123",
      scopes: ["calendar:read"]
    });
    expect(limiter.consume).toHaveBeenCalledWith({
      category: "read",
      clientId: "client_123",
      ownerId
    });
    expect(listEvents).toHaveBeenCalledWith(principal, {
      startDate: "2026-08-10",
      endDate: "2026-08-16"
    });
    expect(result.structuredContent).toEqual(events);
    expect(audit.finish).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "succeeded", ownerId })
    );
  });

  it("denies calendar reads before application injection without calendar:read", async () => {
    const calendarApplicationFor = vi.fn(async () => ({}) as CalendarApplication);
    const audit = auditSink();
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit,
      calendarApplicationFor,
      rateLimiter: rateLimiter(),
      resourceMetadataUrl: "https://app.uredan.com/.well-known/oauth-protected-resource/mcp"
    });

    const result = await callbacks.get("calendar_events_list")!(
      { startDate: "2026-08-10", endDate: "2026-08-16" },
      { authInfo: { ...authInfo, scopes: ["tasks:read"] } }
    );

    expect(calendarApplicationFor).not.toHaveBeenCalled();
    expect(audit.finish).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "denied", ownerId, reason: "PERMISSION_DENIED" })
    );
    expect(JSON.parse(result.content[0]!.text).error).toEqual({
      code: "PERMISSION_DENIED",
      message: "This connection does not grant the required calendar permission."
    });
    expect(result._meta).toBeUndefined();
  });

  it("returns a bounded authentication challenge when a tool has no bearer principal", async () => {
    const application = applicationReturningPreferences();
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, {
      application,
      audit: auditSink(),
      rateLimiter: rateLimiter(),
      resourceMetadataUrl: "https://app.uredan.com/.well-known/oauth-protected-resource/mcp"
    });

    const result = await callbacks.get("preferences_get")!({}, {});

    expect(application.execute).not.toHaveBeenCalled();
    expect(JSON.parse(result.content[0]!.text).error).toEqual({
      code: "AUTHENTICATION_REQUIRED",
      message: "A valid OAuth bearer token is required."
    });
    expect(result._meta).toEqual({
      "mcp/www_authenticate": [
        'Bearer resource_metadata="https://app.uredan.com/.well-known/oauth-protected-resource/mcp", error="invalid_token", error_description="A valid OAuth bearer token is required.", scope="openid"'
      ]
    });
  });

  it("invokes calendar event task creation with its declared write scope", async () => {
    const input = {
      mutationId: "77777777-7777-4777-8777-777777777777",
      eventId: "5a3990c9-0dd2-4522-9c0f-38f97a7b4f16",
      plannedDate: "2026-08-10"
    };
    const output = {
      eventId: input.eventId,
      taskId: "44444444-4444-4444-8444-444444444444",
      plannerDisposition: "task_created" as const
    };
    const createTask = vi.fn(async () => output);
    const calendarApplicationFor = vi.fn(
      async (_principal: ApplicationPrincipal) => ({ createTask }) as unknown as CalendarApplication
    );
    const limiter = rateLimiter();
    const { callbacks, configs, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit: auditSink(),
      calendarApplicationFor,
      rateLimiter: limiter
    });

    expect(configs.get("calendar_event_create_task")).toMatchObject({
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      _meta: {
        securitySchemes: [{ type: "oauth2", scopes: ["openid"] }],
        "uredan/capability": "calendar.events.create_task",
        "uredan/requiredPermission": "tasks:write",
        "uredan/requiredScope": "tasks:write"
      }
    });
    const result = await callbacks.get("calendar_event_create_task")!(input, {
      authInfo: { ...authInfo, scopes: ["tasks:write"] }
    });
    const principal = calendarApplicationFor.mock.calls[0]![0];

    expect(limiter.consume).toHaveBeenCalledWith({
      category: "write",
      clientId: "client_123",
      ownerId
    });
    expect(createTask).toHaveBeenCalledWith(principal, input);
    expect(result.structuredContent).toEqual(output);
  });

  it("can register only retained v2 source tools while provider discovery remains disabled", () => {
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit: auditSink(),
      rateLimiter: rateLimiter(),
      workSourceApplicationFor: async () => ({}) as WorkSourceApplication,
      workSourceCapabilities: [
        "tasks.integration_sources.list_v2",
        "tasks.integration_sources.detach_v2"
      ]
    });
    expect(callbacks.has("task_integration_sources_list_v2")).toBe(true);
    expect(callbacks.has("task_integration_source_detach_v2")).toBe(true);
    for (const excluded of [
      "work_items_available",
      "work_items_available_v2",
      "work_items_available_v3",
      "work_item_create_task",
      "task_integration_sources_list_v1"
    ])
      expect(callbacks.has(excluded)).toBe(false);
  });

  it("dispatches versioned task source reads and detaches with independent task scopes", async () => {
    const taskId = "b2000000-0000-4000-8000-000000000001";
    const linkId = "b3000000-0000-4000-8000-000000000001";
    const readOutput = {
      taskId,
      sources: [
        {
          kind: "linear" as const,
          linkId,
          resourceKind: "project" as const,
          title: "Synthetic project",
          identifier: null,
          workspaceName: null,
          externalHref: null,
          accountLabels: [],
          connectionState: "disconnected" as const,
          sourceState: "unavailable" as const,
          relationshipMode: "created_from" as const,
          capturedAt: "2026-10-09T02:00:00Z",
          lastConfirmedAt: "2026-10-09T02:00:00Z",
          linkVersion: 1
        }
      ]
    };
    const detachOutput = { taskId, linkId, detached: true as const };
    const listTaskSourcesV2 = vi.fn(async () => readOutput);
    const detachTaskSourceV2 = vi.fn(async () => detachOutput);
    const factory = vi.fn(
      async (_principal: ApplicationPrincipal) =>
        ({ listTaskSourcesV2, detachTaskSourceV2 }) as unknown as WorkSourceApplication
    );
    const { callbacks, configs, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit: auditSink(),
      rateLimiter: rateLimiter(),
      workSourceApplicationFor: factory
    });
    for (const [tool, scope] of [
      ["task_integration_sources_list_v2", "tasks:read"],
      ["task_integration_source_detach_v2", "tasks:write"]
    ])
      expect(configs.get(tool!)).toMatchObject({ _meta: { "uredan/requiredScopes": [scope] } });
    const denied = await callbacks.get("task_integration_sources_list_v2")!(
      { taskId },
      { authInfo: { ...authInfo, scopes: ["work-sources:read"] } }
    );
    expect(denied.isError).toBe(true);
    expect(factory).not.toHaveBeenCalled();
    const read = await callbacks.get("task_integration_sources_list_v2")!(
      { taskId },
      { authInfo: { ...authInfo, scopes: ["tasks:read"] } }
    );
    expect(read.structuredContent).toEqual(readOutput);
    expect(listTaskSourcesV2).toHaveBeenCalledWith(factory.mock.calls[0]![0], { taskId });
    const input = {
      taskId,
      linkId,
      expectedLinkVersion: 1,
      idempotencyKey: "b5000000-0000-4000-8000-000000000001"
    };
    const detached = await callbacks.get("task_integration_source_detach_v2")!(input, {
      authInfo: { ...authInfo, scopes: ["tasks:write"] }
    });
    expect(detached.structuredContent).toEqual(detachOutput);
    expect(detachTaskSourceV2).toHaveBeenCalledWith(factory.mock.calls[1]![0], input);
    expect(callbacks.has("task_integration_sources_list_v1")).toBe(true);
    expect(callbacks.has("task_integration_source_detach_v1")).toBe(true);
  });

  it("dispatches Available work v3 with source-read scope and provider-specific validation", async () => {
    const input = {
      provider: "linear" as const,
      pageSize: 25,
      state: "active" as const,
      subIssues: "all" as const,
      includeArchived: false,
      unprojectedOnly: false
    };
    const output = {
      provider: "linear" as const,
      items: [],
      nextCursor: null,
      sourcesConfigured: true,
      facets: {
        workspaces: [],
        accounts: [],
        teams: [],
        projects: [],
        limited: { teams: false, projects: false }
      }
    };
    const listAvailableV3 = vi.fn(async () => output);
    const factory = vi.fn(
      async (_principal: ApplicationPrincipal) =>
        ({ listAvailableV3 }) as unknown as WorkSourceApplication
    );
    const { callbacks, configs, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit: auditSink(),
      rateLimiter: rateLimiter(),
      workSourceApplicationFor: factory
    });
    expect(configs.get("work_items_available_v3")).toMatchObject({
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: { "uredan/requiredScopes": ["work-sources:read"] }
    });
    const callback = callbacks.get("work_items_available_v3")!;
    const denied = await callback(input, { authInfo: { ...authInfo, scopes: ["tasks:read"] } });
    expect(denied.isError).toBe(true);
    expect(factory).not.toHaveBeenCalled();
    const result = await callback(input, {
      authInfo: { ...authInfo, scopes: ["work-sources:read"] }
    });
    expect(result.structuredContent).toEqual(output);
    expect(listAvailableV3).toHaveBeenCalledWith(factory.mock.calls[0]![0], input);
    const invalid = await callback(
      { ...input, sourceContainer: "private" },
      { authInfo: { ...authInfo, scopes: ["work-sources:read"] } }
    );
    expect(invalid.isError).toBe(true);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("dispatches Available work v4 for Azure DevOps with only source-read authority", async () => {
    const input = {
      provider: "azure_devops" as const,
      itemKind: "work_item" as const,
      state: "active" as const,
      pageSize: 25
    };
    const output = {
      provider: "azure_devops" as const,
      items: [
        {
          id: "a3000000-0000-4000-8000-000000000001",
          provider: "azure_devops" as const,
          itemKind: "work_item" as const,
          title: "Synthetic work item",
          number: 7,
          typeLabel: "Bug",
          state: { label: "Active", category: "in_progress" as const },
          draft: false,
          relationship: "assigned" as const,
          organization: { id: "a3000000-0000-4000-8000-000000000002", name: "Contoso" },
          project: { id: "a3000000-0000-4000-8000-000000000003", name: "Planner" },
          repository: null,
          accountLabels: ["Work"],
          externalUrl: "https://dev.azure.com/contoso/Planner/_workitems/edit/7",
          providerUpdatedAt: "2026-10-01T10:00:00.000Z",
          lastConfirmedAt: "2026-10-01T10:00:00.000Z",
          stale: false
        }
      ],
      nextCursor: null,
      sourcesConfigured: true,
      facets: {
        accounts: [],
        organizations: [],
        projects: [],
        repositories: [],
        workItemTypes: ["Bug"],
        itemKinds: ["work_item" as const]
      }
    };
    const listAvailableV4 = vi.fn(async () => output);
    const factory = vi.fn(
      async (_principal: ApplicationPrincipal) =>
        ({ listAvailableV4 }) as unknown as WorkSourceApplication
    );
    const { callbacks, configs, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit: auditSink(),
      rateLimiter: rateLimiter(),
      workSourceApplicationFor: factory
    });
    expect(configs.get("work_items_available_v4")).toMatchObject({
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: { "uredan/requiredScopes": ["work-sources:read"] }
    });
    const callback = callbacks.get("work_items_available_v4")!;
    const denied = await callback(input, { authInfo: { ...authInfo, scopes: ["tasks:read"] } });
    expect(denied.isError).toBe(true);
    expect(factory).not.toHaveBeenCalled();
    const result = await callback(input, {
      authInfo: { ...authInfo, scopes: ["work-sources:read"] }
    });
    expect(result.structuredContent).toEqual(output);
    expect(listAvailableV4).toHaveBeenCalledWith(factory.mock.calls[0]![0], input);
    for (const invalid of [
      { ...input, repositoryId: "a3000000-0000-4000-8000-000000000004" },
      { ...input, wiql: "select [System.Id] from WorkItems" },
      { ...input, organizationId: "contoso" }
    ]) {
      const rejected = await callback(invalid, {
        authInfo: { ...authInfo, scopes: ["work-sources:read"] }
      });
      expect(rejected.isError).toBe(true);
    }
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("registers Azure DevOps capture, source read and detach v3 with least-privilege scopes", async () => {
    const itemId = "a4000000-0000-4000-8000-000000000001";
    const taskId = "a4000000-0000-4000-8000-000000000002";
    const linkId = "a4000000-0000-4000-8000-000000000003";
    const idempotencyKey = "a4000000-0000-4000-8000-000000000004";
    const createTaskV3 = vi.fn(async () => ({
      provider: "azure_devops" as const,
      itemId,
      taskId,
      linkId,
      result: "created" as const,
      requestedDestination: { kind: "braindump" as const }
    }));
    const listTaskSourcesV3 = vi.fn(async () => ({ taskId, sources: [] }));
    const detachTaskSourceV3 = vi.fn(async () => ({ taskId, linkId, detached: true as const }));
    const factory = vi.fn(
      async (_principal: ApplicationPrincipal) =>
        ({
          createTaskV3,
          listTaskSourcesV3,
          detachTaskSourceV3
        }) as unknown as WorkSourceApplication
    );
    const { callbacks, configs, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit: auditSink(),
      rateLimiter: rateLimiter(),
      workSourceApplicationFor: factory
    });
    expect(configs.get("work_item_create_task_v3")).toMatchObject({
      annotations: { readOnlyHint: false, destructiveHint: false },
      _meta: { "uredan/requiredScopes": ["tasks:write", "work-sources:read"] }
    });
    expect(configs.get("task_integration_sources_list_v3")).toMatchObject({
      _meta: { "uredan/requiredScopes": ["tasks:read"] }
    });
    expect(configs.get("task_integration_source_detach_v3")).toMatchObject({
      _meta: { "uredan/requiredScopes": ["tasks:write"] }
    });
    const capture = {
      provider: "azure_devops",
      itemId,
      destination: { kind: "braindump" },
      idempotencyKey
    };
    const denied = await callbacks.get("work_item_create_task_v3")!(capture, {
      authInfo: { ...authInfo, scopes: ["tasks:write"] }
    });
    expect(denied.isError).toBe(true);
    expect(factory).not.toHaveBeenCalled();
    const created = await callbacks.get("work_item_create_task_v3")!(capture, {
      authInfo: { ...authInfo, scopes: ["tasks:write", "work-sources:read"] }
    });
    expect(created.structuredContent).toMatchObject({ provider: "azure_devops" });
    expect(createTaskV3).toHaveBeenCalledWith(factory.mock.calls[0]![0], capture);
    const forged = await callbacks.get("work_item_create_task_v3")!(
      { ...capture, externalUrl: "https://dev.azure.com/contoso/Planner/_workitems/edit/7" },
      { authInfo: { ...authInfo, scopes: ["tasks:write", "work-sources:read"] } }
    );
    expect(forged.isError).toBe(true);
    await callbacks.get("task_integration_sources_list_v3")!(
      { taskId },
      { authInfo: { ...authInfo, scopes: ["tasks:read"] } }
    );
    const detach = { taskId, linkId, expectedLinkVersion: 1, idempotencyKey };
    const detached = await callbacks.get("task_integration_source_detach_v3")!(detach, {
      authInfo: { ...authInfo, scopes: ["tasks:write"] }
    });
    expect(detached.structuredContent).toEqual({ taskId, linkId, detached: true });
    expect(detachTaskSourceV3).toHaveBeenCalledWith(factory.mock.calls[2]![0], detach);
  });

  it("requires source-read and task-write grants before creating a linked work item task", async () => {
    const itemId = "55555555-5555-4555-8555-555555555555";
    const input = {
      itemId,
      destination: { kind: "today" as const },
      idempotencyKey: "66666666-6666-4666-8666-666666666666"
    };
    const output = {
      itemId,
      taskId: "77777777-7777-4777-8777-777777777777",
      linkId: "88888888-8888-4888-8888-888888888888",
      result: "created" as const,
      destination: input.destination
    };
    const createTask = vi.fn(async () => output);
    const workSourceApplicationFor = vi.fn(
      async (_principal: ApplicationPrincipal) =>
        ({ createTask }) as unknown as WorkSourceApplication
    );
    const { callbacks, configs, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit: auditSink(),
      rateLimiter: rateLimiter(),
      workSourceApplicationFor
    });

    const capability = workSourceCapabilityRegistry["work_sources.items.create_task"];
    expect(configs.get("work_item_create_task")).toMatchObject({
      description: capability.description,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true
      },
      _meta: {
        securitySchemes: [{ type: "oauth2", scopes: ["openid"] }],
        "uredan/capability": "work_sources.items.create_task",
        "uredan/requiredPermission": "tasks:write",
        "uredan/requiredPermissions": ["tasks:write", "work-sources:read"],
        "uredan/requiredScope": "tasks:write",
        "uredan/requiredScopes": ["tasks:write", "work-sources:read"]
      }
    });

    const denied = await callbacks.get("work_item_create_task")!(input, {
      authInfo: { ...authInfo, scopes: ["tasks:write"] }
    });
    expect(workSourceApplicationFor).not.toHaveBeenCalled();
    expect(JSON.parse(denied.content[0]!.text).error.code).toBe("PERMISSION_DENIED");

    const result = await callbacks.get("work_item_create_task")!(input, {
      authInfo: { ...authInfo, scopes: ["tasks:write", "work-sources:read"] }
    });
    const principal = workSourceApplicationFor.mock.calls[0]![0];
    expect(createTask).toHaveBeenCalledWith(principal, input);
    expect(result.structuredContent).toEqual(output);
  });

  it("registers and dispatches provider-neutral capture with both least-privilege scopes", async () => {
    const input = {
      provider: "linear",
      captureHandle: "signed-local-authority",
      destination: { kind: "braindump" as const },
      idempotencyKey: "66666666-6666-4666-8666-666666666666"
    };
    const output = {
      provider: "linear",
      itemId: "55555555-5555-4555-8555-555555555555",
      taskId: "77777777-7777-4777-8777-777777777777",
      linkId: "88888888-8888-4888-8888-888888888888",
      result: "created",
      requestedDestination: input.destination
    };
    const createTaskV2 = vi.fn(async () => output);
    const factory = vi.fn(
      async (_principal: ApplicationPrincipal) =>
        ({ createTaskV2 }) as unknown as WorkSourceApplication
    );
    const { callbacks, configs, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit: auditSink(),
      rateLimiter: rateLimiter(),
      workSourceApplicationFor: factory
    });
    expect(configs.get("work_item_create_task_v2")).toMatchObject({
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true
      },
      _meta: {
        "uredan/capability": "work_sources.items.create_task_v2",
        "uredan/requiredScopes": ["tasks:write", "work-sources:read"]
      }
    });
    const callback = callbacks.get("work_item_create_task_v2")!;
    for (const scopes of [["tasks:write"], ["work-sources:read"]]) {
      const denied = await callback(input, { authInfo: { ...authInfo, scopes } });
      expect(denied.isError).toBe(true);
    }
    expect(factory).not.toHaveBeenCalled();
    const context = { authInfo: { ...authInfo, scopes: ["tasks:write", "work-sources:read"] } };
    const result = await callback(input, context);
    expect(result.structuredContent).toEqual(output);
    expect(createTaskV2).toHaveBeenCalledWith(factory.mock.calls[0]![0], input);
    const rejected = await callback({ ...input, itemId: output.itemId }, context);
    expect(rejected.isError).toBe(true);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("registers expanded tools alongside stable v1 with their declared least-privilege scopes", () => {
    const { callbacks, configs, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit: auditSink(),
      rateLimiter: rateLimiter(),
      taskApplicationFor: async () => ({}) as TaskApplication,
      taskMutationLimiter: async () => undefined
    });

    const stableNames = mcpCapabilityRegistrations.map(({ name }) => name);
    const expandedNames = taskCapabilityIds.flatMap((id) => {
      const mapping = taskCapabilityRegistry[id].mcp;
      return mapping ? [mapping.tool] : [];
    });

    expect(new Set([...stableNames, ...expandedNames]).size).toBe(
      stableNames.length + expandedNames.length
    );
    expect(server.registerTool).toHaveBeenCalledTimes(stableNames.length + expandedNames.length);
    expect(callbacks.has("tasks_list")).toBe(true);
    expect(callbacks.has("tasks_list_v2")).toBe(true);
    expect(callbacks.has("labels_list")).toBe(true);
    expect(callbacks.has("labels_reorder")).toBe(true);

    for (const registration of mcpCapabilityRegistrations) {
      expect(configs.get(registration.name)).toMatchObject({
        _meta: {
          securitySchemes: [{ type: "oauth2", scopes: ["openid"] }],
          "uredan/capability": registration.capabilityId,
          "uredan/requiredPermission": registration.scope,
          "uredan/requiredScope": registration.scope
        }
      });
    }

    for (const id of taskCapabilityIds) {
      const capability = taskCapabilityRegistry[id];
      if (!capability.mcp) continue;
      expect(configs.get(capability.mcp.tool)).toMatchObject({
        annotations: {
          readOnlyHint: capability.mode === "read",
          destructiveHint: capability.mode === "delete",
          idempotentHint: true,
          openWorldHint: false
        },
        _meta: {
          securitySchemes: [{ type: "oauth2", scopes: ["openid"] }],
          "uredan/capability": id,
          "uredan/requiredPermission": capability.mcp.scope,
          "uredan/requiredScope": capability.mcp.scope
        }
      });
    }
  });

  it("publishes JSON Schema-compatible definitions for every registered tool", () => {
    const { configs, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit: auditSink(),
      calendarApplicationFor: async () => ({}) as CalendarApplication,
      rateLimiter: rateLimiter(),
      taskApplicationFor: async () => ({}) as TaskApplication,
      workSourceApplicationFor: async () => ({}) as WorkSourceApplication,
      taskMutationLimiter: async () => undefined
    });

    const failures: string[] = [];
    for (const [name, config] of configs) {
      for (const key of ["inputSchema", "outputSchema"] as const) {
        try {
          z.toJSONSchema(config[key] as z.ZodType);
        } catch {
          failures.push(`${name}:${key}`);
        }
      }
    }

    expect(failures).toEqual([]);
  });

  it("injects the shared task application with a branded OAuth client principal", async () => {
    const events: string[] = [];
    const listLabels = vi.fn(async () => ({ labels: [] }));
    const taskApplication = { listLabels } as unknown as TaskApplication;
    const taskApplicationFor = vi.fn(async (principal: ApplicationPrincipal) => {
      events.push(`application:${principal.clientId}`);
      return taskApplication;
    });
    const taskMutationLimiter = vi.fn(async () => undefined);
    const audit = auditSink({
      start: vi.fn(async () => {
        events.push("audit:start");
      }),
      finish: vi.fn(async ({ outcome }) => {
        events.push(`audit:finish:${outcome}`);
      })
    });
    const limiter = rateLimiter(async ({ category }) => {
      events.push(`rate:${category}`);
    });
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit,
      rateLimiter: limiter,
      taskApplicationFor,
      taskMutationLimiter
    });

    const result = await callbacks.get("labels_list")!(
      {},
      {
        authInfo: {
          ...authInfo,
          scopes: ["tasks:read"]
        }
      }
    );

    const principal = taskApplicationFor.mock.calls[0]![0];
    expect(principal).toBeInstanceOf(ApplicationPrincipal);
    expect(principal).toMatchObject({
      subject: ownerId,
      transport: "mcp",
      clientId: "client_123",
      scopes: ["tasks:read"]
    });
    expect(listLabels).toHaveBeenCalledWith(principal, { archived: false });
    expect(taskMutationLimiter).not.toHaveBeenCalled();
    expect(events).toEqual([
      "audit:start",
      "rate:read",
      "application:client_123",
      "audit:finish:succeeded"
    ]);
    expect(result.structuredContent).toEqual({ labels: [] });
  });

  it("audits and denies an expanded tool before application injection without its scope", async () => {
    const taskApplicationFor = vi.fn(async () => ({}) as TaskApplication);
    const taskMutationLimiter = vi.fn(async () => undefined);
    const audit = auditSink();
    const limiter = rateLimiter();
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit,
      rateLimiter: limiter,
      taskApplicationFor,
      taskMutationLimiter
    });

    const result = await callbacks.get("tasks_create_v2")!(
      {},
      {
        authInfo: {
          ...authInfo,
          scopes: ["tasks:read"]
        }
      }
    );

    expect(limiter.consume).toHaveBeenCalledWith({
      category: "write",
      clientId: "client_123",
      ownerId
    });
    expect(taskMutationLimiter).not.toHaveBeenCalled();
    expect(taskApplicationFor).not.toHaveBeenCalled();
    expect(audit.finish).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "denied",
        ownerId,
        reason: "PERMISSION_DENIED"
      })
    );
    expect(JSON.parse(result.content[0]!.text).error.code).toBe("PERMISSION_DENIED");
  });

  it("applies both category and canonical task mutation limits before an expanded write", async () => {
    const events: string[] = [];
    const taskApplicationFor = vi.fn(async () => ({}) as TaskApplication);
    const taskMutationLimiter = vi.fn(async (principal: ApplicationPrincipal, id: string) => {
      events.push(`task-rate:${id}:${principal.clientId}`);
      throw new ApplicationError("RATE_LIMITED", "Too many requests. Try again later.", {
        retryAfterSeconds: 45
      });
    });
    const audit = auditSink({
      start: vi.fn(async () => {
        events.push("audit:start");
      }),
      finish: vi.fn(async ({ outcome }) => {
        events.push(`audit:finish:${outcome}`);
      })
    });
    const limiter = rateLimiter(async ({ category }) => {
      events.push(`category-rate:${category}`);
    });
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit,
      rateLimiter: limiter,
      taskApplicationFor,
      taskMutationLimiter
    });

    const result = await callbacks.get("tasks_create_v2")!(
      {},
      {
        authInfo: {
          ...authInfo,
          scopes: ["tasks:write"]
        }
      }
    );

    expect(events).toEqual([
      "audit:start",
      "category-rate:write",
      "task-rate:tasks.create_v2:client_123",
      "audit:finish:denied"
    ]);
    expect(taskApplicationFor).not.toHaveBeenCalled();
    expect(JSON.parse(result.content[0]!.text).error).toEqual({
      code: "RATE_LIMITED",
      message: "Too many requests. Try again later.",
      retryAfterSeconds: 45
    });
  });

  it("fails closed when an expanded mutation has no canonical task mutation limiter", async () => {
    const taskApplicationFor = vi.fn(async () => ({}) as TaskApplication);
    const audit = auditSink();
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit,
      rateLimiter: rateLimiter(),
      taskApplicationFor
    });

    const result = await callbacks.get("tasks_delete_v2")!(
      {},
      {
        authInfo: {
          ...authInfo,
          scopes: ["tasks:delete"]
        }
      }
    );

    expect(taskApplicationFor).not.toHaveBeenCalled();
    expect(audit.finish).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "failed", ownerId, reason: "UNAVAILABLE" })
    );
    expect(JSON.parse(result.content[0]!.text).error.code).toBe("UNAVAILABLE");
  });

  it("does not expose application or persistence details in expanded tool errors", async () => {
    const taskApplication = {
      listLabels: vi
        .fn()
        .mockRejectedValue(
          new ApplicationError("NOT_FOUND", "Secret label title and persistence detail")
        )
    } as unknown as TaskApplication;
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit: auditSink(),
      rateLimiter: rateLimiter(),
      taskApplicationFor: async () => taskApplication,
      taskMutationLimiter: async () => undefined
    });

    const result = await callbacks.get("labels_list")!(
      {},
      {
        authInfo: {
          ...authInfo,
          scopes: ["tasks:read"]
        }
      }
    );
    const text = result.content[0]!.text;

    expect(text).not.toContain("Secret label title");
    expect(JSON.parse(text)).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "The requested item was not found."
      }
    });
  });

  it("durably starts the audit before recording a rate-limit denial", async () => {
    const events: string[] = [];
    const application = applicationReturningPreferences();
    const audit = auditSink({
      start: vi.fn(async () => {
        events.push("audit:start");
      }),
      finish: vi.fn(async ({ outcome }) => {
        events.push(`audit:finish:${outcome}`);
      })
    });
    const limiter = rateLimiter(async () => {
      events.push("rate");
      return { retryAfterSeconds: 30 };
    });
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, { application, audit, rateLimiter: limiter });

    const result = await callbacks.get("preferences_get")!({}, { authInfo });

    expect(events).toEqual(["audit:start", "rate", "audit:finish:denied"]);
    expect(application.execute).not.toHaveBeenCalled();
    expect(audit.finish).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "denied", ownerId, reason: "RATE_LIMITED" })
    );
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]!.text)).toEqual({
      error: {
        code: "RATE_LIMITED",
        message: "Too many requests. Try again later.",
        retryAfterSeconds: 30
      }
    });
  });

  it("fails closed before rate limiting or invocation when the audit start is unavailable", async () => {
    const application = applicationReturningPreferences();
    const audit = auditSink({
      start: vi.fn(async () => {
        throw new Error("database unavailable");
      })
    });
    const limiter = rateLimiter();
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, { application, audit, rateLimiter: limiter });

    const result = await callbacks.get("preferences_get")!({}, { authInfo });

    expect(limiter.consume).not.toHaveBeenCalled();
    expect(application.execute).not.toHaveBeenCalled();
    expect(audit.finish).not.toHaveBeenCalled();
    expect(JSON.parse(result.content[0]!.text).error.code).toBe("INTERNAL");
  });

  it("does not turn a completed operation into a retryable failure when audit finalization fails", async () => {
    const application = applicationReturningPreferences();
    const audit = auditSink({
      finish: vi.fn(async () => {
        throw new Error("database unavailable");
      })
    });
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, {
      application,
      audit,
      rateLimiter: rateLimiter()
    });

    const result = await callbacks.get("preferences_get")!({}, { authInfo });

    expect(application.execute).toHaveBeenCalledWith(
      "preferences.read",
      expect.objectContaining({
        clientId: "client_123",
        subject: ownerId,
        transport: "mcp"
      }),
      {}
    );
    expect(audit.finish).toHaveBeenCalledTimes(1);
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({
      preferences: {
        timezone: "Europe/Zagreb",
        colorMode: "system",
        visualTheme: "neutral"
      }
    });
  });

  it("registers external draft preview with exact dual-scope enforcement", async () => {
    const taskId = "11111111-1111-4111-8111-111111111111";
    const connectionId = "22222222-2222-4222-8222-222222222222";
    const input = {
      taskId,
      taskVersion: 7,
      connectionId,
      association: { kind: "new_message" as const },
      fields: {
        to: ["recipient@example.test"],
        cc: [],
        bcc: [],
        subject: "Reviewed subject",
        body: "Reviewed body"
      }
    };
    const output = {
      provider: "gmail" as const,
      accountLabel: "owner@example.test",
      ...input,
      connectionGrantRevision: 3,
      previewRevision: 1 as const,
      previewDigest: "a".repeat(64),
      contentDigest: "b".repeat(64)
    };
    const preview = vi.fn(async () => output);
    const externalDraftMutationLimiter = vi.fn(async () => undefined);
    const externalDraftApplicationFor = vi.fn(
      async (_principal: ApplicationPrincipal) =>
        ({ preview }) as unknown as ExternalDraftApplication
    );
    const { callbacks, configs, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit: auditSink(),
      externalDraftApplicationFor,
      externalDraftMutationLimiter,
      rateLimiter: rateLimiter()
    });

    expect(configs.get("external_draft_preview_v1")).toMatchObject({
      title: "Preview external draft",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      },
      _meta: {
        "uredan/capability": "external_drafts.preview_v1",
        "uredan/requiredPermission": "tasks:read",
        "uredan/requiredPermissions": ["tasks:read", "external-drafts:write"],
        "uredan/requiredScope": "tasks:read",
        "uredan/requiredScopes": ["tasks:read", "external-drafts:write"]
      }
    });
    expect(callbacks.has("external_draft_create_v1")).toBe(true);
    expect([...callbacks.keys()].some((name) => name.includes("capture"))).toBe(false);

    const denied = await callbacks.get("external_draft_preview_v1")!(input, {
      authInfo: { ...authInfo, scopes: ["tasks:read"] }
    });
    expect(externalDraftApplicationFor).not.toHaveBeenCalled();
    expect(JSON.parse(denied.content[0]!.text).error.code).toBe("PERMISSION_DENIED");

    const result = await callbacks.get("external_draft_preview_v1")!(input, {
      authInfo: { ...authInfo, scopes: ["tasks:read", "external-drafts:write"] }
    });
    const principal = externalDraftApplicationFor.mock.calls[0]![0];
    expect(preview).toHaveBeenCalledWith(principal, input);
    expect(externalDraftMutationLimiter).not.toHaveBeenCalled();
    expect(result.structuredContent).toEqual(output);
  });

  it("requires explicit confirmation before invoking external draft creation", async () => {
    const taskId = "11111111-1111-4111-8111-111111111111";
    const connectionId = "22222222-2222-4222-8222-222222222222";
    const idempotencyKey = "33333333-3333-4333-8333-333333333333";
    const input = {
      taskId,
      taskVersion: 7,
      connectionId,
      connectionGrantRevision: 3,
      association: { kind: "new_message" as const },
      fields: {
        to: ["recipient@example.test"],
        cc: [],
        bcc: [],
        subject: "Reviewed subject",
        body: "Reviewed body"
      },
      previewRevision: 1 as const,
      previewDigest: "a".repeat(64),
      confirmed: true as const,
      idempotencyKey
    };
    const receipt = {
      provider: "gmail" as const,
      taskId,
      taskVersion: 7,
      connectionId,
      connectionGrantRevision: 3,
      previewRevision: 1 as const,
      previewDigest: input.previewDigest,
      contentDigest: "b".repeat(64),
      idempotencyKey,
      status: "provider_acknowledged" as const,
      providerDraftId: "opaque-provider-draft-id",
      externalUrl: null,
      recordedAt: "2026-08-30T12:00:00.000Z"
    };
    const output = {
      taskId,
      idempotencyKey,
      status: "provider_acknowledged" as const,
      receipt
    };
    const create = vi.fn(async () => output);
    const externalDraftMutationLimiter = vi.fn(async () => undefined);
    const externalDraftApplicationFor = vi.fn(
      async (_principal: ApplicationPrincipal) =>
        ({ create }) as unknown as ExternalDraftApplication
    );
    const { callbacks, configs, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit: auditSink(),
      externalDraftApplicationFor,
      externalDraftMutationLimiter,
      rateLimiter: rateLimiter()
    });

    expect(configs.get("external_draft_create_v1")).toMatchObject({
      title: "Create external draft",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true
      },
      _meta: {
        "uredan/capability": "external_drafts.create_v1",
        "uredan/requiredPermission": "external-drafts:write",
        "uredan/requiredPermissions": ["external-drafts:write", "tasks:read"],
        "uredan/requiredScope": "external-drafts:write",
        "uredan/requiredScopes": ["external-drafts:write", "tasks:read"]
      }
    });

    const invalid = await callbacks.get("external_draft_create_v1")!(
      { ...input, confirmed: false },
      { authInfo: { ...authInfo, scopes: ["external-drafts:write", "tasks:read"] } }
    );
    expect(externalDraftApplicationFor).not.toHaveBeenCalled();
    expect(externalDraftMutationLimiter).not.toHaveBeenCalled();
    expect(JSON.parse(invalid.content[0]!.text).error.code).toBe("INVALID_INPUT");

    const result = await callbacks.get("external_draft_create_v1")!(input, {
      authInfo: { ...authInfo, scopes: ["external-drafts:write", "tasks:read"] }
    });
    const principal = externalDraftApplicationFor.mock.calls[0]![0];
    expect(externalDraftMutationLimiter).toHaveBeenCalledWith(principal);
    expect(create).toHaveBeenCalledWith(principal, input);
    expect(result.structuredContent).toEqual(output);
  });
});

describe("account export tool", () => {
  const document = {
    format: "uredan.account-export",
    schemaVersion: 1,
    exportedAt: "2026-11-03T09:30:00.000Z",
    access: {
      canWrite: false,
      entitlementState: "read_only",
      entitlementReason: "trial_expired",
      expiresAt: "2026-10-04T08:00:00.000Z"
    },
    profile: {
      timezone: "Europe/Zagreb",
      locale: "en",
      colorMode: null,
      visualTheme: null,
      workingHoursStartMinutes: null,
      workingHoursEndMinutes: null,
      planningIncrementMinutes: null,
      dailyCapacityMinutes: null,
      automaticDurationEnabled: null,
      weeklyReviewCompletedWeekStart: null,
      trialStartedAt: "2026-10-01T08:00:00.000Z",
      trialEndsAt: "2026-10-04T08:00:00.000Z",
      createdAt: "2026-10-01T08:00:00.000Z"
    },
    subscription: null,
    dailyPlanningSessions: [],
    lists: [],
    labels: [],
    statusCatalogs: [],
    savedViews: [],
    recurrenceSeries: [],
    tasks: []
  };

  it("registers a read-only tool that requires both task and preference read scopes", async () => {
    const exportAccountData = vi.fn(async () => document);
    const accountExportLimiter = vi.fn(async () => undefined);
    const accountExportApplicationFor = vi.fn(
      async (_principal: ApplicationPrincipal) =>
        ({ exportAccountData }) as unknown as AccountExportApplication
    );
    const { callbacks, configs, server } = captureTools();
    registerUredanMcpTools(server, {
      accountExportApplicationFor,
      accountExportLimiter,
      application: applicationReturningPreferences(),
      audit: auditSink(),
      rateLimiter: rateLimiter()
    });

    expect(configs.get("account_export_v1")).toMatchObject({
      title: "Export account data",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      },
      _meta: {
        "uredan/capability": "account.export_v1",
        "uredan/requiredPermissions": ["tasks:read", "preferences:read"],
        "uredan/requiredScopes": ["tasks:read", "preferences:read"]
      }
    });

    for (const scopes of [["tasks:read"], ["preferences:read"]]) {
      const denied = await callbacks.get("account_export_v1")!(
        {},
        {
          authInfo: { ...authInfo, scopes }
        }
      );
      expect(JSON.parse(denied.content[0]!.text).error.code).toBe("PERMISSION_DENIED");
    }
    expect(accountExportLimiter).not.toHaveBeenCalled();
    expect(accountExportApplicationFor).not.toHaveBeenCalled();

    const invalid = await callbacks.get("account_export_v1")!(
      { ownerId: "f1000000-0000-4000-8000-000000000002" },
      { authInfo: { ...authInfo, scopes: ["tasks:read", "preferences:read"] } }
    );
    expect(JSON.parse(invalid.content[0]!.text).error.code).toBe("INVALID_INPUT");
    expect(accountExportApplicationFor).not.toHaveBeenCalled();

    const result = await callbacks.get("account_export_v1")!(
      {},
      {
        authInfo: { ...authInfo, scopes: ["tasks:read", "preferences:read"] }
      }
    );
    const principal = accountExportApplicationFor.mock.calls[0]![0];
    expect(principal.ownerId).toBe(ownerId);
    expect(accountExportLimiter).toHaveBeenCalledWith(principal);
    expect(exportAccountData).toHaveBeenCalledWith(principal, {});
    expect(result.structuredContent).toEqual(document);
  });

  it("returns a safe rate-limit result from the shared export budget", async () => {
    const exportAccountData = vi.fn(async () => document);
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, {
      accountExportApplicationFor: async () =>
        ({ exportAccountData }) as unknown as AccountExportApplication,
      accountExportLimiter: async () => {
        throw new ApplicationError("RATE_LIMITED", "Too many account exports were requested.", {
          retryAfterSeconds: 120
        });
      },
      application: applicationReturningPreferences(),
      audit: auditSink(),
      rateLimiter: rateLimiter()
    });

    const result = await callbacks.get("account_export_v1")!(
      {},
      {
        authInfo: { ...authInfo, scopes: ["tasks:read", "preferences:read"] }
      }
    );
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]!.text).error.code).toBe("RATE_LIMITED");
    expect(exportAccountData).not.toHaveBeenCalled();
  });

  it("is not registered without an export runtime", () => {
    const { callbacks, server } = captureTools();
    registerUredanMcpTools(server, {
      application: applicationReturningPreferences(),
      audit: auditSink(),
      rateLimiter: rateLimiter()
    });
    expect(callbacks.has("account_export_v1")).toBe(false);
  });
});
