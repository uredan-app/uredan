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

  const nextWakeup = () => nextCalendarWakeup(24 * 60 * 60_000);

  async function connectCalendar(index = 0) {
    const calendars = createCalendarIntegrationRepository(harness.database);
    const connectionId = randomUUID();
    const hash = index.toString(16).padStart(64, "a");
    await calendars.confirmConnection(ownerId, {
      id: connectionId,
      provider: "google",
      providerSubjectHash: hash,
      providerSubjectKeyVersion: "identity-v1",
      providerSubjectCandidates: [{ hash, keyVersion: "identity-v1" }],
      accountLabel: `schedule-${index}@example.com`,
      grantedScopes: ["openid", "email"],
      secret: {
        ciphertext: "A".repeat(32),
        nonce: "B".repeat(16),
        authTag: "C".repeat(22),
        keyVersion: "v1"
      },
      now
    });
    return { calendars, connectionId };
  }

  it("takes the earliest Calendar reconciliation or discovery deadline", async () => {
    const { calendars, connectionId } = await connectCalendar();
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

  it("groups healthy accounts across both claim limits without another push", async () => {
    const calendars = createCalendarIntegrationRepository(harness.database);
    const ids = new Set<string>();
    for (let index = 0; index < 9; index++) {
      const { connectionId } = await connectCalendar(index);
      ids.add(connectionId);
      const externalCalendarId = `primary-${index}@example.com`;
      const at = inMinutes(index);
      await calendars.replaceCalendars(
        ownerId,
        connectionId,
        [
          {
            externalCalendarId,
            label: "Primary",
            timezone: "UTC",
            accessRole: "owner",
            primary: true
          }
        ],
        at
      );
      await calendars.touchConnectionDiscovery(ownerId, connectionId, at);
      const [initial] = await calendars.claimDueCalendars({ now: at });
      expect(initial?.connectionId).toBe(connectionId);
      const claimToken = initial!.claimToken;
      const cohortId = randomUUID();
      await calendars.beginSyncCohort(ownerId, connectionId, externalCalendarId, {
        claimToken,
        cohortId,
        queryFingerprint: "f".repeat(64),
        full: true,
        now: at
      });
      const confirmed = new Date(at.getTime() + 2_753);
      await expect(
        calendars.completeSyncCohort(ownerId, connectionId, externalCalendarId, {
          claimToken,
          cohortId,
          syncToken: "synthetic-sync",
          now: confirmed
        })
      ).resolves.toMatchObject({ lastConfirmedAt: confirmed, nextSyncAt: inMinutes(15) });
    }

    await expect(nextWakeup()).resolves.toEqual(inMinutes(15));
    const before = new Date(inMinutes(15).getTime() - 1);
    await expect(calendars.claimConnectionsForDiscovery({ now: before })).resolves.toEqual([]);
    await expect(calendars.claimDueCalendars({ now: before })).resolves.toEqual([]);
    const discoveries = new Set<string>();
    const syncs = new Set<string>();
    for (const [minute, discoveryCount, syncCount] of [
      [15, 4, 8],
      [16, 4, 1],
      [17, 1, 0]
    ] as const) {
      const tick = inMinutes(minute);
      const discovery = await calendars.claimConnectionsForDiscovery({ now: tick, limit: 4 });
      const sync = await calendars.claimDueCalendars({
        now: tick,
        limit: 8,
        leaseMilliseconds: 120_000
      });
      expect(discovery).toHaveLength(discoveryCount);
      expect(sync).toHaveLength(syncCount);
      for (const row of discovery) discoveries.add(row.id);
      for (const row of sync) {
        syncs.add(row.connectionId);
        await calendars.completeSyncCohort(ownerId, row.connectionId, row.externalCalendarId, {
          claimToken: row.claimToken,
          cohortId: row.activeCohortId!,
          unchangedFrom: { syncToken: row.syncToken!, queryFingerprint: row.queryFingerprint! },
          syncToken: "synthetic-next",
          now: tick
        });
      }
      await expect(nextWakeup()).resolves.toEqual(inMinutes(minute < 17 ? 15 : 30));
    }
    expect(discoveries).toEqual(ids);
    expect(syncs).toEqual(ids);
  });

  it("keeps a late discovery out of the next minute until the worker window ends", async () => {
    const { calendars, connectionId } = await connectCalendar();
    const late = new Date(inMinutes(15).getTime() - 200);
    await calendars.touchConnectionDiscovery(ownerId, connectionId, late);
    const due = new Date(late.getTime() + 60_000);
    await expect(nextWakeup()).resolves.toEqual(due);
    await expect(calendars.claimConnectionsForDiscovery({ now: inMinutes(15) })).resolves.toEqual(
      []
    );
    await expect(calendars.claimConnectionsForDiscovery({ now: due })).resolves.toMatchObject([
      { id: connectionId, lastDiscoveredAt: due }
    ]);
    await expect(nextWakeup()).resolves.toEqual(inMinutes(30));
  });

  it("preserves the full interval for failed discovery and excludes reconnects", async () => {
    const { calendars, connectionId } = await connectCalendar();
    await calendars.touchConnectionDiscovery(ownerId, connectionId, inMinutes(7));
    await calendars.markConnectionHealth(ownerId, connectionId, {
      status: "stale",
      reason: "discovery_failed",
      now: inMinutes(7)
    });
    await expect(nextWakeup()).resolves.toEqual(inMinutes(22));
    await expect(calendars.claimConnectionsForDiscovery({ now: inMinutes(15) })).resolves.toEqual(
      []
    );
    await expect(
      calendars.claimConnectionsForDiscovery({ now: inMinutes(22) })
    ).resolves.toHaveLength(1);
    await calendars.markConnectionHealth(ownerId, connectionId, {
      status: "needs_reconnect",
      reason: "invalid_grant",
      now: inMinutes(22)
    });
    await expect(nextWakeup()).resolves.toBeNull();
  });
});
