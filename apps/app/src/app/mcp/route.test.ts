import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  handleMcpPost: vi.fn(),
  loadServer: vi.fn()
}));

vi.mock("@/lib/mcp-server", () => {
  routeMocks.loadServer();
  return { handleMcpPost: routeMocks.handleMcpPost };
});

import { DELETE, GET, OPTIONS, POST } from "./route";

describe("/mcp route", () => {
  beforeEach(() => {
    routeMocks.handleMcpPost.mockReset();
    vi.stubEnv("NODE_ENV", "test");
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

  it("loads the stateless MCP adapter only when handling POST", async () => {
    for (const handler of [GET, DELETE, OPTIONS]) expect(handler().status).toBe(405);
    expect(routeMocks.loadServer).not.toHaveBeenCalled();

    const request = new Request("https://app.uredan.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" })
    });
    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(routeMocks.loadServer).toHaveBeenCalledOnce();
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
    await expect(response.json()).resolves.toEqual({ error: "Method not allowed." });
    expect(routeMocks.handleMcpPost).not.toHaveBeenCalled();
  });

  it.each([GET, DELETE, OPTIONS])("hides unsupported methods when MCP is disabled", (handler) => {
    vi.stubEnv("UREDAN_MCP_ENABLED", "false");
    const response = handler();

    expect(response.status).toBe(404);
    expect(response.headers.get("x-uredan-mcp-disabled")).toBe("true");
    expect(response.headers.get("allow")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.handleMcpPost).not.toHaveBeenCalled();
  });

  it("does not advertise a deliberate shutdown when the flag is missing", () => {
    vi.stubEnv("UREDAN_MCP_ENABLED", undefined);
    const response = GET();
    expect(response.status).toBe(404);
    expect(response.headers.get("x-uredan-mcp-disabled")).toBeNull();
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

  it("applies the production cohort requirement before advertising the POST method", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("UREDAN_MCP_AUTH_MODE", "workos");
    vi.stubEnv("WORKOS_API_KEY", "sk_test");
    vi.stubEnv("WORKOS_AUTHKIT_DOMAIN", "https://auth.uredan.test");
    vi.stubEnv("UREDAN_MCP_ROLLOUT_OWNER_IDS", "10000000-0000-4000-8000-000000000001");
    expect(GET().headers.get("allow")).toBe("POST");

    vi.stubEnv("UREDAN_MCP_ROLLOUT_OWNER_IDS", "");
    const response = GET();
    expect(response.status).toBe(503);
    expect(response.headers.get("allow")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
