import {
  resolveMcpConfig,
  type EnabledMcpConfig,
  type McpConfig,
  type WorkosMcpConfig
} from "@uredan/mcp/config";

type McpAvailability =
  | { readonly status: "disabled"; readonly config: McpConfig }
  | { readonly status: "enabled"; readonly config: EnabledMcpConfig }
  | { readonly status: "unavailable" };

export function noStoreHeaders(input?: HeadersInit): Headers {
  const headers = new Headers(input);
  headers.set("Cache-Control", "no-store");
  return headers;
}

export function jsonError(message: string, status: number): Response {
  return Response.json(
    { error: message },
    {
      status,
      headers: noStoreHeaders()
    }
  );
}

export function mcpNotFoundResponse(): Response {
  return jsonError("Not found.", 404);
}

export function mcpUnavailableResponse(): Response {
  return jsonError("AI access is temporarily unavailable.", 503);
}

export function mcpMethodNotAllowedResponse(allow = "POST"): Response {
  return Response.json(
    { error: "Method not allowed." },
    {
      status: 405,
      headers: noStoreHeaders({ Allow: allow })
    }
  );
}

export function resolveMcpAvailability(): McpAvailability {
  try {
    const config = resolveMcpConfig();
    return config.enabled ? { status: "enabled", config } : { status: "disabled", config };
  } catch {
    return { status: "unavailable" };
  }
}

export function handleMcpUnsupportedMethod(): Response {
  const availability = resolveMcpAvailability();
  if (availability.status === "disabled") {
    const response = mcpNotFoundResponse();
    // Let the release check distinguish an intentional shutdown from a missing route or flag.
    if (process.env.UREDAN_MCP_ENABLED === "false") {
      response.headers.set("X-Uredan-MCP-Disabled", "true");
    }
    return response;
  }
  if (availability.status === "unavailable") return mcpUnavailableResponse();
  return mcpMethodNotAllowedResponse();
}

export function getWorkosMcpAvailability():
  | { readonly status: "enabled"; readonly config: WorkosMcpConfig }
  | { readonly status: "disabled" }
  | { readonly status: "unavailable" } {
  const availability = resolveMcpAvailability();
  if (availability.status !== "enabled") return availability;
  if (availability.config.authMode !== "workos") return { status: "disabled" };
  return { status: "enabled", config: availability.config };
}

export function hasExactRequestUrl(request: Request, config: McpConfig, pathname: string): boolean {
  try {
    const url = new URL(request.url);
    return (
      url.origin === config.appOrigin &&
      url.pathname === pathname &&
      url.username === "" &&
      url.password === "" &&
      url.search === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}
