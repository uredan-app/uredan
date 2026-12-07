import type * as DbModule from "@uredan/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  dueWorkWakeup: vi.fn(),
  signalDueWork: vi.fn(),
  claimDueOwners: vi.fn(),
  purgeExpired: vi.fn(),
  completeOwner: vi.fn(),
  backlog: vi.fn()
}));
vi.mock("@uredan/db", async (original) => ({
  ...(await original<typeof DbModule>()),
  createLinearMaintenanceRepository: () => mocks
}));
vi.mock("@/lib/due-work-wakeup", () => ({
  dueWorkWakeup: mocks.dueWorkWakeup,
  signalDueWork: mocks.signalDueWork
}));
import { GET } from "./route";
const owner = "91000000-0000-4000-8000-000000000001";
const token = "92000000-0000-4000-8000-000000000001";
const secret = "synthetic-cron-linear-retention-secret-0001";
const url = "https://app.uredan.example/api/cron/purge-linear-retention";
const previous = { ...process.env };
const request = (path = url, authorization = `Bearer ${secret}`) =>
  new Request(path, { headers: { authorization } });
beforeEach(() => {
  process.env.CRON_SECRET = secret;
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.dueWorkWakeup.mockResolvedValue({ kind: "direct" });
  mocks.claimDueOwners.mockResolvedValue([{ ownerId: owner, claimToken: token }]);
  mocks.purgeExpired.mockResolvedValue({
    skipped: false,
    expiredOAuthTransactions: 4,
    expiredObservations: 2,
    expiredUnlinkedMetadata: 1
  });
  mocks.completeOwner.mockResolvedValue(true);
  mocks.backlog.mockResolvedValue({
    pendingOwners: 0,
    backlogLimited: false,
    oldestPendingSeconds: 0
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
  Object.assign(process.env, previous);
});
describe("authenticated scheduled Linear retention route/application", () => {
  it.each(["", secret, "Bearer wrong-value", "Bearer synthetic-cron-linear-retention-secret-0002"])(
    "rejects invalid authentication %s without database access",
    async (authorization) => {
      const response = await GET(request(url, authorization));
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-request-id")).toBeTruthy();
      expect(mocks.claimDueOwners).not.toHaveBeenCalled();
      expect(mocks.dueWorkWakeup).not.toHaveBeenCalled();
    }
  );
  it("rejects missing/unsafe configuration", async () => {
    for (const value of [undefined, "short"]) {
      if (value) process.env.CRON_SECRET = value;
      else delete process.env.CRON_SECRET;
      expect((await GET(request())).status).toBe(401);
    }
    expect(mocks.claimDueOwners).not.toHaveBeenCalled();
  });
  it("rejects owner/limit overrides before maintenance", async () => {
    expect((await GET(request(`${url}?ownerId=${owner}&limit=500`))).status).toBe(400);
    expect(mocks.claimDueOwners).not.toHaveBeenCalled();
    expect(mocks.dueWorkWakeup).not.toHaveBeenCalled();
  });
  it("reports idle without constructing the database worker", async () => {
    mocks.dueWorkWakeup.mockResolvedValue({ kind: "idle" });
    const response = await GET(request());
    expect(await response.json()).toEqual({ skipped: true });
    expect(mocks.claimDueOwners).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalledWith(
      "route_request",
      expect.objectContaining({ database: "skipped", phase: "idle" })
    );
  });
  it("checkpoints an empty repair and keeps the fast cadence on real demand", async () => {
    const checkpoint = vi.fn();
    mocks.dueWorkWakeup.mockResolvedValue({ kind: "repair", checkpoint });
    mocks.claimDueOwners.mockResolvedValueOnce([]);
    expect((await GET(request())).status).toBe(200);
    expect(checkpoint).toHaveBeenCalledOnce();
    expect(mocks.signalDueWork).not.toHaveBeenCalled();
    expect((await GET(request())).status).toBe(200);
    expect(checkpoint).toHaveBeenCalledOnce();
    expect(mocks.signalDueWork).toHaveBeenCalledExactlyOnceWith(
      "purge-linear-retention",
      expect.any(Date)
    );
  });
  it("runs through the trusted application with absent provider keys/default-off gates", async () => {
    for (const key of Object.keys(process.env))
      if (key.startsWith("UREDAN_LINEAR_")) delete process.env[key];
    process.env.UREDAN_LINEAR_ENABLED = "false";
    const response = await GET(request());
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toMatchObject({
      processed: 1,
      expiredOAuthTransactions: 4,
      expiredObservations: 2,
      expiredUnlinkedMetadata: 1,
      healthy: true
    });
    expect(mocks.claimDueOwners).toHaveBeenCalledWith(4);
    expect(mocks.purgeExpired).toHaveBeenCalledWith(owner, 100);
    expect(mocks.completeOwner).toHaveBeenCalledWith(owner, token);
    expect(console.info).toHaveBeenCalledWith(
      "route_request",
      expect.objectContaining({
        provider: "linear",
        job: "purge-linear-retention",
        expiredOAuthTransactions: 4,
        oldestPendingSeconds: 0,
        ownerHash: null
      })
    );
    expect(JSON.stringify(result)).not.toContain(owner);
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain(token);
  });
  it("reports per-owner failure without leaking its error", async () => {
    mocks.purgeExpired.mockRejectedValue(new Error("private verifier and source payload"));
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ failed: 1, healthy: false });
    expect(mocks.signalDueWork).toHaveBeenCalledOnce();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private");
  });
  it("reports overdue backlog even after a successful batch", async () => {
    mocks.backlog.mockResolvedValue({
      pendingOwners: 2,
      backlogLimited: false,
      oldestPendingSeconds: 86400
    });
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ processed: 1, pendingOwners: 2, healthy: false });
  });
  it("keeps an unrecoverable queue/database failure generic and uncacheable", async () => {
    mocks.claimDueOwners.mockRejectedValue(new Error("private OAuth ciphertext"));
    const response = await GET(request());
    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Something went wrong. Please try again." });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private");
  });
});
