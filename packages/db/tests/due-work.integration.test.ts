import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createCalendarIntegrationRepository,
  createProfileRepository,
  createTaskReminderRepository,
  createTaskRepository,
  lockReminderScheduleWrite,
  nextCalendarWakeup,
  nextReminderWakeup
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const describePostgres = process.env.UREDAN_RUN_DB_INTEGRATION === "1" ? describe : describe.skip;
const ownerId = "81000000-0000-4000-8000-000000000001";
const now = new Date("2026-12-07T08:00:00Z");
const inMinutes = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

describePostgres("Postgres due-work deadlines", () => {
  let harness: PostgresTestHarness;

  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  });
  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId]);
    await createProfileRepository(harness.database).ensure({ userId: ownerId, now });
  });
  afterAll(async () => {
    if (!harness) return;
    try {
      await harness.reset();
    } finally {
      await harness.close();
    }
  });

  it("keeps the previous wakeup due during a concurrent reminder write and honors retries", async () => {
    const task = await createTaskRepository(harness.database).create(ownerId, {
      title: "Synthetic reminder schedule"
    });
    let wakeupDuringWrite: Date | null | undefined;
    const repository = createTaskReminderRepository(harness.database, async (transaction) => {
      await lockReminderScheduleWrite(transaction);
      wakeupDuringWrite = await nextReminderWakeup(inMinutes(10));
    });
    const scheduled = {
      id: randomUUID(),
      taskId: task.id,
      localDate: "2026-12-07",
      localTime: "08:02",
      timezone: "UTC",
      resolvedAt: inMinutes(2),
      resolution: "exact",
      status: "scheduled",
      version: 1,
      scheduleVersion: 1,
      deliveryKey: "synthetic-delivery-v1",
      deliveredAt: null,
      suspensionReason: null,
      cancellationReason: null
    } as const;
    const reminder = await repository.save(ownerId, scheduled, null);

    expect(wakeupDuringWrite).toEqual(new Date(0));
    await expect(nextReminderWakeup(inMinutes(1))).resolves.toBeNull();
    await expect(nextReminderWakeup(inMinutes(10))).resolves.toEqual(inMinutes(2));

    const [claimed] = await repository.claimDue(inMinutes(2), { claimedAt: inMinutes(2) });
    await expect(nextReminderWakeup(inMinutes(10))).resolves.toEqual(inMinutes(2));
    await repository.releaseDeliveryClaim(ownerId, reminder.id, {
      claimToken: claimed!.deliveryClaimToken!,
      scheduleVersion: reminder.scheduleVersion,
      nextAttemptAt: inMinutes(3)
    });
    await expect(nextReminderWakeup(inMinutes(10))).resolves.toEqual(inMinutes(3));

    await repository.save(
      ownerId,
      {
        ...scheduled,
        status: "cancelled",
        version: 2,
        scheduleVersion: 2,
        deliveryKey: "synthetic-delivery-v2",
        cancellationReason: "reminder_removed"
      },
      reminder.version
    );
    await expect(nextReminderWakeup(inMinutes(10))).resolves.toBeNull();
  });

  it("takes the earliest Calendar reconciliation or discovery deadline", async () => {
    const calendars = createCalendarIntegrationRepository(harness.database);
    const connectionId = randomUUID();
    await calendars.confirmConnection(ownerId, {
      id: connectionId,
      provider: "google",
      providerSubjectHash: "a0".repeat(32),
      providerSubjectKeyVersion: "identity-v1",
      providerSubjectCandidates: [{ hash: "a0".repeat(32), keyVersion: "identity-v1" }],
      accountLabel: "schedule@example.com",
      grantedScopes: ["openid", "email"],
      secret: {
        ciphertext: "A".repeat(32),
        nonce: "B".repeat(16),
        authTag: "C".repeat(22),
        keyVersion: "v1"
      },
      now
    });
    const nextWakeup = () => nextCalendarWakeup(15 * 60_000, 24 * 60 * 60_000);
    await expect(nextWakeup()).resolves.toEqual(new Date(0));

    await calendars.replaceCalendars(
      ownerId,
      connectionId,
      [
        {
          externalCalendarId: "schedule@example.com",
          label: "Schedule",
          timezone: "UTC",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    await calendars.touchConnectionDiscovery(ownerId, connectionId, now);
    await expect(nextWakeup()).resolves.toEqual(now);

    await harness.queryRows(
      "update calendar_connection_calendars set next_sync_at = $1 where connection_id = $2",
      [inMinutes(16), connectionId]
    );
    await expect(nextWakeup()).resolves.toEqual(inMinutes(15));

    await calendars.saveWatchChannel(ownerId, connectionId, {
      externalCalendarId: "schedule@example.com",
      providerChannelId: "synthetic-schedule-channel",
      providerResourceId: "synthetic-resource",
      providerResourceUri: "https://www.googleapis.com/calendar/v3/calendars/opaque/events",
      channelTokenHash: "6".repeat(64),
      expiresAt: inMinutes(24 * 60 + 2),
      now
    });
    await expect(nextWakeup()).resolves.toEqual(inMinutes(2));
  });
});
