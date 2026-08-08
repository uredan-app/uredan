import { deleteCurrentAuthUser } from "@uredan/auth/server";
import { cancelSubscriptionImmediately } from "@uredan/billing/server";
import { McpProviderError } from "@uredan/mcp";
import { z } from "zod";

import { assertSameOrigin, BillingUnavailableError, routeError } from "@/lib/http";
import {
  McpSettingsUnavailableError,
  revokeMcpAccessForAccountDeletion
} from "@/lib/mcp-settings-server";
import { getReadablePlannerContext, PlannerAuthenticationError } from "@/lib/planner-server";
import { validPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getBillingMode, getViewerSession, isMockAuthMode } from "@/lib/runtime";
import {
  finalizeTaskAttachmentAccountDeletion,
  prepareTaskAttachmentAccountDeletion
} from "@/lib/task-attachment-storage";

const deletionRequestSchema = z
  .object({
    scopeToken: z.string().regex(/^[a-f0-9]{64}$/)
  })
  .strict();

function changedSessionResponse(): Response {
  return Response.json(
    { error: "The signed-in account changed. Reload before deleting it." },
    {
      status: 409,
      headers: { "Cache-Control": "no-store" }
    }
  );
}

function mcpCleanupUnavailableResponse(): Response {
  return Response.json(
    {
      error:
        "Account deletion is temporarily unavailable because connected AI access could not be revoked."
    },
    {
      status: 503,
      headers: { "Cache-Control": "no-store" }
    }
  );
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    if (isMockAuthMode()) {
      return new Response(null, { status: 204 });
    }

    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();
    const input = deletionRequestSchema.parse(await request.json());
    if (!validPlannerSyncScopeToken(session.user.id, session.session.id, input.scopeToken)) {
      return changedSessionResponse();
    }
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.accountDeletion,
      ownerId: session.user.id
    });
    const context = await getReadablePlannerContext(request.headers);
    const renewableSubscription = context.subscription?.stripeSubscriptionId;

    if (renewableSubscription) {
      const billingMode = getBillingMode();
      if (billingMode === "disabled") {
        throw new BillingUnavailableError(
          "Account deletion is temporarily unavailable because the subscription cannot be canceled while billing is offline."
        );
      }
      if (billingMode === "live") {
        await cancelSubscriptionImmediately(renewableSubscription);
      }
    }

    await revokeMcpAccessForAccountDeletion(session.user.id);
    await prepareTaskAttachmentAccountDeletion(session.user.id);
    await deleteCurrentAuthUser({ requestHeaders: request.headers });
    await finalizeTaskAttachmentAccountDeletion(session.user.id);

    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof McpProviderError || error instanceof McpSettingsUnavailableError) {
      return mcpCleanupUnavailableResponse();
    }
    return routeError(error);
  }
}
