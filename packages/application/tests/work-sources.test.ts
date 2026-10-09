import { describe, expect, it, vi } from "vitest";

import {
  createTrustedApplicationPrincipal,
  createTrustedBrowserPrincipal,
  workItemCreateTaskV2InputSchema,
  createWorkSourceApplication,
  githubExternalUrlSchema,
  workItemCreateTaskInputSchema,
  workSourceAvailableListInputSchema,
  workSourceAvailableListOutputSchema,
  workSourceAvailableListV2InputSchema,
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

function principal(scopes: Array<"tasks:read" | "tasks:write" | "work-sources:read">) {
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
      })),
      listTaskSources: vi.fn(async (_ownerId, requestedTaskId) => ({
        taskId: requestedTaskId,
        sources: [
          {
            kind: "gmail" as const,
            linkId,
            externalHref:
              "https://mail.google.com/mail/u/0/?view=pt&th=thread_1&search=all&source=sync&tf=1",
            accountLabel: "owner@example.test",
            connectionState: "connected" as const,
            sourceState: "available" as const,
            draftThreadAvailable: true,
            capturedAt: "2026-09-02T09:00:00.000Z",
            lastConfirmedAt: "2026-09-02T09:00:00.000Z",
            linkVersion: 1
          }
        ]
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
      })),
      detachTaskSource: vi.fn(async (_ownerId, input) => ({
        taskId: input.taskId,
        linkId: input.linkId,
        detached: true as const
      }))
    },
    entitlements: { canWrite: vi.fn(async () => true) },
    clock: () => new Date("2026-08-20T08:10:00.000Z")
  };
}

