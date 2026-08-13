import type { CalendarIntegrationCoreRepository } from "./core";

export function calendarMaintenanceRepository(core: CalendarIntegrationCoreRepository) {
  return {
    purgeOwner: core.purgeOwner,
    getOperationalHealth: core.getOperationalHealth,
    pruneRetainedData: core.pruneRetainedData
  };
}

export type CalendarMaintenanceRepository = ReturnType<typeof calendarMaintenanceRepository>;
