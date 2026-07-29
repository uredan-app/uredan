import type * as McpServerModule from "@/lib/mcp-server";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
    routeMocks.handleMcpPost.mockResolvedValue(
      Response.json({ jsonrpc: "2.0", id: 1, result: {} })
    );
  });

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
});
