import { ApplicationError } from "@uredan/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ runtime: vi.fn(), limit: vi.fn(), list: vi.fn() }));
vi.mock("@/lib/work-source-application-server", () => ({
  getBrowserWorkSourceApplication: mocks.runtime
}));
vi.mock("@/lib/rate-limit", async (original) => ({
  ...(await original<typeof import("@/lib/rate-limit")>()),
  enforceRateLimit: mocks.limit
}));
vi.mock("@/lib/route-telemetry", () => ({
  annotateRouteTelemetryOwner: vi.fn(),
  withRouteTelemetry:
    (_config: unknown, handler: (request: Request) => Promise<Response>) =>
    async (request: Request) => {
      const response = await handler(request);
      response.headers.set("cache-control", "no-store");
      return response;
    }
}));
import { GET } from "./route";
const owner = "11111111-1111-4111-8111-111111111111";
const principal = { source: "browser" };
const request = (query: string) =>
  new Request(`https://app.uredan.test/api/work-sources/available/v3?${query}`);
describe("Available work v3 browser adapter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.runtime.mockResolvedValue({
      ownerId: owner,
      principal,
      application: { listAvailableV3: mocks.list }
    });
    mocks.list.mockResolvedValue({
      provider: "linear",
      items: [],
      nextCursor: null,
      sourcesConfigured: true,
      facets: {}
    });
  });
  it("passes normalized Linear refinements to the same application with a trusted owner limit", async () => {
    const response = await GET(
      request(
        `provider=linear&workspaceId=${owner}&teamId=${owner}&subIssues=sub_issues&state=triage&includeArchived=true&pageSize=25`
      )
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.list).toHaveBeenCalledWith(principal, {
      provider: "linear",
      workspaceId: owner,
      teamId: owner,
      subIssues: "sub_issues",
      state: "triage",
      includeArchived: true,
      unprojectedOnly: false,
      pageSize: 25
    });
    expect(mocks.limit).toHaveBeenCalledWith(expect.objectContaining({ ownerId: owner }));
  });
  it("preserves GitHub v2 refinements in the additive contract", async () => {
    expect(
      (await GET(request("provider=github&sourceOrganization=uredan-app&itemKind=discussion")))
        .status
    ).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith(principal, {
      provider: "github",
      sourceOrganization: "uredan-app",
      itemKind: "discussion",
      pageSize: 50
    });
  });
  it.each([
    "provider=linear&ownerId=forged",
    "provider=linear&sourceContainer=private",
    "provider=github&teamId=forged",
    "provider=linear&includeArchived=1",
    "provider=linear&pageSize=101",
    "provider=linear&provider=github",
    "provider=linear&itemKind=project&subIssues=parents",
    "provider=linear&updatedAfter=yesterday"
  ])("rejects malformed/cross-provider query %s", async (query) => {
    const response = await GET(request(query));
    expect(response.status).toBe(400);
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("reports cursor conflict and provider unavailability without leaking raw messages", async () => {
    mocks.list.mockRejectedValue(new ApplicationError("CONFLICT", "raw secret provider detail"));
    const conflict = await GET(request("provider=linear"));
    expect(conflict.status).toBe(409);
    expect(await conflict.text()).not.toContain("secret");
    mocks.list.mockRejectedValue(new ApplicationError("UNAVAILABLE", "raw provider detail"));
    expect((await GET(request("provider=linear"))).status).toBe(503);
  });
});
