import { protectedResourceMetadata, proxyAuthorizationServerMetadata } from "@uredan/mcp/metadata";

import {
  getWorkosMcpAvailability,
  hasExactRequestUrl,
  mcpMethodNotAllowedResponse,
  mcpNotFoundResponse,
  mcpUnavailableResponse,
  noStoreHeaders
} from "./mcp-http";

function metadataHeaders(): Headers {
  return noStoreHeaders({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Accept, Content-Type",
    Vary: "Origin"
  });
}

export async function handleProtectedResourceMetadata(
  request: Request,
  pathname: "/.well-known/oauth-protected-resource" | "/.well-known/oauth-protected-resource/mcp"
): Promise<Response> {
  const availability = getWorkosMcpAvailability();
  if (availability.status === "disabled") return mcpNotFoundResponse();
  if (availability.status === "unavailable") return mcpUnavailableResponse();
  if (!hasExactRequestUrl(request, availability.config, pathname)) {
    return mcpNotFoundResponse();
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: metadataHeaders() });
  }
  if (request.method !== "GET") return mcpMethodNotAllowedResponse("GET, OPTIONS");
  return Response.json(protectedResourceMetadata(availability.config), {
    headers: metadataHeaders()
  });
}

export async function handleAuthorizationServerMetadata(request: Request): Promise<Response> {
  const availability = getWorkosMcpAvailability();
  if (availability.status === "disabled") return mcpNotFoundResponse();
  if (availability.status === "unavailable") return mcpUnavailableResponse();
  if (
    !hasExactRequestUrl(request, availability.config, "/.well-known/oauth-authorization-server")
  ) {
    return mcpNotFoundResponse();
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: metadataHeaders() });
  }
  if (request.method !== "GET") return mcpMethodNotAllowedResponse("GET, OPTIONS");
  try {
    return Response.json(await proxyAuthorizationServerMetadata(availability.config), {
      headers: metadataHeaders()
    });
  } catch {
    return mcpUnavailableResponse();
  }
}
