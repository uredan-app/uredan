import type {
  CalendarEventCreateTaskInput,
  CalendarEventCreateTaskOutput,
  CalendarEventPlannerVisibilityInput,
  CalendarEventPlannerVisibilityOutput,
  CalendarEventsListInput,
  CalendarEventsListOutput,
  CalendarEventsListV2Output
} from "./schemas";

export interface CalendarProjectionPort {
  list(ownerId: string, input: CalendarEventsListInput): Promise<CalendarEventsListOutput>;
  listV2?(ownerId: string, input: CalendarEventsListInput): Promise<CalendarEventsListV2Output>;
}

export interface CalendarMutationPort {
  setPlannerVisibility(
    ownerId: string,
    input: CalendarEventPlannerVisibilityInput
  ): Promise<CalendarEventPlannerVisibilityOutput>;
  createTask(
    ownerId: string,
    input: CalendarEventCreateTaskInput
  ): Promise<CalendarEventCreateTaskOutput>;
}

export interface CalendarEntitlementPort {
  canWrite(ownerId: string, now: Date): Promise<boolean>;
}

export interface CalendarApplicationPorts {
  projections: CalendarProjectionPort;
  mutations?: CalendarMutationPort;
  entitlements?: CalendarEntitlementPort;
  clock?: () => Date;
}
