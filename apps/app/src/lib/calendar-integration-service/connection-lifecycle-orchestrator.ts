import { z } from "zod";

import {
  ACCOUNT_DELETION_REMOTE_CONCURRENCY,
  CalendarIntegrationServiceError,
  localIdSchema,
  refreshToken,
  type CalendarIntegrationContext,
  type CalendarLifecycleRepository
} from "./shared";

export function createCalendarConnectionLifecycleOrchestrator(context: CalendarIntegrationContext) {
  const { repository, provider, clock, accountDeletionRemoteBudgetMs, configuration } = context;

  async function disconnectRemotely(
    prepared: NonNullable<Awaited<ReturnType<CalendarLifecycleRepository["prepareDisconnect"]>>>,
    signal?: AbortSignal
  ): Promise<"confirmed" | "unconfirmed"> {
    if (signal?.aborted) return "unconfirmed";
    let token: string;
    try {
      token = refreshToken(prepared.connection, configuration());
    } catch {
      return "unconfirmed";
    }
    return provider.disconnect({
      refreshToken: token,
      channels: prepared.channels.map((channel) => ({
        channelId: channel.providerChannelId,
        resourceId: channel.providerResourceId
      })),
      now: clock(),
      signal
    });
  }

  async function disconnect(ownerId: string, connectionIdValue: string) {
    const connectionId = localIdSchema.parse(connectionIdValue);
    const prepared = await repository.prepareDisconnect(ownerId, connectionId);
    if (!prepared) throw new CalendarIntegrationServiceError("not_found", "Account not found.");
    if (!(await repository.quarantineConnectionSubject(ownerId, connectionId, clock()))) {
      throw new CalendarIntegrationServiceError("conflict", "Disconnect failed.");
    }
    const remoteRevocation = await disconnectRemotely(prepared);
    const purged = await repository.purgeConnection(ownerId, connectionId, clock());
    if (!purged) throw new CalendarIntegrationServiceError("conflict", "Disconnect failed.");
    const projectionEpoch = await repository.getCalendarProjectionEpoch(ownerId);
    return { projectionEpoch, remoteRevocation } as const;
  }

  async function accountDeletion(
    ownerId: string,
    deletionClaimToken: string
  ): Promise<{ remoteUnconfirmed: number }> {
    const claimToken = localIdSchema.parse(deletionClaimToken);
    const connections = await repository.listConnections(ownerId);
    await repository.quarantineOwnerConnectionSubjects(ownerId, claimToken, clock());
    const preparation = await Promise.allSettled(
      connections.map((connection) => repository.prepareDisconnect(ownerId, connection.id))
    );
    const preparedConnections = preparation.flatMap((result) =>
      result.status === "fulfilled" && result.value ? [result.value] : []
    );
    const remoteBudget = z.number().int().min(1).max(30_000).parse(accountDeletionRemoteBudgetMs);
    let nextConnection = 0;
    let remotelyConfirmed = 0;
    const remoteController = new AbortController();
    async function worker(): Promise<void> {
      while (!remoteController.signal.aborted) {
        const prepared = preparedConnections[nextConnection++];
        if (!prepared) return;
        try {
          if (
            !remoteController.signal.aborted &&
            (await disconnectRemotely(prepared, remoteController.signal)) === "confirmed"
          ) {
            remotelyConfirmed += 1;
          }
        } catch {
          // Remote uncertainty cannot retain local credentials during account deletion.
        }
      }
    }
    const timeout = setTimeout(
      () =>
        remoteController.abort(
          new DOMException("Remote cleanup deadline reached.", "TimeoutError")
        ),
      remoteBudget
    );
    const remoteWork = Promise.allSettled(
      Array.from(
        { length: Math.min(ACCOUNT_DELETION_REMOTE_CONCURRENCY, preparedConnections.length) },
        () => worker()
      )
    );
    await remoteWork;
    clearTimeout(timeout);
    await repository.purgeOwner(ownerId, { deletionClaimToken: claimToken, now: clock() });
    return { remoteUnconfirmed: connections.length - remotelyConfirmed };
  }

  return {
    accountDeletion,
    beginAccountDeletion: (ownerId: string) =>
      repository.beginCalendarOwnerDeletion(ownerId, { now: clock() }),
    clearAccountDeletion: (ownerId: string, claimToken: string) =>
      repository.clearCalendarOwnerDeletion(ownerId, localIdSchema.parse(claimToken)),
    disconnect
  };
}
