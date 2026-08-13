import type { CalendarIntegrationCoreRepository } from "./core";

export function calendarWatchRepository(core: CalendarIntegrationCoreRepository) {
  return {
    saveWatchChannel: core.saveWatchChannel,
    getWatchChannelByProviderId: core.getWatchChannelByProviderId,
    listWatchChannelsForConnection: core.listWatchChannelsForConnection,
    claimWatchChannelsDueForRenewal: core.claimWatchChannelsDueForRenewal,
    releaseWatchChannelRenewal: core.releaseWatchChannelRenewal,
    removeClaimedWatchChannel: core.removeClaimedWatchChannel,
    removeWatchChannel: core.removeWatchChannel
  };
}

export type CalendarWatchRepository = ReturnType<typeof calendarWatchRepository>;
