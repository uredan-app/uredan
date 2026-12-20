import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cronMocks = vi.hoisted(() => ({
  dueWorkWakeup: vi.fn(),
  enforceRateLimit: vi.fn(),
  createService: vi.fn(),
  keyRetirement: vi.fn(),
  maintenance: vi.fn(),
  operationalHealth: vi.fn(),
  rediscoverConnections: vi.fn(),
  renewWatches: vi.fn(),
  rollout: vi.fn(),
  syncDue: vi.fn()
}));

vi.mock("@/lib/calendar-integration-config", () => ({
  resolveCalendarIntegrationRolloutState: cronMocks.rollout
}));

vi.mock("@/lib/calendar-integration-service", () => ({
  createCalendarIntegrationService: () => {
    cronMocks.createService();
    return {
      keyRetirement: cronMocks.keyRetirement,
      maintenance: cronMocks.maintenance,
      operationalHealth: cronMocks.operationalHealth,
      rediscoverConnections: cronMocks.rediscoverConnections,
      renewWatches: cronMocks.renewWatches,
      syncDue: cronMocks.syncDue
    };
  }
}));

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/rate-limit")>();
  return { ...original, enforceRateLimit: cronMocks.enforceRateLimit };
});

vi.mock("@/lib/due-work-wakeup", () => ({
  dueWorkWakeup: cronMocks.dueWorkWakeup
}));

import { GET } from "./route";

const url = "https://app.uredan.test/api/cron/sync-calendar-integrations";

function request(secret = "calendar-cron-secret"): Request {
  return new Request(url, { headers: { authorization: `Bearer ${secret}` } });
}

function retirementRequest(scope: string): Request {
  return new Request(`${url}?key-retirement=${scope}`, {
    headers: { authorization: "Bearer calendar-cron-secret" }
  });
}

