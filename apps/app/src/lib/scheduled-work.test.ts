import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const queue = vi.hoisted(() => ({ after: vi.fn(), send: vi.fn() }));

vi.mock("@vercel/queue", () => ({
  QueueClient: class {
    send = queue.send;
  }
}));
vi.mock("next/server", () => ({ after: queue.after }));

import {
  enqueueReminderDelivery,
  nextCalendarSyncAt,
  REMINDER_LOOKAHEAD_MS,
  SCHEDULED_WORK_TOPIC,
  skipBetweenRecoveryRuns,
  wakeForCalendarAfterResponse,
  wakeForReminderAfterCommit
} from "./scheduled-work";

describe("scheduled work", () => {
  const now = new Date("2026-11-22T10:00:00.000Z");

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("UREDAN_EVENT_DRIVEN_SCHEDULES_ENABLED", "true");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("uses the scheduled time rather than jittered arrival and keeps manual recovery available", () => {
    const request = (scheduledAt?: string) =>
      new Request("https://app.uredan.example", {
        headers: scheduledAt ? { "ce-vssscheduledat": scheduledAt } : {}
      });
    expect(skipBetweenRecoveryRuns(request("2026-11-22T09:59:00.000Z"))).toBe(true);
    expect(skipBetweenRecoveryRuns(request("2026-11-22T10:00:00.000Z"))).toBe(false);
    expect(skipBetweenRecoveryRuns(request("invalid"))).toBe(false);
    expect(skipBetweenRecoveryRuns(request())).toBe(false);
  });

  it("delays a wake until due and coalesces equal instants without carrying owner data", async () => {
    const dueAt = new Date(now.getTime() + 1234);
    await enqueueReminderDelivery(dueAt);
    expect(queue.send).toHaveBeenCalledWith(
      SCHEDULED_WORK_TOPIC,
      { kind: "reminders" },
      {
        delaySeconds: 2,
        retentionSeconds: 3600,
        idempotencyKey: `reminders:${dueAt.getTime()}`
      }
    );
    await enqueueReminderDelivery(now);
    expect(queue.send).toHaveBeenLastCalledWith(
      SCHEDULED_WORK_TOPIC,
      { kind: "reminders" },
      {
        delaySeconds: 0,
        retentionSeconds: 3600
      }
    );
  });

  it("fits healthy calendar checks in a recovery slot before the freshness target", () => {
    const confirmation = new Date("2026-11-22T10:02:00.000Z");
    expect(nextCalendarSyncAt(confirmation, 15 * 60_000).toISOString()).toBe(
      "2026-11-22T10:10:00.000Z"
    );
    vi.stubEnv("UREDAN_EVENT_DRIVEN_SCHEDULES_ENABLED", "false");
    expect(nextCalendarSyncAt(confirmation, 15 * 60_000).toISOString()).toBe(
      "2026-11-22T10:17:00.000Z"
    );
  });

  it("defers due work until after the response and leaves long-range reminders to recovery", async () => {
    const dueAt = new Date(now.getTime() + 60_000);
    wakeForReminderAfterCommit(new Date(now.getTime() + REMINDER_LOOKAHEAD_MS + 1000));
    wakeForReminderAfterCommit(dueAt);
    wakeForCalendarAfterResponse();

    expect(queue.after).toHaveBeenCalledTimes(2);
    expect(queue.send).not.toHaveBeenCalled();
    for (const [callback] of queue.after.mock.calls) await callback();
    expect(queue.send).toHaveBeenCalledTimes(2);
    expect(queue.send).toHaveBeenLastCalledWith(
      SCHEDULED_WORK_TOPIC,
      { kind: "calendar" },
      {
        retentionSeconds: 900
      }
    );
  });

  it("keeps automatic dispatch off in Preview", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    wakeForReminderAfterCommit(now);
    wakeForCalendarAfterResponse();
    expect(queue.after).not.toHaveBeenCalled();
  });
});
