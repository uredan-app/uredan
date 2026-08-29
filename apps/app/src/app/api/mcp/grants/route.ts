import { McpProviderError } from "@uredan/mcp";

import { routeError } from "@/lib/http";
import {
  listSettingsMcpConnections,
  isSettingsMcpOwnerAllowed,
  McpSettingsUnavailableError,
  resolveSettingsMcpConfiguration
} from "@/lib/mcp-settings-server";
import { PlannerAuthenticationError } from "@/lib/planner-server";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";

import { assertMcpSettingsRequest } from "./request";

function noStore(response: Response): Response {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function unavailableResponse(status = 503): Response {
  return Response.json(
    { error: "AI access is temporarily unavailable. Please try again later." },
    {
      status,
      headers: { "Cache-Control": "no-store" }
    }
  );
}

export async function GET(request: Request): Promise<Response> {
  try {
    assertMcpSettingsRequest(request, false);
    const mcp = resolveSettingsMcpConfiguration();
    if (!mcp.enabled) return unavailableResponse(404);
    if (!mcp.available) return unavailableResponse();

    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();
    if (!isSettingsMcpOwnerAllowed(mcp.config, session.user.id)) {
      return unavailableResponse(404);
    }
    if (isMockAuthMode()) {
      return Response.json({ connections: [] }, { headers: { "Cache-Control": "no-store" } });
    }

    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.mcpRead,
      ownerId: session.user.id,
      subjectSuffix: "settings-grants"
    });
    const connections = await listSettingsMcpConnections(session.user.id, mcp.config);
    return Response.json({ connections }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof McpProviderError || error instanceof McpSettingsUnavailableError) {
      return unavailableResponse();
    }
    return noStore(routeError(error));
  }
}