describe("calendar synchronization cron", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cronMocks.dueWorkWakeup.mockResolvedValue({ kind: "direct" });
    vi.stubEnv("CRON_SECRET", "calendar-cron-secret");
    cronMocks.enforceRateLimit.mockResolvedValue(undefined);
    cronMocks.maintenance.mockResolvedValue({
      retention: { observations: 1, watchChannels: 0 },
      keyRotation: {
        rotation: { attempted: 0 },
        configured: true,
        ready: true,
        credential: { ready: true },
        identity: { ready: true }
      }
    });
    cronMocks.keyRetirement.mockResolvedValue({
      retention: { observations: 1, watchChannels: 0 },
      keyRotation: {
        configured: true,
        ready: true,
        credential: { ready: true },
        identity: { ready: true }
      }
    });
    cronMocks.operationalHealth.mockResolvedValue({
      selectedSources: 1,
      dueSources: 0,
      oldestDueAgeSeconds: null,
      unconfirmedSources: 0,
      oldestUnconfirmedAgeSeconds: null,
      p50FreshnessAgeSeconds: 30,
      p95FreshnessAgeSeconds: 30,
      openCircuits: 0,
      staleSources: 0,
      reconnectRequiredSources: 0,
      unavailableSources: 0,
      storageLimitedSources: 0
    });
    cronMocks.rediscoverConnections.mockResolvedValue({
      claimed: 1,
      discovered: 1,
      skipped: 0,
      failed: 0
    });
    cronMocks.rollout.mockReturnValue({ enabled: true, available: true });
    cronMocks.syncDue.mockResolvedValue({
      claimed: 1,
      synced: 1,
      failed: 0,
      observations: 2,
      watchSetup: { attempted: 0, created: 0, failed: 0 }
    });
    cronMocks.renewWatches.mockResolvedValue({ due: 0, renewed: 0, failed: 0 });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("skips the database rate limiter and all Calendar workers while idle", async () => {
    cronMocks.dueWorkWakeup.mockResolvedValue({ kind: "idle" });

    const response = await GET(request());
    await expect(response.json()).resolves.toEqual({ skipped: true });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(cronMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(cronMocks.createService).not.toHaveBeenCalled();
  });

  it("runs explicit key retirement even when the automatic schedule is idle", async () => {
    cronMocks.dueWorkWakeup.mockResolvedValue({ kind: "idle" });

    expect((await GET(retirementRequest("all"))).status).toBe(200);
    expect(cronMocks.dueWorkWakeup).not.toHaveBeenCalled();
    expect(cronMocks.keyRetirement).toHaveBeenCalledOnce();
  });

  it("rejects unauthenticated calls before rate limiting or maintenance", async () => {
    const response = await GET(request("wrong"));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(cronMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(cronMocks.maintenance).not.toHaveBeenCalled();
  });

  it("always runs retention but skips provider work behind the kill switch", async () => {
    cronMocks.rollout.mockReturnValue({ enabled: true, available: false });
    const response = await GET(request());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ sync: { skipped: true } });
    expect(cronMocks.enforceRateLimit).toHaveBeenCalledOnce();
    expect(cronMocks.maintenance).toHaveBeenCalledOnce();
    expect(cronMocks.rediscoverConnections).not.toHaveBeenCalled();
    expect(cronMocks.syncDue).not.toHaveBeenCalled();
    expect(cronMocks.renewWatches).not.toHaveBeenCalled();
    expect(cronMocks.operationalHealth).not.toHaveBeenCalled();
  });

  it("runs bounded sync and watch renewal after maintenance when available", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(cronMocks.rediscoverConnections).toHaveBeenCalledWith(4);
    expect(cronMocks.syncDue).toHaveBeenCalledWith(8);
    expect(cronMocks.renewWatches).toHaveBeenCalledWith(2);
    expect(cronMocks.keyRetirement).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({
      sync: { claimed: 1, synced: 1 },
      watches: { due: 0 },
      health: { healthy: true, reasons: [] },
      operational: { selectedSources: 1 }
    });
  });

  it.each([
    { discoveries: 4, syncs: 3, renewals: 0 },
    { discoveries: 3, syncs: 8, renewals: 0 },
    { discoveries: 3, syncs: 3, renewals: 2 }
  ])(
    "keeps the next minute active after a full batch ($discoveries/$syncs/$renewals)",
    async ({ discoveries, syncs, renewals }) => {
      const checkpoint = vi.fn();
      cronMocks.dueWorkWakeup.mockResolvedValue({ kind: "scheduled", checkpoint });
      cronMocks.rediscoverConnections.mockResolvedValueOnce({ claimed: discoveries, failed: 0 });
      cronMocks.syncDue.mockResolvedValueOnce({
        claimed: syncs,
        failed: 0,
        watchSetup: { failed: 0 }
      });
      cronMocks.renewWatches.mockResolvedValueOnce({ due: renewals, failed: 0 });
      expect((await GET(request())).status).toBe(200);
      expect(checkpoint).not.toHaveBeenCalled();

      // The following tick can checkpoint once all three queues are below their caps.
      expect((await GET(request())).status).toBe(200);
      expect(checkpoint).toHaveBeenCalledOnce();
    }
  );

  it("returns content-free unhealthy status for alertable failures and backlog", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    cronMocks.syncDue.mockResolvedValueOnce({
      claimed: 1,
      synced: 0,
      failed: 1,
      skipped: 0,
      observations: 0,
      watchSetup: { attempted: 1, created: 0, failed: 1 }
    });
    cronMocks.operationalHealth.mockResolvedValueOnce({
      selectedSources: 2,
      dueSources: 1,
      oldestDueAgeSeconds: 901,
      unconfirmedSources: 1,
      oldestUnconfirmedAgeSeconds: 1_801,
      p50FreshnessAgeSeconds: 600,
      p95FreshnessAgeSeconds: 1_801,
      openCircuits: 1,
      staleSources: 0,
      reconnectRequiredSources: 0,
      unavailableSources: 2,
      storageLimitedSources: 1
    });
    cronMocks.maintenance.mockResolvedValueOnce({
      retention: { observations: 0, watchChannels: 0, oldestStaleSourceAgeSeconds: 301 },
      keyRotation: { configured: true }
    });

    const response = await GET(request());
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      health: {
        healthy: false,
        reasons: [
          "sync_failures",
          "watch_setup_failures",
          "due_backlog",
          "freshness_slo",
          "initial_sync_backlog",
          "open_circuits",
          "storage_limit",
          "retention_backlog"
        ]
      }
    });
    expect(error).toHaveBeenCalledWith(
      "calendar_integration_cron_health",
      expect.objectContaining({
        healthy: false,
        reasons: expect.arrayContaining(["sync_failures", "watch_setup_failures", "open_circuits"])
      })
    );
    error.mockRestore();
  });

  it("returns a non-provider deployment gate for key retirement inventory", async () => {
    cronMocks.keyRetirement.mockResolvedValueOnce({
      retention: { observations: 0 },
      keyRotation: {
        configured: true,
        ready: false,
        credential: { ready: false, blockingReferences: 2 },
        identity: { ready: true, blockingReferences: 0 }
      }
    });

    const blocked = await GET(retirementRequest("credential"));
    expect(blocked.status).toBe(409);
    await expect(blocked.json()).resolves.toMatchObject({
      keyRetirement: { scope: "credential", ready: false }
    });
    expect(cronMocks.rediscoverConnections).not.toHaveBeenCalled();
    expect(cronMocks.syncDue).not.toHaveBeenCalled();
    expect(cronMocks.renewWatches).not.toHaveBeenCalled();

    cronMocks.keyRetirement.mockResolvedValueOnce({
      retention: { observations: 0 },
      keyRotation: {
        configured: true,
        ready: true,
        credential: { ready: true, blockingReferences: 0 },
        identity: { ready: true, blockingReferences: 0 }
      }
    });
    const ready = await GET(retirementRequest("all"));
    expect(ready.status).toBe(200);
    await expect(ready.json()).resolves.toMatchObject({
      keyRetirement: { scope: "all", ready: true }
    });
    expect(cronMocks.keyRetirement).toHaveBeenCalledTimes(2);
    expect(cronMocks.maintenance).not.toHaveBeenCalled();
  });

  it("rejects malformed or repeated key-retirement gates before maintenance", async () => {
    const malformed = await GET(retirementRequest("unknown"));
    expect(malformed.status).toBe(400);
    const repeated = await GET(
      new Request(`${url}?key-retirement=credential&key-retirement=identity`, {
        headers: { authorization: "Bearer calendar-cron-secret" }
      })
    );
    expect(repeated.status).toBe(400);
    expect(cronMocks.maintenance).not.toHaveBeenCalled();
    expect(cronMocks.keyRetirement).not.toHaveBeenCalled();
  });

  it("starts bounded maintenance and provider work concurrently", async () => {
    let finishMaintenance!: () => void;
    let finishDiscovery!: () => void;
    let finishSync!: () => void;
    let finishWatches!: () => void;
    cronMocks.maintenance.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishMaintenance = () =>
            resolve({
              retention: { observations: 0, watchChannels: 0 },
              keyRotation: { configured: true, rotation: { attempted: 0 } }
            });
        })
    );
    cronMocks.rediscoverConnections.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishDiscovery = () => resolve({ claimed: 0, discovered: 0, skipped: 0, failed: 0 });
        })
    );
    cronMocks.syncDue.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishSync = () =>
            resolve({
              claimed: 0,
              synced: 0,
              failed: 0,
              observations: 0,
              watchSetup: { attempted: 0, created: 0, failed: 0 }
            });
        })
    );
    cronMocks.renewWatches.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishWatches = () => resolve({ due: 0, renewed: 0, failed: 0 });
        })
    );

    const pending = GET(request());
    await vi.waitFor(() => {
      expect(cronMocks.maintenance).toHaveBeenCalledOnce();
      expect(cronMocks.rediscoverConnections).toHaveBeenCalledWith(4);
      expect(cronMocks.syncDue).toHaveBeenCalledWith(8);
      expect(cronMocks.renewWatches).toHaveBeenCalledWith(2);
    });
    finishDiscovery();
    finishSync();
    finishWatches();
    finishMaintenance();

    await expect(pending).resolves.toMatchObject({ status: 200 });
  });
});
