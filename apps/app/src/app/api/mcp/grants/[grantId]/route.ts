import { McpProviderError } from "@uredan/mcp";
import { z } from "zod";

import { routeError } from "@/lib/http";
import {
  isSettingsMcpOwnerAllowed,
  McpSettingsUnavailableError,
  resolveSettingsMcpRevocationTarget,
  resolveSettingsMcpConfiguration,
  revokeSettingsMcpConnection,
  settingsMcpConnectionIdPattern
} from "@/lib/mcp-settings-server";
import { PlannerAuthenticationError } from "@/lib/planner-server";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";

import { assertMcpSettingsRequest } from "../request";

type RouteContext = {
  params: Promise<{ grantId: string }>;
};

const connectionIdSchema = z.string().regex(settingsMcpConnectionIdPattern);

function unavailableResponse(status = 503): Response {
  return Response.json(
    { error: "AI access is temporarily unavailable. Please try again later." },
    {
      status,
      headers: { "Cache-Control": "no-store" }
    }
  );
}

function missingResponse(): Response {
  return Response.json(
    { error: "The connected client was not found." },
    {
      status: 404,
      headers: { "Cache-Control": "no-store" }
    }
  );
}

function noStore(response: Response): Response {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function DELETE(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    assertMcpSettingsRequest(request, true);
    const mcp = resolveSettingsMcpConfiguration();
    if (!mcp.enabled) return unavailableResponse(404);
    if (!mcp.available) return unavailableResponse();

    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();
    if (!isSettingsMcpOwnerAllowed(mcp.config, session.user.id)) {
      return unavailableResponse(404);
    }
    if (isMockAuthMode()) return missingResponse();

    const { grantId: rawConnectionId } = await routeContext.params;
    const connectionId = connectionIdSchema.parse(rawConnectionId);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.mcpRevocation,
      ownerId: session.user.id,
      subjectSuffix: "settings-revocation"
    });
    const target = await resolveSettingsMcpRevocationTarget(
      session.user.id,
      connectionId,
      mcp.config
    );
    if (!target) return missingResponse();

    await revokeSettingsMcpConnection(session.user.id, target, mcp.config);
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    if (error instanceof McpProviderError || error instanceof McpSettingsUnavailableError) {
      return unavailableResponse();
    }
    return noStore(routeError(error));
  }
}
