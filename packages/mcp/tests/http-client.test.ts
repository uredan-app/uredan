import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { UredanApplicationService } from "@uredan/application";
import { describe, expect, it, vi } from "vitest";

import { createUredanMcpPostHandler } from "../src/handler";
import { resolveMcpConfig } from "../src/config";

function fixture() {
  const config = resolveMcpConfig({
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
    NODE_ENV: "test",
    UREDAN_MCP_ENABLED: "true",
    UREDAN_MCP_AUTH_MODE: "mock",
    RATE_LIMIT_SECRET: "local-conformance-only-secret-at-least-32-characters"
  });
  if (!config.enabled) throw new Error("Expected the isolated mock configuration.");
  const auth: AuthInfo = {
    token: "local-test-credential",
    clientId: "generic-sdk-client",
    scopes: ["preferences:read"],
    extra: { ownerId: "10000000-0000-4000-8000-000000000001", grantId: "local-test-grant" }
  };
  const execute = vi.fn(async () => ({
    preferences: { timezone: "Europe/Zagreb", colorMode: "system", visualTheme: "neutral" }
  }));
  const audit = { start: vi.fn(async () => undefined), finish: vi.fn(async () => undefined) };
  const consume = vi.fn(async () => undefined);
  const post = createUredanMcpPostHandler({
    config,
    application: { execute } as unknown as UredanApplicationService,
    audit,
    rateLimiter: { consume },
    verifyToken: async (_request, bearer) => (bearer === auth.token ? auth : undefined)
  });
  const transport = new StreamableHTTPClientTransport(new URL(config.resourceUrl), {
    requestInit: { headers: { Authorization: `Bearer ${auth.token}` } },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      return request.method === "POST"
        ? post(request)
        : new Response(null, { status: 405, headers: { Allow: "POST" } });
    }
  });
  const client = new Client({ name: "generic-sdk-client", version: "1.0.0" });
  return { client, transport, execute, audit, consume };
}

describe("generic SDK Streamable HTTP client", () => {
  it("initializes, discovers schemas, and accepts authoritative JSON structured output", async () => {
    const { client, transport, execute } = fixture();
    try {
      await client.connect(transport);
      expect(client.getServerCapabilities()?.resources).toBeUndefined();
      const { tools } = await client.listTools();
      expect(tools.find(({ name }) => name === "tasks_delete")?.annotations?.destructiveHint).toBe(
        true
      );
      const result = await client.callTool({ name: "preferences_get", arguments: {} });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual({
        preferences: { timezone: "Europe/Zagreb", colorMode: "system", visualTheme: "neutral" }
      });
      expect(execute).toHaveBeenCalledOnce();
    } finally {
      await client.close();
    }
  });

  it("returns a bounded audited domain error without executing invalid arguments", async () => {
    const { client, transport, execute, audit, consume } = fixture();
    try {
      await client.connect(transport);
      const result = await client.callTool({
        name: "preferences_get",
        arguments: { ownerId: "untrusted-owner-input" }
      });
      expect(result).toMatchObject({
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              error: { code: "INVALID_INPUT", message: "The task request was not valid." }
            })
          }
        ]
      });
      expect(execute).not.toHaveBeenCalled();
      expect(consume).toHaveBeenCalledOnce();
      expect(audit.finish).toHaveBeenCalledWith(
        expect.objectContaining({
          outcome: "failed",
          reason: "INVALID_INPUT"
        })
      );
    } finally {
      await client.close();
    }
  });
});
