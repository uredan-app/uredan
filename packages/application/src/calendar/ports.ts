import type { CalendarEventsListInput, CalendarEventsListOutput } from "./schemas";

export interface CalendarProjectionPort {
  list(ownerId: string, input: CalendarEventsListInput): Promise<CalendarEventsListOutput>;
}

export interface CalendarApplicationPorts {
  projections: CalendarProjectionPort;
}
