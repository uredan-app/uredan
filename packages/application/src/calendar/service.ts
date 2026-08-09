import { ApplicationError, invalidInputError } from "../errors";
import { assertApplicationPrincipal, type ApplicationPrincipal } from "../principal";
import type { CalendarApplicationPorts } from "./ports";
import {
  CALENDAR_PROJECTION_UTF8_BYTE_LIMIT,
  calendarEventsListInputSchema,
  calendarEventsListOutputSchema,
  type CalendarEventsListInput,
  type CalendarEventsListOutput
} from "./schemas";

export interface CalendarApplication {
  listEvents(
    principal: ApplicationPrincipal,
    input: CalendarEventsListInput
  ): Promise<CalendarEventsListOutput>;
}

export function createCalendarApplication(ports: CalendarApplicationPorts): CalendarApplication {
  return {
    async listEvents(principal, input) {
      assertApplicationPrincipal(principal);
      principal.requireScope("calendar:read");
      const parsedInput = calendarEventsListInputSchema.safeParse(input);
      if (!parsedInput.success) throw invalidInputError(parsedInput.error);

      let output;
      try {
        output = await ports.projections.list(principal.ownerId, parsedInput.data);
      } catch (error) {
        if (error instanceof ApplicationError) throw error;
        throw new ApplicationError("UNAVAILABLE", "Calendar events are temporarily unavailable.", {
          cause: error
        });
      }

      const parsedOutput = calendarEventsListOutputSchema.safeParse(output);
      if (!parsedOutput.success) {
        throw new ApplicationError("UNAVAILABLE", "Calendar events are temporarily unavailable.", {
          cause: parsedOutput.error
        });
      }
      if (
        new TextEncoder().encode(JSON.stringify(parsedOutput.data)).byteLength >
        CALENDAR_PROJECTION_UTF8_BYTE_LIMIT
      ) {
        throw new ApplicationError("UNAVAILABLE", "Calendar events are temporarily unavailable.");
      }
      return parsedOutput.data;
    }
  };
}
