import {
  createPushSubscriptionRepository,
  persistPushSubscriptionInputSchema,
  PushSubscriptionLimitError,
  PushSubscriptionOwnershipConflictError
} from "@uredan/db";
import { z } from "zod";

import { assertSameOrigin, routeError } from "@/lib/http";
import { PlannerAuthenticationError, PlannerReadOnlyError } from "@/lib/planner-server";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";
import { getWebPushAvailability } from "@/lib/web-push-config";

const endpointInputSchema = z.object({ endpoint: z.url().max(4096) }).strict();

async function viewer(request: Request) {
  const session = await getViewerSession(request.headers);
  if (!session) throw new PlannerAuthenticationError();
  return session;
}

function unavailableResponse(): Response {
  return Response.json(
    { available: false, subscribed: false, subscriptionCount: 0 },
    { headers: { "Cache-Control": "no-store" } }
  );
}

function parseSubscriptionInput(body: unknown, vapidPublicKey: string) {
  const candidate =
    body && typeof body === "object" ? (body as Record<string, unknown>) : undefined;
  return persistPushSubscriptionInputSchema.parse({
    endpoint: candidate?.endpoint,
    keys: candidate?.keys,
    vapidPublicKey,
    expirationTime:
      candidate?.expirationTime === null || candidate?.expirationTime === undefined
        ? null
        : new Date(candidate.expirationTime as string | number)
  });
}

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await viewer(request);
    const availability = getWebPushAvailability();
    if (!availability.available || isMockAuthMode()) return unavailableResponse();
    const now = new Date();
    const subscriptions = (
      await createPushSubscriptionRepository().listForOwner(session.user.id)
    ).filter(
      (subscription) =>
        subscription.vapidPublicKey === availability.configuration.publicKey &&
        (!subscription.expirationTime || subscription.expirationTime > now)
    );
    return Response.json(
      {
        available: true,
        deliveryMode: availability.deliveryMode,
        subscribed: subscriptions.length > 0,
        subscriptionCount: subscriptions.length,
        vapidPublicKey: availability.configuration.publicKey
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return routeError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await viewer(request);
    const availability = getWebPushAvailability();
    if (!availability.available || isMockAuthMode()) return unavailableResponse();
    const input = parseSubscriptionInput(
      await request.json(),
      availability.configuration.publicKey
    );
    const now = new Date();
    const subscribed = (
      await createPushSubscriptionRepository().listForOwner(session.user.id)
    ).some(
      (subscription) =>
        subscription.endpoint === input.endpoint &&
        subscription.p256dh === input.keys.p256dh &&
        subscription.auth === input.keys.auth &&
        subscription.vapidPublicKey === availability.configuration.publicKey &&
        subscription.expirationTime?.getTime() === input.expirationTime?.getTime() &&
        (!subscription.expirationTime || subscription.expirationTime > now)
    );
    return Response.json(
      { available: true, deliveryMode: availability.deliveryMode, subscribed },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return routeError(error);
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await viewer(request);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.pushSubscriptionMutation,
      ownerId: session.user.id
    });
    const availability = getWebPushAvailability();
    if (!availability.available || isMockAuthMode()) {
      return Response.json(
        { error: "Browser notifications are not configured on this deployment." },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }
    const { getReadablePlannerContext } = await import("@/lib/planner-server");
    const context = await getReadablePlannerContext(request.headers);
    if (!context.entitlement.canWrite) throw new PlannerReadOnlyError();
    const input = parseSubscriptionInput(
      await request.json(),
      availability.configuration.publicKey
    );
    await createPushSubscriptionRepository().upsertForOwner(session.user.id, input);
    return Response.json(
      { available: true, deliveryMode: availability.deliveryMode, subscribed: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    if (
      error instanceof PushSubscriptionOwnershipConflictError ||
      error instanceof PushSubscriptionLimitError
    ) {
      return Response.json(
        { error: error.message },
        { status: 409, headers: { "Cache-Control": "no-store" } }
      );
    }
    return routeError(error);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await viewer(request);
    const input = endpointInputSchema.parse(await request.json());
    let removed = false;
    if (!isMockAuthMode()) {
      removed = Boolean(
        await createPushSubscriptionRepository().deleteForOwner(session.user.id, input.endpoint)
      );
    }
    return Response.json(
      { available: getWebPushAvailability().available, subscribed: false, removed },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return routeError(error);
  }
}
