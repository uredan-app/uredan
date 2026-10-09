import { describe, expect, it, vi } from "vitest";

import {
  createTrustedApplicationPrincipal,
  createTrustedBrowserPrincipal,
  createWorkSourceApplication,
  linearTaskIntegrationSourceSchema,
  taskIntegrationSourcesListOutputSchema,
  taskIntegrationSourcesListV2OutputSchema,
  type TaskIntegrationSourceDetachInput,
  type WorkSourceApplicationPorts
} from "../src";

const ownerId = "b1000000-0000-4000-8000-000000000001";
const taskId = "b2000000-0000-4000-8000-000000000001";
const linkId = "b3000000-0000-4000-8000-000000000001";
const source = {
  kind: "linear" as const,
  linkId,
  resourceKind: "issue" as const,
  title: "Synthetic issue",
  identifier: "SYN-1",
  workspaceName: "Synthetic workspace",
  externalHref: "https://linear.app/synthetic/issue/SYN-1",
  accountLabels: ["Synthetic account"],
  connectionState: "connected" as const,
  sourceState: "available" as const,
  relationshipMode: "created_from" as const,
  capturedAt: "2026-10-09T02:00:00Z",
  lastConfirmedAt: "2026-10-09T02:00:00Z",
  linkVersion: 1
};
function fixture(canWrite = true) {
  const ports: WorkSourceApplicationPorts = {
    projections: {
      listAvailable: vi.fn(),
      listTaskSourcesV2: vi.fn(async () => ({ taskId, sources: [source] }))
    },
    mutations: {
      createTask: vi.fn(),
      unlink: vi.fn(),
      detachTaskSourceV2: vi.fn(
        async (_owner: string, input: TaskIntegrationSourceDetachInput) => ({
          taskId: input.taskId,
          linkId: input.linkId,
          detached: true as const
        })
      )
    },
    entitlements: { canWrite: vi.fn(async () => canWrite) }
  };
  const browser = createTrustedBrowserPrincipal(ownerId);
  const mcp = createTrustedApplicationPrincipal({
    subject: ownerId,
    transport: "mcp",
    clientId: "source-test",
    scopes: ["tasks:read", "tasks:write"]
  });
  return { ports, browser, mcp, application: createWorkSourceApplication(ports) };
}

describe("versioned task source contracts", () => {
  it("gives browser and MCP the same owner-scoped Linear source without widening v1", async () => {
    const f = fixture();
    const browser = await f.application.listTaskSourcesV2(f.browser, { taskId });
    const mcp = await f.application.listTaskSourcesV2(f.mcp, { taskId });
    expect(browser).toEqual(mcp);
    expect(f.ports.projections.listTaskSourcesV2).toHaveBeenCalledWith(ownerId, taskId);
    expect(taskIntegrationSourcesListOutputSchema.safeParse(mcp).success).toBe(false);
    expect(taskIntegrationSourcesListV2OutputSchema.safeParse(mcp).success).toBe(true);
  });

  it("retains a disconnected minimal source with no active backlink or Gmail draft fields", () => {
    expect(
      linearTaskIntegrationSourceSchema.safeParse({
        ...source,
        workspaceName: null,
        externalHref: null,
        accountLabels: [],
        connectionState: "disconnected",
        sourceState: "unavailable"
      }).success
    ).toBe(true);
    for (const changed of [
      { externalHref: "https://attacker.test/issue/SYN-1" },
      { externalHref: "https://linear.app/synthetic/project/other" },
      { externalHref: null },
      { connectionState: "disconnected" },
      { sourceState: "unavailable" },
      { resourceKind: "project" },
      { draftThreadAvailable: true },
      { accessToken: "private-token" },
      { title: "<script>" }
    ])
      expect(linearTaskIntegrationSourceSchema.safeParse({ ...source, ...changed }).success).toBe(
        false
      );
  });

  it("checks task-read scope and rejects forged principals and owner input before calling storage", async () => {
    const f = fixture();
    const denied = createTrustedApplicationPrincipal({
      subject: ownerId,
      transport: "mcp",
      clientId: "source-test",
      scopes: ["work-sources:read"]
    });
    await expect(f.application.listTaskSourcesV2(denied, { taskId })).rejects.toMatchObject({
      code: "PERMISSION_DENIED"
    });
    await expect(
      f.application.listTaskSourcesV2({ subject: ownerId } as never, { taskId })
    ).rejects.toBeDefined();
    await expect(
      f.application.listTaskSourcesV2(f.mcp, { taskId, ownerId } as never)
    ).rejects.toBeDefined();
    expect(f.ports.projections.listTaskSourcesV2).not.toHaveBeenCalled();
  });

  it("checks writable entitlement before exact detach and gives browser/MCP identical results", async () => {
    const input = {
      taskId,
      linkId,
      expectedLinkVersion: 1,
      idempotencyKey: "b5000000-0000-4000-8000-000000000001"
    };
    const f = fixture();
    expect(await f.application.detachTaskSourceV2(f.browser, input)).toEqual(
      await f.application.detachTaskSourceV2(f.mcp, input)
    );
    expect(f.ports.mutations!.detachTaskSourceV2).toHaveBeenCalledWith(ownerId, input);
    const readonly = fixture(false);
    await expect(
      readonly.application.detachTaskSourceV2(readonly.mcp, input)
    ).rejects.toMatchObject({ code: "READ_ONLY" });
    expect(readonly.ports.mutations!.detachTaskSourceV2).not.toHaveBeenCalled();
    await expect(
      readonly.application.listTaskSourcesV2(readonly.mcp, { taskId })
    ).resolves.toMatchObject({ taskId });
  });

  it("fails closed when a port is absent or returns fields beyond the source allowlist", async () => {
    const f = fixture();
    delete f.ports.projections.listTaskSourcesV2;
    await expect(f.application.listTaskSourcesV2(f.mcp, { taskId })).rejects.toMatchObject({
      code: "UNAVAILABLE"
    });
    f.ports.projections.listTaskSourcesV2 = vi.fn(async () => ({
      taskId,
      sources: [{ ...source, privateBody: "private" }]
    }));
    await expect(f.application.listTaskSourcesV2(f.mcp, { taskId })).rejects.toBeDefined();
  });
});
