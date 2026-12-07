import {
  CalendarIntegrationServiceError,
  CalendarSelectionLimitError,
  calendarColorSchema,
  calendarDisplayColor,
  calendarHandleSchema,
  calendarPreferenceLabelSchema,
  effectiveCalendarColor,
  localIdSchema,
  resolveCalendarIntegrationRolloutState,
  safeStatus,
  type CalendarAccountsState,
  type CalendarIntegrationContext,
  type CalendarSettingsAccount,
  type CalendarConnectionCalendar
} from "./shared";
import { createCalendarProviderAccess } from "./provider-access";
import { signalDueWork } from "../due-work-wakeup";

export function createCalendarSettingsOrchestrator(context: CalendarIntegrationContext) {
  const { repository, provider, clock, environment } = context;
  const accessTokenForConnection = createCalendarProviderAccess(context);

  async function accounts(ownerId: string, readOnly: boolean): Promise<CalendarAccountsState> {
    const [connections, projectionEpoch] = await Promise.all([
      repository.listConnections(ownerId),
      repository.getCalendarProjectionEpoch(ownerId)
    ]);
    const calendarsByConnection = new Map<string, CalendarConnectionCalendar[]>();
    await Promise.all(
      connections.map(async (connection) => {
        calendarsByConnection.set(
          connection.id,
          await repository.listCalendars(ownerId, connection.id)
        );
      })
    );
    const selectedLabelsByCalendar = new Map<string, string[]>();
    for (const connection of connections) {
      for (const calendar of calendarsByConnection.get(connection.id) ?? []) {
        if (!calendar.selected) continue;
        const labels = selectedLabelsByCalendar.get(calendar.externalCalendarHash) ?? [];
        labels.push(connection.accountLabel);
        selectedLabelsByCalendar.set(calendar.externalCalendarHash, labels);
      }
    }
    const rollout = resolveCalendarIntegrationRolloutState(environment, ownerId);
    return {
      enabled: rollout.enabled || connections.length > 0,
      available: rollout.available,
      readOnly,
      projectionEpoch,
      accounts: connections.map((connection) => {
        const calendars = calendarsByConnection.get(connection.id) ?? [];
        return {
          id: connection.id,
          provider: "google_calendar" as const,
          label: connection.accountLabel,
          email: connection.accountLabel,
          primaryCalendarLabel:
            calendars.find((calendar) => calendar.primary)?.displayLabel ??
            calendars.find((calendar) => calendar.primary)?.label ??
            null,
          enabledCalendarCount: calendars.filter((calendar) => calendar.selected).length,
          status: rollout.available
            ? readOnly && calendars.some((calendar) => calendar.selected)
              ? "stale"
              : safeStatus(connection.status)
            : "unavailable",
          lastConfirmedAt: connection.lastConfirmedAt?.toISOString() ?? null,
          calendars: calendars.map((calendar) => ({
            id: calendar.externalCalendarHash,
            label: calendar.displayLabel ?? calendar.label,
            providerLabel: calendar.label,
            displayLabel: calendar.displayLabel,
            color: calendarDisplayColor(calendar),
            defaultColor: effectiveCalendarColor(
              calendar.externalCalendarHash,
              null,
              calendar.providerColor
            ),
            providerColor: calendar.providerColor,
            displayColor: calendar.displayColor,
            timeZone: calendar.timezone,
            primary: calendar.primary,
            selected: calendar.selected,
            selectable: calendar.accessRole !== "freeBusyReader",
            unavailableReason: calendar.accessRole === "freeBusyReader" ? "busy_only" : null,
            status: rollout.available
              ? readOnly && calendar.selected
                ? "stale"
                : safeStatus(calendar.status)
              : "unavailable",
            lastConfirmedAt: calendar.lastConfirmedAt?.toISOString() ?? null,
            alsoEnabledByAccountLabels: (
              selectedLabelsByCalendar.get(calendar.externalCalendarHash) ?? []
            ).filter((label) => label !== connection.accountLabel)
          }))
        };
      })
    };
  }

  async function selectCalendar(input: {
    ownerId: string;
    connectionId: string;
    calendarId: string;
    selected: boolean;
    canWrite: boolean;
  }): Promise<{ projectionEpoch: string; account: CalendarSettingsAccount }> {
    if (!input.canWrite) throw new CalendarIntegrationServiceError("read_only", "Read only.");
    if (!resolveCalendarIntegrationRolloutState(environment, input.ownerId).available) {
      throw new CalendarIntegrationServiceError("unavailable", "Calendar selection unavailable.");
    }
    const connectionId = localIdSchema.parse(input.connectionId);
    const calendarId = calendarHandleSchema.parse(input.calendarId);
    const connection = await repository.getConnection(input.ownerId, connectionId);
    if (!connection) throw new CalendarIntegrationServiceError("not_found", "Account not found.");
    const target = (await repository.listCalendars(input.ownerId, connectionId)).find(
      (calendar) => calendar.externalCalendarHash === calendarId
    );
    if (!target) throw new CalendarIntegrationServiceError("not_found", "Calendar not found.");
    if (!input.selected && target.selected) {
      const channels = (
        await repository.listWatchChannelsForConnection(input.ownerId, connectionId)
      ).filter((channel) => channel.externalCalendarHash === calendarId);
      if (channels.length > 0 && provider.supportsWatches()) {
        try {
          const accessToken = await accessTokenForConnection(connection, clock());
          await Promise.allSettled(
            channels.map((channel) =>
              provider.stopWatch({
                accessToken,
                channelId: channel.providerChannelId,
                resourceId: channel.providerResourceId
              })
            )
          );
        } catch {
          // Local deselection remains authoritative when remote watch cleanup is unavailable.
        }
      }
    }
    let updated: CalendarConnectionCalendar | null;
    try {
      updated = await repository.setCalendarSelectedByHash(
        input.ownerId,
        connectionId,
        calendarId,
        input.selected,
        clock()
      );
    } catch (error) {
      if (error instanceof CalendarSelectionLimitError) {
        throw new CalendarIntegrationServiceError("selection_limit", error.message);
      }
      throw error;
    }
    if (!updated) throw new CalendarIntegrationServiceError("not_found", "Calendar not found.");
    if (input.selected) {
      await repository.markCalendarDue(input.ownerId, connectionId, calendarId, clock());
      await signalDueWork("sync-calendar-integrations", clock());
    }
    const state = await accounts(input.ownerId, false);
    const account = state.accounts.find(({ id }) => id === connectionId);
    if (!account) throw new CalendarIntegrationServiceError("not_found", "Account not found.");
    return { projectionEpoch: state.projectionEpoch, account };
  }

  async function retryConnection(input: {
    ownerId: string;
    connectionId: string;
    canWrite: boolean;
  }): Promise<CalendarSettingsAccount> {
    if (!input.canWrite) throw new CalendarIntegrationServiceError("read_only", "Read only.");
    if (!resolveCalendarIntegrationRolloutState(environment, input.ownerId).available) {
      throw new CalendarIntegrationServiceError("unavailable", "Calendar retry unavailable.");
    }
    const connectionId = localIdSchema.parse(input.connectionId);
    const connection = await repository.getConnection(input.ownerId, connectionId);
    if (!connection) throw new CalendarIntegrationServiceError("not_found", "Account not found.");
    const selected = (await repository.listCalendars(input.ownerId, connectionId)).filter(
      (calendar) => calendar.selected && calendar.accessRole !== "freeBusyReader"
    );
    if (selected.length === 0) {
      throw new CalendarIntegrationServiceError(
        "nothing_to_retry",
        "This account has no enabled calendars to sync."
      );
    }
    if ((await repository.retryConnectionSync(input.ownerId, connectionId, clock())) === 0) {
      throw new CalendarIntegrationServiceError(
        "conflict",
        "Calendar synchronization is already in progress."
      );
    }
    await signalDueWork("sync-calendar-integrations", clock());
    const state = await accounts(input.ownerId, false);
    const account = state.accounts.find(({ id }) => id === connectionId);
    if (!account) throw new CalendarIntegrationServiceError("not_found", "Account not found.");
    return account;
  }

  async function updateCalendarPreferences(input: {
    ownerId: string;
    connectionId: string;
    calendarId: string;
    displayLabel: string | null;
    displayColor: string | null;
    canWrite: boolean;
  }): Promise<{ projectionEpoch: string; account: CalendarSettingsAccount }> {
    if (!input.canWrite) throw new CalendarIntegrationServiceError("read_only", "Read only.");
    if (!resolveCalendarIntegrationRolloutState(environment, input.ownerId).available) {
      throw new CalendarIntegrationServiceError("unavailable", "Calendar preferences unavailable.");
    }
    const connectionId = localIdSchema.parse(input.connectionId);
    const calendarId = calendarHandleSchema.parse(input.calendarId);
    const displayLabel = input.displayLabel
      ? calendarPreferenceLabelSchema.parse(input.displayLabel)
      : null;
    const displayColor = input.displayColor ? calendarColorSchema.parse(input.displayColor) : null;
    const connection = await repository.getConnection(input.ownerId, connectionId);
    if (!connection) throw new CalendarIntegrationServiceError("not_found", "Account not found.");
    const updated = await repository.setCalendarPreferencesByHash(
      input.ownerId,
      connectionId,
      calendarId,
      { displayLabel, displayColor, now: clock() }
    );
    if (!updated) throw new CalendarIntegrationServiceError("not_found", "Calendar not found.");
    const state = await accounts(input.ownerId, false);
    const account = state.accounts.find(({ id }) => id === connectionId);
    if (!account) throw new CalendarIntegrationServiceError("not_found", "Account not found.");
    return { projectionEpoch: state.projectionEpoch, account };
  }

  return { accounts, retryConnection, selectCalendar, updateCalendarPreferences };
}
