import { describe, expect, it, vi } from "vitest";

import {
  createTrustedApplicationPrincipal,
  createWorkSourceApplication,
  githubExternalUrlSchema,
  workItemCreateTaskInputSchema,
  workSourceAvailableListOutputSchema,
  type WorkSourceApplicationPorts
} from "../src";

const ownerId = "11111111-1111-4111-8111-111111111111";
const itemId = "22222222-2222-4222-8222-222222222222";
const taskId = "33333333-3333-4333-8333-333333333333";
const linkId = "44444444-4444-4444-8444-444444444444";
const idempotencyKey = "55555555-5555-4555-8555-555555555555";

const availableItem = {
  id: itemId,
  provider: "github" as const,
  title: "Implement GitHub work sources",
  itemKind: "issue" as const,
  lifecycleState: "open" as const,
  relationship: "assigned" as const,
  repository: { owner: "uredan-app", name: "uredan", number: 344 },
  accountLabels: ["uredan-app"],
  externalUrl: "https://github.com/uredan-app/uredan/issues/344",
  providerUpdatedAt: "2026-08-20T08:00:00.000Z",
  lastConfirmedAt: "2026-08-20T08:05:00.000Z",
  stale: false
};

function principal(scopes: Array<"tasks:write" | "work-sources:read">) {
  return createTrustedApplicationPrincipal({
    subject: ownerId,
    transport: "mcp",
    clientId: "work-source-test",
    scopes
  });
}

function ports(): WorkSourceApplicationPorts {
  return {
    projections: {
      listAvailable: vi.fn(async () => ({
        items: [availableItem],
        nextCursor: null,
        sourcesConfigured: true,
        facets: {
          organizations: ["uredan-app"],
          repositories: [
            { owner: "uredan-app", name: "uredan", sourceContainer: "uredan-app/uredan" }
          ]
        }
      }))
    },
    mutations: {
      createTask: vi.fn(async (_ownerId, input) => ({
        itemId: input.itemId,
        taskId,
        linkId,
        result: "created" as const,
        destination: input.destination
      })),
      unlink: vi.fn(async (_ownerId, input) => ({
        taskId: input.taskId,
        itemId,
        unlinked: true as const
      }))
    },
    entitlements: { canWrite: vi.fn(async () => true) },
    clock: () => new Date("2026-08-20T08:10:00.000Z")
  };
}

describe("work-source application contract", () => {
  it("accepts only canonical GitHub Issue and Pull Request URLs", () => {
    expect(
      githubExternalUrlSchema.parse("https://github.com/uredan-app/uredan/pull/344#discussion")
    ).toBe("https://github.com/uredan-app/uredan/pull/344");
    for (const invalid of [
      "http://github.com/uredan-app/uredan/issues/344",
      "https://evil.example/uredan-app/uredan/issues/344",
      "https://github.com/uredan-app/uredan/actions/344",
      "https://github.com/uredan-app/uredan/issues/0",
      "https://github.com/uredan-app//uredan/issues/344",
      "https://github.com/%2F/uredan/issues/344",
      "https://github.com/uredan-app/uredan/issues/344?notification_referrer_id=secret"
    ]) {
      expect(githubExternalUrlSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("lists only through the trusted owner and work-source read scope", async () => {
    const applicationPorts = ports();
    const application = createWorkSourceApplication(applicationPorts);
    await expect(
      application.listAvailable(principal(["work-sources:read"]), { pageSize: 25 })
    ).resolves.toEqual({ items: [availableItem], nextCursor: null, sourcesConfigured: true });
    expect(applicationPorts.projections.listAvailable).toHaveBeenCalledWith(ownerId, {
      pageSize: 25
    });
    await expect(
      application.listAvailable(principal(["tasks:write"]), { pageSize: 50 })
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("versions refined discovery without changing the original list output", async () => {
    const applicationPorts = ports();
    const application = createWorkSourceApplication(applicationPorts);
    const input = {
      pageSize: 25,
      sourceOrganization: "uredan-app",
      sourceContainer: "uredan-app/uredan",
      lifecycleState: "draft" as const,
      updatedAfter: "2026-08-19T08:00:00.000Z"
    };

    await expect(
      application.listAvailableV2(principal(["work-sources:read"]), input)
    ).resolves.toMatchObject({
      items: [availableItem],
      facets: {
        organizations: ["uredan-app"],
        repositories: [{ sourceContainer: "uredan-app/uredan" }]
      }
    });
    expect(applicationPorts.projections.listAvailable).toHaveBeenCalledWith(ownerId, input);
  });

  it("requires both discovery and task-write scopes plus writable entitlement", async () => {
    const applicationPorts = ports();
    const application = createWorkSourceApplication(applicationPorts);
    const input = {
      itemId,
      destination: { kind: "braindump" as const },
      idempotencyKey
    };
    await expect(
      application.createTask(principal(["work-sources:read", "tasks:write"]), input)
    ).resolves.toMatchObject({ taskId, linkId, result: "created" });
    await expect(application.createTask(principal(["tasks:write"]), input)).rejects.toMatchObject({
      code: "PERMISSION_DENIED"
    });
    await expect(
      application.createTask(principal(["work-sources:read"]), input)
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });

    applicationPorts.entitlements!.canWrite = vi.fn(async () => false);
    await expect(
      application.createTask(principal(["work-sources:read", "tasks:write"]), input)
    ).rejects.toMatchObject({ code: "READ_ONLY" });
  });

  it("allows unlink with task-write scope without widening source discovery", async () => {
    const applicationPorts = ports();
    const application = createWorkSourceApplication(applicationPorts);
    await expect(
      application.unlink(principal(["tasks:write"]), {
        taskId,
        expectedLinkVersion: 1,
        idempotencyKey
      })
    ).resolves.toEqual({ taskId, itemId, unlinked: true });
  });

  it("validates server-derived Today and explicit Quick Add properties", () => {
    expect(
      workItemCreateTaskInputSchema.safeParse({
        itemId,
        destination: { kind: "today", plannedDate: "2026-08-21" },
        idempotencyKey
      }).success
    ).toBe(false);
    expect(
      workItemCreateTaskInputSchema.parse({
        itemId,
        destination: { kind: "quick_add" },
        taskDraft: {
          title: "Implement GitHub work sources",
          plannedDate: "2026-08-21",
          priority: "high",
          labelIds: [linkId]
        },
        idempotencyKey
      }).destination
    ).toEqual({ kind: "quick_add" });
    expect(
      workItemCreateTaskInputSchema.safeParse({
        itemId,
        destination: { kind: "quick_add" },
        taskDraft: {
          title: "Ambiguous placement",
          plannedDate: "2026-08-21",
          backlogWeekStart: "2026-08-17"
        },
        idempotencyKey
      }).success
    ).toBe(false);
    expect(
      workItemCreateTaskInputSchema.safeParse({
        itemId,
        destination: { kind: "deterministic_view", priority: "high", labelIds: [] },
        idempotencyKey
      }).success
    ).toBe(false);
  });

  it("rejects malformed provider output before it reaches a browser or MCP client", () => {
    expect(
      workSourceAvailableListOutputSchema.safeParse({
        items: [{ ...availableItem, externalUrl: "https://evil.example/issues/344" }],
        nextCursor: null,
        sourcesConfigured: true
      }).success
    ).toBe(false);
  });
});
