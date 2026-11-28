import type * as DbModule from "@uredan/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@uredan/db", async (original) => ({
  ...(await original<typeof DbModule>()),
  createTaskSyncRetentionRepository: () => mocks
}));

import { GET } from "./route";

const secret = "synthetic-cron-sync-retention-secret-00001";
const url = "https://app.uredan.example/api/cron/purge-sync-history";
const previous = { ...process.env };
const request = (path = url, authorization = `Bearer ${secret}`) =>
  new Request(path, { headers: { authorization } });
const summary = {
  enrolled: 1,
  attempted: 3,
  processed: 3,
  failed: 0,
  prunedTaskChanges: 420,
  prunedEntityChanges: 0,
  prunedSyncReceipts: 17,
  backlogLimited: false,
  pendingOwners: 0,
  healthy: true
};

beforeEach(() => {
  process.env.CRON_SECRET = secret;
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.run.mockResolvedValue(summary);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
  Object.assign(process.env, previous);
});

describe("scheduled sync history retention route", () => {
  it.each(["", secret, "Bearer wrong-value", "Bearer synthetic-cron-sync-retention-secret-00002"])(
    "rejects authentication %j without touching the database",
    async (authorization) => {
      const response = await GET(request(url, authorization));
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(mocks.run).not.toHaveBeenCalled();
    }
  );

  it("rejects a missing or short configured secret", async () => {
    for (const value of [undefined, "short"]) {
      if (value) process.env.CRON_SECRET = value;
      else delete process.env.CRON_SECRET;
      expect((await GET(request())).status).toBe(401);
    }
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("rejects owner or limit overrides before running", async () => {
    const response = await GET(request(`${url}?ownerId=91000000-0000-4000-8000-000000000001`));
    expect(response.status).toBe(400);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("runs bounded retention and records only aggregate counts", async () => {
    const info = vi.mocked(console.info);
    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual(summary);
    expect(mocks.run).toHaveBeenCalledWith();
    const record = info.mock.calls
      .flat()
      .find(
        (value): value is Record<string, unknown> =>
          typeof value === "object" && value !== null && "event" in value
      );
    expect(record).toMatchObject({
      event: "route_request",
      job: "purge-sync-history",
      status: 200,
      attempted: 3,
      processed: 3,
      failed: 0,
      healthy: true,
      prunedTaskChanges: 420,
      prunedSyncReceipts: 17,
      redactedFieldCount: 0
    });
  });

  it("reports an unhealthy run so alerting can see owner failures", async () => {
    mocks.run.mockResolvedValue({ ...summary, failed: 1, processed: 2, healthy: false });
    const response = await GET(request());
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ failed: 1, healthy: false });
  });
});