describe("work-source application contract", () => {
  it("accepts only canonical GitHub Issue, Pull Request, and Discussion URLs", () => {
    expect(
      githubExternalUrlSchema.parse("https://github.com/uredan-app/uredan/pull/344#discussion")
    ).toBe("https://github.com/uredan-app/uredan/pull/344");
    expect(
      githubExternalUrlSchema.parse("https://github.com/uredan-app/uredan/discussions/524")
    ).toBe("https://github.com/uredan-app/uredan/discussions/524");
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
      pageSize: 25,
      allowedItemKinds: ["issue", "pull_request"]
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

  it("keeps v1 discovery on Issue and Pull Request kinds while v2 accepts Discussions", async () => {
    const applicationPorts = ports();
    const application = createWorkSourceApplication(applicationPorts);
    const discussionItem = {
      ...availableItem,
      itemKind: "discussion" as const,
      relationship: "author" as const,
      repository: { owner: "uredan-app", name: "uredan", number: 524 },
      externalUrl: "https://github.com/uredan-app/uredan/discussions/524"
    };

    expect(workSourceAvailableListInputSchema.safeParse({ itemKind: "discussion" }).success).toBe(
      false
    );
    expect(workSourceAvailableListV2InputSchema.safeParse({ itemKind: "discussion" }).success).toBe(
      true
    );
    expect(
      workSourceAvailableListOutputSchema.safeParse({
        items: [discussionItem],
        nextCursor: null,
        sourcesConfigured: true
      }).success
    ).toBe(false);

    await application.listAvailableV2(principal(["work-sources:read"]), {
      itemKind: "discussion",
      pageSize: 25
    });
    expect(applicationPorts.projections.listAvailable).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({ itemKind: "discussion", pageSize: 25 })
    );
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

  it("lists and detaches provider-neutral task sources through versioned parity", async () => {
    const applicationPorts = ports();
    const application = createWorkSourceApplication(applicationPorts);

    await expect(
      application.listTaskSources(principal(["tasks:read"]), { taskId })
    ).resolves.toMatchObject({
      taskId,
      sources: [{ kind: "gmail", linkId, sourceState: "available", linkVersion: 1 }]
    });
    expect(applicationPorts.projections.listTaskSources).toHaveBeenCalledWith(ownerId, taskId);

    await expect(
      application.detachTaskSource(principal(["tasks:write"]), {
        taskId,
        linkId,
        expectedLinkVersion: 1,
        idempotencyKey
      })
    ).resolves.toEqual({ taskId, linkId, detached: true });
    expect(applicationPorts.mutations!.detachTaskSource).toHaveBeenCalledWith(ownerId, {
      taskId,
      linkId,
      expectedLinkVersion: 1,
      idempotencyKey
    });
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

describe("additive provider-specific Available work v3", () => {
  it("uses the same normalized owner-scoped projection for browser and MCP", async () => {
    const p = ports();
    const listAvailableV3 = vi.fn(async () => ({
      provider: "github" as const,
      ...(await p.projections.listAvailable(ownerId, { pageSize: 50 }))
    }));
    p.projections.listAvailableV3 = listAvailableV3;
    const application = createWorkSourceApplication(p);
    const input = { provider: "github" as const, pageSize: 50 };
    const browser = createTrustedApplicationPrincipal({
      subject: ownerId,
      transport: "browser",
      scopes: ["work-sources:read"]
    });
    expect(await application.listAvailableV3(browser, input)).toEqual(
      await application.listAvailableV3(principal(["work-sources:read"]), input)
    );
    expect(listAvailableV3).toHaveBeenCalledWith(ownerId, input);
    await expect(
      application.listAvailableV3(principal(["tasks:read"]), input)
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });
  it("does not widen GitHub v1/v2 and rejects cross-provider or kind-incompatible refinements", async () => {
    const { workSourceAvailableListV3InputSchema, linearAvailableListV3InputSchema } =
      await import("../src");
    expect(workSourceAvailableListV2InputSchema.safeParse({ provider: "linear" }).success).toBe(
      false
    );
    expect(workSourceAvailableListV3InputSchema.safeParse({ provider: "linear" }).success).toBe(
      true
    );
    for (const input of [
      { provider: "linear", sourceContainer: "private" },
      { provider: "github" as const, workspaceId: ownerId },
      { provider: "linear", itemKind: "project", subIssues: "parents" },
      { provider: "linear", itemKind: "project", relationship: "assigned" },
      { provider: "linear", itemKind: "issue", state: "planned" },
      { provider: "linear", projectId: itemId, unprojectedOnly: true },
      { provider: "linear", ownerId },
      { provider: "linear", pageSize: 101 }
    ])
      expect(workSourceAvailableListV3InputSchema.safeParse(input).success).toBe(false);
    expect(linearAvailableListV3InputSchema.parse({ provider: "linear" })).toMatchObject({
      state: "active",
      subIssues: "all",
      includeArchived: false,
      unprojectedOnly: false,
      pageSize: 50
    });
  });
  it("fails closed when the new projection is unavailable or returns another provider", async () => {
    const p = ports();
    const application = createWorkSourceApplication(p);
    await expect(
      application.listAvailableV3(principal(["work-sources:read"]), {
        provider: "github" as const,
        pageSize: 50
      })
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
    p.projections.listAvailableV3 = vi.fn(async () => ({
      provider: "github" as const,
      items: [],
      nextCursor: null,
      sourcesConfigured: false,
      facets: { organizations: [], repositories: [] }
    }));
    await expect(
      application.listAvailableV3(principal(["work-sources:read"]), {
        provider: "linear",
        pageSize: 50,
        state: "active",
        subIssues: "all",
        includeArchived: false,
        unprojectedOnly: false
      })
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
  });
});

type CaptureV2 = NonNullable<NonNullable<WorkSourceApplicationPorts["mutations"]>["createTaskV2"]>;

describe("versioned provider-neutral task capture", () => {
  it.each(["github", "linear"] as const)(
    "uses the same trusted owner, scopes and mutation for %s browser/MCP requests",
    async (provider) => {
      const p = ports();
      const input = workItemCreateTaskV2InputSchema.parse({
        provider,
        ...(provider === "github" ? { itemId } : { captureHandle: "signed-local-authority" }),
        destination: { kind: "planner_date", plannedDate: "2026-10-12" },
        idempotencyKey
      });
      p.mutations!.createTaskV2 = vi.fn<CaptureV2>(async () => ({
        provider,
        itemId,
        taskId,
        linkId,
        result: "already_linked",
        requestedDestination: input.destination
      }));
      const application = createWorkSourceApplication(p);
      const browser = await application.createTaskV2(createTrustedBrowserPrincipal(ownerId), input);
      const mcp = await application.createTaskV2(
        principal(["work-sources:read", "tasks:write"]),
        input
      );
      expect(browser).toEqual(mcp);
      expect(browser).toMatchObject({
        result: "already_linked",
        requestedDestination: input.destination
      });
      expect(p.mutations!.createTaskV2).toHaveBeenCalledWith(ownerId, input);
      expect(p.mutations!.createTask).not.toHaveBeenCalled();
    }
  );

  it("rejects missing scope, read-only entitlement and a missing versioned port without mutation", async () => {
    const p = ports();
    const input = workItemCreateTaskV2InputSchema.parse({
      provider: "linear",
      captureHandle: "signed-local-authority",
      destination: { kind: "braindump" },
      idempotencyKey
    });
    p.mutations!.createTaskV2 = vi.fn();
    const app = createWorkSourceApplication(p);
    for (const scopes of [["tasks:write"], ["work-sources:read"]] as Array<
      Array<"tasks:write" | "work-sources:read">
    >)
      await expect(app.createTaskV2(principal(scopes), input)).rejects.toMatchObject({
        code: "PERMISSION_DENIED"
      });
    vi.mocked(p.entitlements!.canWrite).mockResolvedValue(false);
    await expect(
      app.createTaskV2(createTrustedBrowserPrincipal(ownerId), input)
    ).rejects.toMatchObject({ code: "READ_ONLY" });
    expect(p.mutations!.createTaskV2).not.toHaveBeenCalled();
    delete p.mutations!.createTaskV2;
    vi.mocked(p.entitlements!.canWrite).mockResolvedValue(true);
    await expect(
      app.createTaskV2(createTrustedBrowserPrincipal(ownerId), input)
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
  });

  it("rejects caller authority, incompatible drafts and ambiguous destinations while preserving frozen v1", () => {
    const input = {
      provider: "linear",
      captureHandle: "signed-local-authority",
      destination: { kind: "braindump" },
      idempotencyKey
    };
    for (const extra of [
      { ownerId },
      { itemId },
      { connectionId: itemId },
      { externalUrl: "https://linear.app/forged/issue/SYN-1" },
      { taskDraft: { plannedDate: "2026-10-12" } },
      { destination: { kind: "upcoming" } },
      { destination: { kind: "planner_date", plannedDate: "2026-02-30" } },
      { destination: { kind: "braindump", beforeTaskId: taskId, afterTaskId: linkId } },
      { destination: { kind: "quick_add" } },
      {
        destination: { kind: "quick_add" },
        taskDraft: { title: "Explicit task", labelIds: [itemId, itemId] }
      }
    ])
      expect(workItemCreateTaskV2InputSchema.safeParse({ ...input, ...extra }).success).toBe(false);
    expect(
      workItemCreateTaskInputSchema.safeParse({
        itemId,
        destination: { kind: "braindump" },
        idempotencyKey
      }).success
    ).toBe(true);
    expect(workItemCreateTaskInputSchema.safeParse(input).success).toBe(false);
    expect(
      workItemCreateTaskV2InputSchema.safeParse({
        ...input,
        taskDraft: { title: "Manual", notes: "Explicit notes", plannedMinutes: 25 }
      }).success
    ).toBe(true);
  });

  it("rejects a port result for another provider or requested destination", async () => {
    const p = ports();
    const app = createWorkSourceApplication(p);
    const input = workItemCreateTaskV2InputSchema.parse({
      provider: "linear",
      captureHandle: "signed-local-authority",
      destination: { kind: "braindump" },
      idempotencyKey
    });
    p.mutations!.createTaskV2 = vi.fn<CaptureV2>(async () => ({
      provider: "github",
      itemId,
      taskId,
      linkId,
      result: "created",
      requestedDestination: input.destination
    }));
    await expect(
      app.createTaskV2(createTrustedBrowserPrincipal(ownerId), input)
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
    vi.mocked(p.mutations!.createTaskV2!).mockResolvedValue({
      provider: "linear",
      itemId,
      taskId,
      linkId,
      result: "created",
      requestedDestination: { kind: "today" }
    });
    await expect(
      app.createTaskV2(createTrustedBrowserPrincipal(ownerId), input)
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
  });
});
