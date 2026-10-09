import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createIssueReviewApplication,
  createTrustedApplicationPrincipal,
  createTrustedBrowserPrincipal,
  issueReviewPrepareV1InputSchema,
  resolveLinearIssueDestinationContextV1,
  type IssueReviewApplicationPorts,
  type IssueReviewBindingV1,
  type IssueReviewPrepareV1Input
} from "../src/index";

const owner = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const account = "33333333-3333-4333-8333-333333333333";
const workspace = "44444444-4444-4444-8444-444444444444";
const viewer = "55555555-5555-4555-8555-555555555555";
const teamId = "66666666-6666-4666-8666-666666666666";
const stateId = "77777777-7777-4777-8777-777777777777";
const projectId = "88888888-8888-4888-8888-888888888888";
const subject = "99999999-9999-4999-8999-999999999999";
const time = new Date("2026-10-09T18:00:00.000Z");
const input: IssueReviewPrepareV1Input = {
  provider: "linear",
  taskId,
  taskVersion: 0,
  connectionId: account,
  teamId,
  projectId: null,
  fields: { title: "Explicit title", description: "" }
};
function fixture() {
  let now = new Date(time);
  const task = {
    id: taskId,
    version: 0,
    state: "active" as "active" | "completed" | "trashed",
    hasLinearSource: false
  };
  const selected = { teamId, projectIds: null as string[] | null, includeUnprojected: true };
  const connection = {
    id: account,
    providerSubjectId: subject,
    workspaceId: workspace,
    viewerId: viewer,
    grantRevision: 1,
    scopeVersion: 1,
    policyDigest: "a".repeat(64),
    accountLabel: "Synthetic account",
    grantedScopes: ["read"] as ("read" | "issues:create")[],
    selectedScope: { teams: [selected] }
  };
  const destination = resolveLinearIssueDestinationContextV1({
    workspace: { id: workspace, name: "Synthetic workspace" },
    viewerId: viewer,
    team: { id: teamId, key: "ENG", name: "Engineering" },
    teamUpdatedAt: time.toISOString(),
    selectedTeam: selected,
    triageEnabled: false,
    triageState: null,
    states: [
      {
        id: stateId,
        name: "Backlog",
        type: "backlog",
        position: 1,
        updatedAt: time.toISOString(),
        teamId
      }
    ],
    lastConfirmedAt: time.toISOString()
  });
  const bindings = new Map<string, { owner: string; value: IssueReviewBindingV1 }>();
  const ports: IssueReviewApplicationPorts = {
    appOrigin: "https://app.uredan.test",
    clock: () => now,
    assertAvailable: vi.fn(async () => {}),
    entitlements: { canWrite: vi.fn(async () => true) },
    tasks: {
      getTask: vi.fn(async (requestedOwner, id) =>
        requestedOwner === owner && id === taskId ? structuredClone(task) : null
      )
    },
    connections: {
      getConnection: vi.fn(async (requestedOwner, id) =>
        requestedOwner === owner && id === account ? structuredClone(connection) : null
      )
    },
    destinations: {
      read: vi.fn(async () => ({ destination: structuredClone(destination), project: null }))
    },
    handles: {
      seal: vi.fn(async (requestedOwner, value) => {
        const handle = `opaque_${bindings.size.toString().padStart(32, "0")}`;
        bindings.set(handle, { owner: requestedOwner, value });
        return handle;
      }),
      open: vi.fn(async (requestedOwner, handle) => {
        const result = bindings.get(handle);
        if (!result || result.owner !== requestedOwner) throw new Error("invalid");
        return result.value;
      })
    }
  };
  return {
    ports,
    application: createIssueReviewApplication(ports),
    principal: createTrustedBrowserPrincipal(owner),
    task,
    connection,
    destination,
    bindings,
    setTime(value: Date) {
      now = value;
    }
  };
}
describe("provider-neutral issue reviews", () => {
  beforeEach(() => vi.clearAllMocks());
  it("prepares the exact explicit export, backlink and ten-minute content-free binding, including task version zero", async () => {
    const f = fixture();
    const review = await f.application.prepare(f.principal, input);
    expect(review).toMatchObject({
      fields: input.fields,
      creationPermission: "required",
      publicationAuthorized: false,
      effect: "creates_visible_issue_may_notify",
      expiresAt: "2026-10-09T18:10:00.000Z",
      taskBacklink: `https://app.uredan.test/planner?task=${taskId}`
    });
    expect(review.exportedDescription).toBe(`[Open in Uredan](${review.taskBacklink})`);
    expect(f.ports.tasks.getTask).toHaveBeenCalledTimes(2);
    const binding = [...f.bindings.values()][0]!.value;
    expect(binding).toMatchObject({
      taskId,
      taskVersion: 0,
      providerSubjectId: subject,
      workspaceId: workspace,
      viewerId: viewer,
      grantRevision: 1,
      scopeVersion: 1
    });
    expect(JSON.stringify(binding)).not.toContain(input.fields.title);
    expect(Object.keys(f.ports)).not.toContain("publish");
    expect(
      (await f.application.validateReview(f.principal, input, review.reviewHandle)).review
        .reviewDigest
    ).toBe(review.reviewDigest);
  });
  it("canonicalizes title and line endings while retaining deliberately exported description", async () => {
    const f = fixture();
    const value = {
      ...input,
      fields: { title: "  Edited title  ", description: "Selected notes\r\nNext line" }
    };
    const review = await f.application.prepare(f.principal, value);
    expect(review.fields).toEqual({
      title: "Edited title",
      description: "Selected notes\nNext line"
    });
    expect(review.exportedDescription).toBe(
      `Selected notes\nNext line\n\n[Open in Uredan](${review.taskBacklink})`
    );
    await expect(
      f.application.validateReview(
        f.principal,
        { ...value, fields: review.fields },
        review.reviewHandle
      )
    ).resolves.toBeDefined();
  });
  it("accepts a completed task without changing its lifecycle", async () => {
    const f = fixture();
    f.task.state = "completed";
    f.connection.grantedScopes.push("issues:create");
    expect((await f.application.prepare(f.principal, input)).creationPermission).toBe("granted");
    expect(f.task.state).toBe("completed");
  });
  it.each(["browser", "mcp"] as const)(
    "%s calls the same application semantics",
    async (transport) => {
      const f = fixture();
      const principal = createTrustedApplicationPrincipal({
        subject: owner,
        transport,
        ...(transport === "mcp" ? { clientId: "synthetic-client" } : {}),
        scopes: ["tasks:read", "external-issue-reviews:read"]
      });
      expect((await f.application.prepare(principal, input)).publicationAuthorized).toBe(false);
    }
  );
  it.each(
    (
      [
        ["tasks:read"],
        ["external-issue-reviews:read"],
        ["tasks:read", "external-drafts:write"],
        ["tasks:read", "tasks:write"]
      ] as const
    ).map((scopes) => ({ scopes }))
  )(
    "rejects insufficient client permissions $scopes before task/provider work",
    async ({ scopes }) => {
      const f = fixture();
      const principal = createTrustedApplicationPrincipal({
        subject: owner,
        transport: "mcp",
        clientId: "client",
        scopes
      });
      await expect(f.application.prepare(principal, input)).rejects.toMatchObject({
        code: "PERMISSION_DENIED"
      });
      expect(f.ports.tasks.getTask).not.toHaveBeenCalled();
      expect(f.ports.destinations.read).not.toHaveBeenCalled();
    }
  );
  it("rejects untrusted and provider-presentation principals", async () => {
    const f = fixture();
    await expect(f.application.prepare({ ownerId: owner } as never, input)).rejects.toMatchObject({
      code: "AUTHENTICATION_REQUIRED"
    });
    const provider = createTrustedApplicationPrincipal({
      subject: owner,
      transport: "provider",
      clientId: "addon",
      scopes: ["tasks:read", "external-issue-reviews:read"]
    });
    await expect(f.application.prepare(provider, input)).rejects.toMatchObject({
      code: "PERMISSION_DENIED"
    });
  });
  it("rejects read-only access before availability or owned-data reads", async () => {
    const f = fixture();
    vi.mocked(f.ports.entitlements.canWrite).mockResolvedValue(false);
    await expect(f.application.prepare(f.principal, input)).rejects.toMatchObject({
      code: "READ_ONLY"
    });
    expect(f.ports.assertAvailable).not.toHaveBeenCalled();
  });
  it.each(["trashed", "missing", "foreign"])(
    "rejects %s tasks without provider work",
    async (kind) => {
      const f = fixture();
      if (kind === "trashed") f.task.state = "trashed";
      if (kind === "missing") vi.mocked(f.ports.tasks.getTask).mockResolvedValue(null);
      const value = kind === "foreign" ? { ...input, taskId: subject } : input;
      await expect(f.application.prepare(f.principal, value)).rejects.toMatchObject({
        code: "NOT_FOUND"
      });
      expect(f.ports.destinations.read).not.toHaveBeenCalled();
    }
  );
  it.each(["version", "linear_source"])("rejects changed %s before provider work", async (kind) => {
    const f = fixture();
    if (kind === "version") f.task.version++;
    else f.task.hasLinearSource = true;
    await expect(f.application.prepare(f.principal, input)).rejects.toMatchObject({
      code: "CONFLICT"
    });
    expect(f.ports.destinations.read).not.toHaveBeenCalled();
  });
  it.each([
    { ownerId: owner },
    { notes: "private notes" },
    { fields: { title: "title", description: "", assigneeId: viewer } },
    { fields: { title: "", description: "" } }
  ])("rejects out-of-contract export fields %j", async (extra) => {
    const f = fixture();
    await expect(f.application.prepare(f.principal, { ...input, ...extra })).rejects.toMatchObject({
      code: "INVALID_INPUT"
    });
    expect(f.ports.tasks.getTask).not.toHaveBeenCalled();
  });
  it.each(["unselected_team", "unprojected_denied", "project_denied"])(
    "rejects %s before reads",
    async (kind) => {
      const f = fixture();
      const value = structuredClone(input);
      if (kind === "unselected_team") value.teamId = subject;
      else f.connection.selectedScope.teams[0]!.includeUnprojected = false;
      if (kind === "project_denied") {
        value.projectId = projectId;
        f.connection.selectedScope.teams[0]!.projectIds = [];
      }
      await expect(f.application.prepare(f.principal, value)).rejects.toMatchObject({
        code: "CONFLICT"
      });
      expect(f.ports.destinations.read).not.toHaveBeenCalled();
    }
  );
  it.each(["workspace", "viewer", "team", "old_confirmation", "future_confirmation"])(
    "rejects inconsistent destination %s",
    async (kind) => {
      const f = fixture();
      if (kind === "workspace") f.destination.workspace.id = subject;
      if (kind === "viewer") f.destination.viewerId = subject;
      if (kind === "team") f.destination.team.id = subject;
      if (kind === "old_confirmation") f.destination.lastConfirmedAt = "2026-10-09T17:00:00.000Z";
      if (kind === "future_confirmation")
        f.destination.lastConfirmedAt = "2026-10-09T19:00:00.000Z";
      await expect(f.application.prepare(f.principal, input)).rejects.toMatchObject({
        code: "CONFLICT"
      });
      expect(f.ports.handles.seal).not.toHaveBeenCalled();
    }
  );
  it.each(["grant", "scope", "policy", "task", "source", "entitlement"])(
    "rejects mid-read %s replacement",
    async (kind) => {
      const f = fixture();
      vi.mocked(f.ports.destinations.read).mockImplementation(async () => {
        if (kind === "grant") f.connection.grantRevision++;
        if (kind === "scope") f.connection.scopeVersion++;
        if (kind === "policy") f.connection.policyDigest = "b".repeat(64);
        if (kind === "task") f.task.version++;
        if (kind === "source") f.task.hasLinearSource = true;
        if (kind === "entitlement")
          vi.mocked(f.ports.entitlements.canWrite).mockResolvedValue(false);
        return { destination: structuredClone(f.destination), project: null };
      });
      await expect(f.application.prepare(f.principal, input)).rejects.toMatchObject({
        code: kind === "entitlement" ? "READ_ONLY" : "CONFLICT"
      });
      expect(f.ports.handles.seal).not.toHaveBeenCalled();
    }
  );
  it.each(["content", "catalog", "grant", "scope", "policy", "label", "create_consent"])(
    "invalidates a review after %s changes",
    async (kind) => {
      const f = fixture();
      const review = await f.application.prepare(f.principal, input);
      const value = structuredClone(input);
      if (kind === "content") value.fields.description = "New export";
      if (kind === "catalog") f.destination.catalogDigest = "b".repeat(64);
      if (kind === "grant") f.connection.grantRevision++;
      if (kind === "scope") f.connection.scopeVersion++;
      if (kind === "policy") f.connection.policyDigest = "b".repeat(64);
      if (kind === "label") f.connection.accountLabel = "Changed account label";
      if (kind === "create_consent") f.connection.grantedScopes.push("issues:create");
      await expect(
        f.application.validateReview(f.principal, value, review.reviewHandle)
      ).rejects.toMatchObject({ code: "CONFLICT" });
    }
  );
  it("rejects expired review before a provider read and never extends its deadline", async () => {
    const f = fixture();
    const review = await f.application.prepare(f.principal, input);
    vi.mocked(f.ports.destinations.read).mockClear();
    f.setTime(new Date(review.expiresAt));
    await expect(
      f.application.validateReview(f.principal, input, review.reviewHandle)
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.ports.destinations.read).not.toHaveBeenCalled();
  });
  it("sanitizes unexpected provider errors", async () => {
    const f = fixture();
    vi.mocked(f.ports.destinations.read).mockRejectedValue(new Error("raw provider private token"));
    await expect(f.application.prepare(f.principal, input)).rejects.toMatchObject({
      code: "UNAVAILABLE",
      message: "Issue preparation is temporarily unavailable."
    });
  });
  it("accepts compatible exact project and invalidates renamed project metadata", async () => {
    const f = fixture();
    const project = {
      identity: {
        provider: "linear" as const,
        providerInstanceId: workspace,
        resourceType: "project" as const,
        immutableResourceId: projectId
      },
      title: "Project",
      identifier: null,
      workspace: { id: workspace, name: "Workspace" },
      teams: [f.destination.team],
      project: null,
      parentId: null,
      parentIdentifier: null,
      providerState: { id: stateId, name: "Planned", type: "planned" as const },
      relationships: [],
      priority: null,
      estimate: null,
      dueDate: null,
      startDate: null,
      targetDate: null,
      externalUrl: "https://linear.app/synthetic/project/example/overview",
      archivedAt: null,
      providerUpdatedAt: time.toISOString(),
      lastConfirmedAt: time.toISOString()
    };
    vi.mocked(f.ports.destinations.read).mockImplementation(async () => ({
      destination: f.destination,
      project
    }));
    const value = { ...input, projectId };
    const review = await f.application.prepare(f.principal, value);
    expect(review.project).toEqual({ id: projectId, name: "Project" });
    project.title = "Renamed project";
    await expect(
      f.application.validateReview(f.principal, value, review.reviewHandle)
    ).rejects.toMatchObject({ code: "CONFLICT" });
    project.teams = [{ ...f.destination.team, id: subject }];
    await expect(f.application.prepare(f.principal, value)).rejects.toMatchObject({
      code: "CONFLICT"
    });
  });
  it("rejects unapproved provider and overlong description at the shared boundary", () => {
    expect(issueReviewPrepareV1InputSchema.safeParse({ ...input, provider: "gmail" }).success).toBe(
      false
    );
    expect(
      issueReviewPrepareV1InputSchema.safeParse({
        ...input,
        fields: { ...input.fields, description: "a".repeat(4_001) }
      }).success
    ).toBe(false);
  });
});
