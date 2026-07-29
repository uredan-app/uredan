import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { ApplicationPrincipal, TaskApplication } from "@uredan/application";

import { registerTaskTools } from "./tools";

export async function handleMcpProtocolRequest(
  request: Request,
  dependencies: {
    application: TaskApplication;
    principal: ApplicationPrincipal;
  }
): Promise<Response> {
  const server = new McpServer({
    name: "uredan",
    version: "0.1.0"
  });
  registerTaskTools(server, dependencies);

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  });
  await server.connect(transport);

  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close().catch(() => undefined);
  }
}
