import {
  createCalendarApplication,
  createTrustedBrowserPrincipal,
  type ApplicationPrincipal,
  type CalendarApplication,
  type CalendarEventsListInput,
  type CalendarEventsListOutput,
  type CalendarProjectionPort
} from "@uredan/application";
import { createCalendarIntegrationRepository } from "@uredan/db";

import { resolveCalendarIntegrationRolloutState } from "./calendar-integration-config";
import { PlannerAuthenticationError } from "./planner-server";
import { getViewerSession } from "./runtime";

/**
 * Narrow structural seam between the provider-neutral application service and
 * persistence. Keeping this interface local prevents browser and MCP adapters
 * from depending on calendar-provider or synchronization details.
 */
export interface CalendarEventProjectionRepository {
  listEvents(ownerId: string, input: CalendarEventsListInput): Promise<CalendarEventsListOutput>;
}

export type CalendarApplicationRuntime = Readonly<{
  application: CalendarApplication;
  projections: CalendarProjectionPort;
}>;

type CalendarApplicationRuntimeOptions = Readonly<{
  providerAvailable?: boolean;
}>;

export function createCalendarProjectionPort(
  repository: CalendarEventProjectionRepository,
  options: CalendarApplicationRuntimeOptions = {}
): CalendarProjectionPort {
  return {
    async list(ownerId, input) {
      const output = await repository.listEvents(ownerId, input);
      const providerAvailable =
        options.providerAvailable ?? resolveCalendarIntegrationRolloutState().available;
      return providerAvailable
        ? output
        : {
            ...output,
            events: output.events.map((event) => (event.stale ? event : { ...event, stale: true }))
          };
    }
  };
}

export function createCalendarApplicationRuntime(
  repository: CalendarEventProjectionRepository = createCalendarIntegrationRepository(),
  options: CalendarApplicationRuntimeOptions = {}
): CalendarApplicationRuntime {
  const projections = createCalendarProjectionPort(repository, options);
  return {
    application: createCalendarApplication({ projections }),
    projections
  };
}

export async function getBrowserCalendarApplication(
  requestHeaders: Headers,
  repository: CalendarEventProjectionRepository = createCalendarIntegrationRepository(),
  options: CalendarApplicationRuntimeOptions = {}
): Promise<
  CalendarApplicationRuntime & {
    ownerId: string;
    principal: ApplicationPrincipal;
  }
> {
  const session = await getViewerSession(requestHeaders);
  if (!session) throw new PlannerAuthenticationError();
  return {
    ...createCalendarApplicationRuntime(repository, options),
    ownerId: session.user.id,
    principal: createTrustedBrowserPrincipal(session.user.id)
  };
}
