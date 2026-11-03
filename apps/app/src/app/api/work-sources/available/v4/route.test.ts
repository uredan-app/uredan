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
const resource = "22222222-2222-4222-8222-222222222222";
const principal = { source: "browser" };
const request = (query: string) =>
  new Request(`https://app.uredan.test/api/work-sources/available/v4?${query}`);
describe("Available work v4 browser adapter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.runtime.mockResolvedValue({
      ownerId: owner,
      principal,
      application: { listAvailableV4: mocks.list }
    });
    mocks.list.mockResolvedValue({
      provider: "azure_devops",
      items: [],
      nextCursor: null,
      sourcesConfigured: true,
      facets: {}
    });
  });
  it("passes Azure DevOps refinements as opaque Uredan resource IDs", async () => {
    const response = await GET(
      request(
        `provider=azure_devops&organizationId=${resource}&projectId=${resource}&itemKind=work_item&workItemType=Bug&state=proposed&relationship=author&pageSize=25`
      )
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.list).toHaveBeenCalledWith(principal, {
      provider: "azure_devops",
      organizationId: resource,
      projectId: resource,
      itemKind: "work_item",
      workItemType: "Bug",
      state: "proposed",
      relationship: "author",
      pageSize: 25
    });
    expect(mocks.limit).toHaveBeenCalledWith(expect.objectContaining({ ownerId: owner }));
  });
  it("keeps GitHub and Linear v3 refinements in the additive contract", async () => {
    expect((await GET(request("provider=github&itemKind=discussion"))).status).toBe(200);
    expect(mocks.list).toHaveBeenLastCalledWith(principal, {
      provider: "github",
      itemKind: "discussion",
      pageSize: 50
    });
    expect((await GET(request("provider=linear&subIssues=parents"))).status).toBe(200);
    expect(mocks.list).toHaveBeenLastCalledWith(
      principal,
      expect.objectContaining({ provider: "linear", subIssues: "parents" })
    );
  });
  it.each([
    "provider=azure_devops&ownerId=forged",
    "provider=azure_devops&organizationId=contoso",
    "provider=azure_devops&wiql=select",
    "provider=azure_devops&teamId=forged",
    "provider=azure_devops&itemKind=pull_request&workItemType=Bug",
    "provider=azure_devops&itemKind=work_item&state=draft",
    `provider=azure_devops&itemKind=work_item&repositoryId=${resource}`,
    "provider=azure_devops&pageSize=101",
    "provider=github&organizationId=forged",
    "provider=azure_devops&provider=github"
  ])("rejects malformed or cross-provider query %s", async (query) => {
    const response = await GET(request(query));
    expect(response.status).toBe(400);
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("reports cursor conflict and provider unavailability without leaking raw messages", async () => {
    mocks.list.mockRejectedValue(new ApplicationError("CONFLICT", "raw secret provider detail"));
    const conflict = await GET(request("provider=azure_devops"));
    expect(conflict.status).toBe(409);
    expect(await conflict.text()).not.toContain("secret");
    mocks.list.mockRejectedValue(new ApplicationError("UNAVAILABLE", "raw provider detail"));
    expect((await GET(request("provider=azure_devops"))).status).toBe(503);
  });
});
