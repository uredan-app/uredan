import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@/lib/azure-devops-work-sync-service", () => ({
  createAzureDevOpsWorkSyncService: () => ({ run: mocks.run })
}));

import { GET } from "./route";

const url = "https://app.uredan.example/api/cron/sync-azure-devops-work-sources";
const secret = "azure-devops-work-sync-cron-secret";
const request = (value = secret, query = "") =>
  new Request(`${url}${query}`, { headers: { authorization: `Bearer ${value}` } });
const summary = {
  configured: true,
  attempted: 1,
  confirmed: 1,
  partial: 0,
  deferred: 0,
  failed: 0,
  items: 4,
  healthy: true
};

describe("Azure DevOps work-sync cron", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CRON_SECRET", secret);
    mocks.run.mockResolvedValue(summary);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("rejects missing, wrong, or non-bearer credentials before running", async () => {
    for (const candidate of [
      new Request(url),
      request("wrong-azure-devops-work-sync-cron-secret"),
      new Request(url, { headers: { authorization: `Basic ${secret}` } })
    ])
      expect((await GET(candidate)).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "short");
    expect((await GET(request("short"))).status).toBe(401);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("accepts no parameters and reports only aggregate counts", async () => {
    expect((await GET(request(secret, "?ownerId=forged"))).status).toBe(400);
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(summary);
    mocks.run.mockResolvedValue({ ...summary, confirmed: 0, failed: 1, healthy: false });
    expect((await GET(request())).status).toBe(503);
  });
});
