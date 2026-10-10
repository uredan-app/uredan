import {
  createIssueReviewApplicationV2 as createIssueReviewApplication,
  createTrustedBrowserPrincipal,
  resolveLinearIssueDestinationContextV2
} from "@uredan/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ runtime: vi.fn(), sameOrigin: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/issue-review-application-server", () => ({
  getBrowserIssueReviewApplication: mocks.runtime
}));
vi.mock("@/lib/http", async (original) => ({
  ...(await original<typeof import("@/lib/http")>()),
  assertSameOrigin: mocks.sameOrigin
}));
vi.mock("@/lib/rate-limit", async (original) => ({
  ...(await original<typeof import("@/lib/rate-limit")>()),
  enforceRateLimit: mocks.limit,
  rateLimitPolicies: { taskMutation: { name: "taskMutation" } }
}));
vi.mock("@/lib/route-telemetry", () => ({
  annotateRouteTelemetry: vi.fn(),
  annotateRouteTelemetryOwner: vi.fn(),
  withRouteTelemetry: (_options: unknown, handler: unknown) => handler
}));

import { POST } from "./route";
import { UnsafeRequestError } from "@/lib/http";

const owner = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const account = "33333333-3333-4333-8333-333333333333";
const teamId = "44444444-4444-4444-8444-444444444444";
const now = new Date("2026-10-09T18:00:00.000Z");
const input = {
  provider: "linear",
  taskVersion: 0,
  connectionId: account,
  teamId,
  projectId: null,
  fields: { title: "Edited title", description: "Explicit description" }
};
const send = (body: unknown = input, type = "application/json") =>
  POST(
    new Request(`http://localhost:3000/api/task-system/tasks/${taskId}/external-issue-review-v2`, {
      method: "POST",
      headers: { "Content-Type": type },
      body: typeof body === "string" ? body : JSON.stringify(body)
    }),
    { params: Promise.resolve({ taskId }) }
  );
function setup() {
  const destination = resolveLinearIssueDestinationContextV2({
    workspace: { id: owner, name: "Workspace" },
    viewerId: owner,
    team: { id: teamId, key: "ENG", name: "Engineering" },
    teamUpdatedAt: now.toISOString(),
    selectedTeam: { teamId, projectIds: null, includeUnprojected: true },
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
    ],
    lastConfirmedAt: now.toISOString()
  });
  const read = vi.fn(async () => ({ destination, project: null }));
  const ports = {
    appOrigin: "https://app.uredan.test",
    clock: () => now,
    assertAvailable: async () => {},
    entitlements: { canWrite: vi.fn(async () => true) },
    tasks: {
      getTask: async (id: string, task: string) =>
        id === owner && task === taskId
          ? { id: taskId, version: 0, state: "active" as const, hasLinearSource: false }
          : null
    },
    connections: {
      getConnection: async () => ({
        id: account,
        providerSubjectId: owner,
        workspaceId: owner,
        viewerId: owner,
        grantRevision: 1,
        scopeVersion: 1,
        policyDigest: "a".repeat(64),
        accountLabel: "Account",
        grantedScopes: ["read" as const],
        selectedScope: { teams: [destination.selectedTeam] }
      })
    },
    destinations: { read },
    handles: {
      seal: async () => "opaque-review".repeat(8),
      open: async () => {
        throw new Error();
      }
    }
  };
  const application = createIssueReviewApplication(ports);
  const prepare = vi.spyOn(application, "prepare");
  mocks.runtime.mockResolvedValue({
    ownerId: owner,
    principal: createTrustedBrowserPrincipal(owner),
    applicationV2: application
  });
  return { read, ports, prepare };
}
describe("browser issue-review v2 adapter", () => {
  beforeEach(() => vi.clearAllMocks());
  it("uses the shared application and binds the URI task ID with no-store output", async () => {
    const x = setup();
    const response = await send({ ...input, taskId: account });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      taskId,
      fields: input.fields,
      creationPermission: "required",
      publicationAuthorized: false
    });
    expect(x.prepare).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: owner, transport: "browser" }),
      expect.objectContaining({ taskId })
    );
    expect(x.read).toHaveBeenCalledTimes(1);
  });
  it.each(["malformed", "primitive", "array", "wrong_type", "oversized", "owner", "unsupported"])(
    "rejects %s before dispatch",
    async (kind) => {
      const x = setup();
      const value =
        kind === "malformed"
          ? "{"
          : kind === "primitive"
            ? "42"
            : kind === "array"
              ? []
              : kind === "oversized"
                ? "a".repeat(65_537)
                : kind === "owner"
                  ? { ...input, ownerId: owner }
                  : kind === "unsupported"
                    ? { ...input, fields: { ...input.fields, labelIds: [taskId] } }
                    : input;
      const response = await send(value, kind === "wrong_type" ? "text/plain" : "application/json");
      expect(response.status).toBe(400);
      expect(x.prepare).not.toHaveBeenCalled();
    }
  );
  it("enforces same origin before auth or provider work", async () => {
    const x = setup();
    mocks.sameOrigin.mockImplementationOnce(() => {
      throw new UnsafeRequestError();
    });
    expect((await send()).status).toBe(403);
    expect(mocks.runtime).not.toHaveBeenCalled();
    expect(x.read).not.toHaveBeenCalled();
  });
  it("rejects read-only entitlement and preserves caller input on errors", async () => {
    const x = setup();
    x.ports.entitlements.canWrite.mockResolvedValue(false);
    expect((await send()).status).toBe(403);
    expect(x.read).not.toHaveBeenCalled();
    expect(input.fields).toEqual({ title: "Edited title", description: "Explicit description" });
  });
  it("never returns an invalid application output as a review", async () => {
    const x = setup();
    x.prepare.mockResolvedValue({ publicationAuthorized: true } as never);
    expect((await send()).status).toBe(503);
  });
});
