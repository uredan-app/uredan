import {
  CalendarConnectionOwnershipConflictError,
  CalendarIntegrationConflictError,
  CalendarProviderSubjectQuarantinedError,
  CalendarSelectionLimitError,
  calendarExternalIdHash,
  type CalendarKeyRotationRepository,
  type CalendarSyncClaim
} from "@uredan/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { calendarProviderSubjectHashCandidates } from "./calendar-secret-envelope";
import { resolveCalendarIntegrationConfig } from "./calendar-integration-config";
import {
  CalendarIntegrationServiceError,
  createCalendarIntegrationService,
  type CalendarLifecycleRepository
} from "./calendar-integration-service";
import { fullWindow } from "./calendar-integration-service/shared";
import { signalDueWork } from "./due-work-wakeup";
import { GoogleCalendarProviderError, type GoogleEventsPage } from "./google-calendar-provider";
import {
  calendar,
  calendarHash,
  config,
  connection,
  connectionId,
  deletionClaimToken,
  environment,
  grant,
  now,
  oauthRepository,
  otherConnectionId,
  otherOwnerId,
  ownerId,
  projectionEpoch,
  provider,
  repository,
  watch,
  watchTokenHash
} from "./calendar-integration-service.test-support";

vi.mock("./due-work-wakeup", () => ({ signalDueWork: vi.fn() }));

