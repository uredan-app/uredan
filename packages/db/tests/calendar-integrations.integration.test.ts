import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  CALENDAR_CONNECTION_LIMIT,
  CALENDAR_PROVIDER_SUBJECT_QUARANTINE_MILLISECONDS,
  CALENDAR_SELECTION_LIMIT,
  EMPTY_CALENDAR_PROJECTION_EPOCH,
  CalendarConnectionLimitError,
  CalendarIntegrationConflictError,
  CalendarConnectionOwnershipConflictError,
  CalendarProviderSubjectQuarantinedError,
  CalendarSelectionLimitError,
  CalendarStorageLimitError,
  TaskNotFoundError,
  TaskVersionConflictError,
  calendarEventObservations,
  calendarEvents,
  calendarExternalIdHash,
  createCalendarIntegrationRepository,
  createProfileRepository,
  createTaskRepository,
  reconcileOwnerTaskChanges
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "81000000-0000-4000-8000-000000000001";
const otherOwnerId = "81000000-0000-4000-8000-000000000002";
const firstConnectionId = "82000000-0000-4000-8000-000000000001";
const secondConnectionId = "82000000-0000-4000-8000-000000000002";
const firstCohortId = "83000000-0000-4000-8000-000000000001";
const incrementalCohortId = "83000000-0000-4000-8000-000000000002";
const secondCohortId = "83000000-0000-4000-8000-000000000003";
const oauthTransactionId = "84000000-0000-4000-8000-000000000001";
const now = new Date("2026-08-10T08:00:00.000Z");
const secret = {
  ciphertext: "A".repeat(32),
  nonce: "B".repeat(16),
  authTag: "C".repeat(22),
  keyVersion: "v1"
};

let harness: PostgresTestHarness;

