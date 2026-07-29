import type { ApplicationPrincipal, TaskApplication } from "@uredan/application";

import { handleMcpProtocolRequest } from "./protocol";

export type McpPrincipalVerifier = (request: Request) => Promise<ApplicationPrincipal | null>;

export type McpRouteDependencies = {
  application?: TaskApplication;
  enabled: () => boolean;
  verifyPrincipal?: McpPrincipalVerifier;
};

function noStoreHeaders(headers?: HeadersInit): Headers {
  const result = new Headers(headers);
  result.set("Cache-Control", "no-store");
  return result;
}

function disabledResponse(): Response {
  return new Response(null, {
    status: 404,
    headers: noStoreHeaders()
  });
}

function methodNotAllowedResponse(): Response {
  return Response.json(
    {
      jsonrpc: "2.0",
      error: {
        code: -32_000,
        message: "Method not allowed."
      },
      id: null
    },
    {
      status: 405,
      headers: noStoreHeaders({ Allow: "POST" })
    }
  );
}

function unauthorizedResponse(): Response {
  return Response.json(
    { error: "unauthorized" },
    {
      status: 401,
      headers: noStoreHeaders({
        "WWW-Authenticate": 'Bearer realm="uredan-mcp"'
      })
    }
  );
}

function unavailableResponse(): Response {
  return Response.json(
    { error: "mcp_unavailable" },
    {
      status: 503,
      headers: noStoreHeaders()
    }
  );
}

function unexpectedProtocolResponse(): Response {
  return Response.json(
    {
      jsonrpc: "2.0",
      error: {
        code: -32_603,
        message: "Internal error."
      },
      id: null
    },
    {
      status: 500,
      headers: noStoreHeaders()
    }
  );
}

function withNoStore(response: Response): Response {
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: noStoreHeaders(response.headers)
  });
}

function isMcpPrincipal(principal: ApplicationPrincipal | null): principal is ApplicationPrincipal {
  return principal?.source === "mcp";
}

export function isMcpEnabled(
  environment: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  return environment.UREDAN_MCP_ENABLED === "true";
}

export function createMcpRouteHandlers(dependencies: McpRouteDependencies) {
  function unsupportedMethod(): Response {
    return dependencies.enabled() ? methodNotAllowedResponse() : disabledResponse();
  }

  return {
    GET: unsupportedMethod,
    DELETE: unsupportedMethod,
    async POST(request: Request): Promise<Response> {
      if (!dependencies.enabled()) return disabledResponse();
      if (!dependencies.verifyPrincipal) return unauthorizedResponse();

      let principal: ApplicationPrincipal | null;
      try {
        principal = await dependencies.verifyPrincipal(request);
      } catch {
        return unauthorizedResponse();
      }
      if (!isMcpPrincipal(principal)) return unauthorizedResponse();
      if (!dependencies.application) return unavailableResponse();

      try {
        return withNoStore(
          await handleMcpProtocolRequest(request, {
            application: dependencies.application,
            principal
          })
        );
      } catch {
        return unexpectedProtocolResponse();
      }
    }
  };
}
