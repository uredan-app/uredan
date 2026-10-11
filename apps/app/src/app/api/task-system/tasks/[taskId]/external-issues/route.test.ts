import { ApplicationError, createTrustedBrowserPrincipal } from "@uredan/application";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ runtime: vi.fn(), sameOrigin: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/external-issue-application-server", () => ({
  getBrowserExternalIssueApplication: mocks.runtime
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
import { UnsafeRequestError } from "@/lib/http";
import { RateLimitExceededError } from "@/lib/rate-limit";
import { POST as publishV1 } from "./route";
import { POST as publishV2 } from "../external-issues-v2/route";
let POST = publishV1;
let version: 1 | 2 = 1;
import { GET } from "./operations/[operationId]/route";
import { GET as pending } from "./pending/route";
import { POST as recover } from "./operations/[operationId]/recover/route";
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
  fields: { title: "Reviewed title", description: "" },
  reviewHandle: "opaque-review".repeat(8),
  confirmation: {
    contentDigest: "a".repeat(64),
    reviewDigest: "b".repeat(64),
    effect: "creates_visible_issue_may_notify"
  }
};
const context = () => ({ params: Promise.resolve({ taskId, operationId }) });
const request = (method: string, body?: unknown, mediaType = "application/json") =>
  new Request(`http://localhost:3000/api/task-system/tasks/${taskId}/external-issues`, {
    method,
    headers: { "content-type": mediaType },
    ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {})
  });
