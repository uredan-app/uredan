import {
  evaluateCalendarKeyRetirement,
  rotateCalendarCredentialSecrets,
  type CalendarIntegrationContext
} from "./shared";

export function createCalendarMaintenanceOrchestrator(context: CalendarIntegrationContext) {
  const { repository, keyRotationRepository, clock, configuration } = context;

  async function maintenance() {
    const now = clock();
    const retention = await repository.pruneRetainedData({ now });
    const config = configuration();
    if (!config.secrets) {
      return { retention, keyRotation: { configured: false as const } };
    }
    const rotation = await rotateCalendarCredentialSecrets(
      keyRotationRepository(),
      config.secrets.credentialKeys,
      now
    );
    return {
      retention,
      keyRotation: {
        configured: true as const,
        rotation
      }
    };
  }

  async function operationalHealth() {
    return repository.getOperationalHealth({ now: clock() });
  }

  async function keyRetirement() {
    const maintenanceResult = await maintenance();
    if (!maintenanceResult.keyRotation.configured) return maintenanceResult;
    const config = configuration();
    if (!config.secrets)
      throw new Error("Calendar key rotation configuration changed mid-request.");
    const inventory = await keyRotationRepository().keyRotationInventory(clock());
    return {
      ...maintenanceResult,
      keyRotation: {
        ...maintenanceResult.keyRotation,
        ...evaluateCalendarKeyRetirement(inventory, config.secrets)
      }
    };
  }

  return { keyRetirement, maintenance, operationalHealth };
}
