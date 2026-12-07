import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cronMocks = vi.hoisted(() => ({
  dueWorkWakeup: vi.fn(),
  hasScheduledRefreshDueBy: vi.fn(),
  enforceRateLimit: vi.fn(),
  maintenance: vi.fn(),
  reconcileDue: vi.fn(),
  rollout: vi.fn()
}));

vi.mock("@/lib/github-work-source-service", () => ({
  createGithubWorkSourceService: () => ({
    maintenance: cronMocks.maintenance,
    reconcileDue: cronMocks.reconcileDue,
    hasScheduledRefreshDueBy: cronMocks.hasScheduledRefreshDueBy
  })
}));
vi.mock("@/lib/due-work-wakeup", () => ({ dueWorkWakeup: cronMocks.dueWorkWakeup }));
vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/rate-limit")>();
  return { ...original, enforceRateLimit: cronMocks.enforceRateLimit };
});
vi.mock("@/lib/work-source-config", () => ({
  resolveWorkSourceRolloutState: cronMocks.rollout
}));

import { GET } from "./route";

const url = "https://app.uredan.example/api/cron/sync-github-work-sources";

function request(secret = "work-source-cron-secret"): Request {
  return new Request(url, { headers: { authorization: `Bearer ${secret}` } });
}

describe("GitHub work-source reconciliation cron", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CRON_SECRET", "work-source-cron-secret");
    cronMocks.dueWorkWakeup.mockResolvedValue({ kind: "direct" });
    cronMocks.enforceRateLimit.mockResolvedValue(undefined);
    cronMocks.maintenance.mockResolvedValue({
      expiredDeliveries: 1,
      expiredMutationReceipts: 2,
      expiredUnlinkedItems: 3
    });
    cronMocks.reconcileDue.mockResolvedValue({ claimed: 2, synced: 2, failed: 0 });
    cronMocks.rollout.mockReturnValue({ enabled: true, available: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("rejects missing or incorrect bearer authorization before touching storage", async () => {
    for (const candidate of [
      new Request(url),
      request("wrong-work-source-cron-secret"),
      new Request(url, { headers: { authorization: "Basic work-source-cron-secret" } })
    ]) {
      expect((await GET(candidate)).status).toBe(401);
    }
    expect(cronMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(cronMocks.maintenance).not.toHaveBeenCalled();
    expect(cronMocks.dueWorkWakeup).not.toHaveBeenCalled();
  });

  it("skips the database-backed rate limiter and worker while idle", async () => {
    cronMocks.dueWorkWakeup.mockResolvedValue({ kind: "idle" });
    const response = await GET(request());
    expect(await response.json()).toEqual({ skipped: true });
    expect(cronMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(cronMocks.maintenance).not.toHaveBeenCalled();
    expect(cronMocks.reconcileDue).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "checks future eligibility before checkpointing (due: %s)",
    async (due) => {
      const now = Date.parse("2026-12-07T06:00:25Z");
      const repairAt = new Date("2026-12-07T06:10:00Z");
      vi.spyOn(Date, "now").mockReturnValue(now);
      cronMocks.reconcileDue.mockResolvedValue({ claimed: 0, synced: 0, failed: 0 });
      cronMocks.maintenance.mockResolvedValue({
        expiredDeliveries: 0,
        expiredMutationReceipts: 0,
        expiredUnlinkedItems: 0
      });
      cronMocks.hasScheduledRefreshDueBy.mockResolvedValue(due);
      const checkpoint = vi.fn(async (snapshot: (deadline: Date) => Promise<Date | null>) => {
        expect(await snapshot(repairAt)).toEqual(due ? new Date(now) : null);
      });
      cronMocks.dueWorkWakeup.mockResolvedValue({ kind: "repair", checkpoint });
      expect((await GET(request())).status).toBe(200);
      expect(checkpoint).toHaveBeenCalledOnce();
      expect(cronMocks.hasScheduledRefreshDueBy).toHaveBeenCalledWith(repairAt);
    }
  );

  it("runs retention while provider reconciliation is disabled", async () => {
    cronMocks.rollout.mockReturnValue({ enabled: true, available: false });

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ reconciliation: { skipped: true } });
    expect(cronMocks.maintenance).toHaveBeenCalledOnce();
    expect(cronMocks.reconcileDue).not.toHaveBeenCalled();
  });

  it("runs one bounded owner-fair reconciliation batch and reports aggregate health", async () => {
    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(cronMocks.enforceRateLimit).toHaveBeenCalledOnce();
    expect(cronMocks.reconcileDue).toHaveBeenCalledWith(8);
    expect(await response.json()).toMatchObject({
      reconciliation: { claimed: 2, synced: 2, failed: 0 },
      health: { healthy: true }
    });
  });

  it("fails aggregate health when any claimed refresh fails", async () => {
    const checkpoint = vi.fn();
    cronMocks.dueWorkWakeup.mockResolvedValue({ kind: "scheduled", checkpoint });
    cronMocks.reconcileDue.mockResolvedValue({ claimed: 2, synced: 1, failed: 1 });

    const response = await GET(request());

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ health: { healthy: false } });
    expect(checkpoint).not.toHaveBeenCalled();
  });
});