function fixture() {
  const result = {
      provider: "linear",
      taskId,
      operationId,
      status: "checking_creation",
      issue: null,
      linkedSourceId: null,
      recordedAt: new Date().toISOString()
    },
    execute = vi.fn(async () => result),
    principal = createTrustedBrowserPrincipal(owner);
  const other = vi.fn(async () => result);
  mocks.runtime.mockResolvedValue({
    ownerId: owner,
    principal,
    application: { execute },
    applicationV2: { execute: version === 2 ? execute : other }
  });
  return { result, execute, principal };
}
describe.each([1, 2] as const)("browser issue publication v%s routes", (currentVersion) => {
  beforeEach(() => {
    vi.resetAllMocks();
    version = currentVersion;
    POST = version === 1 ? publishV1 : publishV2;
  });
  it("binds the URI task, validates exact confirmation and returns no-store shared application output", async () => {
    const f = fixture();
    const response = await POST(request("POST", { ...input, taskId: owner }), context());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(f.result);
    expect(f.execute).toHaveBeenCalledWith(
      `external_issues.publish_v${version}`,
      f.principal,
      input
    );
    expect(mocks.limit).toHaveBeenCalledWith(expect.objectContaining({ ownerId: owner }));
  });
  it.each([
    ["READ_ONLY", 403],
    ["CONFLICT", 409],
    ["NOT_FOUND", 404],
    ["RATE_LIMITED", 429],
    ["PERMISSION_DENIED", 403],
    ["INVALID_INPUT", 400]
  ] as const)("correlates canonical pre-dispatch %s only for v2", async (code, status) => {
    const f = fixture();
    f.execute.mockRejectedValue(new ApplicationError(code, "Private synthetic error"));
    const response = await POST(request("POST", input), context());
    expect(response.status).toBe(status);
    const body = await response.json();
    expect(body.publicationRequest).toEqual(
      version === 2
        ? {
            version: 2,
            taskId,
            operationId,
            disposition: "not_dispatched"
          }
        : undefined
    );
    expect(JSON.stringify(body)).not.toContain("Private synthetic error");
  });
  it("never marks an unavailable or malformed output as a no-send verdict", async () => {
    const f = fixture();
    f.execute.mockRejectedValue(new ApplicationError("UNAVAILABLE", "Unavailable"));
    const response = await POST(request("POST", input), context());
    expect(response.status).toBe(503);
    expect((await response.json()).publicationRequest).toBeUndefined();
  });
  it.each(["publish", "recover"])(
    "checks same origin before authenticated %s work",
    async (method) => {
      const f = fixture();
      mocks.sameOrigin.mockImplementationOnce(() => {
        throw new UnsafeRequestError();
      });
      const response =
        method === "publish"
          ? await POST(request("POST", input), context())
          : await recover(request("POST", {}), context());
      expect(response.status).toBe(403);
      expect(mocks.runtime).not.toHaveBeenCalled();
      expect(f.execute).not.toHaveBeenCalled();
    }
  );
  it("uses owned URI-only lookup for read without a mutation rate limit or same-origin requirement", async () => {
    const f = fixture();
    expect((await GET(request("GET"), context())).status).toBe(200);
    expect(f.execute).toHaveBeenCalledWith("external_issues.operation_read_v1", f.principal, {
      provider: "linear",
      taskId,
      operationId
    });
    expect(mocks.limit).not.toHaveBeenCalled();
    expect(mocks.sameOrigin).not.toHaveBeenCalled();
  });
  it.each(["pending", "empty"])(
    "reads %s task publication receipts through the shared capability",
    async (kind) => {
      const f = fixture();
      const result = {
        provider: "linear",
        taskId,
        operation: kind === "pending" ? f.result : null
      };
      f.execute.mockResolvedValue(result as never);
      const response = await pending(request("GET"), { params: Promise.resolve({ taskId }) });
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual(result);
      expect(f.execute).toHaveBeenCalledWith("external_issues.pending_read_v1", f.principal, {
        provider: "linear",
        taskId
      });
      expect(mocks.limit).not.toHaveBeenCalled();
      expect(mocks.sameOrigin).not.toHaveBeenCalled();
    }
  );
  it("rejects malformed pending task IDs and private output fields", async () => {
    const f = fixture();
    expect(
      (await pending(request("GET"), { params: Promise.resolve({ taskId: "bad" }) })).status
    ).toBe(400);
    expect(f.execute).not.toHaveBeenCalled();
    f.execute.mockResolvedValue({
      provider: "linear",
      taskId,
      operation: null,
      secret: "private"
    } as never);
    const response = await pending(request("GET"), { params: Promise.resolve({ taskId }) });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private");
  });
  it("recovers only the named owned operation, accepting no client provider result", async () => {
    const f = fixture();
    expect((await recover(request("POST", {}), context())).status).toBe(200);
    expect(f.execute).toHaveBeenCalledWith("external_issues.recover_v1", f.principal, {
      provider: "linear",
      taskId,
      operationId
    });
    expect((await recover(request("POST", { issueId: owner }), context())).status).toBe(400);
    expect(f.execute).toHaveBeenCalledOnce();
  });
  it.each([
    null,
    [],
    { ...input, ownerId: owner },
    { ...input, conformanceDigest: "c".repeat(64) },
    { ...input, confirmation: { ...input.confirmation, effect: "draft" } }
  ])("rejects malformed or injected publication input", async (body) => {
    const f = fixture();
    expect((await POST(request("POST", body), context())).status).toBe(400);
    expect(f.execute).not.toHaveBeenCalled();
  });
  it.each([
    ["{invalid", "application/json"],
    [input, "text/plain"],
    ["x".repeat(64 * 1024 + 1), "application/json"]
  ])("bounds JSON and media type before the application", async (body, mediaType) => {
    const f = fixture();
    expect((await POST(request("POST", body, mediaType as string), context())).status).toBe(400);
    expect(f.execute).not.toHaveBeenCalled();
  });
  it("enforces the canonical limiter before publication or recovery", async () => {
    const f = fixture();
    mocks.limit.mockRejectedValue(new RateLimitExceededError(60));
    expect((await POST(request("POST", input), context())).status).toBe(429);
    expect((await recover(request("POST", {}), context())).status).toBe(429);
    expect(f.execute).not.toHaveBeenCalled();
  });
  it("fails invalid application output and domain errors without leaking secrets", async () => {
    const f = fixture();
    f.execute.mockResolvedValue({
      ...f.result,
      dispatchToken: owner,
      raw: "private provider body"
    } as never);
    const response = await POST(request("POST", input), context());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toMatch(/private provider body|dispatchToken/);
    f.execute.mockRejectedValue(new ApplicationError("READ_ONLY", "Your planner is read-only."));
    expect((await recover(request("POST", {}), context())).status).toBe(403);
  });
});
