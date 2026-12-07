import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/mcp-server", () => {
  throw new Error("OAuth discovery must not load the MCP application runtime.");
});

import * as authorization from "./oauth-authorization-server/route";
import * as protectedResource from "./oauth-protected-resource/route";
import * as protectedMcp from "./oauth-protected-resource/mcp/route";

const appOrigin = "https://app.uredan.test";
const issuer = "https://auth.uredan.test";
const owner = "10000000-0000-4000-8000-000000000001";
const authorizationMetadata = {
  issuer,
  authorization_endpoint: issuer + "/oauth2/authorize",
  token_endpoint: issuer + "/oauth2/token"
};
const protectedMetadata = {
  resource: appOrigin + "/mcp",
  authorization_servers: [issuer],
  bearer_methods_supported: ["header"],
  scopes_supported: ["openid", "offline_access"]
};
const fetchMetadata = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", appOrigin);
  vi.stubEnv("UREDAN_MCP_RESOURCE_URL", appOrigin + "/mcp");
  vi.stubEnv("UREDAN_MCP_ENABLED", "true");
  vi.stubEnv("UREDAN_MCP_AUTH_MODE", "workos");
  vi.stubEnv("UREDAN_MCP_ROLLOUT_OWNER_IDS", owner);
  vi.stubEnv("WORKOS_API_KEY", "sk_test");
  vi.stubEnv("WORKOS_AUTHKIT_DOMAIN", issuer);
  vi.stubEnv("RATE_LIMIT_SECRET", "test-only-mcp-discovery-secret-at-least-32-characters");
  fetchMetadata.mockReset();
  fetchMetadata.mockImplementation(async () => Response.json(authorizationMetadata));
  vi.stubGlobal("fetch", fetchMetadata);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each([
  {
    path: "/.well-known/oauth-protected-resource",
    route: protectedResource,
    document: protectedMetadata
  },
  {
    path: "/.well-known/oauth-protected-resource/mcp",
    route: protectedMcp,
    document: protectedMetadata
  },
  {
    path: "/.well-known/oauth-authorization-server",
    route: authorization,
    document: authorizationMetadata
  }
])("$path", ({ path, route, document }) => {
  const url = appOrigin + path;

  it.each([undefined, "https://connector.example"])(
    "serves canonical discovery to a client with Origin %s",
    async (origin) => {
      const request = new Request(url, { headers: origin ? { Origin: origin } : undefined });
      const response = await route.GET(request);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      expect(response.headers.get("vary")).toBe("Origin");
      expect(response.headers.get("set-cookie")).toBeNull();
      await expect(response.json()).resolves.toEqual(document);
    }
  );

  it("answers browser preflight without contacting WorkOS", async () => {
    const response = await route.OPTIONS(
      new Request(url, { method: "OPTIONS", headers: { Origin: "https://connector.example" } })
    );

    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
    expect(response.headers.get("access-control-allow-headers")).toBe("Accept, Content-Type");
    expect(response.headers.get("vary")).toBe("Origin");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fetchMetadata).not.toHaveBeenCalled();
  });

  it.each(["https://preview.uredan.test" + path, url + "?extra=1", url + "/extra"])(
    "rejects a noncanonical request to %s",
    async (requestUrl) => {
      const response = await route.GET(new Request(requestUrl));

      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(fetchMetadata).not.toHaveBeenCalled();
    }
  );

  it("reads the rollout gate and production owner configuration on every request", async () => {
    const request = new Request(url);
    const statuses = [(await route.GET(request)).status];
    fetchMetadata.mockClear();

    vi.stubEnv("UREDAN_MCP_ENABLED", "false");
    const disabled = await route.GET(request);
    statuses.push(disabled.status);
    expect(disabled.headers.get("cache-control")).toBe("no-store");

    vi.stubEnv("UREDAN_MCP_ENABLED", "true");
    vi.stubEnv("UREDAN_MCP_ROLLOUT_OWNER_IDS", "");
    const unavailable = await route.GET(request);
    statuses.push(unavailable.status);
    expect(unavailable.headers.get("cache-control")).toBe("no-store");
    expect(fetchMetadata).not.toHaveBeenCalled();

    vi.stubEnv("UREDAN_MCP_ROLLOUT_OWNER_IDS", owner);
    statuses.push((await route.GET(request)).status);
    expect(statuses).toEqual([200, 404, 503, 200]);
  });

  it("limits public OAuth discovery to the WorkOS transport", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("UREDAN_MCP_AUTH_MODE", "mock");

    const response = await route.GET(new Request(url));

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fetchMetadata).not.toHaveBeenCalled();
  });
});

it("proxies authorization metadata through the configured WorkOS origin and bounds upstream failures", async () => {
  const request = new Request(appOrigin + "/.well-known/oauth-authorization-server");
  const response = await authorization.GET(request);

  expect(response.status).toBe(200);
  expect(fetchMetadata).toHaveBeenCalledWith(
    new URL(issuer + "/.well-known/oauth-authorization-server"),
    { headers: { Accept: "application/json" }, redirect: "error", signal: expect.any(AbortSignal) }
  );
  fetchMetadata.mockRejectedValueOnce(new Error("provider detail"));
  const failed = await authorization.GET(request);
  expect(failed.status).toBe(503);
  expect(failed.headers.get("cache-control")).toBe("no-store");
  await expect(failed.json()).resolves.toEqual({ error: "AI access is temporarily unavailable." });
});
