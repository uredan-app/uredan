import { createCalendarAuthorizationOrchestrator } from "./authorization-orchestrator";
import { createCalendarConnectionLifecycleOrchestrator } from "./connection-lifecycle-orchestrator";
import { createGoogleCalendarProviderAdapter } from "./google-provider-adapter";
import { createCalendarMaintenanceOrchestrator } from "./maintenance-orchestrator";
import { createCalendarSettingsOrchestrator } from "./settings-orchestrator";
import {
  ACCOUNT_DELETION_REMOTE_BUDGET_MILLISECONDS,
  createCalendarIntegrationRepository,
  createCalendarKeyRotationRepository,
  defaultOwnerAccess,
  resolveCalendarIntegrationConfig,
  resolveCalendarIntegrationRolloutState,
  type CalendarAccountsState,
  type CalendarAuthorizationFailure,
  type CalendarIntegrationContext,
  type CalendarIntegrationServiceOptions,
  type CalendarKeyRotationRepository,
  type CalendarWatchSetupFailure
} from "./shared";
import { createCalendarSyncOrchestrator } from "./sync-orchestrator";

export function createCalendarIntegrationService(options: CalendarIntegrationServiceOptions = {}) {
  const repository = options.repository ?? createCalendarIntegrationRepository();
  let defaultKeyRotationRepository: CalendarKeyRotationRepository | undefined;
  const keyRotationRepository = () =>
    options.keyRotationRepository ??
    (defaultKeyRotationRepository ??= createCalendarKeyRotationRepository());
  const clock = options.now ?? (() => new Date());
  const ownerAccess = options.ownerAccess ?? defaultOwnerAccess;
  const environment = options.environment ?? process.env;
  const configuration = () => resolveCalendarIntegrationConfig(environment);
  const provider =
    options.providerAdapter ??
    createGoogleCalendarProviderAdapter({
      configuration,
      availability: (ownerId) =>
        ownerId === undefined
          ? configuration().googleEnabled
          : resolveCalendarIntegrationRolloutState(environment, ownerId).available,
      transport: options.provider
    });
  const reportAuthorizationFailure =
    options.reportAuthorizationFailure ??
    ((failure: CalendarAuthorizationFailure) => {
      if (process.env.NODE_ENV !== "test") console.warn(failure.event, failure);
    });
  const reportWatchSetupFailure =
    options.reportWatchSetupFailure ??
    ((failure: CalendarWatchSetupFailure) => {
      if (process.env.NODE_ENV !== "test") console.error(failure.event, failure);
    });
  const context: CalendarIntegrationContext = {
    repository,
    keyRotationRepository,
    provider,
    clock,
    ownerAccess,
    environment,
    accountDeletionRemoteBudgetMs:
      options.accountDeletionRemoteBudgetMs ?? ACCOUNT_DELETION_REMOTE_BUDGET_MILLISECONDS,
    reportAuthorizationFailure,
    reportWatchSetupFailure,
    configuration
  };

  const settings = createCalendarSettingsOrchestrator(context);
  const authorization = createCalendarAuthorizationOrchestrator(context);
  const connectionLifecycle = createCalendarConnectionLifecycleOrchestrator(context);
  const maintenance = createCalendarMaintenanceOrchestrator(context);
  const sync = createCalendarSyncOrchestrator(context);

  return {
    ...settings,
    ...connectionLifecycle,
    ...authorization,
    ...maintenance,
    ...sync
  };
}

export async function getCalendarAccountsState(
  ownerId: string,
  readOnly: boolean
): Promise<CalendarAccountsState> {
  return createCalendarIntegrationService().accounts(ownerId, readOnly);
}

export async function revokeCalendarConnectionsForAccountDeletion(
  ownerId: string,
  deletionClaimToken: string
): Promise<{ remoteUnconfirmed: number }> {
  return createCalendarIntegrationService().accountDeletion(ownerId, deletionClaimToken);
}

export async function beginCalendarConnectionsForAccountDeletion(
  ownerId: string
): ReturnType<ReturnType<typeof createCalendarIntegrationService>["beginAccountDeletion"]> {
  return createCalendarIntegrationService().beginAccountDeletion(ownerId);
}

export async function clearCalendarConnectionsForAccountDeletion(
  ownerId: string,
  deletionClaimToken: string
): Promise<boolean> {
  return createCalendarIntegrationService().clearAccountDeletion(ownerId, deletionClaimToken);
}
