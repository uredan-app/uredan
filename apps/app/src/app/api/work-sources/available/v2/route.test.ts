import type * as RateLimitModule from "@/lib/rate-limit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getBrowserWorkSourceApplication: vi.fn(),
  listAvailableV2: vi.fn()
}));

vi.mock("@/lib/work-source-application-server", () => ({
  getBrowserWorkSourceApplication: routeMocks.getBrowserWorkSourceApplication
}));
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof RateLimitModule>()),
  enforceRateLimit: routeMocks.enforceRateLimit
}));

import { GET } from "./route";

const principal = { source: "browser" as const };
const facets = {
  organizations: ["uredan-app"],
  repositories: [{ owner: "uredan-app", name: "uredan", sourceContainer: "uredan-app/uredan" }]
};

describe("available work v2 route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.getBrowserWorkSourceApplication.mockResolvedValue({
      ownerId: "11111111-1111-4111-8111-111111111111",
      principal,
      application: { listAvailableV2: routeMocks.listAvailableV2 }
    });
    routeMocks.listAvailableV2.mockResolvedValue({
      items: [],
      nextCursor: null,
      sourcesConfigured: true,
      facets
    });
  });

  it("passes every refinement through the versioned application capability", async () => {
    const response = await GET(
      new Request(
        "https://app.uredan.example/api/work-sources/available/v2?sourceOrganization=uredan-app&sourceContainer=uredan-app%2Furedan&lifecycleState=draft&updatedAfter=2026-08-18T12%3A00%3A00.000Z&relationship=author&pageSize=25"
      )
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.listAvailableV2).toHaveBeenCalledWith(principal, {
      sourceOrganization: "uredan-app",
      sourceContainer: "uredan-app/uredan",
      lifecycleState: "draft",
      updatedAfter: "2026-08-18T12:00:00.000Z",
      relationship: "author",
      pageSize: 25
    });
    await expect(response.json()).resolves.toMatchObject({ facets });
  });

  it("rejects malformed date filters before discovery", async () => {
    const response = await GET(
      new Request("https://app.uredan.example/api/work-sources/available/v2?updatedAfter=yesterday")
    );

    expect(response.status).toBe(400);
    expect(routeMocks.listAvailableV2).not.toHaveBeenCalled();
  });
});
