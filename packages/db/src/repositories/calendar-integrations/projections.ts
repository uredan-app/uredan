import type { CalendarIntegrationCoreRepository } from "./core";

export function calendarProjectionRepository(core: CalendarIntegrationCoreRepository) {
  return {
    getCalendarProjectionEpoch: core.getCalendarProjectionEpoch,
    setEventPlannerVisibility: core.setEventPlannerVisibility,
    createTaskFromEvent: core.createTaskFromEvent,
    listEvents: core.listEvents
  };
}

export type CalendarProjectionRepository = ReturnType<typeof calendarProjectionRepository>;
