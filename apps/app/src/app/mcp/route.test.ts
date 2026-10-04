import type * as McpServerModule from "@/lib/mcp-server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  handleMcpPost: vi.fn()
}));

vi.mock("@/lib/mcp-server", async (importOriginal) => {
  const original = await importOriginal<typeof McpServerModule>();
  return {
    ...original,
    handleMcpPost: routeMocks.handleMcpPost
  };
});

import { DELETE, GET, OPTIONS, POST } from "./route";

describe("/mcp route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.uredan.test");
    vi.stubEnv("UREDAN_MCP_ENABLED", "true");
    vi.stubEnv("UREDAN_MCP_AUTH_MODE", "mock");
    vi.stubEnv("RATE_LIMIT_SECRET", "test-only-mcp-route-secret-at-least-32-characters");
    vi.stubEnv("VERCEL_ENV", "");
    routeMocks.handleMcpPost.mockResolvedValue(
      Response.json({ jsonrpc: "2.0", id: 1, result: {} })
    );
  });

  afterEach(() => vi.unstubAllEnvs());

  it("delegates POST to the stateless MCP adapter", async () => {
    const request = new Request("https://app.uredan.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" })
    });
    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(routeMocks.handleMcpPost).toHaveBeenCalledWith(request);
  });

  it.each([
    ["GET", GET],
    ["DELETE", DELETE],
    ["OPTIONS", OPTIONS]
  ])("rejects %s without exposing an SSE or session endpoint", async (_method, handler) => {
    const response = handler();

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.handleMcpPost).not.toHaveBeenCalled();
  });

  it.each([GET, DELETE, OPTIONS])("hides unsupported methods when MCP is disabled", (handler) => {
    vi.stubEnv("UREDAN_MCP_ENABLED", "false");
    const response = handler();

    expect(response.status).toBe(404);
    expect(response.headers.get("allow")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.handleMcpPost).not.toHaveBeenCalled();
  });

  it.each([GET, DELETE, OPTIONS])("fails closed for incomplete configuration", (handler) => {
    vi.stubEnv("UREDAN_MCP_AUTH_MODE", "workos");
    vi.stubEnv("WORKOS_API_KEY", "");
    const response = handler();

    expect(response.status).toBe(503);
    expect(response.headers.get("allow")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.handleMcpPost).not.toHaveBeenCalled();
  });
});
