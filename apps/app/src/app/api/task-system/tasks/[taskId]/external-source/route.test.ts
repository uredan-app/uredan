import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  assertSameOrigin: vi.fn(),
  detachTaskSource: vi.fn(),
  enforceRateLimit: vi.fn(),
  getRuntime: vi.fn(),
  listTaskSources: vi.fn(),
  unlink: vi.fn()
}));

vi.mock("@/lib/work-source-application-server", () => ({
  getBrowserWorkSourceApplication: routeMocks.getRuntime
}));
vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  assertSameOrigin: routeMocks.assertSameOrigin
}));
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  enforceRateLimit: routeMocks.enforceRateLimit,
  rateLimitPolicies: {
    calendarMutation: { name: "calendarMutation" },
    gmailMutation: { name: "gmailMutation" },
    gmailRead: { name: "gmailRead" }
  }
}));

import { DELETE, GET } from "./route";

const ownerId = "99999999-9999-4999-8999-999999999999";
const taskId = "11111111-1111-4111-8111-111111111111";
const linkId = "22222222-2222-4222-8222-222222222222";
const idempotencyKey = "33333333-3333-4333-8333-333333333333";
const principal = { ownerId };
const routeContext = { params: Promise.resolve({ taskId }) };

function request(method: "DELETE" | "GET", body?: unknown): Request {
  return new Request(`https://app.uredan.example/api/task-system/tasks/${taskId}/external-source`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      origin: "https://app.uredan.example"
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

describe("task integration source route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.getRuntime.mockResolvedValue({
      ownerId,
      principal,
      application: {
        detachTaskSource: routeMocks.detachTaskSource,
        listTaskSources: routeMocks.listTaskSources,
        unlink: routeMocks.unlink
      }
    });
    routeMocks.listTaskSources.mockResolvedValue({ taskId, sources: [] });
    routeMocks.detachTaskSource.mockResolvedValue({ taskId, linkId, detached: true });
    routeMocks.unlink.mockResolvedValue({
      taskId,
      itemId: "44444444-4444-4444-8444-444444444444",
      unlinked: true
    });
  });

  it("lists provider-neutral sources through the owner-scoped application", async () => {
    const incoming = request("GET");
    const response = await GET(incoming, routeContext);

    expect(response.status).toBe(200);
    expect(routeMocks.listTaskSources).toHaveBeenCalledWith(principal, { taskId });
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith({
      request: incoming,
      policy: { name: "gmailRead" },
      ownerId
    });
    await expect(response.json()).resolves.toEqual({ taskId, sources: [] });
  });

  it("dispatches an exact integration link detach with idempotency", async () => {
    const incoming = request("DELETE", {
      linkId,
      expectedLinkVersion: 2,
      idempotencyKey
    });
    const response = await DELETE(incoming, routeContext);

    expect(response.status).toBe(200);
    expect(routeMocks.assertSameOrigin).toHaveBeenCalledWith(incoming);
    expect(routeMocks.detachTaskSource).toHaveBeenCalledWith(principal, {
      taskId,
      linkId,
      expectedLinkVersion: 2,
      idempotencyKey
    });
    expect(routeMocks.unlink).not.toHaveBeenCalled();
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith({
      request: incoming,
      policy: { name: "gmailMutation" },
      ownerId
    });
  });

  it("preserves the legacy external-work unlink branch", async () => {
    const incoming = request("DELETE", {
      expectedLinkVersion: 3,
      idempotencyKey
    });
    const response = await DELETE(incoming, routeContext);

    expect(response.status).toBe(200);
    expect(routeMocks.unlink).toHaveBeenCalledWith(principal, {
      taskId,
      expectedLinkVersion: 3,
      idempotencyKey
    });
    expect(routeMocks.detachTaskSource).not.toHaveBeenCalled();
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith({
      request: incoming,
      policy: { name: "calendarMutation" },
      ownerId
    });
  });
});