describe("calendar synchronization and watch orchestration", () => {
  beforeEach(() => vi.clearAllMocks());

  it("persists a compatible Google watch after successful authoritative sync", async () => {
    const pending = calendar({
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const claim = { ...pending, claimToken: pending.syncClaimToken! };
    const saveWatchChannel = vi.fn(async () => watch());
    const repo = repository({
      claimDueCalendars: vi.fn(async () => [claim]),
      getConnection: vi.fn(async () => connection()),
      beginSyncCohort: vi.fn(async () => pending),
      completeSyncCohort: vi.fn(async () => pending),
      listWatchChannelsForConnection: vi.fn(async () => []),
      saveWatchChannel
    });
    const google = provider({
      events: vi.fn(async () => ({
        events: [],
        nextPageToken: null,
        nextSyncToken: "sync-token"
      })),
      watch: vi.fn(async () => ({
        channelId: "c1470dd0-eed2-4bfb-a1d4-64a7d5e39c58",
        resourceId: "opaque-resource",
        resourceUri:
          "https://www.googleapis.com/calendar/v3/calendars/calendar%40example.test/events?alt=json",
        expiresAt: new Date(now.getTime() + 60_000)
      }))
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.syncDue()).resolves.toMatchObject({
      synced: 1,
      failed: 0,
      watchSetup: { attempted: 1, created: 1, failed: 0 }
    });
    expect(repo.beginSyncCohort).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      claim.externalCalendarId,
      expect.objectContaining({ full: true })
    );
    expect(vi.mocked(repo.completeSyncCohort).mock.calls[0]?.[3]).not.toHaveProperty(
      "unchangedFrom"
    );
    expect(saveWatchChannel).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({
        providerChannelId: "c1470dd0-eed2-4bfb-a1d4-64a7d5e39c58",
        providerResourceId: "opaque-resource",
        providerResourceUri:
          "https://www.googleapis.com/calendar/v3/calendars/calendar%40example.test/events?alt=json"
      })
    );
  });

  const emptyFinalPage = { events: [], nextPageToken: null, nextSyncToken: "next-token" };
  const emptyIntermediatePage = { events: [], nextPageToken: "page-2", nextSyncToken: null };
  const cancellation = {
    externalEventId: "cancelled-event",
    recurringEventId: null,
    originalStart: null,
    status: "cancelled",
    visibility: "busy",
    availability: "busy",
    title: "Busy",
    interval: null,
    externalUrl: null
  } as const;

  it.each([
    { name: "empty terminal page", pages: [emptyFinalPage], completes: true, changed: false },
    {
      name: "empty pages followed by a terminal token",
      pages: [emptyIntermediatePage, emptyFinalPage],
      completes: true,
      changed: false
    },
    {
      name: "empty response missing the terminal token",
      pages: [{ ...emptyFinalPage, nextSyncToken: null }],
      completes: false,
      changed: false
    },
    {
      name: "failed page after an empty page",
      pages: [emptyIntermediatePage, new Error("later page failed")],
      completes: false,
      changed: false
    },
    {
      name: "cancellation followed by an empty terminal page",
      pages: [{ ...emptyIntermediatePage, events: [cancellation] }, emptyFinalPage],
      completes: true,
      changed: true
    },
    {
      name: "failed page after a staged cancellation",
      pages: [{ ...emptyIntermediatePage, events: [cancellation] }, new Error("later page failed")],
      completes: false,
      changed: true
    }
  ])(
    "completes incremental sync only with verified pages and a token ($name)",
    async ({ pages, completes, changed }) => {
      const timeZone = "Europe/Zagreb";
      const { queryFingerprint } = fullWindow(now, timeZone);
      const claimToken = "8cd8807c-253d-4f44-8e3b-c179d45b5e2e";
      const activeCohortId = "605c56de-6526-43a2-924a-a369841318ac";
      const claim = {
        ...calendar({ activeCohortId, syncToken: "previous-token", queryFingerprint }),
        claimToken
      };
      const repo = repository({
        claimDueCalendars: vi.fn(async () => [claim]),
        getConnection: vi.fn(async () => connection()),
        listWatchChannelsForConnection: vi.fn(async () => [watch()]),
        upsertObservationPage: vi.fn(async () => 1)
      });
      const events = vi.fn<(_input: unknown) => Promise<GoogleEventsPage>>();
      for (const page of pages) {
        if (page instanceof Error) events.mockRejectedValueOnce(page);
        else events.mockResolvedValueOnce(page);
      }
      const service = createCalendarIntegrationService({
        repository: repo,
        environment,
        now: () => now,
        provider: provider({ events }),
        ownerAccess: async () => ({ canWrite: true, timeZone })
      });

      await expect(service.syncDue()).resolves.toMatchObject({
        synced: completes ? 1 : 0,
        failed: completes ? 0 : 1,
        observations: completes && changed ? 1 : 0
      });
      expect(repo.beginSyncCohort).toHaveBeenCalledTimes(changed ? 1 : 0);
      expect(repo.upsertObservationPage).toHaveBeenCalledTimes(changed ? 1 : 0);
      expect(repo.completeSyncCohort).toHaveBeenCalledTimes(completes ? 1 : 0);
      if (completes && !changed) {
        expect(repo.completeSyncCohort).toHaveBeenCalledWith(
          ownerId,
          connectionId,
          claim.externalCalendarId,
          expect.objectContaining({
            cohortId: activeCohortId,
            claimToken,
            syncToken: "next-token",
            unchangedFrom: { syncToken: "previous-token", queryFingerprint }
          })
        );
      }
      if (changed) {
        const staged = vi.mocked(repo.beginSyncCohort).mock.calls[0]?.[3];
        expect(staged).toMatchObject({ full: false, claimToken });
        expect(repo.upsertObservationPage).toHaveBeenCalledWith(
          ownerId,
          connectionId,
          claim.externalCalendarId,
          staged?.cohortId,
          [expect.objectContaining({ status: "cancelled" })],
          claimToken,
          now
        );
        if (completes) {
          const completion = vi.mocked(repo.completeSyncCohort).mock.calls[0]?.[3];
          expect(completion).toMatchObject({ cohortId: staged?.cohortId, syncToken: "next-token" });
          expect(completion).not.toHaveProperty("unchangedFrom");
        }
      }
    }
  );

  it("restarts 410 recovery as a fresh Zagreb-local bounded cohort", async () => {
    const stored = connection();
    let claim = calendar({
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    claim = { ...claim, claimToken: claim.syncClaimToken! };
    const beginSyncCohort = vi.fn(
      async (..._args: Parameters<CalendarLifecycleRepository["beginSyncCohort"]>) => claim
    );
    const upsertObservationPage = vi.fn(
      async (...args: Parameters<CalendarLifecycleRepository["upsertObservationPage"]>) =>
        args[4].length
    );
    const repo = repository({
      claimDueCalendars: vi.fn(async () => [claim]),
      getConnection: vi.fn(async () => stored),
      beginSyncCohort,
      upsertObservationPage,
      completeSyncCohort: vi.fn(async () => claim),
      resetIncrementalSync: vi.fn(async () => claim),
      replaceCalendars: vi.fn(async () => ({ calendars: [claim], removed: [] })),
      listWatchChannelsForConnection: vi.fn(async () => [])
    });
    const events = vi.fn<(_input: unknown) => Promise<GoogleEventsPage>>(async () => ({
      events: [],
      nextPageToken: null,
      nextSyncToken: "first"
    }));
    const google = provider({
      calendars: vi.fn(async () => [
        {
          externalId: claim.externalCalendarId,
          label: claim.label,
          accessRole: claim.accessRole,
          selectable: true,
          primary: true,
          providerSelected: true,
          sourceTimezone: claim.timezone
        }
      ]),
      events,
      watch: vi.fn(async () => {
        throw new Error("no watch");
      })
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await service.syncDue();
    const fingerprint = beginSyncCohort.mock.calls[0]![3].queryFingerprint;
    claim = {
      ...claim,
      activeCohortId: beginSyncCohort.mock.calls[0]![3].cohortId,
      syncToken: "incremental",
      queryFingerprint: fingerprint
    };
    events
      .mockResolvedValueOnce({
        events: [
          {
            externalEventId: "old-change",
            recurringEventId: null,
            originalStart: null,
            status: "cancelled",
            visibility: "busy",
            availability: "busy",
            title: "Busy",
            interval: null,
            externalUrl: null
          }
        ],
        nextPageToken: "incremental-page-2",
        nextSyncToken: null
      })
      .mockRejectedValueOnce(new GoogleCalendarProviderError("sync_token_gone", "expired"))
      .mockResolvedValueOnce({
        events: [
          {
            externalEventId: "replacement",
            recurringEventId: null,
            originalStart: null,
            status: "cancelled",
            visibility: "busy",
            availability: "busy",
            title: "Busy",
            interval: null,
            externalUrl: null
          }
        ],
        nextPageToken: null,
        nextSyncToken: "replacement-token"
      });

    await expect(service.syncDue()).resolves.toMatchObject({ observations: 1, synced: 1 });
    expect(repo.resetIncrementalSync).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      "primary@example.test",
      expect.objectContaining({ claimToken: claim.claimToken, reason: "sync_token_gone" })
    );
    const replacementCall = events.mock.calls.at(-1)![0];
    expect(replacementCall).not.toHaveProperty("syncToken");
    expect(replacementCall).toMatchObject({
      timeMin: "2026-02-26T23:00:00.000Z",
      timeMax: "2027-03-29T22:00:00.000Z"
    });
  });

  it("rediscovers new calendars and removes a missing source without waiting for event sync", async () => {
    const stored = connection();
    const removed = calendar({
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const newExternalId = "new-primary@example.test";
    const newHash = calendarExternalIdHash("calendar", newExternalId);
    const added = calendar({
      externalCalendarId: newExternalId,
      externalCalendarHash: newHash,
      label: "New primary"
    });
    const removedWatch = watch();
    const replaceCalendars = vi.fn(async () => ({
      calendars: [added],
      removed: [{ calendar: removed, channels: [removedWatch] }]
    }));
    const repo = repository({
      claimConnectionsForDiscovery: vi.fn(async () => [stored]),
      listCalendars: vi.fn(async () => [removed]),
      listWatchChannelsForConnection: vi.fn(async () => [removedWatch]),
      replaceCalendars
    });
    const google = provider({
      calendars: vi.fn(async () => [
        {
          externalId: newExternalId,
          label: "New primary",
          accessRole: "owner" as const,
          selectable: true,
          primary: true,
          providerSelected: true,
          sourceTimezone: "Europe/Zagreb"
        }
      ]),
      events: vi.fn()
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.rediscoverConnections(1)).resolves.toMatchObject({
      claimed: 1,
      discovered: 1,
      failed: 0
    });
    expect(replaceCalendars).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      [expect.objectContaining({ externalCalendarId: newExternalId, primary: true })],
      now
    );
    expect(google.stopWatch).toHaveBeenCalledOnce();
    expect(google.events).not.toHaveBeenCalled();
    expect(repo.markCalendarDue).toHaveBeenCalledWith(ownerId, connectionId, newHash, now);
    expect(signalDueWork).toHaveBeenCalledWith("sync-calendar-integrations", now);
  });

  it("signals restored access even when replacement already persisted the first sync", async () => {
    const restored = calendar({ status: "syncing", statusReason: "access_restored" });
    const repo = repository({
      claimConnectionsForDiscovery: vi.fn(async () => [connection()]),
      listCalendars: vi.fn(async () => [
        calendar({ selected: false, accessRole: "freeBusyReader", nextSyncAt: null })
      ]),
      replaceCalendars: vi.fn(async () => ({ calendars: [restored], removed: [] })),
      markCalendarDue: vi.fn(async () => false)
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: provider(),
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    await expect(service.rediscoverConnections()).resolves.toMatchObject({ discovered: 1 });
    expect(signalDueWork).toHaveBeenCalledWith("sync-calendar-integrations", now);
  });

  it("stops and removes a selected source that loses event-read access", async () => {
    const stored = connection();
    const selected = calendar({
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const inaccessible = calendar({
      accessRole: "freeBusyReader",
      selected: false,
      syncToken: null,
      activeCohortId: null,
      lastConfirmedAt: null
    });
    const cleanupWatch = watch();
    const repo = repository({
      claimConnectionsForDiscovery: vi.fn(async () => [stored]),
      listCalendars: vi.fn(async () => [selected]),
      listWatchChannelsForConnection: vi.fn(async () => [cleanupWatch]),
      replaceCalendars: vi.fn(async () => ({
        calendars: [inaccessible],
        removed: [{ calendar: selected, channels: [cleanupWatch] }]
      }))
    });
    const google = provider({
      calendars: vi.fn(async () => [
        {
          externalId: selected.externalCalendarId,
          label: selected.label,
          accessRole: "freeBusyReader" as const,
          selectable: false,
          primary: true,
          providerSelected: true,
          sourceTimezone: selected.timezone
        }
      ]),
      events: vi.fn()
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.rediscoverConnections(1)).resolves.toMatchObject({
      claimed: 1,
      discovered: 1,
      failed: 0,
      skipped: 0
    });
    expect(google.stopWatch).toHaveBeenCalledOnce();
    expect(google.events).not.toHaveBeenCalled();
    expect(repo.markCalendarSyncFailure).not.toHaveBeenCalled();
  });

  it("maps a provider timeout to stale backoff and releases the sync lease", async () => {
    const stored = connection();
    const pending = calendar({
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const claim = { ...pending, claimToken: pending.syncClaimToken! };
    const repo = repository({
      claimDueCalendars: vi.fn(async () => [claim]),
      getConnection: vi.fn(async () => stored),
      listCalendars: vi.fn(async () => [claim]),
      replaceCalendars: vi.fn(async () => ({ calendars: [claim], removed: [] })),
      beginSyncCohort: vi.fn(async () => claim),
      markCalendarSyncFailure: vi.fn(async () => claim)
    });
    const google = provider({
      calendars: vi.fn(async () => [
        {
          externalId: claim.externalCalendarId,
          label: claim.label,
          accessRole: claim.accessRole,
          selectable: true,
          primary: true,
          providerSelected: true,
          sourceTimezone: claim.timezone
        }
      ]),
      events: vi.fn(async () => {
        throw new DOMException("request timed out", "AbortError");
      })
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.syncDue()).resolves.toMatchObject({ failed: 1, synced: 0 });
    expect(repo.markCalendarSyncFailure).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      calendarHash,
      expect.objectContaining({
        claimToken: claim.claimToken,
        status: "stale",
        reason: "sync_failed",
        nextSyncAt: expect.any(Date)
      })
    );
  });

  it("parks revoked permission for reconnect without an automatic due time", async () => {
    const stored = connection();
    const pending = calendar({
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const claim = { ...pending, claimToken: pending.syncClaimToken! };
    const repo = repository({
      claimDueCalendars: vi.fn(async () => [claim]),
      getConnection: vi.fn(async () => stored),
      markCalendarSyncFailure: vi.fn(async () => pending)
    });
    const google = provider({
      refresh: vi.fn(async () => {
        throw new GoogleCalendarProviderError("invalid_grant", "Permission revoked.");
      })
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.syncDue()).resolves.toMatchObject({ failed: 1, synced: 0 });
    expect(repo.markCalendarSyncFailure).toHaveBeenCalledWith(ownerId, connectionId, calendarHash, {
      claimToken: claim.claimToken,
      status: "needs_reconnect",
      reason: "invalid_grant",
      now
    });
  });

  it("does not carry transient retry exhaustion across a read-only pause", async () => {
    const stored = connection();
    const paused = calendar({
      retryCount: 4,
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const restored = calendar({
      retryCount: 0,
      syncClaimToken: "d088bba7-2518-471a-936a-da1dc3e81456"
    }) as CalendarSyncClaim;
    const pausedClaim = { ...paused, claimToken: paused.syncClaimToken! };
    const restoredClaim = { ...restored, claimToken: restored.syncClaimToken! };
    const claimDueCalendars = vi
      .fn()
      .mockResolvedValueOnce([pausedClaim])
      .mockResolvedValueOnce([restoredClaim]);
    const repo = repository({
      claimDueCalendars,
      getConnection: vi.fn(async () => stored),
      markCalendarSyncFailure: vi.fn(async (_ownerId, _connectionId, _calendarHash, input) =>
        calendar({
          retryCount: input.reason === "read_only" ? 0 : 1,
          status: input.status,
          statusReason: input.reason,
          nextSyncAt: input.nextSyncAt
        })
      )
    });
    const google = provider({
      events: vi.fn(async () => {
        throw new Error("provider unavailable");
      })
    });
    const ownerAccess = vi
      .fn()
      .mockResolvedValueOnce({ canWrite: false, timeZone: "Europe/Zagreb" })
      .mockResolvedValueOnce({ canWrite: true, timeZone: "Europe/Zagreb" });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess
    });

    await expect(service.syncDue()).resolves.toMatchObject({ failed: 1, synced: 0 });
    expect(repo.markCalendarSyncFailure).toHaveBeenNthCalledWith(
      1,
      ownerId,
      connectionId,
      calendarHash,
      expect.objectContaining({
        claimToken: pausedClaim.claimToken,
        status: "stale",
        reason: "read_only"
      })
    );

    await expect(service.syncDue()).resolves.toMatchObject({ failed: 1, synced: 0 });
    expect(repo.markCalendarSyncFailure).toHaveBeenNthCalledWith(
      2,
      ownerId,
      connectionId,
      calendarHash,
      expect.objectContaining({
        claimToken: restoredClaim.claimToken,
        status: "stale",
        reason: "sync_failed"
      })
    );
  });

  it("opens a transient circuit after five failures and automatically half-opens when due", async () => {
    const stored = connection();
    const pending = calendar({
      retryCount: 4,
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const firstClaim = { ...pending, claimToken: pending.syncClaimToken! };
    const halfOpenClaim = { ...firstClaim, retryCount: 5 };
    const claimDueCalendars = vi
      .fn()
      .mockResolvedValueOnce([firstClaim])
      .mockResolvedValueOnce([halfOpenClaim]);
    const repo = repository({
      claimDueCalendars,
      getConnection: vi.fn(async () => stored),
      listCalendars: vi.fn(async () => [pending]),
      replaceCalendars: vi.fn(async () => ({ calendars: [pending], removed: [] })),
      beginSyncCohort: vi.fn(async () => pending),
      completeSyncCohort: vi.fn(async () => pending),
      markCalendarSyncFailure: vi.fn(async () => pending)
    });
    const events = vi
      .fn()
      .mockRejectedValueOnce(new Error("provider unavailable"))
      .mockResolvedValueOnce({
        events: [],
        nextPageToken: null,
        nextSyncToken: "recovered-sync-token"
      });
    const google = provider({
      calendars: vi.fn(async () => [
        {
          externalId: pending.externalCalendarId,
          label: pending.label,
          accessRole: pending.accessRole,
          selectable: true,
          primary: true,
          providerSelected: true,
          sourceTimezone: pending.timezone
        }
      ]),
      events
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.syncDue()).resolves.toMatchObject({ failed: 1, synced: 0 });
    expect(repo.markCalendarSyncFailure).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      calendarHash,
      expect.objectContaining({
        status: "unavailable",
        nextSyncAt: new Date(now.getTime() + 60 * 60_000)
      })
    );

    await expect(service.syncDue()).resolves.toMatchObject({ failed: 0, synced: 1 });
    expect(repo.completeSyncCohort).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      pending.externalCalendarId,
      expect.objectContaining({ syncToken: "recovered-sync-token" })
    );
  });

  it("claims the second sync wave only after the first four workers release their leases", async () => {
    const claims = Array.from({ length: 8 }, (_, index) => {
      const externalCalendarId = `calendar-${index}@example.test`;
      const row = calendar({
        externalCalendarId,
        externalCalendarHash: calendarExternalIdHash("calendar", externalCalendarId),
        syncClaimToken: `${String(index + 1).padStart(8, "0")}-0000-4000-8000-000000000000`
      }) as CalendarSyncClaim;
      return { ...row, claimToken: row.syncClaimToken! };
    });
    let releaseFirstWave!: () => void;
    const firstWave = new Promise<void>((resolve) => {
      releaseFirstWave = resolve;
    });
    const claimDueCalendars = vi
      .fn()
      .mockResolvedValueOnce(claims.slice(0, 4))
      .mockResolvedValueOnce(claims.slice(4));
    const markCalendarSyncFailure = vi.fn(async () => {
      if (markCalendarSyncFailure.mock.calls.length <= 4) await firstWave;
      return calendar();
    });
    const repo = repository({ claimDueCalendars, markCalendarSyncFailure });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      ownerAccess: async () => ({ canWrite: false, timeZone: "Europe/Zagreb" })
    });

    const synchronization = service.syncDue(8);
    await vi.waitFor(() => expect(markCalendarSyncFailure).toHaveBeenCalledTimes(4));
    expect(claimDueCalendars).toHaveBeenCalledTimes(1);
    releaseFirstWave();
    await expect(synchronization).resolves.toMatchObject({ claimed: 8, failed: 8 });
    expect(claimDueCalendars).toHaveBeenNthCalledWith(1, {
      now,
      limit: 4,
      leaseMilliseconds: 120_000
    });
    expect(claimDueCalendars).toHaveBeenNthCalledWith(2, {
      now,
      limit: 4,
      leaseMilliseconds: 120_000
    });
  });

  it("continues sibling claims when an access downgrade invalidates a claimed source", async () => {
    const stored = connection();
    const first = calendar({
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const second = calendar({
      externalCalendarId: "second@example.test",
      externalCalendarHash: calendarExternalIdHash("calendar", "second@example.test"),
      label: "Second",
      syncClaimToken: "d088bba7-2518-471a-936a-da1dc3e81456"
    }) as CalendarSyncClaim;
    const firstClaim = { ...first, claimToken: first.syncClaimToken! };
    const secondClaim = { ...second, claimToken: second.syncClaimToken! };
    const repo = repository({
      claimDueCalendars: vi.fn(async () => [firstClaim, secondClaim]),
      getConnection: vi.fn(async () => stored),
      listCalendars: vi.fn(async () => [first, second]),
      replaceCalendars: vi.fn(async () => ({ calendars: [first, second], removed: [] })),
      beginSyncCohort: vi.fn(async (_owner, _connection, externalId) => {
        if (externalId === first.externalCalendarId) throw new CalendarIntegrationConflictError();
        return second;
      }),
      completeSyncCohort: vi.fn(async () => second)
    });
    const google = provider({
      calendars: vi.fn(async () =>
        [first, second].map((item) => ({
          externalId: item.externalCalendarId,
          label: item.label,
          accessRole: item.accessRole,
          selectable: true,
          primary: item.primary,
          providerSelected: true,
          sourceTimezone: item.timezone
        }))
      ),
      events: vi.fn(async () => ({
        events: [],
        nextPageToken: null,
        nextSyncToken: "sync-token"
      }))
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.syncDue()).resolves.toMatchObject({
      claimed: 2,
      skipped: 1,
      synced: 1,
      failed: 0
    });
    expect(repo.markCalendarSyncFailure).not.toHaveBeenCalled();
  });

  it("releases paused watch-renewal claims so a writable sibling is not starved", async () => {
    const paused = watch({
      state: "renewing",
      renewalClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e",
      renewalClaimExpiresAt: new Date(now.getTime() + 60_000)
    });
    const writableConnection = connection(otherConnectionId, otherOwnerId, "e".repeat(64));
    const writableCalendar = calendar({
      ownerId: otherOwnerId,
      connectionId: otherConnectionId,
      externalCalendarId: "work@example.test",
      externalCalendarHash: "e".repeat(64)
    });
    const writable = watch({
      ownerId: otherOwnerId,
      connectionId: otherConnectionId,
      externalCalendarHash: writableCalendar.externalCalendarHash,
      state: "renewing",
      renewalClaimToken: "d088bba7-2518-471a-936a-da1dc3e81456",
      renewalClaimExpiresAt: new Date(now.getTime() + 60_000)
    });
    const repo = repository({
      claimWatchChannelsDueForRenewal: vi.fn(async () => [paused, writable] as never),
      getConnection: vi.fn(async (owner) =>
        owner === otherOwnerId ? writableConnection : connection()
      ),
      listCalendars: vi.fn(async (owner) =>
        owner === otherOwnerId ? [writableCalendar] : [calendar()]
      ),
      saveWatchChannel: vi.fn(async () => writable)
    });
    const google = provider({
      watch: vi.fn(async () => ({
        channelId: randomUUID(),
        resourceId: "new-resource",
        resourceUri: "https://www.googleapis.com/calendar/v3/calendars/work/events",
        expiresAt: new Date(now.getTime() + 60_000)
      }))
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async (owner) => ({
        canWrite: owner === otherOwnerId,
        timeZone: "Europe/Zagreb"
      })
    });

    await expect(service.renewWatches(2)).resolves.toEqual({
      due: 2,
      renewed: 1,
      failed: 1
    });
    expect(repo.releaseWatchChannelRenewal).toHaveBeenCalledWith(
      ownerId,
      paused.providerChannelId,
      paused.renewalClaimToken,
      { retryAt: new Date(now.getTime() + 60 * 60_000), now }
    );
    expect(repo.removeClaimedWatchChannel).toHaveBeenCalledWith(
      otherOwnerId,
      writable.providerChannelId,
      writable.renewalClaimToken
    );
  });

  it("does not reschedule existing selected siblings during global discovery", async () => {
    const stored = connection();
    const first = calendar();
    const second = calendar({
      externalCalendarId: "second@example.test",
      externalCalendarHash: calendarExternalIdHash("calendar", "second@example.test"),
      label: "Second"
    });
    const repo = repository({
      claimConnectionsForDiscovery: vi.fn(async () => [stored]),
      listCalendars: vi.fn(async () => [first, second]),
      replaceCalendars: vi.fn(async () => ({ calendars: [first, second], removed: [] }))
    });
    const google = provider({
      calendars: vi.fn(async () =>
        [first, second].map((item) => ({
          externalId: item.externalCalendarId,
          label: item.label,
          accessRole: item.accessRole,
          selectable: true,
          primary: item.primary,
          providerSelected: true,
          sourceTimezone: item.timezone
        }))
      )
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.rediscoverConnections(1)).resolves.toEqual({
      claimed: 1,
      discovered: 1,
      skipped: 0,
      failed: 0
    });
    expect(repo.markCalendarDue).not.toHaveBeenCalled();
    expect(signalDueWork).not.toHaveBeenCalled();
    expect(repo.claimConnectionsForDiscovery).toHaveBeenCalledWith({
      limit: 1,
      now
    });
  });

  it("advances discovery fairness after a provider failure", async () => {
    const stored = connection();
    const repo = repository({
      claimConnectionsForDiscovery: vi.fn(async () => [stored]),
      markConnectionHealth: vi.fn(async () => stored)
    });
    const google = provider({
      calendars: vi.fn(async () => {
        throw new Error("provider unavailable");
      })
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.rediscoverConnections(1)).resolves.toMatchObject({ failed: 1 });
    expect(repo.markConnectionHealth).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({ status: "stale", reason: "discovery_failed" })
    );
    expect(repo.claimConnectionsForDiscovery).toHaveBeenCalledWith({
      limit: 1,
      now
    });
  });

  it("advances the wakeup only when a verified push updates the persisted schedule", async () => {
    vi.mocked(signalDueWork).mockClear();
    const channelToken = "notification-token";
    const row = watch({ channelTokenHash: watchTokenHash(channelToken) });
    const repo = repository({
      getWatchChannelByProviderId: vi.fn(async () => row),
      markCalendarDue: vi.fn(async () => false)
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now
    });
    const headers = new Headers({
      "x-goog-channel-id": row.providerChannelId,
      "x-goog-channel-token": channelToken,
      "x-goog-message-number": "1",
      "x-goog-resource-id": row.providerResourceId,
      "x-goog-resource-state": "exists",
      "x-goog-resource-uri": row.providerResourceUri
    });

    await expect(service.notification(headers)).resolves.toBe("accepted");
    expect(repo.markCalendarDue).toHaveBeenCalledOnce();
    expect(repo.markCalendarDue).toHaveBeenCalledWith(
      row.ownerId,
      row.connectionId,
      row.externalCalendarHash,
      now
    );
    expect(signalDueWork).not.toHaveBeenCalled();

    vi.mocked(repo.markCalendarDue).mockResolvedValueOnce(true);
    await expect(service.notification(headers)).resolves.toBe("accepted");
    expect(signalDueWork).toHaveBeenCalledExactlyOnceWith("sync-calendar-integrations", now);

    vi.mocked(signalDueWork).mockClear();
    headers.set("x-goog-channel-token", "incorrect-channel-token");
    await expect(service.notification(headers)).rejects.toMatchObject({ code: "invalid_request" });
    expect(signalDueWork).not.toHaveBeenCalled();
  });

  it.each([
    ["expired", watch({ expiresAt: new Date(now.getTime() - 1) })],
    ["renewing", watch({ state: "renewing" })]
  ])(
    "ignores %s push channels before validating provider-controlled headers",
    async (_label, row) => {
      const repo = repository({ getWatchChannelByProviderId: vi.fn(async () => row) });
      const service = createCalendarIntegrationService({
        repository: repo,
        environment,
        now: () => now
      });

      await expect(
        service.notification(new Headers({ "x-goog-channel-id": row.providerChannelId }))
      ).resolves.toBe("ignored");
      expect(repo.getWatchChannelByProviderId).toHaveBeenCalledWith(row.providerChannelId, now);
      expect(repo.markCalendarDue).not.toHaveBeenCalled();
    }
  );
});
import { randomUUID } from "node:crypto";
