import {
  ApplicationError,
  createCalendarApplication,
  createTrustedBrowserPrincipal,
  type ApplicationPrincipal,
  type CalendarApplication,
  type CalendarEntitlementPort,
  type CalendarEventCreateTaskInput,
  type CalendarEventCreateTaskOutput,
  type CalendarEventPlannerVisibilityInput,
  type CalendarEventPlannerVisibilityOutput,
  type CalendarEventsListInput,
  type CalendarEventsListOutput,
  type CalendarEventsListV2Output,
  type CalendarEventsListV3Output,
  type CalendarMutationPort,
  type CalendarProjectionPort
} from "@uredan/application";
import { evaluateEntitlement } from "@uredan/billing";
import {
  CalendarEventNotFoundError,
  CalendarIntegrationConflictError,
  createCalendarIntegrationRepository,
  createProfileRepository,
  createSubscriptionRepository
} from "@uredan/db";

import { resolveCalendarIntegrationRolloutState } from "./calendar-integration-config";
import { PlannerAuthenticationError } from "./planner-server";
import { getBillingMode, getViewerSession } from "./runtime";

/**
 * Narrow structural seam between the provider-neutral application service and
 * persistence. Keeping this interface local prevents browser and MCP adapters
 * from depending on calendar-provider or synchronization details.
 */
export interface CalendarEventProjectionRepository {
  listEvents(
    ownerId: string,
    input: CalendarEventsListInput
  ): Promise<CalendarEventsListOutput | CalendarEventsListV2Output | CalendarEventsListV3Output>;
  setEventPlannerVisibility?(
    ownerId: string,
    eventId: string,
    visible: boolean,
    now?: Date
  ): Promise<CalendarEventPlannerVisibilityOutput>;
  createTaskFromEvent?(
    ownerId: string,
    eventId: string,
    plannedDate: string,
    now?: Date
  ): Promise<CalendarEventCreateTaskOutput>;
}

export type CalendarApplicationRuntime = Readonly<{
  application: CalendarApplication;
  projections: CalendarProjectionPort;
}>;

type CalendarApplicationRuntimeOptions = Readonly<{
  providerAvailable?: boolean;
  entitlements?: CalendarEntitlementPort;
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
      const events = output.events.map((projection) => {
        const {
          availability: _availability,
          plannerDisposition: _plannerDisposition,
          source: projectionSource,
          ...event
        } = {
          availability: "busy" as const,
          plannerDisposition: "visible" as const,
          ...projection
        };
        const { calendarColor: _calendarColor, ...source } = {
          calendarColor: undefined,
          ...projectionSource
        };
        const compatibleEvent = { ...event, source };
        return providerAvailable || compatibleEvent.stale
          ? compatibleEvent
          : { ...compatibleEvent, stale: true };
      });
      return { projectionEpoch: output.projectionEpoch, events };
    },
    async listV2(ownerId, input) {
      const output = await repository.listEvents(ownerId, input);
      const normalized: CalendarEventsListV2Output = {
        projectionEpoch: output.projectionEpoch,
        events: output.events.map((event) => ({
          ...event,
          source: (({ calendarColor: _calendarColor, ...source }) => source)({
            calendarColor: undefined,
            ...event.source
          }),
          availability: "availability" in event ? event.availability : ("busy" as const),
          plannerDisposition:
            "plannerDisposition" in event ? event.plannerDisposition : ("visible" as const)
        }))
      };
      const providerAvailable =
        options.providerAvailable ?? resolveCalendarIntegrationRolloutState().available;
      return providerAvailable
        ? normalized
        : {
            ...normalized,
            events: normalized.events.map((event) =>
              event.stale ? event : { ...event, stale: true }
            )
          };
    },
    async listV3(ownerId, input) {
      const output = await repository.listEvents(ownerId, input);
      const normalized: CalendarEventsListV3Output = {
        projectionEpoch: output.projectionEpoch,
        events: output.events.map((event) => ({
          ...event,
          source: {
            ...event.source,
            calendarColor: "calendarColor" in event.source ? event.source.calendarColor : "#78716C"
          },
          availability: "availability" in event ? event.availability : ("busy" as const),
          plannerDisposition:
            "plannerDisposition" in event ? event.plannerDisposition : ("visible" as const)
        }))
      };
      const providerAvailable =
        options.providerAvailable ?? resolveCalendarIntegrationRolloutState().available;
      return providerAvailable
        ? normalized
        : {
            ...normalized,
            events: normalized.events.map((event) =>
              event.stale ? event : { ...event, stale: true }
            )
          };
    }
  };
}

function createCalendarMutationPort(
  repository: CalendarEventProjectionRepository
): CalendarMutationPort | undefined {
  if (!repository.setEventPlannerVisibility || !repository.createTaskFromEvent) return undefined;
  return {
    async setPlannerVisibility(ownerId, input: CalendarEventPlannerVisibilityInput) {
      try {
        return await repository.setEventPlannerVisibility!(ownerId, input.eventId, input.visible);
      } catch (error) {
        if (error instanceof CalendarEventNotFoundError) {
          throw new ApplicationError("NOT_FOUND", "The calendar event was not found.");
        }
        if (error instanceof CalendarIntegrationConflictError) {
          throw new ApplicationError("CONFLICT", error.message);
        }
        throw error;
      }
    },
    async createTask(ownerId, input: CalendarEventCreateTaskInput) {
      try {
        return await repository.createTaskFromEvent!(ownerId, input.eventId, input.plannedDate);
      } catch (error) {
        if (error instanceof CalendarEventNotFoundError) {
          throw new ApplicationError("NOT_FOUND", "The calendar event was not found.");
        }
        if (error instanceof CalendarIntegrationConflictError) {
          throw new ApplicationError("CONFLICT", error.message);
        }
        throw error;
      }
    }
  };
}

function createCalendarEntitlementPort(): CalendarEntitlementPort {
  const profiles = createProfileRepository();
  const subscriptions = createSubscriptionRepository();
  return {
    async canWrite(ownerId, now) {
      const profile = await profiles.get(ownerId);
      if (!profile) return false;
      return evaluateEntitlement({
        trialEndsAt: profile.trialEndsAt,
        subscription: await subscriptions.getForOwner(ownerId),
        unlimitedAlphaAccess: getBillingMode() === "disabled",
        now
      }).canWrite;
    }
  };
}

export function createCalendarApplicationRuntime(
  repository: CalendarEventProjectionRepository = createCalendarIntegrationRepository(),
  options: CalendarApplicationRuntimeOptions = {}
): CalendarApplicationRuntime {
  const projections = createCalendarProjectionPort(repository, options);
  const mutations = createCalendarMutationPort(repository);
  return {
    application: createCalendarApplication({
      projections,
      mutations,
      entitlements: mutations
        ? (options.entitlements ?? createCalendarEntitlementPort())
        : undefined
    }),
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
