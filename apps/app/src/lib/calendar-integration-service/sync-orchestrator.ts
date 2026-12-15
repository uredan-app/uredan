import { randomBytes, randomUUID } from "node:crypto";

import { z } from "zod";

import { createCalendarProviderAccess } from "./provider-access";
import {
  CIRCUIT_RETRY_MILLISECONDS,
  MAX_SYNC_EVENTS,
  MAX_SYNC_PAGES,
  WATCH_LIFETIME_MILLISECONDS,
  WATCH_RENEWAL_MILLISECONDS,
  CalendarIntegrationConflictError,
  CalendarIntegrationServiceError,
  calendarAccessInput,
  calendarExternalIdHash,
  digest,
  fullWindow,
  isExactDigest,
  observation,
  retryAt,
  transientFailureTransition,
  watchSetupFailureReason,
  type CalendarConnection,
  type CalendarIntegrationContext,
  type CalendarLifecycleRepository,
  type CalendarProviderEventsPage,
  type CalendarProviderWatchChannel,
  type CalendarSyncClaim,
  type CalendarWatchChannel
} from "./shared";
import { signalDueWork } from "../due-work-wakeup";

export function createCalendarSyncOrchestrator(context: CalendarIntegrationContext) {
  const { repository, provider, clock, ownerAccess, reportWatchSetupFailure } = context;
  const accessTokenForConnection = createCalendarProviderAccess(context);

  async function rediscoverConnectionCalendars(input: {
    connection: CalendarConnection;
    accessToken: string;
    fallbackTimeZone: string;
  }): Promise<Set<string>> {
    const previous = await repository.listCalendars(input.connection.ownerId, input.connection.id);
    const discovered = await provider.calendars({
      accessToken: input.accessToken,
      fallbackTimeZone: input.fallbackTimeZone,
      purpose: "rediscovery"
    });
    if (discovered === null) {
      return new Set(previous.map((calendar) => calendar.externalCalendarHash));
    }
    const discoveredIds = new Set(discovered.map((calendar) => calendar.externalId));
    const previouslySelected = new Map(
      previous
        .filter((calendar) => calendar.selected)
        .map((calendar) => [calendar.externalCalendarHash, calendar.nextSyncAt?.getTime()])
    );
    const removedHashes = new Set(
      previous
        .filter((calendar) => !discoveredIds.has(calendar.externalCalendarId))
        .map((calendar) => calendar.externalCalendarHash)
    );
    const attempted = new Set<string>();
    if (removedHashes.size > 0) {
      const channels = (
        await repository.listWatchChannelsForConnection(
          input.connection.ownerId,
          input.connection.id
        )
      ).filter((channel) => removedHashes.has(channel.externalCalendarHash));
      await Promise.allSettled(
        channels.map((channel) => {
          attempted.add(channel.providerChannelId);
          return provider.stopWatch({
            accessToken: input.accessToken,
            channelId: channel.providerChannelId,
            resourceId: channel.providerResourceId
          });
        })
      );
    }
    const replacement = await repository.replaceCalendars(
      input.connection.ownerId,
      input.connection.id,
      discovered.map((calendar) => calendarAccessInput(calendar, input.fallbackTimeZone)),
      clock()
    );
    await Promise.allSettled(
      replacement.removed
        .flatMap(({ channels }) => channels)
        .filter((channel) => !attempted.has(channel.providerChannelId))
        .map((channel) =>
          provider.stopWatch({
            accessToken: input.accessToken,
            channelId: channel.providerChannelId,
            resourceId: channel.providerResourceId
          })
        )
    );
    await Promise.all(
      replacement.calendars
        .filter(
          (calendar) => calendar.selected && !previouslySelected.has(calendar.externalCalendarHash)
        )
        .map((calendar) =>
          repository.markCalendarDue(
            input.connection.ownerId,
            input.connection.id,
            calendar.externalCalendarHash,
            clock()
          )
        )
    );
    // Discovery and event sync run concurrently. Re-signalling an unchanged
    // deadline would invalidate the sweep's checkpoint even after sync succeeds.
    if (
      replacement.calendars.some(
        (calendar) =>
          calendar.selected &&
          calendar.nextSyncAt !== null &&
          calendar.nextSyncAt <= clock() &&
          calendar.nextSyncAt.getTime() !== previouslySelected.get(calendar.externalCalendarHash)
      )
    ) {
      await signalDueWork("sync-calendar-integrations", clock());
    }
    return new Set(
      replacement.calendars
        .filter((calendar) => calendar.selected && calendar.accessRole !== "freeBusyReader")
        .map((calendar) => calendar.externalCalendarHash)
    );
  }

  async function rediscoverConnections(limit = 4) {
    if (!provider.available()) {
      throw new CalendarIntegrationServiceError("unavailable", "Calendar discovery unavailable.");
    }
    const current = clock();
    const connections = await repository.claimConnectionsForDiscovery({
      limit,
      now: current
    });
    let discovered = 0;
    let skipped = 0;
    let failed = 0;
    await Promise.all(
      connections.map(async (connection) => {
        try {
          const access = await ownerAccess(connection.ownerId, current);
          if (!access.canWrite) {
            skipped += 1;
            return;
          }
          const accessToken = await accessTokenForConnection(connection, current);
          await rediscoverConnectionCalendars({
            connection,
            accessToken,
            fallbackTimeZone: access.timeZone
          });
          discovered += 1;
        } catch (error) {
          failed += 1;
          const reconnect = provider.classifyError(error) === "invalid_grant";
          await repository.markConnectionHealth(connection.ownerId, connection.id, {
            status: reconnect ? "needs_reconnect" : "stale",
            reason: reconnect ? "invalid_grant" : "discovery_failed",
            now: current
          });
        }
      })
    );
    return { claimed: connections.length, discovered, skipped, failed };
  }

  async function syncClaim(
    claim: CalendarSyncClaim,
    accessToken: string,
    timeZone: string,
    now: Date
  ): Promise<number> {
    const window = fullWindow(now, timeZone);
    const incremental =
      claim.activeCohortId && claim.syncToken && claim.queryFingerprint === window.queryFingerprint
        ? { cohortId: claim.activeCohortId, syncToken: claim.syncToken }
        : null;
    async function beginCohort(full: boolean, cohortId = randomUUID()) {
      await repository.beginSyncCohort(
        claim.ownerId,
        claim.connectionId,
        claim.externalCalendarId,
        {
          cohortId,
          queryFingerprint: window.queryFingerprint,
          claimToken: claim.claimToken,
          full,
          now: clock()
        }
      );
      return cohortId;
    }

    let cohortId = incremental ? null : await beginCohort(true);
    let syncToken = incremental?.syncToken ?? null;
    let pageToken: string | null = null;
    let providerRequests = 0;
    let persisted = 0;
    let providerItems = 0;
    let recovered = false;
    const seenPageTokens = new Set<string>();
    while (true) {
      if (providerRequests >= MAX_SYNC_PAGES) {
        throw new Error("Calendar synchronization exceeded its page limit.");
      }
      providerRequests += 1;
      let page: CalendarProviderEventsPage;
      try {
        page = await provider.events({
          accessToken,
          calendarExternalId: claim.externalCalendarId,
          sourceCalendarTimezone: claim.timezone,
          pageToken,
          ...(syncToken ? { syncToken } : { timeMin: window.timeMin, timeMax: window.timeMax })
        });
      } catch (error) {
        if (!recovered && syncToken && provider.classifyError(error) === "sync_token_gone") {
          recovered = true;
          const replacementCohortId = randomUUID();
          syncToken = null;
          pageToken = null;
          persisted = 0;
          seenPageTokens.clear();
          await repository.resetIncrementalSync(
            claim.ownerId,
            claim.connectionId,
            claim.externalCalendarId,
            {
              cohortId: replacementCohortId,
              queryFingerprint: window.queryFingerprint,
              claimToken: claim.claimToken,
              reason: "sync_token_gone",
              now: clock()
            }
          );
          cohortId = await beginCohort(true, replacementCohortId);
          continue;
        }
        throw error;
      }
      if (providerItems + page.events.length > MAX_SYNC_EVENTS) {
        throw new Error("Calendar synchronization exceeded its event limit.");
      }
      providerItems += page.events.length;
      if (page.events.length > 0) {
        cohortId ??= await beginCohort(false);
        const pageNow = clock();
        persisted += await repository.upsertObservationPage(
          claim.ownerId,
          claim.connectionId,
          claim.externalCalendarId,
          cohortId,
          page.events.map((event) => observation(event, pageNow)),
          claim.claimToken,
          pageNow
        );
      }
      if (page.nextPageToken) {
        if (seenPageTokens.has(page.nextPageToken)) {
          throw new Error("Calendar synchronization repeated a page token.");
        }
        seenPageTokens.add(page.nextPageToken);
        pageToken = page.nextPageToken;
        continue;
      }
      const finalSyncToken = provider.requireFinalSyncToken(page);
      const completion = cohortId
        ? { cohortId }
        : incremental && {
            cohortId: incremental.cohortId,
            unchangedFrom: {
              syncToken: incremental.syncToken,
              queryFingerprint: window.queryFingerprint
            }
          };
      if (!completion) throw new CalendarIntegrationConflictError();
      const confirmedAt = clock();
      await repository.completeSyncCohort(
        claim.ownerId,
        claim.connectionId,
        claim.externalCalendarId,
        {
          ...completion,
          syncToken: finalSyncToken,
          claimToken: claim.claimToken,
          lastConfirmedAt: confirmedAt,
          now: confirmedAt
        }
      );
      return persisted;
    }
  }

  async function ensureWatch(
    claim: CalendarSyncClaim,
    accessToken: string,
    now: Date
  ): Promise<void> {
    if (!provider.supportsWatches()) return;
    const channelId = randomUUID();
    const channelToken = randomBytes(32).toString("base64url");
    let watch: CalendarProviderWatchChannel;
    try {
      watch = await provider.watch({
        accessToken,
        calendarExternalId: claim.externalCalendarId,
        channelId,
        channelToken,
        ttlSeconds: WATCH_LIFETIME_MILLISECONDS / 1_000
      });
    } catch (error) {
      reportWatchSetupFailure({
        event: "calendar_watch_setup_failed",
        stage: "provider_create",
        reason: watchSetupFailureReason(provider, error)
      });
      throw error;
    }
    try {
      await repository.saveWatchChannel(claim.ownerId, claim.connectionId, {
        externalCalendarId: claim.externalCalendarId,
        providerChannelId: watch.channelId,
        providerResourceId: watch.resourceId,
        providerResourceUri: watch.resourceUri,
        channelTokenHash: digest("watch-token", channelToken),
        expiresAt: watch.expiresAt ?? new Date(now.getTime() + WATCH_LIFETIME_MILLISECONDS),
        now
      });
    } catch (error) {
      reportWatchSetupFailure({
        event: "calendar_watch_setup_failed",
        stage: "persist",
        reason: watchSetupFailureReason(provider, error)
      });
      throw error;
    }
  }

  async function syncDue(limit = 8) {
    if (!provider.available()) {
      throw new CalendarIntegrationServiceError("unavailable", "Calendar sync unavailable.");
    }
    const maximumClaims = z.number().int().min(1).max(100).parse(limit);
    const connectionCache = new Map<string, Promise<CalendarConnection | null>>();
    const accessCache = new Map<string, Promise<string>>();
    let claimed = 0;
    let synced = 0;
    let failed = 0;
    let skipped = 0;
    let observations = 0;
    const watchSetup = { attempted: 0, created: 0, failed: 0 };
    async function recordFailure(
      claim: CalendarSyncClaim,
      input: Parameters<CalendarLifecycleRepository["markCalendarSyncFailure"]>[3]
    ): Promise<boolean> {
      try {
        await repository.markCalendarSyncFailure(
          claim.ownerId,
          claim.connectionId,
          claim.externalCalendarHash,
          input
        );
        return true;
      } catch (error) {
        if (error instanceof CalendarIntegrationConflictError) return false;
        throw error;
      }
    }
    async function processClaim(claim: CalendarSyncClaim, now: Date): Promise<void> {
      const access = await ownerAccess(claim.ownerId, now);
      if (!access.canWrite) {
        if (
          await recordFailure(claim, {
            claimToken: claim.claimToken,
            status: "stale",
            reason: "read_only",
            nextSyncAt: new Date(now.getTime() + 60 * 60_000),
            now
          })
        ) {
          failed += 1;
        } else {
          skipped += 1;
        }
        return;
      }
      const key = `${claim.ownerId}:${claim.connectionId}`;
      const connectionPromise =
        connectionCache.get(key) ?? repository.getConnection(claim.ownerId, claim.connectionId);
      connectionCache.set(key, connectionPromise);
      const connection = await connectionPromise;
      if (!connection) {
        if (
          await recordFailure(claim, {
            claimToken: claim.claimToken,
            status: "unavailable",
            reason: "connection_missing",
            nextSyncAt: retryAt(claim, now),
            now
          })
        ) {
          failed += 1;
        } else {
          skipped += 1;
        }
        return;
      }
      const accessTokenPromise = accessCache.get(key) ?? accessTokenForConnection(connection, now);
      accessCache.set(key, accessTokenPromise);
      try {
        const accessToken = await accessTokenPromise;
        observations += await syncClaim(claim, accessToken, access.timeZone, now);
        synced += 1;
        let watchChannels: CalendarWatchChannel[];
        try {
          watchChannels = await repository.listWatchChannelsForConnection(
            claim.ownerId,
            claim.connectionId
          );
        } catch (error) {
          watchSetup.attempted += 1;
          watchSetup.failed += 1;
          reportWatchSetupFailure({
            event: "calendar_watch_setup_failed",
            stage: "lookup",
            reason: watchSetupFailureReason(provider, error)
          });
          // Periodic synchronization remains authoritative when watch setup fails.
          return;
        }
        if (
          watchChannels.every(
            (channel) => channel.externalCalendarHash !== claim.externalCalendarHash
          )
        ) {
          watchSetup.attempted += 1;
          try {
            await ensureWatch(claim, accessToken, now);
            watchSetup.created += 1;
          } catch {
            watchSetup.failed += 1;
            // Periodic synchronization remains authoritative when watch setup fails.
          }
        }
      } catch (error) {
        if (error instanceof CalendarIntegrationConflictError) {
          skipped += 1;
          return;
        }
        const reconnect = provider.classifyError(error) === "invalid_grant";
        const transient = transientFailureTransition(claim, now);
        if (
          await recordFailure(claim, {
            claimToken: claim.claimToken,
            status: reconnect ? "needs_reconnect" : transient.status,
            reason: reconnect ? "invalid_grant" : "sync_failed",
            ...(!reconnect ? { nextSyncAt: transient.nextSyncAt } : {}),
            now
          })
        ) {
          failed += 1;
        } else {
          skipped += 1;
        }
      }
    }
    while (claimed < maximumClaims) {
      const waveLimit = Math.min(4, maximumClaims - claimed);
      const waveNow = clock();
      const wave = await repository.claimDueCalendars({
        now: waveNow,
        limit: waveLimit,
        leaseMilliseconds: 120_000
      });
      if (wave.length === 0) break;
      claimed += wave.length;
      await Promise.all(wave.map((claim) => processClaim(claim, waveNow)));
      if (wave.length < waveLimit) break;
    }
    return { claimed, synced, failed, skipped, observations, watchSetup };
  }

  async function renewWatches(limit = 20) {
    if (!provider.supportsWatches()) {
      return { due: 0, renewed: 0, failed: 0 };
    }
    const now = clock();
    const due = await repository.claimWatchChannelsDueForRenewal({
      before: new Date(now.getTime() + WATCH_RENEWAL_MILLISECONDS),
      limit,
      now,
      leaseUntil: new Date(now.getTime() + 5 * 60_000)
    });
    let renewed = 0;
    let failed = 0;
    for (const channel of due) {
      try {
        const access = await ownerAccess(channel.ownerId, now);
        if (!access.canWrite) {
          await repository.releaseWatchChannelRenewal(
            channel.ownerId,
            channel.providerChannelId,
            channel.renewalClaimToken,
            { retryAt: new Date(now.getTime() + 60 * 60_000), now }
          );
          failed += 1;
          continue;
        }
        const connection = await repository.getConnection(channel.ownerId, channel.connectionId);
        const calendars = connection
          ? await repository.listCalendars(channel.ownerId, channel.connectionId)
          : [];
        const calendar = calendars.find(
          (candidate) => candidate.externalCalendarHash === channel.externalCalendarHash
        );
        if (!connection || !calendar?.selected) {
          await repository.removeClaimedWatchChannel(
            channel.ownerId,
            channel.providerChannelId,
            channel.renewalClaimToken
          );
          continue;
        }
        const accessToken = await accessTokenForConnection(connection, now);
        await ensureWatch({ ...calendar, claimToken: randomUUID() }, accessToken, now);
        try {
          await provider.stopWatch({
            accessToken,
            channelId: channel.providerChannelId,
            resourceId: channel.providerResourceId
          });
        } catch {
          // The replacement is already active; the old provider channel expires remotely.
        }
        await repository.removeClaimedWatchChannel(
          channel.ownerId,
          channel.providerChannelId,
          channel.renewalClaimToken
        );
        renewed += 1;
      } catch {
        try {
          await repository.releaseWatchChannelRenewal(
            channel.ownerId,
            channel.providerChannelId,
            channel.renewalClaimToken,
            { retryAt: new Date(now.getTime() + 15 * 60_000), now }
          );
        } catch {
          // The persisted lease expires, allowing a later worker to reclaim it safely.
        }
        failed += 1;
      }
    }
    return { due: due.length, renewed, failed };
  }

  async function notification(headers: Headers): Promise<"accepted" | "ignored"> {
    const notificationIdentity = provider.notificationIdentity(headers);
    if (!notificationIdentity) return "ignored";
    const channel = await repository.getWatchChannelByProviderId(
      notificationIdentity.channelId,
      clock()
    );
    if (!channel) return "ignored";
    if (channel.state !== "active" || channel.expiresAt <= clock()) return "ignored";
    const suppliedToken = notificationIdentity.channelToken;
    if (!isExactDigest(digest("watch-token", suppliedToken), channel.channelTokenHash)) {
      throw new CalendarIntegrationServiceError("invalid_request", "Invalid notification.");
    }
    provider.validateNotification(headers, {
      channelId: channel.providerChannelId,
      channelToken: suppliedToken,
      resourceId: channel.providerResourceId,
      resourceUri: channel.providerResourceUri
    });
    const scheduled = await repository.markCalendarDue(
      channel.ownerId,
      channel.connectionId,
      channel.externalCalendarHash,
      clock()
    );
    if (scheduled) await signalDueWork("sync-calendar-integrations", clock());
    return "accepted";
  }

  return {
    notification,
    rediscoverConnections,
    renewWatches,
    syncDue
  };
}
