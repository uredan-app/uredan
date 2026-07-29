import { describe, expect, it, vi } from "vitest";

import {
  createBrowserPrincipal,
  createMcpPrincipal,
  type TaskApplication
} from "@uredan/application";

import { createMcpRouteHandlers, isMcpEnabled } from "../src";

const ownerId = "11111111-1111-4111-8111-111111111111";

function request(method: string): Request {
  return new Request("https://app.uredan.example/mcp", { method });
}

describe("MCP route policy", () => {
  it("fails closed for every exposed protocol method when disabled", async () => {
    const verifyPrincipal = vi.fn();
    const handlers = createMcpRouteHandlers({
      enabled: () => false,
      verifyPrincipal
    });

    expect(handlers.GET().status).toBe(404);
    expect(handlers.DELETE().status).toBe(404);
    expect((await handlers.POST(request("POST"))).status).toBe(404);
    expect(verifyPrincipal).not.toHaveBeenCalled();
  });

  it("allows only POST when enabled", () => {
    const handlers = createMcpRouteHandlers({ enabled: () => true });

    for (const response of [handlers.GET(), handlers.DELETE()]) {
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("challenges requests when no production verifier is composed", async () => {
    const handlers = createMcpRouteHandlers({ enabled: () => true });
    const response = await handlers.POST(request("POST"));

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe('Bearer realm="uredan-mcp"');
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects verifier failures and non-MCP principals", async () => {
    const thrown = createMcpRouteHandlers({
      enabled: () => true,
      verifyPrincipal: async () => {
        throw new Error("private verifier detail");
      }
    });
    const browserPrincipal = createMcpRouteHandlers({
      enabled: () => true,
      verifyPrincipal: async () => createBrowserPrincipal(ownerId)
    });

    for (const handlers of [thrown, browserPrincipal]) {
      const response = await handlers.POST(request("POST"));
      expect(response.status).toBe(401);
      expect(await response.text()).not.toContain("private verifier detail");
    }
  });

  it("does not serve tools without an injected application", async () => {
    const handlers = createMcpRouteHandlers({
      enabled: () => true,
      verifyPrincipal: async () => createMcpPrincipal(ownerId, ["tasks:read"], "test-client")
    });

    const response = await handlers.POST(request("POST"));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "mcp_unavailable" });
  });

  it("enables only the exact explicit flag value", () => {
    expect(isMcpEnabled({})).toBe(false);
    expect(isMcpEnabled({ UREDAN_MCP_ENABLED: "false" })).toBe(false);
    expect(isMcpEnabled({ UREDAN_MCP_ENABLED: "TRUE" })).toBe(false);
    expect(isMcpEnabled({ UREDAN_MCP_ENABLED: "true" })).toBe(true);
  });

  it("accepts a deterministic verifier only when a test composes every dependency", async () => {
    const application = {} as TaskApplication;
    const verifyPrincipal = vi
      .fn()
      .mockResolvedValue(createMcpPrincipal(ownerId, ["tasks:read"], "test-client"));
    const handlers = createMcpRouteHandlers({
      application,
      enabled: () => true,
      verifyPrincipal
    });

    const response = await handlers.POST(
      new Request("https://app.uredan.example/mcp", {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "text/plain"
        }
      })
    );

    expect(verifyPrincipal).toHaveBeenCalledOnce();
    expect(response.status).toBe(406);
  });
});
