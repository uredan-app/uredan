import { ApplicationError, invalidInputError } from "../errors";
import { assertApplicationPrincipal, type ApplicationPrincipal } from "../principal";
import type { CalendarApplicationPorts } from "./ports";
import {
  CALENDAR_PROJECTION_UTF8_BYTE_LIMIT,
  calendarEventCreateTaskInputSchema,
  calendarEventCreateTaskOutputSchema,
  calendarEventPlannerVisibilityInputSchema,
  calendarEventPlannerVisibilityOutputSchema,
  calendarEventsListInputSchema,
  calendarEventsListOutputSchema,
  calendarEventsListV2OutputSchema,
  calendarEventsListV3OutputSchema,
  type CalendarEventCreateTaskInput,
  type CalendarEventCreateTaskOutput,
  type CalendarEventPlannerVisibilityInput,
  type CalendarEventPlannerVisibilityOutput,
  type CalendarEventsListInput,
  type CalendarEventsListOutput,
  type CalendarEventsListV2Output,
  type CalendarEventsListV3Output
} from "./schemas";

export interface CalendarApplication {
  listEvents(
    principal: ApplicationPrincipal,
    input: CalendarEventsListInput
  ): Promise<CalendarEventsListOutput>;
  listEventsV2(
    principal: ApplicationPrincipal,
    input: CalendarEventsListInput
  ): Promise<CalendarEventsListV2Output>;
  listEventsV3(
    principal: ApplicationPrincipal,
    input: CalendarEventsListInput
  ): Promise<CalendarEventsListV3Output>;
  setPlannerVisibility(
    principal: ApplicationPrincipal,
    input: CalendarEventPlannerVisibilityInput
  ): Promise<CalendarEventPlannerVisibilityOutput>;
  createTask(
    principal: ApplicationPrincipal,
    input: CalendarEventCreateTaskInput
  ): Promise<CalendarEventCreateTaskOutput>;
}

export function createCalendarApplication(ports: CalendarApplicationPorts): CalendarApplication {
  async function requireWritable(principal: ApplicationPrincipal): Promise<void> {
    if (!ports.entitlements) {
      throw new ApplicationError("UNAVAILABLE", "Calendar actions are temporarily unavailable.");
    }
    if (!(await ports.entitlements.canWrite(principal.ownerId, ports.clock?.() ?? new Date()))) {
      throw new ApplicationError("READ_ONLY", "The planner is read-only.");
    }
  }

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
    },

    async listEventsV2(principal, input) {
      assertApplicationPrincipal(principal);
      principal.requireScope("calendar:read");
      const parsedInput = calendarEventsListInputSchema.safeParse(input);
      if (!parsedInput.success) throw invalidInputError(parsedInput.error);
      if (!ports.projections.listV2) {
        throw new ApplicationError("UNAVAILABLE", "Calendar events are temporarily unavailable.");
      }
      let output;
      try {
        output = await ports.projections.listV2(principal.ownerId, parsedInput.data);
      } catch (error) {
        if (error instanceof ApplicationError) throw error;
        throw new ApplicationError("UNAVAILABLE", "Calendar events are temporarily unavailable.", {
          cause: error
        });
      }
      const parsedOutput = calendarEventsListV2OutputSchema.safeParse(output);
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
    },

    async listEventsV3(principal, input) {
      assertApplicationPrincipal(principal);
      principal.requireScope("calendar:read");
      const parsedInput = calendarEventsListInputSchema.safeParse(input);
      if (!parsedInput.success) throw invalidInputError(parsedInput.error);
      if (!ports.projections.listV3) {
        throw new ApplicationError("UNAVAILABLE", "Calendar events are temporarily unavailable.");
      }
      let output;
      try {
        output = await ports.projections.listV3(principal.ownerId, parsedInput.data);
      } catch (error) {
        if (error instanceof ApplicationError) throw error;
        throw new ApplicationError("UNAVAILABLE", "Calendar events are temporarily unavailable.", {
          cause: error
        });
      }
      const parsedOutput = calendarEventsListV3OutputSchema.safeParse(output);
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
    },

    async setPlannerVisibility(principal, input) {
      assertApplicationPrincipal(principal);
      principal.requireScope("calendar:write");
      const parsedInput = calendarEventPlannerVisibilityInputSchema.safeParse(input);
      if (!parsedInput.success) throw invalidInputError(parsedInput.error);
      await requireWritable(principal);
      if (!ports.mutations) {
        throw new ApplicationError("UNAVAILABLE", "Calendar actions are temporarily unavailable.");
      }
      try {
        const output = await ports.mutations.setPlannerVisibility(
          principal.ownerId,
          parsedInput.data
        );
        return calendarEventPlannerVisibilityOutputSchema.parse(output);
      } catch (error) {
        if (error instanceof ApplicationError) throw error;
        throw new ApplicationError("UNAVAILABLE", "Calendar actions are temporarily unavailable.", {
          cause: error
        });
      }
    },

    async createTask(principal, input) {
      assertApplicationPrincipal(principal);
      principal.requireScope("tasks:write");
      const parsedInput = calendarEventCreateTaskInputSchema.safeParse(input);
      if (!parsedInput.success) throw invalidInputError(parsedInput.error);
      await requireWritable(principal);
      if (!ports.mutations) {
        throw new ApplicationError("UNAVAILABLE", "Calendar actions are temporarily unavailable.");
      }
      try {
        const output = await ports.mutations.createTask(principal.ownerId, parsedInput.data);
        return calendarEventCreateTaskOutputSchema.parse(output);
      } catch (error) {
        if (error instanceof ApplicationError) throw error;
        throw new ApplicationError("UNAVAILABLE", "Calendar actions are temporarily unavailable.", {
          cause: error
        });
      }
    }
  };
}
