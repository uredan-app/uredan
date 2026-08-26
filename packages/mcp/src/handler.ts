import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { createMcpHandler, withMcpAuth } from "mcp-handler";

import type { EnabledMcpConfig } from "./config";
import type { UredanMcpToolDependencies } from "./tools";
import { registerUredanMcpTools } from "./tools";

// A 100-task page can legitimately include historical 10,000-character notes.
// Tool results contain both structured output and a JSON text fallback, and
// control-character escaping can expand both copies beyond their stored length.
const MAX_MCP_RESPONSE_BYTES = 16 * 1_024 * 1_024;

export interface UredanMcpHandlerDependencies extends UredanMcpToolDependencies {
  readonly config: EnabledMcpConfig;
  readonly verifyToken: (request: Request, bearerToken?: string) => Promise<AuthInfo | undefined>;
}

export class McpJsonResponseError extends Error {
  constructor() {
    super("The MCP transport returned an invalid response.");
    this.name = "McpJsonResponseError";
  }
}

function mediaType(response: Response): string | null {
  return response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? null;
}

async function boundedResponseText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new McpJsonResponseError();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_MCP_RESPONSE_BYTES) {
        await reader.cancel();
        throw new McpJsonResponseError();
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } catch (error) {
    try {
      await reader.cancel();
    } catch {
      // The bounded transport error remains authoritative.
    }
    if (error instanceof McpJsonResponseError) throw error;
    throw new McpJsonResponseError();
  } finally {
    reader.releaseLock();
  }
}

function sseJsonMessages(body: string): Record<string, unknown>[] {
  const messages: Record<string, unknown>[] = [];
  const events = body.replace(/\r\n?/g, "\n").split(/\n\n+/);
  for (const event of events) {
    let eventName = "message";
    const data: string[] = [];
    for (const line of event.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      const separator = line.indexOf(":");
      const field = separator < 0 ? line : line.slice(0, separator);
      let value = separator < 0 ? "" : line.slice(separator + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "event") eventName = value;
      if (field === "data") data.push(value);
    }
    if (data.length === 0) continue;
    if (eventName !== "message") throw new McpJsonResponseError();

    let parsed: unknown;
    try {
      parsed = JSON.parse(data.join("\n"));
    } catch {
      throw new McpJsonResponseError();
    }
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed) ||
      (parsed as Record<string, unknown>).jsonrpc !== "2.0" ||
      !Object.hasOwn(parsed, "id") ||
      (!Object.hasOwn(parsed, "result") && !Object.hasOwn(parsed, "error"))
    ) {
      throw new McpJsonResponseError();
    }
    messages.push(parsed as Record<string, unknown>);
  }
  if (messages.length === 0) throw new McpJsonResponseError();
  return messages;
}

/**
 * `mcp-handler` disables its legacy SSE endpoint but currently leaves the
 * Streamable HTTP POST transport in SSE response mode. Uredan deliberately
 * exposes request/response-only JSON, so normalize the bounded, trusted
 * response stream before it crosses the public route boundary.
 */
export async function jsonOnlyMcpResponse(response: Response): Promise<Response> {
  if (mediaType(response) !== "text/event-stream") return response;

  const messages = sseJsonMessages(await boundedResponseText(response));
  const headers = new Headers(response.headers);
  headers.set("Content-Type", "application/json");
  headers.delete("Connection");
  headers.delete("Content-Encoding");
  headers.delete("Content-Length");
  headers.delete("Transfer-Encoding");
  headers.delete("X-Accel-Buffering");
  return new Response(JSON.stringify(messages.length === 1 ? messages[0] : messages), {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export function createUredanMcpPostHandler(
  dependencies: UredanMcpHandlerDependencies
): (request: Request) => Promise<Response> {
  const resourceMetadataUrl = new URL(
    "/.well-known/oauth-protected-resource/mcp",
    dependencies.config.appOrigin
  ).toString();
  const protocolHandler = createMcpHandler(
    (server) => registerUredanMcpTools(server, { ...dependencies, resourceMetadataUrl }),
    {
      serverInfo: {
        name: "uredan",
        version: "1.0.0"
      },
      instructions:
        "Uredan is a single-user daily planner. Use explicit YYYY-MM-DD dates in the user's saved timezone. Braindump is unscheduled; Weekly Backlog is scoped to a Monday week and is not Braindump. External calendar events remain read-only and distinct from tasks; explicit conversion creates a separate Uredan task, while dismissal changes only Planner visibility. Busy timed events constrain automatic planning. Reads may roll incomplete historical tasks to saved-local Today. Expired access remains readable, while task writes are server-rejected. The tasks_delete tool is permanent."
    },
    {
      basePath: "",
      disableSse: true,
      maxDuration: 30,
      sessionIdGenerator: undefined,
      verboseLogs: false
    }
  );

  const authenticatedHandler = withMcpAuth(protocolHandler, dependencies.verifyToken, {
    required: true,
    resourceMetadataPath: "/.well-known/oauth-protected-resource/mcp",
    resourceUrl: dependencies.config.appOrigin
  });
  return async (request) => jsonOnlyMcpResponse(await authenticatedHandler(request));
}