describePostgres("calendar integration persistence", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  afterAll(async () => {
    if (!harness) return;
    try {
      await harness.reset();
    } finally {
      await harness.close();
    }
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    for (const userId of [ownerId, otherOwnerId]) {
      await createProfileRepository(harness.database).ensure({
        userId,
        timezone: "Europe/Zagreb",
        now
      });
    }
  });

  it("reports bounded aggregate operational health without owner or provider identifiers", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "0a".repeat(32),
      accountLabel: "health@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "health@example.com",
          label: "Health",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );

    const initialAt = new Date(now.getTime() + 31 * 60_000);
    await expect(repository.getOperationalHealth({ now: initialAt })).resolves.toMatchObject({
      selectedSources: 1,
      dueSources: 1,
      oldestDueAgeSeconds: 1_860,
      unconfirmedSources: 1,
      oldestUnconfirmedAgeSeconds: 1_860,
      p50FreshnessAgeSeconds: null,
      p95FreshnessAgeSeconds: null,
      openCircuits: 0
    });

    await harness.queryRows(
      `update calendar_connection_calendars
          set status = 'unavailable',
              status_reason = 'sync_failed',
              retry_count = 5,
              last_confirmed_at = $1,
              next_sync_at = $2
        where owner_id = $3::uuid
          and connection_id = $4::uuid`,
      [
        new Date(now.getTime() + 15 * 60_000),
        new Date(now.getTime() + 30 * 60_000),
        ownerId,
        firstConnectionId
      ]
    );
    const observedAt = new Date(now.getTime() + 45 * 60_000);
    await expect(repository.getOperationalHealth({ now: observedAt })).resolves.toEqual({
      selectedSources: 1,
      dueSources: 1,
      oldestDueAgeSeconds: 900,
      unconfirmedSources: 0,
      oldestUnconfirmedAgeSeconds: null,
      p50FreshnessAgeSeconds: 1_800,
      p95FreshnessAgeSeconds: 1_800,
      openCircuits: 1,
      staleSources: 0,
      reconnectRequiredSources: 0,
      unavailableSources: 1,
      storageLimitedSources: 0
    });
  });

  it("isolates provider subjects by owner and consumes OAuth state once", async () => {
    const repository = createCalendarTestRepository();
    await expect(repository.getCalendarProjectionEpoch(ownerId)).resolves.toBe(
      EMPTY_CALENDAR_PROJECTION_EPOCH
    );
    const connected = await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "a".repeat(64),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    expect(connected.replayed).toBe(false);
    const ownerProjectionEpoch = await repository.getCalendarProjectionEpoch(ownerId);
    expect(ownerProjectionEpoch).not.toBe(EMPTY_CALENDAR_PROJECTION_EPOCH);
    expect(projectionGeneration(ownerProjectionEpoch)).toBe(1n);
    const rotatedSecret = {
      ciphertext: "D".repeat(32),
      nonce: "E".repeat(16),
      authTag: "F".repeat(22),
      keyVersion: "v2"
    };
    const reused = await repository.confirmConnection(ownerId, {
      id: secondConnectionId,
      provider: "google",
      providerSubjectHash: "a".repeat(64),
      accountLabel: "updated@example.com",
      grantedScopes: ["openid", "https://www.googleapis.com/auth/calendar.readonly"],
      secret: rotatedSecret,
      now: new Date(now.getTime() + 500)
    });
    expect(reused).toMatchObject({
      replayed: true,
      connection: {
        id: firstConnectionId,
        accountLabel: "updated@example.com",
        secretCiphertext: rotatedSecret.ciphertext,
        secretKeyVersion: "v2"
      }
    });
    await expect(repository.listConnections(ownerId)).resolves.toHaveLength(1);
    await expect(repository.listConnections(otherOwnerId)).resolves.toEqual([]);
    await expect(
      repository.confirmConnection(otherOwnerId, {
        id: secondConnectionId,
        provider: "google",
        providerSubjectHash: "a".repeat(64),
        accountLabel: "personal@example.com",
        grantedScopes: ["openid", "email"],
        secret,
        now
      })
    ).rejects.toBeInstanceOf(CalendarConnectionOwnershipConflictError);
    await repository.confirmConnection(otherOwnerId, {
      id: secondConnectionId,
      provider: "google",
      providerSubjectHash: "9".repeat(64),
      accountLabel: "other@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await expect(repository.getCalendarProjectionEpoch(otherOwnerId)).resolves.not.toBe(
      ownerProjectionEpoch
    );

    await repository.createOAuthTransaction(ownerId, {
      id: oauthTransactionId,
      provider: "google",
      stateHash: "b".repeat(64),
      sessionIdHash: "c".repeat(64),
      mode: "connect",
      payload: secret,
      expiresAt: new Date(now.getTime() + 5 * 60_000),
      now
    });
    const consumed = await repository.consumeOAuthTransaction({
      stateHash: "b".repeat(64),
      ownerId,
      sessionIdHash: "c".repeat(64),
      now: new Date(now.getTime() + 1_000)
    });
    expect(consumed?.id).toBe(oauthTransactionId);
    await expect(
      repository.consumeOAuthTransaction({
        stateHash: "b".repeat(64),
        ownerId,
        sessionIdHash: "c".repeat(64),
        now: new Date(now.getTime() + 2_000)
      })
    ).resolves.toBeNull();
    await expect(
      repository.completeOAuthTransaction(ownerId, oauthTransactionId, {
        outcome: "connected",
        resultingConnectionId: secondConnectionId,
        now: new Date(now.getTime() + 2_500)
      })
    ).rejects.toThrow();
    await repository.completeOAuthTransaction(ownerId, oauthTransactionId, {
      outcome: "connected",
      resultingConnectionId: firstConnectionId,
      now: new Date(now.getTime() + 3_000)
    });
    await expect(
      repository.getOAuthTransactionResult({
        stateHash: "b".repeat(64),
        ownerId,
        sessionIdHash: "c".repeat(64)
      })
    ).resolves.toMatchObject({ outcome: "connected", resultingConnectionId: firstConnectionId });
  });

  it("carries unchanged incremental events and deduplicates exact shared observations", async () => {
    const repository = createCalendarTestRepository();
    for (const [id, subject, label] of [
      [firstConnectionId, "d".repeat(64), "personal@example.com"],
      [secondConnectionId, "e".repeat(64), "work@example.com"]
    ] as const) {
      await repository.confirmConnection(ownerId, {
        id,
        provider: "google",
        providerSubjectHash: subject,
        accountLabel: label,
        grantedScopes: ["openid", "email"],
        secret,
        now
      });
      await repository.replaceCalendars(
        ownerId,
        id,
        [
          {
            externalCalendarId: "shared@example.com",
            label: "Shared",
            timezone: "Europe/Zagreb",
            accessRole: "reader",
            primary: true
          }
        ],
        now
      );
    }

    await repository.beginSyncCohort(ownerId, firstConnectionId, "shared@example.com", {
      cohortId: firstCohortId,
      queryFingerprint: "f".repeat(64),
      full: true,
      now
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "shared@example.com",
      firstCohortId,
      [event("event-a", "Planning", now), event("event-b", "Lunch", now)],
      now
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "shared@example.com", {
      cohortId: firstCohortId,
      syncToken: "sync-1",
      lastConfirmedAt: now
    });

    await repository.beginSyncCohort(ownerId, firstConnectionId, "shared@example.com", {
      cohortId: incrementalCohortId,
      queryFingerprint: "f".repeat(64),
      full: false,
      now: new Date(now.getTime() + 1_000)
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "shared@example.com",
      incrementalCohortId,
      [event("event-a", "Planning updated", new Date(now.getTime() + 1_000))],
      new Date(now.getTime() + 1_000)
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "shared@example.com", {
      cohortId: incrementalCohortId,
      syncToken: "sync-2",
      lastConfirmedAt: new Date(now.getTime() + 1_000)
    });
    const afterIncremental = await repository.listEvents(ownerId, {
      startDate: "2026-08-10",
      endDate: "2026-08-10",
      now: new Date(now.getTime() + 2_000)
    });
    expect(afterIncremental.events.map(({ title }) => title)).toEqual(
      expect.arrayContaining(["Planning updated", "Lunch"])
    );
    expect(afterIncremental.events).toHaveLength(2);

    await repository.beginSyncCohort(ownerId, secondConnectionId, "shared@example.com", {
      cohortId: secondCohortId,
      queryFingerprint: "f".repeat(64),
      full: true,
      now: new Date(now.getTime() + 2_000)
    });
    await repository.upsertObservationPage(
      ownerId,
      secondConnectionId,
      "shared@example.com",
      secondCohortId,
      [event("event-a", "Planning via work", new Date(now.getTime() + 2_000))],
      new Date(now.getTime() + 2_000)
    );
    await repository.completeSyncCohort(ownerId, secondConnectionId, "shared@example.com", {
      cohortId: secondCohortId,
      syncToken: "sync-work",
      lastConfirmedAt: new Date(now.getTime() + 2_000)
    });

    const deduplicated = await repository.listEvents(ownerId, {
      startDate: "2026-08-10",
      endDate: "2026-08-10",
      now: new Date(now.getTime() + 3_000)
    });
    expect(deduplicated.events).toHaveLength(2);
    expect(
      deduplicated.events.find(({ source }) => source.availableViaAccounts === 2)
    ).toMatchObject({
      title: "Planning via work",
      source: {
        accountLabel: "work@example.com",
        availableViaAccounts: 2,
        calendarLabel: "Shared"
      }
    });
    await repository.markConnectionHealth(ownerId, secondConnectionId, {
      status: "stale",
      reason: "discovery_failed",
      now: new Date(now.getTime() + 3_500)
    });
    const connectionFailover = await repository.listEvents(ownerId, {
      startDate: "2026-08-10",
      endDate: "2026-08-10",
      now: new Date(now.getTime() + 3_750)
    });
    expect(
      connectionFailover.events.find(({ source }) => source.availableViaAccounts === 2)
    ).toMatchObject({ title: "Planning updated", stale: false });

    const confirmedAt = new Date(now.getTime() + 3_900);
    await repository.markCalendarDue(
      ownerId,
      secondConnectionId,
      calendarExternalIdHash("calendar", "shared@example.com"),
      confirmedAt
    );
    const [unchangedClaim] = await repository.claimDueCalendars({ now: confirmedAt });
    await repository.completeSyncCohort(ownerId, secondConnectionId, "shared@example.com", {
      cohortId: secondCohortId,
      claimToken: unchangedClaim!.claimToken,
      syncToken: "sync-work-fresh",
      unchangedFrom: { syncToken: "sync-work", queryFingerprint: "f".repeat(64) },
      lastConfirmedAt: confirmedAt
    });
    const recovered = await repository.listEvents(ownerId, {
      startDate: "2026-08-10",
      endDate: "2026-08-10",
      now: confirmedAt
    });
    expect(recovered.events.find(({ source }) => source.availableViaAccounts === 2)).toMatchObject({
      title: "Planning via work",
      stale: false,
      lastConfirmedAt: confirmedAt.toISOString()
    });

    const resetAt = new Date(now.getTime() + 4_000);
    await repository.markCalendarDue(
      ownerId,
      secondConnectionId,
      calendarExternalIdHash("calendar", "shared@example.com"),
      resetAt
    );
    const resetClaim = (await repository.claimDueCalendars({ now: resetAt })).find(
      ({ connectionId }) => connectionId === secondConnectionId
    );
    expect(resetClaim).toBeDefined();
    await repository.resetIncrementalSync(ownerId, secondConnectionId, "shared@example.com", {
      cohortId: "83000000-0000-4000-8000-000000000004",
      queryFingerprint: "f".repeat(64),
      claimToken: resetClaim!.claimToken,
      reason: "sync_token_expired",
      now: resetAt
    });
    const failover = await repository.listEvents(ownerId, {
      startDate: "2026-08-10",
      endDate: "2026-08-10",
      now: new Date(now.getTime() + 5_000)
    });
    expect(failover.events.find(({ title }) => title === "Planning updated")).toMatchObject({
      title: "Planning updated",
      stale: false
    });
  });

  it("retains availability and persists owner-scoped Planner event actions", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "b1".repeat(32),
      accountLabel: "work@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "work@example.com",
          label: "Work",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    await repository.beginSyncCohort(ownerId, firstConnectionId, "work@example.com", {
      cohortId: firstCohortId,
      queryFingerprint: "a1".repeat(32),
      full: true,
      now
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "work@example.com",
      firstCohortId,
      [
        { ...event("busy-event", "Planning review", now), availability: "busy" as const },
        { ...event("free-event", "Optional coffee", now), availability: "free" as const }
      ],
      now
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "work@example.com", {
      cohortId: firstCohortId,
      syncToken: "sync-actions",
      lastConfirmedAt: now
    });

    const initial = await repository.listEvents(ownerId, {
      startDate: "2026-08-10",
      endDate: "2026-08-10",
      now
    });
    expect(initial.events.map(({ availability }) => availability).sort()).toEqual(["busy", "free"]);
    const busyEvent = initial.events.find(({ title }) => title === "Planning review")!;
    await expect(
      repository.setEventPlannerVisibility(otherOwnerId, busyEvent.id, false, now)
    ).rejects.toThrow();
    await expect(
      repository.setEventPlannerVisibility(ownerId, busyEvent.id, false, now)
    ).resolves.toEqual({ eventId: busyEvent.id, plannerDisposition: "dismissed" });
    await expect(
      repository.listEvents(ownerId, {
        startDate: "2026-08-10",
        endDate: "2026-08-10",
        now
      })
    ).resolves.toMatchObject({
      events: expect.arrayContaining([
        expect.objectContaining({ id: busyEvent.id, plannerDisposition: "dismissed" })
      ])
    });
    await repository.setEventPlannerVisibility(ownerId, busyEvent.id, true, now);

    const tasks = createTaskRepository(harness.database);
    const existing = await tasks.create(ownerId, {
      title: "Existing task",
      plannedDate: "2026-08-10"
    });
    const created = await repository.createTaskFromEvent(ownerId, busyEvent.id, "2026-08-10", now);
    await expect(
      repository.createTaskFromEvent(ownerId, busyEvent.id, "2026-08-10", now)
    ).resolves.toEqual(created);
    expect(await tasks.getById(ownerId, created.taskId)).toMatchObject({
      title: "Planning review",
      plannedDate: "2026-08-10",
      plannedStartMinutes: 600,
      plannedMinutes: 60,
      originKind: "google_calendar",
      originUrl: "https://calendar.google.com/calendar/event?eid=safe",
      originEventId: busyEvent.id
    });
    expect(
      (await tasks.getPlannerRange(ownerId, { startDate: "2026-08-10", days: 1 })).map(
        ({ id }) => id
      )
    ).toEqual([created.taskId, existing.id]);
    await expect(
      repository.listEvents(ownerId, {
        startDate: "2026-08-10",
        endDate: "2026-08-10",
        now
      })
    ).resolves.toMatchObject({
      events: expect.arrayContaining([
        expect.objectContaining({ id: busyEvent.id, plannerDisposition: "task_created" })
      ])
    });

    const firstCreatedTask = (await tasks.getById(ownerId, created.taskId))!;
    const epochBeforeTrash = await repository.getCalendarProjectionEpoch(ownerId);
    const trashedFirstTask = await tasks.trash(ownerId, created.taskId, {
      expectedVersion: firstCreatedTask.version
    });
    expect(await repository.getCalendarProjectionEpoch(ownerId)).not.toBe(epochBeforeTrash);
    await expect(
      repository.listEvents(ownerId, {
        startDate: "2026-08-10",
        endDate: "2026-08-10",
        now
      })
    ).resolves.toMatchObject({
      events: expect.arrayContaining([
        expect.objectContaining({ id: busyEvent.id, plannerDisposition: "visible" })
      ])
    });

    const recreated = await repository.createTaskFromEvent(
      ownerId,
      busyEvent.id,
      "2026-08-10",
      now
    );
    expect(recreated.taskId).not.toBe(created.taskId);
    await expect(
      repository.createTaskFromEvent(ownerId, busyEvent.id, "2026-08-10", now)
    ).resolves.toEqual(recreated);

    const restoredFirstTask = await tasks.restore(ownerId, created.taskId, {
      expectedVersion: trashedFirstTask.version
    });
    await expect(
      repository.createTaskFromEvent(ownerId, busyEvent.id, "2026-08-10", now)
    ).resolves.toMatchObject({
      eventId: busyEvent.id,
      plannerDisposition: "task_created",
      taskId: restoredFirstTask.id
    });

    const trashedRestoredTask = await tasks.trash(ownerId, restoredFirstTask.id, {
      expectedVersion: restoredFirstTask.version
    });
    const secondTask = (await tasks.getById(ownerId, recreated.taskId))!;
    await tasks.trash(ownerId, recreated.taskId, { expectedVersion: secondTask.version });
    await tasks.permanentlyDelete(ownerId, restoredFirstTask.id, {
      expectedVersion: trashedRestoredTask.version
    });
    await expect(
      repository.listEvents(ownerId, {
        startDate: "2026-08-10",
        endDate: "2026-08-10",
        now
      })
    ).resolves.toMatchObject({
      events: expect.arrayContaining([
        expect.objectContaining({ id: busyEvent.id, plannerDisposition: "visible" })
      ])
    });

    const linkedAgain = await repository.createTaskFromEvent(
      ownerId,
      busyEvent.id,
      "2026-08-10",
      now
    );
    const linkedAgainTask = (await tasks.getById(ownerId, linkedAgain.taskId))!;
    const epochBeforeUnlink = await repository.getCalendarProjectionEpoch(ownerId);

    await expect(
      tasks.unlinkCalendarOrigin(otherOwnerId, linkedAgainTask.id, {
        expectedVersion: linkedAgainTask.version
      })
    ).rejects.toBeInstanceOf(TaskNotFoundError);
    await expect(
      tasks.unlinkCalendarOrigin(ownerId, linkedAgainTask.id, {
        expectedVersion: linkedAgainTask.version + 1
      })
    ).rejects.toBeInstanceOf(TaskVersionConflictError);

    const unlinked = await tasks.unlinkCalendarOrigin(ownerId, linkedAgainTask.id, {
      expectedVersion: linkedAgainTask.version
    });
    expect(unlinked).toMatchObject({
      id: linkedAgainTask.id,
      originKind: null,
      originUrl: null,
      originEventId: null
    });
    expect(unlinked.version).not.toBe(linkedAgainTask.version);
    expect(await repository.getCalendarProjectionEpoch(ownerId)).not.toBe(epochBeforeUnlink);
    await expect(
      repository.listEvents(ownerId, {
        startDate: "2026-08-10",
        endDate: "2026-08-10",
        now
      })
    ).resolves.toMatchObject({
      events: expect.arrayContaining([
        expect.objectContaining({ id: busyEvent.id, plannerDisposition: "visible" })
      ])
    });
    const recreatedAfterUnlink = await repository.createTaskFromEvent(
      ownerId,
      busyEvent.id,
      "2026-08-10",
      now
    );
    expect(recreatedAfterUnlink).toMatchObject({
      eventId: busyEvent.id,
      plannerDisposition: "task_created"
    });
    expect(recreatedAfterUnlink.taskId).not.toBe(linkedAgainTask.id);
  });

  it("records a sync revision when it backfills a legacy event link onto its task", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "c1".repeat(32),
      accountLabel: "work@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "work@example.com",
          label: "Work",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    await repository.beginSyncCohort(ownerId, firstConnectionId, "work@example.com", {
      cohortId: firstCohortId,
      queryFingerprint: "c2".repeat(32),
      full: true,
      now
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "work@example.com",
      firstCohortId,
      [{ ...event("legacy-event", "Legacy link", now), availability: "busy" as const }],
      now
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "work@example.com", {
      cohortId: firstCohortId,
      syncToken: "sync-legacy-link",
      lastConfirmedAt: now
    });
    const [legacyEvent] = (
      await repository.listEvents(ownerId, { startDate: "2026-08-10", endDate: "2026-08-10", now })
    ).events;
    const created = await repository.createTaskFromEvent(
      ownerId,
      legacyEvent!.id,
      "2026-08-10",
      now
    );
    // A task linked before `origin_event_id` existed carries only the Planner state link.
    await harness.queryRows(
      "update tasks set origin_event_id = null where owner_id = $1::uuid and id = $2::uuid",
      [ownerId, created.taskId]
    );
    const [before] = await harness.queryRows<{ revision: string }>(
      "select max(revision)::text as revision from task_changes where owner_id = $1::uuid",
      [ownerId]
    );

    await expect(
      repository.createTaskFromEvent(ownerId, legacyEvent!.id, "2026-08-10", now)
    ).resolves.toEqual(created);

    const [task] = await harness.queryRows<{
      originEventId: string | null;
      revision: string;
      updatedAt: Date;
    }>(
      `select origin_event_id as "originEventId", revision::text as revision, updated_at as "updatedAt"
         from tasks where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, created.taskId]
    );
    expect(task).toMatchObject({ originEventId: legacyEvent!.id });
    expect(BigInt(task!.revision)).toBe(BigInt(before!.revision) + 1n);
    const changes = await harness.queryRows<{ changeKind: string; changedAt: Date }>(
      `select change_kind as "changeKind", changed_at as "changedAt"
         from task_changes
        where owner_id = $1::uuid and task_id = $2::uuid and revision = $3::bigint`,
      [ownerId, created.taskId, task!.revision]
    );
    // The upsert marker matches the task, so pull-time reconciliation has nothing to repair.
    expect(changes).toEqual([{ changeKind: "upsert", changedAt: task!.updatedAt }]);
    const [{ revision: afterReconcile }] = await harness.queryRows<{ revision: string }>(
      "select max(revision)::text as revision from task_changes where owner_id = $1::uuid",
      [ownerId]
    );
    await harness.database.transaction(async (transaction) => {
      await expect(reconcileOwnerTaskChanges(transaction as never, ownerId, now)).resolves.toEqual({
        revision: null,
        upsertedTaskIds: [],
        deletedTaskIds: []
      });
    });
    expect(afterReconcile).toBe(task!.revision);
  });

  it("takes over an expired pending cohort and rejects its stale page writer", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "f2".repeat(32),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "primary@example.com",
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    const [firstClaim] = await repository.claimDueCalendars({
      now,
      limit: 1,
      leaseMilliseconds: 10_000
    });
    expect(firstClaim).toBeDefined();
    await repository.beginSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      queryFingerprint: "f3".repeat(32),
      claimToken: firstClaim!.claimToken,
      full: true,
      now
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "primary@example.com",
      firstCohortId,
      [event("stale-page", "Stale page", now)],
      firstClaim!.claimToken,
      new Date(now.getTime() + 1_000)
    );

    const takeoverAt = new Date(now.getTime() + 10_001);
    await expect(
      repository.markCalendarSyncFailure(
        ownerId,
        firstConnectionId,
        calendarExternalIdHash("calendar", "primary@example.com"),
        {
          claimToken: firstClaim!.claimToken,
          status: "stale",
          reason: "late_worker",
          nextSyncAt: new Date(takeoverAt.getTime() + 60_000),
          now: takeoverAt
        }
      )
    ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
    const [takeover] = await repository.claimDueCalendars({
      now: takeoverAt,
      limit: 1,
      leaseMilliseconds: 60_000
    });
    expect(takeover?.claimToken).not.toBe(firstClaim!.claimToken);
    expect(takeover?.pendingCohortId).toBeNull();
    await expect(
      repository.markCalendarSyncFailure(
        ownerId,
        firstConnectionId,
        calendarExternalIdHash("calendar", "primary@example.com"),
        {
          claimToken: firstClaim!.claimToken,
          status: "stale",
          reason: "superseded_worker",
          nextSyncAt: new Date(takeoverAt.getTime() + 60_000),
          now: new Date(takeoverAt.getTime() + 1)
        }
      )
    ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
    await expect(
      repository.upsertObservationPage(
        ownerId,
        firstConnectionId,
        "primary@example.com",
        firstCohortId,
        [event("late-page", "Late page", takeoverAt)],
        firstClaim!.claimToken,
        new Date(takeoverAt.getTime() + 1)
      )
    ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
    const [oldPending] = await harness.queryRows<{ count: string }>(
      `select count(*)::text as count
         from calendar_event_observations
        where owner_id = $1::uuid and cohort_id = $2::uuid`,
      [ownerId, firstCohortId]
    );
    expect(oldPending?.count).toBe("0");

    await repository.beginSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: secondCohortId,
      queryFingerprint: "f3".repeat(32),
      claimToken: takeover!.claimToken,
      full: true,
      now: takeoverAt
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "primary@example.com",
      secondCohortId,
      [event("fresh-page", "Fresh page", takeoverAt)],
      takeover!.claimToken,
      new Date(takeoverAt.getTime() + 1)
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: secondCohortId,
      syncToken: "fresh-sync-token",
      claimToken: takeover!.claimToken,
      lastConfirmedAt: takeoverAt,
      now: new Date(takeoverAt.getTime() + 2)
    });
    await expect(
      repository.listEvents(ownerId, {
        startDate: "2026-08-10",
        endDate: "2026-08-10",
        now: new Date(takeoverAt.getTime() + 3)
      })
    ).resolves.toMatchObject({ events: [{ title: "Fresh page" }] });
  });

  it("lets push notifications advance only healthy or pristine initial-sync schedules", async () => {
    const repository = createCalendarTestRepository();
    const externalCalendarId = "primary@example.com";
    const externalCalendarHash = calendarExternalIdHash("calendar", externalCalendarId);
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "f6".repeat(32),
      accountLabel: "push@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId,
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );

    type PersistedSchedule = {
      nextSyncAt: Date | null;
      status: string;
      statusReason: string | null;
      updatedAt: Date;
    };
    async function schedule(): Promise<PersistedSchedule> {
      const [row] = await harness.queryRows<PersistedSchedule>(
        `select next_sync_at as "nextSyncAt",
                status,
                status_reason as "statusReason",
                updated_at as "updatedAt"
           from calendar_connection_calendars
          where owner_id = $1::uuid
            and connection_id = $2::uuid
            and external_calendar_hash = $3`,
        [ownerId, firstConnectionId, externalCalendarHash]
      );
      if (!row) throw new Error("The test calendar schedule was not found.");
      return row;
    }

    const initialPushAt = new Date(now.getTime() + 1_000);
    await expect(
      repository.markCalendarDue(ownerId, firstConnectionId, externalCalendarHash, initialPushAt)
    ).resolves.toBe(true);
    await expect(schedule()).resolves.toMatchObject({
      nextSyncAt: initialPushAt,
      status: "syncing",
      statusReason: "initial_sync"
    });

    const healthyFutureAt = new Date(now.getTime() + 60 * 60_000);
    await harness.queryRows(
      `update calendar_connection_calendars
          set status = 'healthy',
              status_reason = null,
              last_confirmed_at = $4,
              next_sync_at = $5,
              updated_at = $4
        where owner_id = $1::uuid
          and connection_id = $2::uuid
          and external_calendar_hash = $3`,
      [ownerId, firstConnectionId, externalCalendarHash, initialPushAt, healthyFutureAt]
    );
    const healthyPushAt = new Date(now.getTime() + 2_000);
    await expect(
      repository.markCalendarDue(ownerId, firstConnectionId, externalCalendarHash, healthyPushAt)
    ).resolves.toBe(true);
    await expect(schedule()).resolves.toMatchObject({
      nextSyncAt: healthyPushAt,
      status: "healthy",
      statusReason: null,
      updatedAt: healthyPushAt
    });

    const claimAt = new Date(now.getTime() + 3_000);
    await harness.queryRows(
      `update calendar_connection_calendars
          set next_sync_at = $4,
              updated_at = $4
        where owner_id = $1::uuid
          and connection_id = $2::uuid
          and external_calendar_hash = $3`,
      [ownerId, firstConnectionId, externalCalendarHash, claimAt]
    );
    await expect(
      repository.claimDueCalendars({ now: claimAt, limit: 1, leaseMilliseconds: 60_000 })
    ).resolves.toMatchObject([{ externalCalendarHash, status: "syncing" }]);
    const claimedSchedule = await schedule();
    await expect(
      repository.markCalendarDue(
        ownerId,
        firstConnectionId,
        externalCalendarHash,
        new Date(claimAt.getTime() + 1)
      )
    ).resolves.toBe(false);
    await expect(schedule()).resolves.toEqual(claimedSchedule);

    const notificationAt = new Date(now.getTime() + 10 * 60_000);
    const protectedFutureAt = new Date(now.getTime() + 60 * 60_000);
    const protectedUpdatedAt = new Date(now.getTime() + 5 * 60_000);
    const protectedStates = [
      ["syncing", "initial_sync", protectedFutureAt],
      ["stale", "sync_failed", protectedFutureAt],
      ["stale", "read_only", protectedFutureAt],
      ["unavailable", "retry_exhausted", protectedFutureAt],
      ["unavailable", "storage_limit", null],
      ["needs_reconnect", "invalid_grant", null]
    ] as const;
    for (const [status, statusReason, nextSyncAt] of protectedStates) {
      await harness.queryRows(
        `update calendar_connection_calendars
            set status = $4,
                status_reason = $5,
                sync_claim_token = null,
                sync_claim_expires_at = null,
                next_sync_at = $6,
                updated_at = $7
          where owner_id = $1::uuid
            and connection_id = $2::uuid
            and external_calendar_hash = $3`,
        [
          ownerId,
          firstConnectionId,
          externalCalendarHash,
          status,
          statusReason,
          nextSyncAt,
          protectedUpdatedAt
        ]
      );
      const beforePush = await schedule();
      await expect(
        repository.markCalendarDue(ownerId, firstConnectionId, externalCalendarHash, notificationAt)
      ).resolves.toBe(false);
      await expect(schedule()).resolves.toEqual(beforePush);
      await expect(
        repository.claimDueCalendars({ now: notificationAt, limit: 1 })
      ).resolves.toEqual([]);
    }
  });

  it("persists and removes a maximum-size page with bounded set-based statements", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "f4".repeat(32),
      accountLabel: "bulk@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "bulk@example.com",
          label: "Bulk",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    const [claim] = await repository.claimDueCalendars({
      now,
      limit: 1,
      leaseMilliseconds: 10 * 60_000
    });
    await repository.beginSyncCohort(ownerId, firstConnectionId, "bulk@example.com", {
      cohortId: firstCohortId,
      queryFingerprint: "f5".repeat(32),
      claimToken: claim!.claimToken,
      full: true,
      now
    });
    const page = Array.from({ length: 2_500 }, (_, index) =>
      event(`bulk-event-${index}`, `Bulk event ${index}`, now)
    );
    const writeStartedAt = performance.now();
    await expect(
      repository.upsertObservationPage(
        ownerId,
        firstConnectionId,
        "bulk@example.com",
        firstCohortId,
        page,
        claim!.claimToken,
        new Date(now.getTime() + 1_000)
      )
    ).resolves.toBe(2_500);
    expect(performance.now() - writeStartedAt).toBeLessThan(10_000);

    const deleteStartedAt = performance.now();
    await expect(
      repository.deleteObservationPage(
        ownerId,
        firstConnectionId,
        "bulk@example.com",
        firstCohortId,
        page.map(({ externalEventId, instanceKey }) => ({ externalEventId, instanceKey })),
        claim!.claimToken,
        new Date(now.getTime() + 2_000)
      )
    ).resolves.toBe(2_500);
    expect(performance.now() - deleteStartedAt).toBeLessThan(10_000);
    const [remaining] = await harness.queryRows<{ count: string }>(
      `select count(*)::text as count
         from calendar_event_observations
        where owner_id = $1::uuid and cohort_id = $2::uuid`,
      [ownerId, firstCohortId]
    );
    expect(remaining?.count).toBe("0");
  }, 30_000);

  it("confirms an empty incremental sync without writing observations and retains cohort freshness", async () => {
    const repository = createCalendarTestRepository();
    const externalCalendarId = "primary@example.com";
    const calendarHash = calendarExternalIdHash("calendar", externalCalendarId);
    const queryFingerprint = "2".repeat(64);
    const tombstoneExpiresAt = new Date(now.getTime() + 7 * 86_400_000);
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "1".repeat(64),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId,
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    await repository.beginSyncCohort(ownerId, firstConnectionId, externalCalendarId, {
      cohortId: firstCohortId,
      queryFingerprint,
      full: true,
      now
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      externalCalendarId,
      firstCohortId,
      [
        event("old-event", "Still here", now),
        {
          ...event("cancelled-event", "Cancelled", now),
          status: "cancelled",
          interval: null,
          tombstoneExpiresAt
        }
      ],
      now
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, externalCalendarId, {
      cohortId: firstCohortId,
      syncToken: "sync-old",
      lastConfirmedAt: now
    });

    const failedAt = new Date(now.getTime() + 29 * 86_400_000);
    await repository.markCalendarDue(ownerId, firstConnectionId, calendarHash, failedAt);
    const [failedClaim] = await repository.claimDueCalendars({ now: failedAt });
    const retryAt = new Date(failedAt.getTime() + 10_000);
    await repository.markCalendarSyncFailure(ownerId, firstConnectionId, calendarHash, {
      claimToken: failedClaim!.claimToken,
      status: "stale",
      reason: "sync_failed",
      nextSyncAt: retryAt,
      now: failedAt
    });
    const range = { startDate: "2026-08-10", endDate: "2026-08-10" };
    await expect(
      repository.listEvents(ownerId, { ...range, now: failedAt })
    ).resolves.toMatchObject({
      events: [{ title: "Still here", stale: true, lastConfirmedAt: now.toISOString() }]
    });

    const [expiredClaim] = await repository.claimDueCalendars({
      now: retryAt,
      leaseMilliseconds: 10_000
    });
    const confirmedAt = new Date(retryAt.getTime() + 10_000);
    const nextSyncAt = new Date(confirmedAt.getTime() + 15 * 60_000);
    const completion = {
      cohortId: firstCohortId,
      claimToken: expiredClaim!.claimToken,
      syncToken: "sync-fresh",
      unchangedFrom: { syncToken: "sync-old", queryFingerprint },
      now: confirmedAt,
      nextSyncAt
    };
    const epoch = await repository.getCalendarProjectionEpoch(ownerId);
    await harness.queryRows(`
      create function reject_calendar_observation_writes() returns trigger
      language plpgsql as $$
      begin
        raise exception 'Unexpected write to calendar_event_observations';
      end;
      $$
    `);
    try {
      // Statement-level instrumentation also rejects writes that affect zero rows.
      await harness.queryRows(`
        create trigger reject_calendar_observation_writes
        before insert or update or delete on calendar_event_observations
        for each statement execute function reject_calendar_observation_writes()
      `);
      await expect(
        repository.completeSyncCohort(ownerId, firstConnectionId, externalCalendarId, completion)
      ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
      const [claim] = await repository.claimDueCalendars({ now: confirmedAt });
      await expect(
        repository.completeSyncCohort(ownerId, firstConnectionId, externalCalendarId, completion)
      ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
      const current = { ...completion, claimToken: claim!.claimToken };
      for (const mismatched of [
        { ...current, cohortId: incrementalCohortId },
        { ...current, unchangedFrom: { syncToken: "wrong-cursor", queryFingerprint } },
        { ...current, unchangedFrom: { syncToken: "sync-old", queryFingerprint: "3".repeat(64) } }
      ]) {
        await expect(
          repository.completeSyncCohort(ownerId, firstConnectionId, externalCalendarId, mismatched)
        ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
      }
      await expect(
        repository.completeSyncCohort(otherOwnerId, firstConnectionId, externalCalendarId, current)
      ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
      await expect(repository.listCalendars(ownerId, firstConnectionId)).resolves.toMatchObject([
        { syncToken: "sync-old", lastConfirmedAt: now }
      ]);
      await expect(
        repository.completeSyncCohort(ownerId, firstConnectionId, externalCalendarId, current)
      ).resolves.toMatchObject({
        activeCohortId: firstCohortId,
        pendingCohortId: null,
        syncToken: "sync-fresh",
        syncClaimToken: null,
        syncClaimExpiresAt: null,
        status: "healthy",
        retryCount: 0,
        lastConfirmedAt: confirmedAt,
        nextSyncAt
      });
    } finally {
      await harness.queryRows("drop function reject_calendar_observation_writes() cascade");
    }

    await expect(repository.getCalendarProjectionEpoch(ownerId)).resolves.toBe(epoch);
    await expect(
      harness.queryRows(
        "select tombstone_expires_at from calendar_event_observations where status = 'cancelled'"
      )
    ).resolves.toEqual([{ tombstone_expires_at: tombstoneExpiresAt }]);
    const readAt = new Date(now.getTime() + 31 * 86_400_000);
    await expect(repository.pruneRetainedData({ now: readAt })).resolves.toMatchObject({
      staleSources: 0,
      observations: 1
    });

    await expect(repository.listEvents(ownerId, { ...range, now: readAt })).resolves.toMatchObject({
      events: [{ title: "Still here", stale: false, lastConfirmedAt: confirmedAt.toISOString() }]
    });
    const cutoff = new Date(confirmedAt.getTime() + 30 * 86_400_000);
    await expect(repository.listEvents(ownerId, { ...range, now: cutoff })).resolves.toMatchObject({
      events: []
    });
    await expect(repository.pruneRetainedData({ now: cutoff })).resolves.toMatchObject({
      staleSources: 1,
      observations: 1
    });
  });

  it("keeps the retained active cohort visibly stale during a full shadow refresh", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "21".repeat(32),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "primary@example.com",
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    await repository.beginSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      queryFingerprint: "22".repeat(32),
      full: true,
      now
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "primary@example.com",
      firstCohortId,
      [event("retained", "Retained", now)],
      now
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      syncToken: "sync-old",
      lastConfirmedAt: now
    });

    const refreshAt = new Date(now.getTime() + 1_000);
    await repository.beginSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: secondCohortId,
      queryFingerprint: "23".repeat(32),
      full: true,
      now: refreshAt
    });
    await expect(
      repository.listEvents(ownerId, {
        startDate: "2026-08-10",
        endDate: "2026-08-10",
        now: new Date(refreshAt.getTime() + 1)
      })
    ).resolves.toMatchObject({ events: [{ title: "Retained", stale: true }] });

    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "primary@example.com",
      secondCohortId,
      [event("replacement", "Replacement", refreshAt)],
      refreshAt
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: secondCohortId,
      syncToken: "sync-new",
      lastConfirmedAt: refreshAt
    });
    await expect(
      repository.listEvents(ownerId, {
        startDate: "2026-08-10",
        endDate: "2026-08-10",
        now: new Date(refreshAt.getTime() + 2)
      })
    ).resolves.toMatchObject({ events: [{ title: "Replacement", stale: false }] });
  });

  it("aggregates partial multi-calendar sync health without premature recovery", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "24".repeat(32),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "primary@example.com",
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        },
        {
          externalCalendarId: "team@example.com",
          label: "Team",
          timezone: "Europe/Zagreb",
          accessRole: "reader",
          primary: false
        }
      ],
      now
    );
    await repository.setCalendarSelectedByHash(
      ownerId,
      firstConnectionId,
      calendarExternalIdHash("calendar", "team@example.com"),
      true,
      new Date(now.getTime() + 1)
    );
    await repository.beginSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      queryFingerprint: "25".repeat(32),
      full: true,
      now
    });
    await repository.completeSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      syncToken: "primary-sync",
      lastConfirmedAt: now
    });
    await expect(repository.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      status: "syncing",
      statusReason: "initial_sync"
    });

    const [teamClaim] = await repository.claimDueCalendars({ now: new Date(now.getTime() + 1) });
    expect(teamClaim?.externalCalendarId).toBe("team@example.com");
    const failureAt = new Date(now.getTime() + 1_000);
    const failed = await repository.markCalendarSyncFailure(
      ownerId,
      firstConnectionId,
      teamClaim!.externalCalendarHash,
      {
        claimToken: teamClaim!.claimToken,
        status: "stale",
        reason: "sync_failed",
        nextSyncAt: new Date(failureAt.getTime() + 60_000),
        now: failureAt
      }
    );
    await expect(repository.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      status: "stale",
      statusReason: "sync_failed"
    });

    const [recoveryClaim] = await repository.claimDueCalendars({ now: failed.nextSyncAt! });
    expect(recoveryClaim?.externalCalendarId).toBe("team@example.com");
    await repository.beginSyncCohort(ownerId, firstConnectionId, "team@example.com", {
      cohortId: secondCohortId,
      queryFingerprint: "26".repeat(32),
      claimToken: recoveryClaim!.claimToken,
      full: true,
      now: failed.nextSyncAt!
    });
    await repository.completeSyncCohort(ownerId, firstConnectionId, "team@example.com", {
      cohortId: secondCohortId,
      syncToken: "team-sync",
      claimToken: recoveryClaim!.claimToken,
      lastConfirmedAt: failed.nextSyncAt!
    });
    await expect(repository.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      status: "healthy",
      statusReason: null
    });
  });

  it("releases only the current sync claim and keeps the active cohort as stale", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "3".repeat(64),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "primary@example.com",
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    await repository.beginSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      queryFingerprint: "4".repeat(64),
      full: true,
      now
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "primary@example.com",
      firstCohortId,
      [event("event-a", "Planning", now)],
      now
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      syncToken: "sync-1",
      lastConfirmedAt: now,
      nextSyncAt: new Date(now.getTime() + 60_000)
    });

    const failureAt = new Date(now.getTime() + 60_000);
    const [firstClaim] = await repository.claimDueCalendars({ now: failureAt });
    expect(firstClaim).toBeDefined();
    await repository.beginSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: incrementalCohortId,
      queryFingerprint: "4".repeat(64),
      claimToken: firstClaim!.claimToken,
      full: false,
      now: failureAt
    });
    const failed = await repository.markCalendarSyncFailure(
      ownerId,
      firstConnectionId,
      calendarExternalIdHash("calendar", "primary@example.com"),
      {
        claimToken: firstClaim!.claimToken,
        status: "stale",
        reason: "read_only",
        nextSyncAt: new Date(failureAt.getTime() + 48 * 60 * 60_000),
        now: failureAt
      }
    );
    expect(failed).toMatchObject({
      activeCohortId: firstCohortId,
      pendingCohortId: null,
      queryFingerprint: null,
      retryCount: 0,
      status: "stale",
      syncToken: null,
      syncClaimToken: null
    });
    expect(failed.nextSyncAt).toEqual(new Date(failureAt.getTime() + 24 * 60 * 60_000));
    await expect(
      repository.listEvents(ownerId, {
        startDate: "2026-08-10",
        endDate: "2026-08-10",
        now: new Date(failureAt.getTime() + 1_000)
      })
    ).resolves.toMatchObject({ events: [{ title: "Planning", stale: true }] });

    const [newClaim] = await repository.claimDueCalendars({ now: failed.nextSyncAt! });
    expect(newClaim?.claimToken).not.toBe(firstClaim!.claimToken);
    expect(newClaim).toMatchObject({ syncToken: null, queryFingerprint: null });
    await expect(
      repository.resetIncrementalSync(ownerId, firstConnectionId, "primary@example.com", {
        cohortId: secondCohortId,
        queryFingerprint: "4".repeat(64),
        claimToken: firstClaim!.claimToken,
        reason: "late_410_worker",
        now: failed.nextSyncAt!
      })
    ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
    await expect(
      repository.markCalendarSyncFailure(
        ownerId,
        firstConnectionId,
        calendarExternalIdHash("calendar", "primary@example.com"),
        {
          claimToken: firstClaim!.claimToken,
          status: "stale",
          reason: "late_worker",
          nextSyncAt: new Date(failed.nextSyncAt!.getTime() + 60_000),
          now: failed.nextSyncAt!
        }
      )
    ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
    await expect(repository.listCalendars(ownerId, firstConnectionId)).resolves.toMatchObject([
      { syncClaimToken: newClaim!.claimToken }
    ]);
    await expect(
      repository.retryConnectionSync(ownerId, firstConnectionId, failed.nextSyncAt!)
    ).resolves.toBe(0);
    const firstRestoredTransient = await repository.markCalendarSyncFailure(
      ownerId,
      firstConnectionId,
      calendarExternalIdHash("calendar", "primary@example.com"),
      {
        claimToken: newClaim!.claimToken,
        status: "stale",
        reason: "retry_exhausted",
        nextSyncAt: new Date(failed.nextSyncAt!.getTime() + 24 * 60 * 60_000),
        now: failed.nextSyncAt!
      }
    );
    expect(firstRestoredTransient).toMatchObject({ retryCount: 1, status: "stale" });
    const manualRetryAt = new Date(failed.nextSyncAt!.getTime() + 1_000);
    await expect(
      repository.retryConnectionSync(ownerId, firstConnectionId, manualRetryAt)
    ).resolves.toBe(1);
    await expect(repository.listCalendars(ownerId, firstConnectionId)).resolves.toMatchObject([
      {
        nextSyncAt: manualRetryAt,
        retryCount: 0,
        status: "syncing",
        statusReason: "manual_retry",
        syncClaimToken: null
      }
    ]);
    await expect(repository.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      status: "syncing",
      statusReason: "manual_retry"
    });
  });

  it("prunes expired watch channels without exposing their provider identifiers", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "5".repeat(64),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "primary@example.com",
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    await repository.saveWatchChannel(ownerId, firstConnectionId, {
      externalCalendarId: "primary@example.com",
      providerChannelId: "channel-identifier-123",
      providerResourceId: "resource-id",
      providerResourceUri: "https://www.googleapis.com/calendar/v3/calendars/opaque/events",
      channelTokenHash: "6".repeat(64),
      expiresAt: new Date(now.getTime() + 60_000),
      now
    });

    await expect(
      repository.pruneRetainedData({ now: new Date(now.getTime() + 60_001) })
    ).resolves.toMatchObject({ watchChannels: 1 });
    await expect(
      repository.listWatchChannelsForConnection(ownerId, firstConnectionId)
    ).resolves.toEqual([]);
  });

  it("purges calendar content after thirty days and forces a content-free full recovery", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "51".repeat(32),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "primary@example.com",
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    await repository.beginSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      queryFingerprint: "52".repeat(32),
      full: true,
      now
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "primary@example.com",
      firstCohortId,
      [event("private-old-event", "Private retained title", now)],
      now
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      syncToken: "old-incremental-token",
      lastConfirmedAt: now
    });

    const epochBeforeRetentionPurge = await repository.getCalendarProjectionEpoch(ownerId);
    const pruneAt = new Date(now.getTime() + 31 * 86_400_000);
    await expect(repository.pruneRetainedData({ now: pruneAt })).resolves.toMatchObject({
      observations: 1,
      orphanEvents: 1
    });
    await expect(
      repository.listEvents(ownerId, {
        startDate: "2026-08-10",
        endDate: "2026-08-10",
        now: pruneAt
      })
    ).resolves.toMatchObject({ events: [] });
    await expect(repository.getCalendarProjectionEpoch(ownerId)).resolves.not.toBe(
      epochBeforeRetentionPurge
    );
    await expect(repository.listCalendars(ownerId, firstConnectionId)).resolves.toMatchObject([
      {
        activeCohortId: null,
        pendingCohortId: null,
        queryFingerprint: null,
        syncToken: null,
        status: "stale",
        statusReason: "content_retention_expired",
        nextSyncAt: pruneAt
      }
    ]);
  });

  it("leases watch renewal atomically and rejects stale renewal workers", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "a1".repeat(32),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "primary@example.com",
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    const providerChannelId = "renewal-channel-123";
    await repository.saveWatchChannel(ownerId, firstConnectionId, {
      externalCalendarId: "primary@example.com",
      providerChannelId,
      providerResourceId: "resource-id",
      providerResourceUri: "https://www.googleapis.com/calendar/v3/calendars/opaque/events",
      channelTokenHash: "b1".repeat(32),
      expiresAt: new Date(now.getTime() + 60 * 60_000),
      now
    });

    const [firstClaim] = await repository.claimWatchChannelsDueForRenewal({
      before: new Date(now.getTime() + 2 * 60 * 60_000),
      now,
      leaseUntil: new Date(now.getTime() + 60_000)
    });
    expect(firstClaim?.renewalClaimToken).toBeTruthy();
    await expect(
      repository.getWatchChannelByProviderId(providerChannelId, now)
    ).resolves.toBeNull();
    await expect(
      repository.claimWatchChannelsDueForRenewal({
        before: new Date(now.getTime() + 2 * 60 * 60_000),
        now: new Date(now.getTime() + 1_000),
        leaseUntil: new Date(now.getTime() + 61_000)
      })
    ).resolves.toEqual([]);

    const reclaimAt = new Date(now.getTime() + 60_000);
    const [reclaimed] = await repository.claimWatchChannelsDueForRenewal({
      before: new Date(now.getTime() + 2 * 60 * 60_000),
      now: reclaimAt,
      leaseUntil: new Date(reclaimAt.getTime() + 60_000)
    });
    expect(reclaimed?.renewalClaimToken).not.toBe(firstClaim!.renewalClaimToken);
    await expect(
      repository.releaseWatchChannelRenewal(
        ownerId,
        providerChannelId,
        firstClaim!.renewalClaimToken,
        { retryAt: new Date(reclaimAt.getTime() + 60_000), now: reclaimAt }
      )
    ).resolves.toBe(false);
    const retryAt = new Date(reclaimAt.getTime() + 60_000);
    await expect(
      repository.releaseWatchChannelRenewal(
        ownerId,
        providerChannelId,
        reclaimed!.renewalClaimToken,
        { retryAt, now: reclaimAt }
      )
    ).resolves.toBe(true);
    await expect(
      repository.getWatchChannelByProviderId(
        providerChannelId,
        new Date(reclaimAt.getTime() + 1_000)
      )
    ).resolves.toMatchObject({ state: "active", renewalRetryAt: retryAt });
    await expect(
      repository.claimWatchChannelsDueForRenewal({
        before: new Date(now.getTime() + 2 * 60 * 60_000),
        now: new Date(retryAt.getTime() - 1),
        leaseUntil: new Date(retryAt.getTime() + 60_000)
      })
    ).resolves.toEqual([]);
    const [retryClaim] = await repository.claimWatchChannelsDueForRenewal({
      before: new Date(now.getTime() + 2 * 60 * 60_000),
      now: retryAt,
      leaseUntil: new Date(retryAt.getTime() + 60_000)
    });
    await expect(
      repository.removeClaimedWatchChannel(ownerId, providerChannelId, reclaimed!.renewalClaimToken)
    ).resolves.toBe(false);
    await expect(
      repository.removeClaimedWatchChannel(
        ownerId,
        providerChannelId,
        retryClaim!.renewalClaimToken
      )
    ).resolves.toBe(true);
  });

  it("returns remote watch cleanup metadata when CalendarList removes a calendar", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "c1".repeat(32),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "primary@example.com",
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        },
        {
          externalCalendarId: "removed@example.com",
          label: "Removed",
          timezone: "Europe/Zagreb",
          accessRole: "reader",
          primary: false
        }
      ],
      now
    );
    await repository.setCalendarSelectedByHash(
      ownerId,
      firstConnectionId,
      calendarExternalIdHash("calendar", "removed@example.com"),
      true,
      now
    );
    await repository.beginSyncCohort(ownerId, firstConnectionId, "removed@example.com", {
      cohortId: firstCohortId,
      queryFingerprint: "c7".repeat(32),
      full: true,
      now
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "removed@example.com",
      firstCohortId,
      [event("removed-event", "Removed event", now)],
      now
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "removed@example.com", {
      cohortId: firstCohortId,
      syncToken: "removed-sync",
      lastConfirmedAt: now
    });
    await repository.saveWatchChannel(ownerId, firstConnectionId, {
      externalCalendarId: "removed@example.com",
      providerChannelId: "removed-channel-123",
      providerResourceId: "removed-resource",
      providerResourceUri: "https://www.googleapis.com/calendar/v3/calendars/removed/events",
      channelTokenHash: "d1".repeat(32),
      expiresAt: new Date(now.getTime() + 60 * 60_000),
      now
    });
    const epochBeforeRemoval = await repository.getCalendarProjectionEpoch(ownerId);

    const replacement = await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "primary@example.com",
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      new Date(now.getTime() + 1_000)
    );
    expect(replacement.calendars).toHaveLength(1);
    expect(replacement.removed).toMatchObject([
      {
        calendar: { externalCalendarId: "removed@example.com", selected: true },
        channels: [{ providerChannelId: "removed-channel-123" }]
      }
    ]);
    await expect(
      repository.listWatchChannelsForConnection(ownerId, firstConnectionId)
    ).resolves.toEqual([]);
    await expect(repository.getCalendarProjectionEpoch(ownerId)).resolves.not.toBe(
      epochBeforeRemoval
    );
    const [canonicalEvents] = await harness.queryRows<{ count: string }>(
      `select count(*)::text as count from calendar_events where owner_id = $1::uuid`,
      [ownerId]
    );
    expect(canonicalEvents?.count).toBe("0");
  });

  it("purges one account on access loss while preserving the same shared source via another", async () => {
    const repository = createCalendarTestRepository();
    for (const [id, subject, label] of [
      [firstConnectionId, "c2".repeat(32), "personal@example.com"],
      [secondConnectionId, "c3".repeat(32), "work@example.com"]
    ] as const) {
      await repository.confirmConnection(ownerId, {
        id,
        provider: "google",
        providerSubjectHash: subject,
        accountLabel: label,
        grantedScopes: ["openid", "email"],
        secret,
        now
      });
      await repository.replaceCalendars(
        ownerId,
        id,
        [
          {
            externalCalendarId: "shared@example.com",
            label: "Shared",
            timezone: "Europe/Zagreb",
            accessRole: "reader",
            primary: true
          }
        ],
        now
      );
    }
    await repository.beginSyncCohort(ownerId, firstConnectionId, "shared@example.com", {
      cohortId: firstCohortId,
      queryFingerprint: "c4".repeat(32),
      full: true,
      now
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "shared@example.com",
      firstCohortId,
      [event("shared-event", "Shared via personal", now)],
      now
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "shared@example.com", {
      cohortId: firstCohortId,
      syncToken: "sync-personal",
      lastConfirmedAt: now
    });
    await repository.beginSyncCohort(ownerId, secondConnectionId, "shared@example.com", {
      cohortId: secondCohortId,
      queryFingerprint: "c5".repeat(32),
      full: true,
      now
    });
    await repository.upsertObservationPage(
      ownerId,
      secondConnectionId,
      "shared@example.com",
      secondCohortId,
      [event("shared-event", "Shared via work", now)],
      now
    );
    await repository.completeSyncCohort(ownerId, secondConnectionId, "shared@example.com", {
      cohortId: secondCohortId,
      syncToken: "sync-work",
      lastConfirmedAt: now
    });
    await repository.saveWatchChannel(ownerId, firstConnectionId, {
      externalCalendarId: "shared@example.com",
      providerChannelId: "access-loss-channel-123",
      providerResourceId: "access-loss-resource",
      providerResourceUri: "https://www.googleapis.com/calendar/v3/calendars/shared/events",
      channelTokenHash: "c6".repeat(32),
      expiresAt: new Date(now.getTime() + 60 * 60_000),
      now
    });
    const epochBeforeAccessLoss = await repository.getCalendarProjectionEpoch(ownerId);

    const replacement = await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "shared@example.com",
          label: "Shared",
          timezone: "Europe/Zagreb",
          accessRole: "freeBusyReader",
          primary: true
        }
      ],
      new Date(now.getTime() + 1_000)
    );

    expect(replacement.removed).toMatchObject([
      {
        calendar: { externalCalendarId: "shared@example.com", selected: true },
        channels: [{ providerChannelId: "access-loss-channel-123" }]
      }
    ]);
    expect(replacement.calendars).toMatchObject([
      {
        accessRole: "freeBusyReader",
        activeCohortId: null,
        selected: false,
        status: "unavailable",
        statusReason: "access_lost"
      }
    ]);
    await expect(
      repository.listWatchChannelsForConnection(ownerId, firstConnectionId)
    ).resolves.toEqual([]);
    const projection = await repository.listEvents(ownerId, {
      startDate: "2026-08-10",
      endDate: "2026-08-10",
      now: new Date(now.getTime() + 2_000)
    });
    expect(projection.events).toMatchObject([
      {
        title: "Shared via work",
        source: { availableViaAccounts: 1 }
      }
    ]);
    expect(projection.projectionEpoch).not.toBe(epochBeforeAccessLoss);

    const recoveryAt = new Date(now.getTime() + 3_000);
    const recovered = await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "shared@example.com",
          label: "Shared",
          timezone: "Europe/Zagreb",
          accessRole: "reader",
          primary: true
        }
      ],
      recoveryAt
    );
    expect(recovered.calendars).toMatchObject([
      {
        activeCohortId: null,
        nextSyncAt: recoveryAt,
        queryFingerprint: null,
        selected: true,
        status: "syncing",
        statusReason: "access_restored",
        syncToken: null
      }
    ]);
    const [recoveryClaim] = await repository.claimDueCalendars({ now: recoveryAt, limit: 1 });
    expect(recoveryClaim).toMatchObject({
      connectionId: firstConnectionId,
      externalCalendarId: "shared@example.com",
      syncToken: null
    });
    await repository.beginSyncCohort(ownerId, firstConnectionId, "shared@example.com", {
      cohortId: incrementalCohortId,
      queryFingerprint: "c7".repeat(32),
      claimToken: recoveryClaim!.claimToken,
      full: true,
      now: recoveryAt
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "shared@example.com",
      incrementalCohortId,
      [event("shared-event", "Shared restored", recoveryAt)],
      recoveryClaim!.claimToken,
      new Date(recoveryAt.getTime() + 1)
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "shared@example.com", {
      cohortId: incrementalCohortId,
      syncToken: "sync-restored",
      claimToken: recoveryClaim!.claimToken,
      lastConfirmedAt: recoveryAt,
      now: new Date(recoveryAt.getTime() + 2)
    });
    await expect(
      repository.listEvents(ownerId, {
        startDate: "2026-08-10",
        endDate: "2026-08-10",
        now: new Date(recoveryAt.getTime() + 3)
      })
    ).resolves.toMatchObject({
      events: [{ source: { availableViaAccounts: 2 }, stale: false }]
    });
  });

  it("does not silently select a newly discovered primary on an established connection", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "d2".repeat(32),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    const initial = await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "old-primary@example.com",
          label: "Old primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    expect(initial.calendars).toMatchObject([
      { externalCalendarId: "old-primary@example.com", selected: true }
    ]);

    const rediscovered = await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "old-primary@example.com",
          label: "Old primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: false
        },
        {
          externalCalendarId: "new-primary@example.com",
          label: "New primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      new Date(now.getTime() + 1_000)
    );
    expect(
      rediscovered.calendars.find(
        ({ externalCalendarId }) => externalCalendarId === "old-primary@example.com"
      )
    ).toMatchObject({ selected: true });
    expect(
      rediscovered.calendars.find(
        ({ externalCalendarId }) => externalCalendarId === "new-primary@example.com"
      )
    ).toMatchObject({ primary: true, selected: false });
    const epochBeforeUnselectedRemoval = await repository.getCalendarProjectionEpoch(ownerId);
    await expect(
      repository.setCalendarSelectedByHash(
        ownerId,
        firstConnectionId,
        calendarExternalIdHash("calendar", "new-primary@example.com"),
        false,
        new Date(now.getTime() + 2_000)
      )
    ).resolves.toMatchObject({ selected: false });
    await expect(repository.getCalendarProjectionEpoch(ownerId)).resolves.toBe(
      epochBeforeUnselectedRemoval
    );
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "old-primary@example.com",
          label: "Old primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      new Date(now.getTime() + 3_000)
    );
    await expect(repository.getCalendarProjectionEpoch(ownerId)).resolves.toBe(
      epochBeforeUnselectedRemoval
    );
  });

  it("keeps local calendar names and colors while provider discovery refreshes its defaults", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "d3".repeat(32),
      accountLabel: "preferences@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "preferences@example.com",
          label: "Provider name",
          providerColor: "#0B8043",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    const calendarHash = calendarExternalIdHash("calendar", "preferences@example.com");
    const preferenceAt = new Date(now.getTime() + 1_000);
    const epochBefore = await repository.getCalendarProjectionEpoch(ownerId);

    await expect(
      repository.setCalendarPreferencesByHash(ownerId, firstConnectionId, calendarHash, {
        displayLabel: "Focus time",
        displayColor: "#7C3AED",
        now: preferenceAt
      })
    ).resolves.toMatchObject({
      label: "Provider name",
      providerColor: "#0B8043",
      displayLabel: "Focus time",
      displayColor: "#7C3AED"
    });
    const epochAfter = await repository.getCalendarProjectionEpoch(ownerId);
    expect(epochAfter).not.toBe(epochBefore);

    await expect(
      repository.setCalendarPreferencesByHash(ownerId, firstConnectionId, calendarHash, {
        displayLabel: "Focus time",
        displayColor: "#7C3AED",
        now: new Date(preferenceAt.getTime() + 1_000)
      })
    ).resolves.toMatchObject({ updatedAt: preferenceAt });
    await expect(repository.getCalendarProjectionEpoch(ownerId)).resolves.toBe(epochAfter);

    const rediscovered = await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "preferences@example.com",
          label: "Provider name updated",
          providerColor: "#039BE5",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      new Date(preferenceAt.getTime() + 2_000)
    );
    expect(rediscovered.calendars).toMatchObject([
      {
        label: "Provider name updated",
        providerColor: "#039BE5",
        displayLabel: "Focus time",
        displayColor: "#7C3AED"
      }
    ]);
    await expect(
      repository.setCalendarPreferencesByHash(otherOwnerId, firstConnectionId, calendarHash, {
        displayLabel: "Not mine",
        displayColor: "#EF4444",
        now: new Date(preferenceAt.getTime() + 3_000)
      })
    ).resolves.toBeNull();
  });

  it("advances discovery fairness without changing connection health", async () => {
    const repository = createCalendarTestRepository();
    for (const [id, subject] of [
      [firstConnectionId, "d4".repeat(32)],
      [secondConnectionId, "d5".repeat(32)]
    ] as const) {
      await repository.confirmConnection(ownerId, {
        id,
        provider: "google",
        providerSubjectHash: subject,
        accountLabel: `${id}@example.com`,
        grantedScopes: ["openid", "email"],
        secret,
        now
      });
    }
    await expect(repository.listConnectionsForDiscovery(1)).resolves.toMatchObject([
      { id: firstConnectionId, status: "healthy", lastDiscoveredAt: null }
    ]);
    const discoveredAt = new Date(now.getTime() + 1_000);
    await expect(
      repository.touchConnectionDiscovery(ownerId, firstConnectionId, discoveredAt)
    ).resolves.toBe(true);
    await expect(repository.listConnectionsForDiscovery(1)).resolves.toMatchObject([
      { id: secondConnectionId, status: "healthy", lastDiscoveredAt: null }
    ]);
    await expect(repository.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      status: "healthy",
      lastDiscoveredAt: discoveredAt
    });
    const claimAt = new Date(now.getTime() + 3_000);
    const [left, right] = await Promise.all([
      repository.claimConnectionsForDiscovery({
        dueBefore: new Date(now.getTime() + 2_000),
        limit: 1,
        now: claimAt
      }),
      repository.claimConnectionsForDiscovery({
        dueBefore: new Date(now.getTime() + 2_000),
        limit: 1,
        now: claimAt
      })
    ]);
    expect(new Set([...left, ...right].map(({ id }) => id))).toEqual(
      new Set([firstConnectionId, secondConnectionId])
    );
  });

  it("claims due calendars fairly across owners before taking a second from one owner", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "d7".repeat(32),
      accountLabel: "dense@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    const denseCalendars = Array.from({ length: 5 }, (_, index) => ({
      externalCalendarId: `dense-${index}@example.com`,
      label: `Dense ${index}`,
      timezone: "Europe/Zagreb",
      accessRole: "reader" as const,
      primary: index === 0
    }));
    await repository.replaceCalendars(ownerId, firstConnectionId, denseCalendars, now);
    for (const calendar of denseCalendars.slice(1)) {
      await repository.setCalendarSelectedByHash(
        ownerId,
        firstConnectionId,
        calendarExternalIdHash("calendar", calendar.externalCalendarId),
        true,
        now
      );
    }
    await repository.confirmConnection(otherOwnerId, {
      id: secondConnectionId,
      provider: "google",
      providerSubjectHash: "d8".repeat(32),
      accountLabel: "sparse@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      otherOwnerId,
      secondConnectionId,
      [
        {
          externalCalendarId: "sparse@example.com",
          label: "Sparse",
          timezone: "Europe/Zagreb",
          accessRole: "reader",
          primary: true
        }
      ],
      now
    );

    const claims = await repository.claimDueCalendars({ now, limit: 2 });
    expect(claims).toHaveLength(2);
    expect(new Set(claims.map(({ ownerId: claimedOwnerId }) => claimedOwnerId))).toEqual(
      new Set([ownerId, otherOwnerId])
    );
  });

  it("enforces the owner-wide account cap across concurrent OAuth confirmations", async () => {
    const repository = createCalendarTestRepository();
    const connectionId = (index: number) =>
      `86000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    const subjectHash = (index: number) => index.toString(16).padStart(2, "0").repeat(32);
    for (let index = 1; index < CALENDAR_CONNECTION_LIMIT; index += 1) {
      await repository.confirmConnection(ownerId, {
        id: connectionId(index),
        provider: "google",
        providerSubjectHash: subjectHash(index),
        accountLabel: `account-${index}@example.com`,
        grantedScopes: ["openid", "email"],
        secret,
        now
      });
    }

    const concurrent = await Promise.allSettled(
      [CALENDAR_CONNECTION_LIMIT, CALENDAR_CONNECTION_LIMIT + 1].map((index) =>
        repository.confirmConnection(ownerId, {
          id: connectionId(index),
          provider: "google",
          providerSubjectHash: subjectHash(index),
          accountLabel: `account-${index}@example.com`,
          grantedScopes: ["openid", "email"],
          secret,
          now
        })
      )
    );
    expect(concurrent.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(concurrent.find(({ status }) => status === "rejected")).toMatchObject({
      status: "rejected",
      reason: expect.objectContaining({
        name: "CalendarConnectionLimitError",
        limit: CALENDAR_CONNECTION_LIMIT
      })
    });
    await expect(repository.listConnections(ownerId)).resolves.toHaveLength(
      CALENDAR_CONNECTION_LIMIT
    );
    await expect(
      repository.confirmConnection(ownerId, {
        id: connectionId(98),
        provider: "google",
        providerSubjectHash: subjectHash(98),
        accountLabel: "over-limit@example.com",
        grantedScopes: ["openid", "email"],
        secret,
        now
      })
    ).rejects.toBeInstanceOf(CalendarConnectionLimitError);
    await expect(
      repository.confirmConnection(ownerId, {
        id: connectionId(99),
        provider: "google",
        providerSubjectHash: subjectHash(1),
        accountLabel: "rotated@example.com",
        grantedScopes: ["openid", "email"],
        secret: { ...secret, ciphertext: "R".repeat(32) },
        now: new Date(now.getTime() + 1_000)
      })
    ).resolves.toMatchObject({
      replayed: true,
      connection: { id: connectionId(1), accountLabel: "rotated@example.com" }
    });
    await expect(
      repository.confirmConnection(otherOwnerId, {
        id: connectionId(100),
        provider: "google",
        providerSubjectHash: subjectHash(100),
        accountLabel: "other@example.com",
        grantedScopes: ["openid", "email"],
        secret,
        now
      })
    ).resolves.toMatchObject({ replayed: false });
  }, 30_000);

  it("enforces the owner-wide selection cap across concurrent selection transactions", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "d3".repeat(32),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    const entries = Array.from({ length: CALENDAR_SELECTION_LIMIT + 2 }, (_, index) => ({
      externalCalendarId: `capacity-${index}@example.com`,
      label: `Capacity ${index}`,
      timezone: "Europe/Zagreb",
      accessRole: "reader" as const,
      primary: index === 0
    }));
    await repository.replaceCalendars(ownerId, firstConnectionId, entries, now);
    for (let index = 1; index < CALENDAR_SELECTION_LIMIT - 1; index += 1) {
      await repository.setCalendarSelectedByHash(
        ownerId,
        firstConnectionId,
        calendarExternalIdHash("calendar", entries[index]!.externalCalendarId),
        true,
        now
      );
    }

    const concurrent = await Promise.allSettled(
      [CALENDAR_SELECTION_LIMIT - 1, CALENDAR_SELECTION_LIMIT].map((index) =>
        repository.setCalendarSelectedByHash(
          ownerId,
          firstConnectionId,
          calendarExternalIdHash("calendar", entries[index]!.externalCalendarId),
          true,
          now
        )
      )
    );
    expect(concurrent.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const rejected = concurrent.find(({ status }) => status === "rejected");
    expect(rejected).toMatchObject({
      status: "rejected",
      reason: expect.objectContaining({
        name: "CalendarSelectionLimitError",
        limit: CALENDAR_SELECTION_LIMIT
      })
    });
    await expect(
      repository.setCalendarSelectedByHash(
        ownerId,
        firstConnectionId,
        calendarExternalIdHash(
          "calendar",
          entries[CALENDAR_SELECTION_LIMIT + 1]!.externalCalendarId
        ),
        true,
        now
      )
    ).rejects.toBeInstanceOf(CalendarSelectionLimitError);
    const selected = (await repository.listCalendars(ownerId, firstConnectionId)).filter(
      ({ selected }) => selected
    );
    expect(selected).toHaveLength(CALENDAR_SELECTION_LIMIT);
  }, 30_000);

  it("increments the owner projection generation across concurrent destructive changes", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "d6".repeat(32),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "first@example.com",
          label: "First",
          timezone: "Europe/Zagreb",
          accessRole: "reader",
          primary: true
        },
        {
          externalCalendarId: "second@example.com",
          label: "Second",
          timezone: "Europe/Zagreb",
          accessRole: "reader",
          primary: false
        }
      ],
      now
    );
    await repository.setCalendarSelectedByHash(
      ownerId,
      firstConnectionId,
      calendarExternalIdHash("calendar", "second@example.com"),
      true,
      now
    );
    const initialEpoch = await repository.getCalendarProjectionEpoch(ownerId);
    expect(projectionGeneration(initialEpoch)).toBe(1n);

    await Promise.all(
      ["first@example.com", "second@example.com"].map((externalCalendarId) =>
        repository.setCalendarSelectedByHash(
          ownerId,
          firstConnectionId,
          calendarExternalIdHash("calendar", externalCalendarId),
          false,
          new Date(now.getTime() + 1_000)
        )
      )
    );

    const finalEpoch = await repository.getCalendarProjectionEpoch(ownerId);
    expect(projectionGeneration(finalEpoch)).toBe(3n);
    expect(finalEpoch).not.toBe(initialEpoch);
  });

  it("removes incrementally excluded identities from a cloned cohort", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "e1".repeat(32),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "primary@example.com",
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    await repository.beginSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      queryFingerprint: "f1".repeat(32),
      full: true,
      now
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "primary@example.com",
      firstCohortId,
      [event("included", "Included", now), event("excluded", "Excluded", now)],
      now
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      syncToken: "sync-full",
      lastConfirmedAt: now
    });
    const incrementalAt = new Date(now.getTime() + 1_000);
    await repository.beginSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: incrementalCohortId,
      queryFingerprint: "f1".repeat(32),
      full: false,
      now: incrementalAt
    });
    await expect(
      repository.deleteObservationPage(
        ownerId,
        firstConnectionId,
        "primary@example.com",
        incrementalCohortId,
        [{ externalEventId: "excluded", instanceKey: "single" }],
        incrementalAt
      )
    ).resolves.toBe(1);
    await repository.completeSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: incrementalCohortId,
      syncToken: "sync-incremental",
      lastConfirmedAt: incrementalAt
    });
    await expect(
      repository.listEvents(ownerId, {
        startDate: "2026-08-10",
        endDate: "2026-08-10",
        now: new Date(incrementalAt.getTime() + 1_000)
      })
    ).resolves.toMatchObject({ events: [{ title: "Included" }] });
  });

  it("leases account deletion to one worker and safely resumes an expired worker", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "a8".repeat(32),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.quarantineConnectionSubject(ownerId, firstConnectionId, now);

    const [left, right] = await Promise.all([
      repository.beginCalendarOwnerDeletion(ownerId, {
        now,
        leaseMilliseconds: 30_000
      }),
      repository.beginCalendarOwnerDeletion(ownerId, {
        now,
        leaseMilliseconds: 30_000
      })
    ]);
    const firstClaim = left ?? right;
    expect(firstClaim).not.toBeNull();
    expect([left, right].filter(Boolean)).toHaveLength(1);
    await expect(repository.isCalendarOwnerDeletionInProgress(ownerId, now)).resolves.toBe(true);
    await expect(
      repository.createOAuthTransaction(ownerId, {
        id: oauthTransactionId,
        provider: "google",
        stateHash: "e8".repeat(32),
        sessionIdHash: "f8".repeat(32),
        mode: "connect",
        payload: secret,
        expiresAt: new Date(now.getTime() + 60_000),
        now
      })
    ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
    await expect(
      repository.confirmConnection(ownerId, {
        id: secondConnectionId,
        provider: "google",
        providerSubjectHash: "b8".repeat(32),
        accountLabel: "work@example.com",
        grantedScopes: ["openid", "email"],
        secret,
        now
      })
    ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
    await expect(
      repository.purgeConnection(ownerId, firstConnectionId, now)
    ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);

    await expect(
      repository.clearCalendarOwnerDeletion(ownerId, "85000000-0000-4000-8000-000000000099")
    ).resolves.toBe(false);
    const resumedAt = new Date(firstClaim!.claimExpiresAt.getTime() + 1);
    await expect(repository.isCalendarOwnerDeletionInProgress(ownerId, resumedAt)).resolves.toBe(
      false
    );
    await expect(
      repository.createOAuthTransaction(ownerId, {
        id: oauthTransactionId,
        provider: "google",
        stateHash: "e8".repeat(32),
        sessionIdHash: "f8".repeat(32),
        mode: "connect",
        payload: secret,
        expiresAt: new Date(resumedAt.getTime() + 60_000),
        now: resumedAt
      })
    ).resolves.toMatchObject({ id: oauthTransactionId });
    await expect(
      repository.confirmConnection(ownerId, {
        id: secondConnectionId,
        provider: "google",
        providerSubjectHash: "b8".repeat(32),
        accountLabel: "work@example.com",
        grantedScopes: ["openid", "email"],
        secret,
        now: resumedAt
      })
    ).resolves.toMatchObject({ connection: { id: secondConnectionId } });
    await expect(repository.purgeConnection(ownerId, firstConnectionId, resumedAt)).resolves.toBe(
      true
    );
    const resumed = await repository.beginCalendarOwnerDeletion(ownerId, {
      now: resumedAt,
      leaseMilliseconds: 30_000
    });
    expect(resumed).toMatchObject({ startedAt: now });
    expect(resumed!.claimToken).not.toBe(firstClaim!.claimToken);
    await expect(
      repository.clearCalendarOwnerDeletion(ownerId, firstClaim!.claimToken)
    ).resolves.toBe(false);
    await expect(repository.clearCalendarOwnerDeletion(ownerId, resumed!.claimToken)).resolves.toBe(
      true
    );
    await expect(repository.isCalendarOwnerDeletionInProgress(ownerId)).resolves.toBe(false);
  });

  it("requires a ten-minute provider-subject quarantine before disconnect purge", async () => {
    const repository = createCalendarTestRepository();
    const subjectHash = "c8".repeat(32);
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: subjectHash,
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });

    await expect(
      repository.purgeConnection(ownerId, firstConnectionId, now)
    ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
    const quarantine = await repository.quarantineConnectionSubject(
      ownerId,
      firstConnectionId,
      now
    );
    expect(quarantine).toMatchObject({ provider: "google", providerSubjectHash: subjectHash });
    expect(quarantine!.expiresAt).toEqual(
      new Date(now.getTime() + CALENDAR_PROVIDER_SUBJECT_QUARANTINE_MILLISECONDS)
    );
    await expect(
      repository.confirmConnection(ownerId, {
        id: firstConnectionId,
        provider: "google",
        providerSubjectHash: subjectHash,
        accountLabel: "personal@example.com",
        grantedScopes: ["openid", "email"],
        secret,
        reconnectConnectionId: firstConnectionId,
        now: new Date(now.getTime() + 1)
      })
    ).rejects.toBeInstanceOf(CalendarProviderSubjectQuarantinedError);
    await expect(
      repository.purgeConnection(ownerId, firstConnectionId, new Date(now.getTime() + 1))
    ).resolves.toBe(true);
    await expect(
      repository.confirmConnection(otherOwnerId, {
        id: secondConnectionId,
        provider: "google",
        providerSubjectHash: subjectHash,
        accountLabel: "other@example.com",
        grantedScopes: ["openid", "email"],
        secret,
        now: new Date(now.getTime() + 2)
      })
    ).rejects.toBeInstanceOf(CalendarProviderSubjectQuarantinedError);

    const afterExpiry = new Date(quarantine!.expiresAt.getTime() + 1);
    await expect(
      repository.confirmConnection(otherOwnerId, {
        id: secondConnectionId,
        provider: "google",
        providerSubjectHash: subjectHash,
        accountLabel: "other@example.com",
        grantedScopes: ["openid", "email"],
        secret,
        now: afterExpiry
      })
    ).resolves.toMatchObject({ replayed: false });
    await expect(repository.pruneRetainedData({ now: afterExpiry })).resolves.toMatchObject({
      providerSubjectQuarantines: 1
    });
  });

  it("quarantines every account atomically before owner purge", async () => {
    const repository = createCalendarTestRepository();
    const subjectHashes = ["d8".repeat(32), "e8".repeat(32)];
    for (const [index, connectionId] of [firstConnectionId, secondConnectionId].entries()) {
      await repository.confirmConnection(ownerId, {
        id: connectionId,
        provider: "google",
        providerSubjectHash: subjectHashes[index]!,
        accountLabel: `account-${index}@example.com`,
        grantedScopes: ["openid", "email"],
        secret,
        now
      });
    }
    const claim = await repository.beginCalendarOwnerDeletion(ownerId, { now });
    expect(claim).not.toBeNull();
    await expect(
      repository.purgeOwner(ownerId, { deletionClaimToken: claim!.claimToken, now })
    ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
    await expect(
      repository.quarantineOwnerConnectionSubjects(
        ownerId,
        "85000000-0000-4000-8000-000000000099",
        now
      )
    ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
    const quarantines = await repository.quarantineOwnerConnectionSubjects(
      ownerId,
      claim!.claimToken,
      now
    );
    expect(new Set(quarantines.map(({ providerSubjectHash }) => providerSubjectHash))).toEqual(
      new Set(subjectHashes)
    );
    await expect(
      repository.purgeOwner(ownerId, {
        deletionClaimToken: "85000000-0000-4000-8000-000000000099",
        now
      })
    ).rejects.toBeInstanceOf(CalendarIntegrationConflictError);
    await expect(
      repository.purgeOwner(ownerId, { deletionClaimToken: claim!.claimToken, now })
    ).resolves.toBe(2);
    await expect(repository.listConnections(ownerId)).resolves.toEqual([]);
    await expect(
      repository.confirmConnection(otherOwnerId, {
        id: firstConnectionId,
        provider: "google",
        providerSubjectHash: subjectHashes[0]!,
        accountLabel: "other@example.com",
        grantedScopes: ["openid", "email"],
        secret,
        now: new Date(now.getTime() + 1)
      })
    ).rejects.toBeInstanceOf(CalendarProviderSubjectQuarantinedError);
    await expect(repository.clearCalendarOwnerDeletion(ownerId, claim!.claimToken)).resolves.toBe(
      true
    );
  });

  it("pauses invalid grants until reconnect schedules a fresh authoritative cohort", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "f8".repeat(32),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "primary@example.com",
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        },
        {
          externalCalendarId: "team@example.com",
          label: "Team",
          timezone: "Europe/Zagreb",
          accessRole: "reader",
          primary: false
        }
      ],
      now
    );
    await repository.setCalendarSelectedByHash(
      ownerId,
      firstConnectionId,
      calendarExternalIdHash("calendar", "team@example.com"),
      true,
      now
    );
    await repository.saveWatchChannel(ownerId, firstConnectionId, {
      externalCalendarId: "primary@example.com",
      providerChannelId: "invalid-grant-channel-123",
      providerResourceId: "invalid-grant-resource",
      providerResourceUri: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
      channelTokenHash: "08".repeat(32),
      expiresAt: new Date(now.getTime() + 48 * 60 * 60_000),
      now
    });
    const [claim] = await repository.claimDueCalendars({ now, limit: 1 });
    const failed = await repository.markCalendarSyncFailure(
      ownerId,
      firstConnectionId,
      claim!.externalCalendarHash,
      {
        claimToken: claim!.claimToken,
        status: "needs_reconnect",
        reason: "invalid_grant",
        nextSyncAt: new Date(now.getTime() + 5_000),
        now
      }
    );
    expect(failed).toMatchObject({ status: "needs_reconnect", nextSyncAt: null });
    await expect(
      repository.claimDueCalendars({ now: new Date(now.getTime() + 24 * 60 * 60_000), limit: 1 })
    ).resolves.toEqual([]);
    await expect(
      repository.claimConnectionsForDiscovery({
        dueBefore: now,
        limit: 1,
        now: new Date(now.getTime() + 1)
      })
    ).resolves.toEqual([]);
    await expect(
      repository.claimWatchChannelsDueForRenewal({
        before: new Date(now.getTime() + 49 * 60 * 60_000),
        limit: 1,
        now: new Date(now.getTime() + 1),
        leaseUntil: new Date(now.getTime() + 60_001)
      })
    ).resolves.toEqual([]);
    const reconnectAt = new Date(now.getTime() + 24 * 60 * 60_000 + 1);
    await expect(
      repository.confirmConnection(ownerId, {
        id: firstConnectionId,
        provider: "google",
        providerSubjectHash: "f8".repeat(32),
        accountLabel: "personal@example.com",
        grantedScopes: ["openid", "email"],
        secret: { ...secret, ciphertext: "R".repeat(32) },
        reconnectConnectionId: firstConnectionId,
        now: reconnectAt
      })
    ).resolves.toMatchObject({
      connection: { id: firstConnectionId, status: "syncing", statusReason: "reconnected" }
    });
    const resetCalendars = await repository.listCalendars(ownerId, firstConnectionId);
    expect(resetCalendars).toHaveLength(2);
    expect(resetCalendars).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nextSyncAt: reconnectAt,
          queryFingerprint: null,
          retryCount: 0,
          status: "syncing",
          syncToken: null
        })
      ])
    );
    await expect(
      repository.claimConnectionsForDiscovery({
        dueBefore: reconnectAt,
        limit: 1,
        now: reconnectAt
      })
    ).resolves.toMatchObject([{ id: firstConnectionId }]);
    await expect(
      repository.claimWatchChannelsDueForRenewal({
        before: new Date(now.getTime() + 49 * 60 * 60_000),
        limit: 1,
        now: reconnectAt,
        leaseUntil: new Date(reconnectAt.getTime() + 60_000)
      })
    ).resolves.toMatchObject([{ connectionId: firstConnectionId }]);
    await expect(
      repository.claimDueCalendars({ now: reconnectAt, limit: 2 })
    ).resolves.toHaveLength(2);
  });

  it("half-opens a scheduled unavailable calendar without blocking a healthy sibling", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "09".repeat(32),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "primary@example.com",
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        },
        {
          externalCalendarId: "team@example.com",
          label: "Team",
          timezone: "Europe/Zagreb",
          accessRole: "reader",
          primary: false
        }
      ],
      now
    );
    await repository.setCalendarSelectedByHash(
      ownerId,
      firstConnectionId,
      calendarExternalIdHash("calendar", "team@example.com"),
      true,
      new Date(now.getTime() + 1)
    );
    const [primaryClaim] = await repository.claimDueCalendars({ now, limit: 1 });
    expect(primaryClaim).toMatchObject({ externalCalendarId: "primary@example.com" });
    const halfOpenAt = new Date(now.getTime() + 60 * 60_000);
    await repository.markCalendarSyncFailure(
      ownerId,
      firstConnectionId,
      primaryClaim!.externalCalendarHash,
      {
        claimToken: primaryClaim!.claimToken,
        status: "unavailable",
        reason: "retry_exhausted",
        nextSyncAt: halfOpenAt,
        now
      }
    );
    await expect(repository.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      status: "unavailable"
    });
    const [siblingClaim] = await repository.claimDueCalendars({
      now: new Date(now.getTime() + 1),
      limit: 1
    });
    expect(siblingClaim).toMatchObject({ externalCalendarId: "team@example.com" });
    await repository.markCalendarSyncFailure(
      ownerId,
      firstConnectionId,
      siblingClaim!.externalCalendarHash,
      {
        claimToken: siblingClaim!.claimToken,
        status: "unavailable",
        reason: "access_lost",
        now: new Date(now.getTime() + 1)
      }
    );
    await expect(
      repository.claimDueCalendars({ now: new Date(halfOpenAt.getTime() - 1), limit: 1 })
    ).resolves.toEqual([]);
    await expect(
      repository.claimDueCalendars({ now: halfOpenAt, limit: 1 })
    ).resolves.toMatchObject([{ externalCalendarId: "primary@example.com", status: "syncing" }]);
  });

  it("filters timed and all-day rows by SQL window before enforcing the projection cap", async () => {
    const repository = createCalendarTestRepository();
    const externalCalendarId = "primary@example.com";
    const externalCalendarHash = calendarExternalIdHash("calendar", externalCalendarId);
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "7".repeat(64),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId,
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    await repository.beginSyncCohort(ownerId, firstConnectionId, externalCalendarId, {
      cohortId: firstCohortId,
      queryFingerprint: "8".repeat(64),
      full: true,
      now
    });
    await repository.completeSyncCohort(ownerId, firstConnectionId, externalCalendarId, {
      cohortId: firstCohortId,
      syncToken: "sync-window",
      lastConfirmedAt: now
    });

    const eventRows: (typeof calendarEvents.$inferInsert)[] = [];
    const observationRows: (typeof calendarEventObservations.$inferInsert)[] = [];
    const instanceKey = "single";
    const instanceHash = calendarExternalIdHash("instance", instanceKey);
    const append = (
      id: string,
      externalEventId: string,
      title: string,
      interval:
        | { kind: "timed"; startsAt: Date; endsAt: Date }
        | { kind: "all_day"; startDate: string; endDateExclusive: string }
    ) => {
      eventRows.push({
        id,
        ownerId,
        provider: "google",
        externalCalendarId,
        externalCalendarHash,
        externalEventId,
        externalEventHash: calendarExternalIdHash("event", externalEventId),
        instanceKey,
        instanceHash,
        createdAt: now,
        updatedAt: now
      });
      observationRows.push({
        ownerId,
        eventId: id,
        connectionId: firstConnectionId,
        externalCalendarHash,
        cohortId: firstCohortId,
        title,
        visibility: "details",
        intervalKind: interval.kind,
        startsAt: interval.kind === "timed" ? interval.startsAt : null,
        endsAt: interval.kind === "timed" ? interval.endsAt : null,
        startDate: interval.kind === "all_day" ? interval.startDate : null,
        endDateExclusive: interval.kind === "all_day" ? interval.endDateExclusive : null,
        sourceTimezone: interval.kind === "timed" ? "Europe/Zagreb" : null,
        externalUrl: null,
        status: "confirmed",
        stale: false,
        lastConfirmedAt: now,
        createdAt: now,
        updatedAt: now
      });
    };

    append("90000000-0000-4000-8000-000000000000", "inside", "In window", {
      kind: "timed",
      startsAt: new Date("2026-08-10T08:00:00.000Z"),
      endsAt: new Date("2026-08-10T09:00:00.000Z")
    });
    for (let index = 1; index <= 5_001; index += 1) {
      append(
        `91000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        `outside-timed-${index}`,
        "Outside timed",
        {
          kind: "timed",
          startsAt: new Date("2026-10-01T08:00:00.000Z"),
          endsAt: new Date("2026-10-01T09:00:00.000Z")
        }
      );
      append(
        `92000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        `outside-all-day-${index}`,
        "Outside all day",
        {
          kind: "all_day",
          startDate: "2026-10-01",
          endDateExclusive: "2026-10-02"
        }
      );
    }

    for (let offset = 0; offset < eventRows.length; offset += 500) {
      await harness.database.insert(calendarEvents).values(eventRows.slice(offset, offset + 500));
      await harness.database
        .insert(calendarEventObservations)
        .values(observationRows.slice(offset, offset + 500));
    }

    await expect(
      repository.listEvents(ownerId, {
        startDate: "2026-08-10",
        endDate: "2026-08-10",
        now: new Date(now.getTime() + 1_000)
      })
    ).resolves.toMatchObject({ events: [{ title: "In window" }] });
  }, 30_000);

  it("deduplicates shared observations before enforcing the canonical projection cap", async () => {
    const repository = createCalendarTestRepository();
    const sharedEvents = Array.from({ length: 1_000 }, (_, index) =>
      event(`shared-event-${index}`, `Shared ${index}`, now)
    );
    for (let index = 1; index <= 25; index += 1) {
      const connectionId = `82000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
      const cohortId = `83000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
      const operationAt = new Date(now.getTime() + index);
      await repository.confirmConnection(ownerId, {
        id: connectionId,
        provider: "google",
        providerSubjectHash: index.toString(16).padStart(64, "0"),
        accountLabel: `account-${index}@example.com`,
        grantedScopes: ["openid", "email"],
        secret,
        now: operationAt
      });
      await repository.replaceCalendars(
        ownerId,
        connectionId,
        [
          {
            externalCalendarId: "shared@example.com",
            label: "Shared",
            timezone: "Europe/Zagreb",
            accessRole: "reader",
            primary: true
          }
        ],
        operationAt
      );
      await repository.beginSyncCohort(ownerId, connectionId, "shared@example.com", {
        cohortId,
        queryFingerprint: "a".repeat(64),
        full: true,
        now: operationAt
      });
      await repository.upsertObservationPage(
        ownerId,
        connectionId,
        "shared@example.com",
        cohortId,
        sharedEvents,
        operationAt
      );
      await repository.completeSyncCohort(ownerId, connectionId, "shared@example.com", {
        cohortId,
        syncToken: `shared-sync-${index}`,
        lastConfirmedAt: operationAt
      });
    }

    const projection = await repository.listEvents(ownerId, {
      startDate: "2026-08-10",
      endDate: "2026-08-10",
      now: new Date(now.getTime() + 1_000)
    });
    expect(projection.events).toHaveLength(1_000);
    expect(projection.events[0]).toMatchObject({
      source: { calendarLabel: "Shared", availableViaAccounts: 25 }
    });
  }, 60_000);

  it("admits a 15,000-event active shadow and rejects the 15,001st canonical event", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "b".repeat(64),
      accountLabel: "dense@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "dense@example.com",
          label: "Dense",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );

    async function upsertRange(
      cohortId: string,
      claimToken: string,
      start: number,
      end: number,
      operationAt: Date
    ) {
      for (let offset = start; offset < end; offset += 2_500) {
        const pageEnd = Math.min(end, offset + 2_500);
        await repository.upsertObservationPage(
          ownerId,
          firstConnectionId,
          "dense@example.com",
          cohortId,
          Array.from({ length: pageEnd - offset }, (_, index) =>
            event(`dense-${offset + index}`, `Dense ${offset + index}`, operationAt)
          ),
          claimToken,
          operationAt
        );
      }
    }

    const first = await repository.beginSyncCohort(
      ownerId,
      firstConnectionId,
      "dense@example.com",
      {
        cohortId: firstCohortId,
        queryFingerprint: "b".repeat(64),
        full: true,
        now
      }
    );
    await upsertRange(firstCohortId, first.syncClaimToken!, 0, 7_500, now);
    await repository.completeSyncCohort(ownerId, firstConnectionId, "dense@example.com", {
      cohortId: firstCohortId,
      syncToken: "dense-1",
      claimToken: first.syncClaimToken!,
      lastConfirmedAt: now
    });

    const secondAt = new Date(now.getTime() + 1_000);
    const second = await repository.beginSyncCohort(
      ownerId,
      firstConnectionId,
      "dense@example.com",
      {
        cohortId: incrementalCohortId,
        queryFingerprint: "b".repeat(64),
        full: false,
        now: secondAt
      }
    );
    await upsertRange(incrementalCohortId, second.syncClaimToken!, 7_500, 15_000, secondAt);
    await repository.completeSyncCohort(ownerId, firstConnectionId, "dense@example.com", {
      cohortId: incrementalCohortId,
      syncToken: "dense-2",
      claimToken: second.syncClaimToken!,
      lastConfirmedAt: secondAt
    });

    const thirdAt = new Date(now.getTime() + 2_000);
    const third = await repository.beginSyncCohort(
      ownerId,
      firstConnectionId,
      "dense@example.com",
      {
        cohortId: secondCohortId,
        queryFingerprint: "b".repeat(64),
        full: false,
        now: thirdAt
      }
    );
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "dense@example.com",
      secondCohortId,
      [event("dense-0", "Dense 0 updated", thirdAt)],
      third.syncClaimToken!,
      thirdAt
    );
    const [shadowCounts] = await harness.queryRows<{ events: string; observations: string }>(
      `select
         (select count(*)::text from calendar_events where owner_id = $1) as events,
         (select count(*)::text from calendar_event_observations where owner_id = $1) as observations`,
      [ownerId]
    );
    expect(shadowCounts).toEqual({ events: "15000", observations: "30000" });

    const failureAt = new Date(now.getTime() + 3_000);
    await repository.markCalendarSyncFailure(
      ownerId,
      firstConnectionId,
      calendarExternalIdHash("calendar", "dense@example.com"),
      {
        claimToken: third.syncClaimToken!,
        status: "stale",
        reason: "provider_unavailable",
        nextSyncAt: new Date(failureAt.getTime() + 60_000),
        now: failureAt
      }
    );
    const fourthAt = new Date(failureAt.getTime() + 120_000);
    const fourth = await repository.beginSyncCohort(
      ownerId,
      firstConnectionId,
      "dense@example.com",
      {
        cohortId: "83000000-0000-4000-8000-000000000005",
        queryFingerprint: "b".repeat(64),
        full: true,
        now: fourthAt
      }
    );
    await expect(
      repository.upsertObservationPage(
        ownerId,
        firstConnectionId,
        "dense@example.com",
        fourth.pendingCohortId!,
        [event("dense-15000", "Dense 15000", fourthAt)],
        fourth.syncClaimToken!,
        fourthAt
      )
    ).rejects.toBeInstanceOf(CalendarStorageLimitError);
    await expect(repository.listCalendars(ownerId, firstConnectionId)).resolves.toMatchObject([
      { status: "unavailable", statusReason: "storage_limit" }
    ]);
  }, 60_000);

  it("serializes owner capacity admission across concurrent source pages", async () => {
    const repository = createCalendarTestRepository({
      testStorageLimits: {
        ownerEvents: 10,
        ownerObservations: 1,
        sourceEvents: 10,
        sourceObservations: 10
      }
    });
    const sources = [
      { connectionId: firstConnectionId, calendarId: "first@example.com", cohortId: firstCohortId },
      {
        connectionId: secondConnectionId,
        calendarId: "second@example.com",
        cohortId: secondCohortId
      }
    ] as const;
    for (const [index, source] of sources.entries()) {
      await repository.confirmConnection(ownerId, {
        id: source.connectionId,
        provider: "google",
        providerSubjectHash: String(index + 1).repeat(64),
        accountLabel: `${index + 1}@example.com`,
        grantedScopes: ["openid", "email"],
        secret,
        now
      });
      await repository.replaceCalendars(
        ownerId,
        source.connectionId,
        [
          {
            externalCalendarId: source.calendarId,
            label: `Calendar ${index + 1}`,
            timezone: "Europe/Zagreb",
            accessRole: "owner",
            primary: true
          }
        ],
        now
      );
      await repository.beginSyncCohort(ownerId, source.connectionId, source.calendarId, {
        cohortId: source.cohortId,
        queryFingerprint: String(index + 1).repeat(64),
        full: true,
        now
      });
    }

    const outcomes = await Promise.allSettled(
      sources.map((source, index) =>
        repository.upsertObservationPage(
          ownerId,
          source.connectionId,
          source.calendarId,
          source.cohortId,
          [event(`capacity-${index}`, `Capacity ${index}`, now)],
          now
        )
      )
    );
    expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.find(({ status }) => status === "rejected");
    expect(rejected).toMatchObject({
      status: "rejected",
      reason: expect.any(CalendarStorageLimitError)
    });
    const [eventCount] = await harness.queryRows<{ count: string }>(
      `select count(*)::text as count from calendar_events where owner_id = $1`,
      [ownerId]
    );
    const [observationCount] = await harness.queryRows<{ count: string }>(
      `select count(*)::text as count from calendar_event_observations where owner_id = $1`,
      [ownerId]
    );
    expect(eventCount?.count).toBe("1");
    expect(observationCount?.count).toBe("1");
    const calendars = (
      await Promise.all(
        sources.map((source) => repository.listCalendars(ownerId, source.connectionId))
      )
    ).flat();
    expect(calendars.filter(({ statusReason }) => statusReason === "storage_limit")).toHaveLength(
      1
    );
  });

  it("retires each superseded cohort immediately across repeated incremental syncs", async () => {
    const repository = createCalendarTestRepository({
      testStorageLimits: {
        ownerEvents: 2,
        ownerObservations: 2,
        sourceEvents: 2,
        sourceObservations: 2
      }
    });
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "d".repeat(64),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "primary@example.com",
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    await repository.beginSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      queryFingerprint: "e".repeat(64),
      full: true,
      now
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "primary@example.com",
      firstCohortId,
      [event("stable", "Version 0", now)],
      now
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      syncToken: "sync-0",
      lastConfirmedAt: now
    });

    for (let index = 1; index <= 5; index += 1) {
      const cohortId = `83000000-0000-4000-8001-${String(index).padStart(12, "0")}`;
      const operationAt = new Date(now.getTime() + index * 1_000);
      await repository.beginSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
        cohortId,
        queryFingerprint: "e".repeat(64),
        full: false,
        now: operationAt
      });
      await repository.upsertObservationPage(
        ownerId,
        firstConnectionId,
        "primary@example.com",
        cohortId,
        [event("stable", `Version ${index}`, operationAt)],
        operationAt
      );
      await repository.completeSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
        cohortId,
        syncToken: `sync-${index}`,
        lastConfirmedAt: operationAt
      });
      const [row] = await harness.queryRows<{ count: string }>(
        `select count(*)::text as count from calendar_event_observations where owner_id = $1`,
        [ownerId]
      );
      expect(row?.count).toBe("1");
    }
  });

  it("retires superseded pending cohorts across repeated failed 410 recovery", async () => {
    const repository = createCalendarTestRepository({
      testStorageLimits: {
        ownerEvents: 2,
        ownerObservations: 2,
        sourceEvents: 2,
        sourceObservations: 2
      }
    });
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "e".repeat(64),
      accountLabel: "personal@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    await repository.replaceCalendars(
      ownerId,
      firstConnectionId,
      [
        {
          externalCalendarId: "primary@example.com",
          label: "Primary",
          timezone: "Europe/Zagreb",
          accessRole: "owner",
          primary: true
        }
      ],
      now
    );
    await repository.beginSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      queryFingerprint: "f".repeat(64),
      full: true,
      now
    });
    await repository.upsertObservationPage(
      ownerId,
      firstConnectionId,
      "primary@example.com",
      firstCohortId,
      [event("stable", "Stable", now)],
      now
    );
    await repository.completeSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
      cohortId: firstCohortId,
      syncToken: "sync-0",
      lastConfirmedAt: now
    });

    for (let index = 1; index <= 5; index += 1) {
      const operationAt = new Date(now.getTime() + index * 120_000);
      const supersededCohortId = `83000000-0000-4000-8003-${String(index).padStart(12, "0")}`;
      const replacementCohortId = `83000000-0000-4000-8004-${String(index).padStart(12, "0")}`;
      const pending = await repository.beginSyncCohort(
        ownerId,
        firstConnectionId,
        "primary@example.com",
        {
          cohortId: supersededCohortId,
          queryFingerprint: "f".repeat(64),
          full: false,
          now: operationAt
        }
      );
      expect(pending.syncClaimToken).toBeTruthy();
      await repository.resetIncrementalSync(ownerId, firstConnectionId, "primary@example.com", {
        cohortId: replacementCohortId,
        queryFingerprint: "f".repeat(64),
        claimToken: pending.syncClaimToken!,
        reason: "sync_token_expired",
        now: new Date(operationAt.getTime() + 1)
      });
      await repository.beginSyncCohort(ownerId, firstConnectionId, "primary@example.com", {
        cohortId: replacementCohortId,
        queryFingerprint: "f".repeat(64),
        claimToken: pending.syncClaimToken!,
        full: true,
        now: new Date(operationAt.getTime() + 2)
      });
      await repository.upsertObservationPage(
        ownerId,
        firstConnectionId,
        "primary@example.com",
        replacementCohortId,
        [event(`failed-${index}`, `Failed ${index}`, operationAt)],
        pending.syncClaimToken!,
        new Date(operationAt.getTime() + 3)
      );
      await repository.markCalendarSyncFailure(
        ownerId,
        firstConnectionId,
        calendarExternalIdHash("calendar", "primary@example.com"),
        {
          claimToken: pending.syncClaimToken!,
          status: "stale",
          reason: "provider_unavailable",
          nextSyncAt: new Date(operationAt.getTime() + 60_000),
          now: new Date(operationAt.getTime() + 4)
        }
      );

      const [observationCount] = await harness.queryRows<{ count: string }>(
        `select count(*)::text as count from calendar_event_observations where owner_id = $1`,
        [ownerId]
      );
      const [eventCount] = await harness.queryRows<{ count: string }>(
        `select count(*)::text as count from calendar_events where owner_id = $1`,
        [ownerId]
      );
      expect(observationCount?.count).toBe("1");
      expect(eventCount?.count).toBe("1");
    }
  });

  it("drains stale active sources owner-fairly from the exact retention boundary", async () => {
    const repository = createCalendarTestRepository();
    const sources = Array.from({ length: 5 }, (_, index) => ({
      ownerId: index % 2 === 0 ? ownerId : otherOwnerId,
      connectionId: `82000000-0000-4000-8002-${String(index).padStart(12, "0")}`,
      calendarId: `retention-${index}@example.com`,
      cohortId: `83000000-0000-4000-8002-${String(index).padStart(12, "0")}`
    }));
    for (const [index, source] of sources.entries()) {
      await repository.confirmConnection(source.ownerId, {
        id: source.connectionId,
        provider: "google",
        providerSubjectHash: (index + 4).toString(16).padStart(64, "0"),
        accountLabel: `retention-${index}@example.com`,
        grantedScopes: ["openid", "email"],
        secret,
        now
      });
      await repository.replaceCalendars(
        source.ownerId,
        source.connectionId,
        [
          {
            externalCalendarId: source.calendarId,
            label: `Retention ${index}`,
            timezone: "Europe/Zagreb",
            accessRole: "owner",
            primary: true
          }
        ],
        now
      );
      await repository.beginSyncCohort(source.ownerId, source.connectionId, source.calendarId, {
        cohortId: source.cohortId,
        queryFingerprint: (index + 4).toString(16).padStart(64, "0"),
        full: true,
        now
      });
      await repository.upsertObservationPage(
        source.ownerId,
        source.connectionId,
        source.calendarId,
        source.cohortId,
        [event(`retention-${index}`, `Retention ${index}`, now)],
        now
      );
      await repository.completeSyncCohort(source.ownerId, source.connectionId, source.calendarId, {
        cohortId: source.cohortId,
        syncToken: `retention-${index}`,
        lastConfirmedAt: now
      });
    }
    const beforeBoundary = await repository.pruneRetainedData({
      now: new Date(now.getTime() + 30 * 86_400_000 - 1),
      batchLimit: 1
    });
    expect(beforeBoundary).toMatchObject({ staleSources: 0, observations: 0 });
    const pruneAt = new Date(now.getTime() + 30 * 86_400_000);
    const first = await repository.pruneRetainedData({ now: pruneAt, batchLimit: 1 });
    expect(first).toMatchObject({
      staleSources: 3,
      observations: 3,
      orphanEvents: 3,
      oldestStaleSourceAgeSeconds: 0,
      hasMore: true,
      backlog: { staleSources: true }
    });
    const second = await repository.pruneRetainedData({ now: pruneAt, batchLimit: 1 });
    expect(second).toMatchObject({
      staleSources: 2,
      observations: 2,
      orphanEvents: 2,
      oldestStaleSourceAgeSeconds: 0
    });
    const [remaining] = await harness.queryRows<{ count: string }>(
      `select count(*)::text as count from calendar_event_observations`
    );
    expect(remaining?.count).toBe("0");
  }, 60_000);

  it("replaces a maximum CalendarList page with one set-based upsert", async () => {
    const repository = createCalendarTestRepository();
    await repository.confirmConnection(ownerId, {
      id: firstConnectionId,
      provider: "google",
      providerSubjectHash: "f".repeat(64),
      accountLabel: "bulk@example.com",
      grantedScopes: ["openid", "email"],
      secret,
      now
    });
    const calendars = Array.from({ length: 1_000 }, (_, index) => ({
      externalCalendarId: `bulk-${index}@example.com`,
      label: `Bulk ${index}`,
      timezone: "Europe/Zagreb",
      accessRole: "reader" as const,
      primary: index === 0
    }));
    const result = await repository.replaceCalendars(ownerId, firstConnectionId, calendars, now);
    expect(result.calendars).toHaveLength(1_000);
    expect(result.calendars.filter(({ selected }) => selected)).toHaveLength(1);
  }, 30_000);
});

