import type * as RateLimitModule from "@/lib/rate-limit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getReadableBrowserTaskApplication: vi.fn(),
  suggest: vi.fn()
}));

vi.mock("@/lib/task-application-server", () => ({
  getReadableBrowserTaskApplication: routeMocks.getReadableBrowserTaskApplication
}));

vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof RateLimitModule>()),
  enforceRateLimit: routeMocks.enforceRateLimit
}));

import { POST } from "./route";

const principal = { ownerId: "owner-1", source: "browser" as const, scopes: new Set<string>() };
const browser = { application: { suggest: routeMocks.suggest }, principal };

function request(body: unknown, origin = "https://app.uredan.example"): Request {
  return new Request("https://app.uredan.example/api/task-system/tasks/suggestions", {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body)
  });
}

describe("POST /api/task-system/tasks/suggestions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.getReadableBrowserTaskApplication.mockResolvedValue(browser);
  });

  it("rate-limits and delegates the owner-scoped suggestion without caching", async () => {
    const input = {
      kind: "duration",
      taskId: "11111111-1111-4111-8111-111111111111",
      expectedVersion: 3
    };
    routeMocks.suggest.mockResolvedValue({
      suggestion: { ...input, taskVersion: 3, minutes: 45 }
    });

    const response = await POST(request(input));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "owner-1" })
    );
    expect(routeMocks.suggest).toHaveBeenCalledWith(principal, input);
  });

  it("rejects cross-origin generation before resolving account data", async () => {
    const response = await POST(request({ kind: "duration" }, "https://attacker.example"));

    expect(response.status).toBe(403);
    expect(routeMocks.getReadableBrowserTaskApplication).not.toHaveBeenCalled();
    expect(routeMocks.suggest).not.toHaveBeenCalled();
  });
});
