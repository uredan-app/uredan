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
  createCalendarIntegrationService
} from "./calendar-integration-service";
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

describe("calendar settings and connection lifecycle orchestration", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns only aggregate operational health from the lifecycle repository", async () => {
    const getOperationalHealth = vi.fn(async () => ({
      selectedSources: 4,
      dueSources: 2,
      oldestDueAgeSeconds: 901,
      unconfirmedSources: 1,
      oldestUnconfirmedAgeSeconds: 1_801,
      p50FreshnessAgeSeconds: 300,
      p95FreshnessAgeSeconds: 1_900,
      openCircuits: 1,
      staleSources: 1,
      reconnectRequiredSources: 0,
      unavailableSources: 1,
      storageLimitedSources: 0
    }));
    const service = createCalendarIntegrationService({
      repository: repository({ getOperationalHealth }),
      now: () => now
    });

    await expect(service.operationalHealth()).resolves.toMatchObject({
      selectedSources: 4,
      p95FreshnessAgeSeconds: 1_900,
      openCircuits: 1
    });
    expect(getOperationalHealth).toHaveBeenCalledWith({ now });
  });

  it("keeps full key inventory off minute maintenance and reserves it for the deployment gate", async () => {
    const repo = repository({
      pruneRetainedData: vi.fn(async () => ({
        observations: 0,
        watchChannels: 0,
        oauthTransactions: 0,
        providerSubjectQuarantines: 0,
        orphanEvents: 0,
        staleSources: 0,
        oldestStaleSourceAgeSeconds: null,
        hasMore: false,
        backlog: {
          staleSources: false,
          observations: false,
          watchChannels: false,
          oauthTransactions: false,
          providerSubjectQuarantines: false,
          orphanEvents: false
        }
      }))
    });
    const keyRotationInventory = vi.fn(async () => ({
      credentialConnections: [],
      credentialOAuthTransactions: [],
      identityConnections: [],
      identityOAuthExpectedSubjects: [],
      identityOAuthSessions: [],
      identityQuarantines: []
    }));
    const keyRotationRepository = {
      listCredentialRotationCandidates: vi.fn(async () => []),
      replaceCredentialRotationCandidate: vi.fn(async () => true),
      keyRotationInventory
    } as CalendarKeyRotationRepository;
    const service = createCalendarIntegrationService({
      repository: repo,
      keyRotationRepository,
      environment,
      now: () => now
    });

    await expect(service.maintenance()).resolves.toMatchObject({
      keyRotation: { configured: true, rotation: { attempted: 0 } }
    });
    expect(keyRotationInventory).not.toHaveBeenCalled();
    await expect(service.keyRetirement()).resolves.toMatchObject({
      keyRotation: { configured: true, credential: { ready: true }, identity: { ready: true } }
    });
    expect(keyRotationInventory).toHaveBeenCalledOnce();
  });

  it("keeps retained accounts visible but unavailable behind the provider kill switch", async () => {
    const account = connection();
    const repo = repository({
      listConnections: vi.fn(async () => [account]),
      listCalendars: vi.fn(async () => [calendar()])
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment: { ...environment, UREDAN_GOOGLE_CALENDAR_ENABLED: "false" }
    });

    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      enabled: true,
      available: false,
      accounts: [
        {
          id: connectionId,
          status: "unavailable",
          calendars: [
            { id: calendarHash, status: "unavailable", lastConfirmedAt: now.toISOString() }
          ]
        }
      ]
    });
  });

  it("keeps non-cohort accounts visible while blocking verification-cohort mutations", async () => {
    const stored = connection();
    const repo = repository({
      getConnection: vi.fn(async () => stored),
      listConnections: vi.fn(async () => [stored]),
      listCalendars: vi.fn(async () => [calendar()])
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment: {
        ...environment,
        UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS: otherOwnerId
      }
    });

    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      enabled: true,
      available: false,
      accounts: [{ id: connectionId, status: "unavailable" }]
    });
    await expect(
      service.beginAuthorization({
        ownerId,
        sessionId: "session",
        returnTo: "/settings/integrations",
        canWrite: true
      })
    ).rejects.toMatchObject({ code: "unavailable" });
    await expect(
      service.selectCalendar({
        ownerId,
        connectionId,
        calendarId: calendarHash,
        selected: false,
        canWrite: true
      })
    ).rejects.toMatchObject({ code: "unavailable" });
    await expect(
      service.retryConnection({ ownerId, connectionId, canWrite: true })
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(repo.createOAuthTransaction).not.toHaveBeenCalled();
    expect(repo.setCalendarSelectedByHash).not.toHaveBeenCalled();
    expect(repo.retryConnectionSync).not.toHaveBeenCalled();
  });

  it("presents selected account and calendar data stale while planner access is read-only", async () => {
    const account = connection();
    const repo = repository({
      listConnections: vi.fn(async () => [account]),
      listCalendars: vi.fn(async () => [calendar()])
    });
    const service = createCalendarIntegrationService({ repository: repo, environment });

    await expect(service.accounts(ownerId, true)).resolves.toMatchObject({
      readOnly: true,
      accounts: [{ status: "stale", calendars: [{ status: "stale" }] }]
    });
  });

  it("attempts every watch stop and grant revocation before mandatory local purge", async () => {
    const stored = connection();
    const channels = [watch(), watch()];
    const repo = repository({
      prepareDisconnect: vi.fn(async () => ({ connection: stored, channels })),
      purgeConnection: vi.fn(async () => true)
    });
    const stopWatch = vi
      .fn()
      .mockResolvedValueOnce("unconfirmed")
      .mockRejectedValueOnce(new Error("provider unavailable"));
    const google = provider({ stopWatch });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google
    });

    await expect(service.disconnect(ownerId, connectionId)).resolves.toEqual({
      projectionEpoch,
      remoteRevocation: "unconfirmed"
    });
    expect(stopWatch).toHaveBeenCalledTimes(2);
    expect(google.revoke).toHaveBeenCalledWith({ token: "refresh-token" });
    expect(repo.quarantineConnectionSubject).toHaveBeenCalledWith(ownerId, connectionId, now);
    expect(repo.purgeConnection).toHaveBeenCalledWith(ownerId, connectionId, now);
  });

  it("does not start remote or local disconnect cleanup without a subject quarantine", async () => {
    const stored = connection();
    const repo = repository({
      prepareDisconnect: vi.fn(async () => ({ connection: stored, channels: [] })),
      quarantineConnectionSubject: vi.fn(async () => null)
    });
    const google = provider();
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google
    });

    await expect(service.disconnect(ownerId, connectionId)).rejects.toMatchObject({
      code: "conflict",
      message: "Disconnect failed."
    });
    expect(google.refresh).not.toHaveBeenCalled();
    expect(google.revoke).not.toHaveBeenCalled();
    expect(repo.purgeConnection).not.toHaveBeenCalled();
  });

  it("stops only the deselected calendar watches, then purges it locally", async () => {
    const stored = connection();
    const target = calendar();
    const other = calendar({
      externalCalendarId: "other@example.test",
      externalCalendarHash: "f".repeat(64),
      label: "Other"
    });
    const targetWatch = watch();
    const otherWatch = watch({ externalCalendarHash: other.externalCalendarHash });
    const listCalendars = vi.fn().mockResolvedValueOnce([target, other]).mockResolvedValue([other]);
    const repo = repository({
      getConnection: vi.fn(async () => stored),
      listConnections: vi.fn(async () => [stored]),
      listCalendars,
      listWatchChannelsForConnection: vi.fn(async () => [targetWatch, otherWatch]),
      setCalendarSelectedByHash: vi.fn(async () => ({ ...target, selected: false }))
    });
    const google = provider({ stopWatch: vi.fn(async () => "unconfirmed" as const) });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google
    });

    await service.selectCalendar({
      ownerId,
      connectionId,
      calendarId: calendarHash,
      selected: false,
      canWrite: true
    });
    expect(google.stopWatch).toHaveBeenCalledOnce();
    expect(google.stopWatch).toHaveBeenCalledWith(
      expect.objectContaining({ channelId: targetWatch.providerChannelId })
    );
    expect(repo.setCalendarSelectedByHash).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      calendarHash,
      false,
      now
    );
  });

  it("maps the atomic owner-wide selection cap to a safe conflict", async () => {
    const stored = connection();
    const target = calendar({ selected: false });
    const repo = repository({
      getConnection: vi.fn(async () => stored),
      listCalendars: vi.fn(async () => [target]),
      setCalendarSelectedByHash: vi.fn(async () => {
        throw new CalendarSelectionLimitError();
      })
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now
    });

    await expect(
      service.selectCalendar({
        ownerId,
        connectionId,
        calendarId: calendarHash,
        selected: true,
        canWrite: true
      })
    ).rejects.toMatchObject({
      code: "selection_limit",
      message: "You can enable up to 100 calendars."
    });
    expect(repo.markCalendarDue).not.toHaveBeenCalled();
  });

  it("saves owner-scoped calendar presentation preferences and returns the effective values", async () => {
    const stored = connection();
    const customized = calendar({
      providerColor: "#0B8043",
      displayLabel: "Focus time",
      displayColor: "#7C3AED"
    });
    const repo = repository({
      getConnection: vi.fn(async () => stored),
      listConnections: vi.fn(async () => [stored]),
      listCalendars: vi.fn(async () => [customized]),
      setCalendarPreferencesByHash: vi.fn(async () => customized),
      getCalendarProjectionEpoch: vi.fn(async () => "2:00000000-0000-4000-8000-000000000001")
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now
    });

    await expect(
      service.updateCalendarPreferences({
        ownerId,
        connectionId,
        calendarId: calendarHash,
        displayLabel: "Focus time",
        displayColor: "#7C3AED",
        canWrite: true
      })
    ).resolves.toMatchObject({
      projectionEpoch: "2:00000000-0000-4000-8000-000000000001",
      account: {
        primaryCalendarLabel: "Focus time",
        calendars: [
          {
            id: calendarHash,
            label: "Focus time",
            providerLabel: "Personal",
            displayLabel: "Focus time",
            color: "#7C3AED",
            defaultColor: "#0B8043",
            providerColor: "#0B8043",
            displayColor: "#7C3AED"
          }
        ]
      }
    });
    expect(repo.setCalendarPreferencesByHash).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      calendarHash,
      { displayLabel: "Focus time", displayColor: "#7C3AED", now }
    );
  });

  it("does not write calendar preferences for read-only owners", async () => {
    const repo = repository();
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now
    });

    await expect(
      service.updateCalendarPreferences({
        ownerId,
        connectionId,
        calendarId: calendarHash,
        displayLabel: "Focus time",
        displayColor: "#7C3AED",
        canWrite: false
      })
    ).rejects.toMatchObject({ code: "read_only" });
    expect(repo.setCalendarPreferencesByHash).not.toHaveBeenCalled();
  });

  it("queues an owner-scoped account retry without another provider round trip", async () => {
    const stored = connection();
    const selected = calendar({ status: "unavailable", retryCount: 5 });
    const repo = repository({
      getConnection: vi.fn(async () => stored),
      listConnections: vi.fn(async () => [stored]),
      listCalendars: vi.fn(async () => [selected])
    });
    const google = provider();
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google
    });

    await expect(
      service.retryConnection({ ownerId, connectionId, canWrite: true })
    ).resolves.toMatchObject({ id: connectionId, status: "healthy" });
    expect(repo.retryConnectionSync).toHaveBeenCalledWith(ownerId, connectionId, now);
    expect(google.refresh).not.toHaveBeenCalled();
    expect(google.events).not.toHaveBeenCalled();
  });

  it("returns a safe conflict when an account has no enabled calendar to retry", async () => {
    const stored = connection();
    const repo = repository({
      getConnection: vi.fn(async () => stored),
      listCalendars: vi.fn(async () => [calendar({ selected: false })])
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now
    });

    await expect(
      service.retryConnection({ ownerId, connectionId, canWrite: true })
    ).rejects.toMatchObject({
      code: "nothing_to_retry",
      message: "This account has no enabled calendars to sync."
    });
    expect(repo.retryConnectionSync).not.toHaveBeenCalled();
  });

  it("does not launch account cleanup without the single-winner deletion fence", async () => {
    const repo = repository({
      quarantineOwnerConnectionSubjects: vi.fn(async () => {
        throw new CalendarIntegrationConflictError();
      })
    });
    const service = createCalendarIntegrationService({ repository: repo, environment });

    await expect(service.accountDeletion(ownerId, deletionClaimToken)).rejects.toBeInstanceOf(
      CalendarIntegrationConflictError
    );
    expect(repo.prepareDisconnect).not.toHaveBeenCalled();
    expect(repo.purgeOwner).not.toHaveBeenCalled();
  });

  it("exposes explicit acquisition and recovery of the owner deletion fence", async () => {
    const repo = repository();
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now
    });

    await expect(service.beginAccountDeletion(ownerId)).resolves.toMatchObject({
      claimToken: deletionClaimToken
    });
    await expect(service.clearAccountDeletion(ownerId, deletionClaimToken)).resolves.toBe(true);
    expect(repo.beginCalendarOwnerDeletion).toHaveBeenCalledWith(ownerId, { now });
    expect(repo.clearCalendarOwnerDeletion).toHaveBeenCalledWith(ownerId, deletionClaimToken);
  });

  it("settles aborted remote cleanup before purge so a later owner cannot receive a late revoke", async () => {
    vi.useFakeTimers();
    try {
      const connections = Array.from({ length: 25 }, (_, index) =>
        connection(
          `${String(index).padStart(8, "0")}-0000-4000-8000-000000000000`,
          ownerId,
          index.toString(16).padStart(64, "0")
        )
      );
      const order: string[] = [];
      const repo = repository({
        listConnections: vi.fn(async () => connections),
        prepareDisconnect: vi.fn(async (_owner, id) => ({
          connection: connections.find((candidate) => candidate.id === id)!,
          channels: []
        })),
        purgeOwner: vi.fn(async () => {
          order.push("local-purge");
          return connections.length;
        })
      });
      const refresh = vi.fn(
        async (input: { signal?: AbortSignal }) =>
          new Promise<never>((_resolve, reject) => {
            const aborted = () => {
              order.push("remote-settled");
              reject(input.signal?.reason ?? new DOMException("Aborted", "AbortError"));
            };
            if (input.signal?.aborted) aborted();
            else input.signal?.addEventListener("abort", aborted, { once: true });
          })
      );
      const google = provider({ refresh });
      const service = createCalendarIntegrationService({
        repository: repo,
        environment,
        provider: google,
        accountDeletionRemoteBudgetMs: 5
      });

      const deletion = service.accountDeletion(ownerId, deletionClaimToken);
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(4));
      await vi.advanceTimersByTimeAsync(5);
      await expect(deletion).resolves.toEqual({ remoteUnconfirmed: 25 });
      expect(repo.prepareDisconnect).toHaveBeenCalledTimes(25);
      expect(repo.quarantineOwnerConnectionSubjects).toHaveBeenCalledWith(
        ownerId,
        deletionClaimToken,
        expect.any(Date)
      );
      expect(repo.purgeOwner).toHaveBeenCalledWith(ownerId, {
        deletionClaimToken,
        now: expect.any(Date)
      });
      expect(order).toEqual([
        "remote-settled",
        "remote-settled",
        "remote-settled",
        "remote-settled",
        "local-purge"
      ]);

      order.push("other-owner-connected");
      await vi.advanceTimersByTimeAsync(30_000);
      expect(google.revoke).not.toHaveBeenCalled();
      expect(order.at(-1)).toBe("other-owner-connected");
    } finally {
      vi.useRealTimers();
    }
  });

  it("propagates mandatory local account-deletion purge failure", async () => {
    const repo = repository({
      purgeOwner: vi.fn(async () => {
        throw new Error("local purge unavailable");
      })
    });
    const service = createCalendarIntegrationService({ repository: repo, environment });

    await expect(service.accountDeletion(ownerId, deletionClaimToken)).rejects.toThrow(
      "local purge unavailable"
    );
  });

  it.each([
    ["lookup", "unexpected"],
    ["provider_create", "provider_response"],
    ["persist", "unexpected"]
  ] as const)(
    "keeps authoritative sync successful and reports a bounded %s watch failure",
    async (stage, reason) => {
      const rawFailure = `private ${stage} response with access-token and calendar identity`;
      const pending = calendar({
        syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
      }) as CalendarSyncClaim;
      const claim = { ...pending, claimToken: pending.syncClaimToken! };
      const repo = repository({
        claimDueCalendars: vi.fn(async () => [claim]),
        getConnection: vi.fn(async () => connection()),
        beginSyncCohort: vi.fn(async () => pending),
        completeSyncCohort: vi.fn(async () => pending),
        listWatchChannelsForConnection:
          stage === "lookup"
            ? vi.fn(async () => {
                throw new Error(rawFailure);
              })
            : vi.fn(async () => []),
        saveWatchChannel:
          stage === "persist"
            ? vi.fn(async () => {
                throw new Error(rawFailure);
              })
            : vi.fn(async () => watch())
      });
      const google = provider({
        events: vi.fn(async () => ({
          events: [],
          nextPageToken: null,
          nextSyncToken: "sync-token"
        })),
        watch:
          stage === "provider_create"
            ? vi.fn(async () => {
                throw new GoogleCalendarProviderError("provider_response", rawFailure);
              })
            : vi.fn(async () => ({
                channelId: randomUUID(),
                resourceId: "opaque-resource",
                resourceUri:
                  "https://www.googleapis.com/calendar/v3/calendars/calendar%40example.test/events?alt=json",
                expiresAt: new Date(now.getTime() + 60_000)
              }))
      });
      const reportWatchSetupFailure = vi.fn();
      const service = createCalendarIntegrationService({
        repository: repo,
        environment,
        now: () => now,
        provider: google,
        reportWatchSetupFailure,
        ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
      });

      await expect(service.syncDue()).resolves.toMatchObject({
        claimed: 1,
        synced: 1,
        failed: 0,
        watchSetup: {
          attempted: 1,
          created: 0,
          failed: 1
        }
      });
      expect(reportWatchSetupFailure).toHaveBeenCalledWith({
        event: "calendar_watch_setup_failed",
        stage,
        reason
      });
      const diagnostic = JSON.stringify(reportWatchSetupFailure.mock.calls);
      expect(diagnostic).not.toContain(rawFailure);
      expect(diagnostic).not.toContain(ownerId);
      expect(diagnostic).not.toContain(claim.externalCalendarId);
    }
  );
});
import { randomUUID } from "node:crypto";
