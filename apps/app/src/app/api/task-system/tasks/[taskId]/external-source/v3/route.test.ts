import { ApplicationError, createTrustedBrowserPrincipal } from "@uredan/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runtime: vi.fn(),
  read: vi.fn(),
  detach: vi.fn(),
  rate: vi.fn()
}));
vi.mock("@/lib/work-source-application-server", () => ({
  getBrowserWorkSourceApplication: mocks.runtime
}));
vi.mock("@/lib/rate-limit", async (original) => ({
  ...(await original<typeof import("@/lib/rate-limit")>()),
  enforceRateLimit: mocks.rate
}));
import { DELETE, GET } from "./route";
const ownerId = "b1000000-0000-4000-8000-000000000001";
const taskId = "b2000000-0000-4000-8000-000000000001";
const linkId = "b3000000-0000-4000-8000-000000000001";
const idempotencyKey = "b5000000-0000-4000-8000-000000000001";
const principal = createTrustedBrowserPrincipal(ownerId);
const context = { params: Promise.resolve({ taskId }) };
const url = `https://app.uredan.test/api/task-system/tasks/${taskId}/external-source/v3`;
function request(method: string, payload?: unknown, origin = "https://app.uredan.test") {
  return new Request(url, {
    method,
    headers: { origin, "content-type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload)
  });
}
describe("task source v2 HTTP boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.runtime.mockResolvedValue({
      ownerId,
      principal,
      application: { listTaskSourcesV3: mocks.read, detachTaskSourceV3: mocks.detach }
    });
    mocks.read.mockResolvedValue({ taskId, sources: [] });
    mocks.detach.mockResolvedValue({ taskId, linkId, detached: true });
  });
  it("reads with the validated owner principal and keeps responses uncached", async () => {
    const incoming = request("GET");
    const response = await GET(incoming, context);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ taskId, sources: [] });
    expect(mocks.read).toHaveBeenCalledWith(principal, { taskId });
    expect(mocks.rate).toHaveBeenCalledWith(
      expect.objectContaining({ request: incoming, ownerId })
    );
  });
  it("binds exact detach to the route task and same-origin request", async () => {
    const response = await DELETE(
      request("DELETE", { linkId, idempotencyKey, expectedLinkVersion: 1 }),
      context
    );
    expect(response.status).toBe(200);
    expect(mocks.detach).toHaveBeenCalledWith(principal, {
      taskId,
      linkId,
      idempotencyKey,
      expectedLinkVersion: 1
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("rejects foreign origin before resolving an owner", async () => {
    expect(
      (
        await DELETE(
          request(
            "DELETE",
            { linkId, idempotencyKey, expectedLinkVersion: 1 },
            "https://attacker.test"
          ),
          context
        )
      ).status
    ).toBe(403);
    expect(mocks.runtime).not.toHaveBeenCalled();
    expect(mocks.detach).not.toHaveBeenCalled();
  });
  it.each([
    { ownerId },
    { taskId },
    { externalUrl: "https://linear.app/forged/issue/SYN-1" },
    { expectedLinkVersion: 0 }
  ])("rejects caller authority or malformed link version %j", async (extra) => {
    const response = await DELETE(
      request("DELETE", { linkId, idempotencyKey, expectedLinkVersion: 1, ...extra }),
      context
    );
    expect(response.status).toBe(400);
    expect(mocks.detach).not.toHaveBeenCalled();
  });
  it("rejects oversized, malformed and unknown query requests", async () => {
    for (const value of ["x".repeat(9000), "{bad"]) {
      const response = await DELETE(
        new Request(url, {
          method: "DELETE",
          headers: { origin: "https://app.uredan.test", "content-type": "application/json" },
          body: value
        }),
        context
      );
      expect(response.status).toBe(400);
    }
    expect((await GET(new Request(url + "?ownerId=foreign"), context)).status).toBe(400);
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.detach).not.toHaveBeenCalled();
  });
  it.each([
    ["READ_ONLY", 403],
    ["CONFLICT", 409],
    ["NOT_FOUND", 404],
    ["UNAVAILABLE", 503]
  ] as const)("returns safe %s failures without provider content", async (code, status) => {
    mocks.detach.mockRejectedValueOnce(new ApplicationError(code, "Private issue body and token"));
    const response = await DELETE(
      request("DELETE", { linkId, idempotencyKey, expectedLinkVersion: 1 }),
      context
    );
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain("Private");
  });
});
