import type * as RateLimitModule from "@/lib/rate-limit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cronMocks = vi.hoisted(() => ({
  dueWorkWakeup: vi.fn(),
  deliverDueReminders: vi.fn(),
  enforceRateLimit: vi.fn(),
  getWebPushAvailability: vi.fn()
}));

vi.mock("@/lib/reminder-delivery", () => ({
  deliverDueReminders: cronMocks.deliverDueReminders
}));

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof RateLimitModule>();
  return {
    ...original,
    enforceRateLimit: cronMocks.enforceRateLimit
  };
});

vi.mock("@/lib/web-push-config", () => ({
  getWebPushAvailability: cronMocks.getWebPushAvailability
}));

vi.mock("@/lib/due-work-wakeup", () => ({
  dueWorkWakeup: cronMocks.dueWorkWakeup
}));

import { GET } from "./route";

const cronUrl = "https://app.uredan.example/api/cron/deliver-reminders";
const cronSecret = "cron-secret-with-at-least-thirty-two-characters";

function request(secret = cronSecret): Request {
  return new Request(cronUrl, {
    headers: { authorization: `Bearer ${secret}` }
  });
}

describe("reminder delivery cron route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cronMocks.dueWorkWakeup.mockResolvedValue({ kind: "direct" });
    vi.stubEnv("CRON_SECRET", cronSecret);
    cronMocks.getWebPushAvailability.mockReturnValue({
      available: true,
      deliveryMode: "scheduled",
      configuration: {
        publicKey: "public",
        privateKey: "private",
        subject: "mailto:notifications@uredan.example"
      }
    });
    cronMocks.deliverDueReminders.mockResolvedValue({
      claimed: 0,
      delivered: 0,
      retried: 0,
      expired: 0,
      suspended: 0,
      removedSubscriptions: 0,
      systemErrors: 0
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects a scheduler without the exact timing-safe bearer secret", async () => {
    for (const authorization of [
      undefined,
      cronSecret,
      "Basic " + cronSecret,
      "Bearer wrong-secret"
    ]) {
      const response = await GET(
        new Request(cronUrl, {
          headers: authorization ? { authorization } : undefined
        })
      );

      expect(response.status).toBe(401);
    }
    expect(cronMocks.getWebPushAvailability).not.toHaveBeenCalled();
    expect(cronMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(cronMocks.deliverDueReminders).not.toHaveBeenCalled();
  });

  it("skips the database rate limiter and worker while the schedule is idle", async () => {
    cronMocks.dueWorkWakeup.mockResolvedValue({ kind: "idle" });

    const response = await GET(request());
    await expect(response.json()).resolves.toEqual({ skipped: true });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(cronMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(cronMocks.deliverDueReminders).not.toHaveBeenCalled();
  });

  it("does not gate manually invoked Preview delivery", async () => {
    cronMocks.dueWorkWakeup.mockResolvedValue({ kind: "idle" });
    cronMocks.getWebPushAvailability.mockReturnValue({
      available: true,
      deliveryMode: "manual_preview",
      configuration: {}
    });

    expect((await GET(request())).status).toBe(200);
    expect(cronMocks.dueWorkWakeup).not.toHaveBeenCalled();
    expect(cronMocks.deliverDueReminders).toHaveBeenCalledOnce();
  });

  it("fails closed while deployment prerequisites are disabled", async () => {
    cronMocks.getWebPushAvailability.mockReturnValue({ available: false });

    const response = await GET(request());

    expect(response.status).toBe(503);
    expect(cronMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(cronMocks.deliverDueReminders).not.toHaveBeenCalled();
  });

  it("allows cadence retry headroom and returns a failing status for systemic provider errors", async () => {
    cronMocks.deliverDueReminders.mockResolvedValue({
      claimed: 1,
      delivered: 0,
      retried: 1,
      expired: 0,
      suspended: 0,
      removedSubscriptions: 0,
      systemErrors: 1
    });

    const first = await GET(request());
    const overlappingRetry = await GET(request());

    expect(first.status).toBe(502);
    expect(overlappingRetry.status).toBe(502);
    expect(cronMocks.enforceRateLimit).toHaveBeenCalledTimes(2);
    expect(cronMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        policy: expect.objectContaining({
          scope: "reminder-delivery-cron",
          limit: 30,
          windowMs: 10 * 60_000
        })
      })
    );
    expect(cronMocks.deliverDueReminders).toHaveBeenCalledTimes(2);
  });
});
