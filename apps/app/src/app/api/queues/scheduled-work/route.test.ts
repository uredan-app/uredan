import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  deliver: vi.fn(),
  enabled: vi.fn(),
  enqueueReminder: vi.fn(),
  getPushAvailability: vi.fn(),
  rollout: vi.fn(),
  send: vi.fn(),
  sync: vi.fn(),
  topic: "uredan-scheduled-work-v1"
}));

vi.mock("@/lib/scheduled-work", () => ({
  enqueueReminderDelivery: mocks.enqueueReminder,
  eventDrivenSchedulesEnabled: mocks.enabled,
  SCHEDULED_WORK_TOPIC: mocks.topic,
  scheduledWorkQueue: {
    handleCallback:
      (handler: (message: unknown, metadata: { topicName: string }) => Promise<void>) =>
      async (request: Request) => {
        await handler(await request.json(), { topicName: request.headers.get("test-topic") ?? "" });
        return new Response(null, { status: 204 });
      },
    send: mocks.send
  }
}));
vi.mock("@/lib/calendar-integration-config", () => ({
  resolveCalendarIntegrationRolloutState: mocks.rollout
}));
vi.mock("@/lib/calendar-integration-service", () => ({
  createCalendarIntegrationService: () => ({ syncDue: mocks.sync })
}));
vi.mock("@/lib/reminder-delivery", () => ({
  deliverDueReminders: mocks.deliver,
  REMINDER_DELIVERY_BATCH_SIZE: 10
}));
vi.mock("@/lib/web-push-config", () => ({
  getWebPushAvailability: mocks.getPushAvailability
}));

import { POST } from "./route";

function wake(message: unknown, topic = mocks.topic): Request {
  return new Request("https://app.uredan.example/api/queues/scheduled-work", {
    method: "POST",
    headers: { "test-topic": topic },
    body: JSON.stringify(message)
  });
}

describe("scheduled work consumer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabled.mockReturnValue(true);
    mocks.rollout.mockReturnValue({ available: true });
    mocks.getPushAvailability.mockReturnValue({
      available: true,
      deliveryMode: "scheduled",
      configuration: { subject: "https://app.uredan.example" }
    });
    mocks.deliver.mockResolvedValue({ claimed: 10, delivered: 10, systemErrors: 0 });
    mocks.sync.mockResolvedValue({ claimed: 8, failed: 0 });
  });

  it("does not run jobs for invalid messages, a different topic or a disabled rollout", async () => {
    expect((await POST(wake({ kind: "reminders", ownerId: "other" }))).status).toBe(204);
    expect((await POST(wake({ kind: "calendar" }, "different-topic"))).status).toBe(204);
    mocks.enabled.mockReturnValue(false);
    expect((await POST(wake({ kind: "reminders" }))).status).toBe(204);
    expect(mocks.deliver).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("drains full reminder and Calendar batches through their existing services", async () => {
    expect((await POST(wake({ kind: "reminders" }))).status).toBe(204);
    expect(mocks.deliver).toHaveBeenCalledWith({ subject: "https://app.uredan.example" });
    expect(mocks.enqueueReminder).toHaveBeenCalledWith(expect.any(Date));
    expect((await POST(wake({ kind: "calendar" }))).status).toBe(204);
    expect(mocks.sync).toHaveBeenCalledWith(8);
    expect(mocks.send).toHaveBeenCalledWith(
      mocks.topic,
      { kind: "calendar" },
      { retentionSeconds: 900 }
    );
  });
});
