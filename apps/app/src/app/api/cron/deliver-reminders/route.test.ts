import type * as RateLimitModule from "@/lib/rate-limit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cronMocks = vi.hoisted(() => ({
  deliverDueReminders: vi.fn(),
  enforceRateLimit: vi.fn(),
  getWebPushAvailability: vi.fn(),
  recoverUpcomingReminderDelivery: vi.fn()
}));

vi.mock("@/lib/reminder-delivery", () => ({
  deliverDueReminders: cronMocks.deliverDueReminders,
  recoverUpcomingReminderDelivery: cronMocks.recoverUpcomingReminderDelivery,
  REMINDER_DELIVERY_BATCH_SIZE: 10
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

  it("fails closed while deployment prerequisites are disabled", async () => {
    cronMocks.getWebPushAvailability.mockReturnValue({ available: false });

    const response = await GET(request());

    expect(response.status).toBe(503);
    expect(cronMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(cronMocks.deliverDueReminders).not.toHaveBeenCalled();
  });

  it("checks no database work between recovery runs and repairs upcoming delivery on a recovery tick", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("UREDAN_EVENT_DRIVEN_SCHEDULES_ENABLED", "true");
    const scheduledRequest = (minute: string) =>
      new Request(cronUrl, {
        headers: {
          authorization: `Bearer ${cronSecret}`,
          "ce-vssscheduledat": `2026-11-22T10:${minute}:00.000Z`
        }
      });

    expect((await GET(scheduledRequest("01"))).status).toBe(204);
    expect(cronMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(cronMocks.deliverDueReminders).not.toHaveBeenCalled();
    expect(cronMocks.recoverUpcomingReminderDelivery).not.toHaveBeenCalled();

    expect((await GET(scheduledRequest("10"))).status).toBe(200);
    expect(cronMocks.deliverDueReminders).toHaveBeenCalledOnce();
    expect(cronMocks.recoverUpcomingReminderDelivery).toHaveBeenCalledOnce();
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
