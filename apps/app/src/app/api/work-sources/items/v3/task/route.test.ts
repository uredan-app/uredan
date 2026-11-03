import { ApplicationError, createTrustedBrowserPrincipal } from "@uredan/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ runtime: vi.fn(), capture: vi.fn(), rate: vi.fn() }));
vi.mock("@/lib/work-source-application-server", () => ({
  getBrowserWorkSourceApplication: mocks.runtime
}));
vi.mock("@/lib/rate-limit", async (original) => ({
  ...(await original<typeof import("@/lib/rate-limit")>()),
  enforceRateLimit: mocks.rate
}));
import { POST } from "./route";
const ownerId = "b1000000-0000-4000-8000-000000000001",
  itemId = "b2000000-0000-4000-8000-000000000001";
const principal = createTrustedBrowserPrincipal(ownerId);
const origin = "https://app.uredan.test",
  url = `${origin}/api/work-sources/items/v3/task`;
const input = {
  provider: "azure_devops",
  itemId: "b2000000-0000-4000-8000-000000000002",
  destination: { kind: "braindump" },
  idempotencyKey: "b3000000-0000-4000-8000-000000000001"
};
function request(body: unknown = input, requestOrigin = origin, target = url) {
  return new Request(target, {
    method: "POST",
    headers: { origin: requestOrigin, "content-type": "application/json" },
    body: JSON.stringify(body)
  });
}
describe("provider-neutral capture v3 HTTP boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.runtime.mockResolvedValue({
      ownerId,
      principal,
      application: { createTaskV3: mocks.capture }
    });
    mocks.capture.mockResolvedValue({
      provider: "azure_devops",
      itemId,
      taskId: itemId,
      linkId: itemId,
      result: "created",
      requestedDestination: input.destination
    });
  });
  it("passes only the validated principal and canonical request, with a no-store mutation response", async () => {
    const incoming = request();
    const response = await POST(incoming);
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.capture).toHaveBeenCalledWith(principal, input);
    expect(mocks.rate).toHaveBeenCalledWith(
      expect.objectContaining({ request: incoming, ownerId })
    );
    mocks.capture.mockResolvedValue({
      provider: "azure_devops",
      itemId,
      taskId: itemId,
      linkId: itemId,
      result: "already_linked",
      requestedDestination: input.destination
    });
    expect((await POST(request())).status).toBe(200);
  });
  it("rejects foreign origin before resolving the owner", async () => {
    expect((await POST(request(input, "https://attacker.test"))).status).toBe(403);
    expect(mocks.runtime).not.toHaveBeenCalled();
    expect(mocks.capture).not.toHaveBeenCalled();
  });
  it.each([
    { ownerId },
    { captureHandle: "signed-local-authority" },
    { connectionId: itemId },
    { itemId: "7" },
    { externalUrl: "https://dev.azure.com/contoso/Planner/_workitems/edit/7" },
    { destination: { kind: "completed" } },
    { taskDraft: { priority: "high" } }
  ])("rejects caller authority and incompatible input %j", async (extra) => {
    const response = await POST(request({ ...input, ...extra }));
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.capture).not.toHaveBeenCalled();
  });
  it("requires bounded JSON, valid UTF-8 and an exact query-free route", async () => {
    const bodies: Array<[BodyInit, string]> = [
      ["x".repeat(131073), "application/json"],
      ["{bad", "application/json"],
      [JSON.stringify(input), "text/plain"],
      [new Uint8Array([0xff]), "application/json"]
    ];
    for (const [body, type] of bodies)
      expect(
        (
          await POST(
            new Request(url, { method: "POST", headers: { origin, "content-type": type }, body })
          )
        ).status
      ).toBe(400);
    expect((await POST(request(input, origin, `${url}?ownerId=${ownerId}`))).status).toBe(400);
    expect(mocks.capture).not.toHaveBeenCalled();
  });
  it("bounds a stalled body read and rolls back no local mutation", async () => {
    vi.useFakeTimers();
    try {
      const incoming = new Request(url, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: new ReadableStream({ start() {} }),
        duplex: "half"
      } as RequestInit);
      const response = POST(incoming);
      await vi.advanceTimersByTimeAsync(10_001);
      expect((await response).status).toBe(400);
      expect(mocks.capture).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it.each([
    ["READ_ONLY", 403],
    ["CONFLICT", 409],
    ["RATE_LIMITED", 429],
    ["UNAVAILABLE", 503]
  ] as const)("returns bounded %s errors without provider content", async (code, status) => {
    mocks.capture.mockRejectedValue(
      new ApplicationError(code, "raw-provider-secret-and-task-content", { retryAfterSeconds: 60 })
    );
    const response = await POST(request());
    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain("raw-provider");
    expect(response.headers.get("cache-control")).toBe("no-store");
    if (code === "RATE_LIMITED") expect(response.headers.get("retry-after")).toBe("60");
  });
});
