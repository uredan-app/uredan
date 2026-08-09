import { beforeEach, describe, expect, it, vi } from "vitest";

const notificationMocks = vi.hoisted(() => ({
  config: vi.fn(),
  enforceRateLimit: vi.fn(),
  notification: vi.fn()
}));

vi.mock("@/lib/calendar-integration-config", () => ({
  resolveCalendarIntegrationConfig: notificationMocks.config
}));

vi.mock("@/lib/calendar-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/calendar-integration-service")>();
  return {
    ...original,
    createCalendarIntegrationService: () => ({ notification: notificationMocks.notification })
  };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/rate-limit")>();
  return { ...original, enforceRateLimit: notificationMocks.enforceRateLimit };
});

import { POST } from "./route";

const url = "https://app.uredan.test/api/integrations/calendar/google/notifications";

describe("Google Calendar push notification route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    notificationMocks.config.mockReturnValue({ googleEnabled: true, google: { mode: "live" } });
    notificationMocks.enforceRateLimit.mockResolvedValue(undefined);
    notificationMocks.notification.mockResolvedValue("accepted");
  });

  it("rate-limits and forwards only bodyless hint headers", async () => {
    const request = new Request(url, {
      method: "POST",
      headers: {
        "content-length": "0",
        "content-type": "application/json; utf-8",
        "x-goog-channel-id": "opaque-channel"
      }
    });
    const response = await POST(request);
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(notificationMocks.enforceRateLimit).toHaveBeenCalledOnce();
    expect(notificationMocks.notification).toHaveBeenCalledWith(request.headers);
  });

  it("rejects provider bodies before rate limiting or service dispatch", async () => {
    const response = await POST(new Request(url, { method: "POST", body: "{}" }));
    expect(response.status).toBe(400);
    expect(notificationMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(notificationMocks.notification).not.toHaveBeenCalled();
  });

  it("is unavailable in mock or disabled provider modes", async () => {
    notificationMocks.config.mockReturnValue({ googleEnabled: true, google: { mode: "mock" } });
    const response = await POST(new Request(url, { method: "POST" }));
    expect(response.status).toBe(404);
    expect(notificationMocks.enforceRateLimit).not.toHaveBeenCalled();
  });
});