function event(externalEventId: string, title: string, confirmedAt: Date) {
  return {
    externalEventId,
    instanceKey: "single",
    title,
    visibility: "details" as const,
    interval: {
      kind: "timed" as const,
      startsAt: new Date("2026-08-10T08:00:00.000Z"),
      endsAt: new Date("2026-08-10T09:00:00.000Z"),
      sourceTimezone: "Europe/Zagreb"
    },
    externalUrl: "https://calendar.google.com/calendar/event?eid=safe",
    status: "confirmed" as const,
    lastConfirmedAt: confirmedAt
  };
}

function projectionGeneration(value: string): bigint {
  return BigInt(value.slice(0, value.indexOf(":")));
}

function createCalendarTestRepository(
  options?: Parameters<typeof createCalendarIntegrationRepository>[1]
) {
  const raw = createCalendarIntegrationRepository(harness.database, options);
  type BeginInput = Omit<Parameters<typeof raw.beginSyncCohort>[3], "claimToken"> & {
    claimToken?: string;
  };
  type CompleteInput = Omit<Parameters<typeof raw.completeSyncCohort>[3], "claimToken"> & {
    claimToken?: string;
  };
  type ConfirmConnectionInput = Omit<
    Parameters<typeof raw.confirmConnection>[1],
    "providerSubjectKeyVersion" | "providerSubjectCandidates"
  >;
  type CreateOAuthInput = Omit<
    Parameters<typeof raw.createOAuthTransaction>[1],
    "sessionIdKeyVersion" | "expectedSubjectKeyVersion"
  >;
  type OAuthLookupInput = {
    stateHash: string;
    ownerId: string;
    sessionIdHash: string;
    now?: Date;
  };
  const identityKeyVersion = "identity-v1";

  async function claimToken(
    ownerIdValue: string,
    connectionId: string,
    externalCalendarId: string,
    at: Date
  ): Promise<string> {
    const externalCalendarHash = calendarExternalIdHash("calendar", externalCalendarId);
    const current = (await raw.listCalendars(ownerIdValue, connectionId)).find(
      (calendar) => calendar.externalCalendarHash === externalCalendarHash
    );
    if (current?.syncClaimToken && current.syncClaimExpiresAt && current.syncClaimExpiresAt > at) {
      return current.syncClaimToken;
    }
    await raw.markCalendarDue(ownerIdValue, connectionId, externalCalendarHash, at);
    const claims = await raw.claimDueCalendars({
      now: at,
      limit: 100,
      leaseMilliseconds: 10 * 60_000
    });
    const claim = claims.find(
      (candidate) =>
        candidate.ownerId === ownerIdValue &&
        candidate.connectionId === connectionId &&
        candidate.externalCalendarHash === externalCalendarHash
    );
    if (!claim) throw new Error("The test calendar could not be claimed.");
    return claim.claimToken;
  }

  return {
    ...raw,
    confirmConnection(ownerIdValue: string, input: ConfirmConnectionInput) {
      return raw.confirmConnection(ownerIdValue, {
        ...input,
        providerSubjectKeyVersion: identityKeyVersion,
        providerSubjectCandidates: [
          { hash: input.providerSubjectHash, keyVersion: identityKeyVersion }
        ]
      });
    },
    createOAuthTransaction(ownerIdValue: string, input: CreateOAuthInput) {
      return raw.createOAuthTransaction(ownerIdValue, {
        ...input,
        sessionIdKeyVersion: identityKeyVersion,
        ...(input.expectedSubjectHash ? { expectedSubjectKeyVersion: identityKeyVersion } : {})
      });
    },
    consumeOAuthTransaction(input: OAuthLookupInput) {
      return raw.consumeOAuthTransaction({
        stateHash: input.stateHash,
        ownerId: input.ownerId,
        sessionIdentities: [{ hash: input.sessionIdHash, keyVersion: identityKeyVersion }],
        ...(input.now ? { now: input.now } : {})
      });
    },
    getOAuthTransactionResult(input: Omit<OAuthLookupInput, "now">) {
      return raw.getOAuthTransactionResult({
        stateHash: input.stateHash,
        ownerId: input.ownerId,
        sessionIdentities: [{ hash: input.sessionIdHash, keyVersion: identityKeyVersion }]
      });
    },
    async beginSyncCohort(
      ownerIdValue: string,
      connectionId: string,
      externalCalendarId: string,
      input: BeginInput
    ) {
      const at = input.now ?? new Date();
      return raw.beginSyncCohort(ownerIdValue, connectionId, externalCalendarId, {
        ...input,
        claimToken:
          input.claimToken ?? (await claimToken(ownerIdValue, connectionId, externalCalendarId, at))
      });
    },
    async upsertObservationPage(
      ownerIdValue: string,
      connectionId: string,
      externalCalendarId: string,
      cohortId: string,
      observations: Parameters<typeof raw.upsertObservationPage>[4],
      claimTokenOrNow?: string | Date,
      nowValue?: Date
    ) {
      const at = claimTokenOrNow instanceof Date ? claimTokenOrNow : (nowValue ?? new Date());
      const token =
        typeof claimTokenOrNow === "string"
          ? claimTokenOrNow
          : await claimToken(ownerIdValue, connectionId, externalCalendarId, at);
      return raw.upsertObservationPage(
        ownerIdValue,
        connectionId,
        externalCalendarId,
        cohortId,
        observations,
        token,
        at
      );
    },
    async completeSyncCohort(
      ownerIdValue: string,
      connectionId: string,
      externalCalendarId: string,
      input: CompleteInput
    ) {
      const at = input.now ?? input.lastConfirmedAt ?? new Date();
      return raw.completeSyncCohort(ownerIdValue, connectionId, externalCalendarId, {
        ...input,
        claimToken:
          input.claimToken ??
          (await claimToken(ownerIdValue, connectionId, externalCalendarId, at)),
        now: at
      });
    },
    async deleteObservationPage(
      ownerIdValue: string,
      connectionId: string,
      externalCalendarId: string,
      cohortId: string,
      keys: Parameters<typeof raw.deleteObservationPage>[4],
      claimTokenOrNow?: string | Date,
      nowValue?: Date
    ) {
      const at = claimTokenOrNow instanceof Date ? claimTokenOrNow : (nowValue ?? new Date());
      const token =
        typeof claimTokenOrNow === "string"
          ? claimTokenOrNow
          : await claimToken(ownerIdValue, connectionId, externalCalendarId, at);
      return raw.deleteObservationPage(
        ownerIdValue,
        connectionId,
        externalCalendarId,
        cohortId,
        keys,
        token,
        at
      );
    }
  };
}
