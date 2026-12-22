import { describe, expect, it, vi } from "vitest";

import {
  auditPublicMcpReadiness,
  parsePublicMcpReadinessArguments,
  PublicMcpReadinessError,
  REQUIRED_MCP_AUTHORIZATION_SCOPES,
  verifyMcpRelease
} from "./audit-mcp-public-readiness.mjs";

const resourceUrl = "https://app.uredan.test/mcp";
const metadataUrl = "https://app.uredan.test/.well-known/oauth-protected-resource/mcp";
const authorizationServer = "https://auth.uredan.test";
const authorizationMetadataUrl = "https://auth.uredan.test/.well-known/oauth-authorization-server";

function jsonResponse(value, { headers = {}, status = 200 } = {}) {
  return new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json", ...headers },
    status
  });
}

function protectedResourceMetadata(overrides = {}) {
  return {
    authorization_servers: [authorizationServer],
    bearer_methods_supported: ["header"],
    resource: resourceUrl,
    scopes_supported: [...REQUIRED_MCP_AUTHORIZATION_SCOPES],
    ...overrides
  };
}

function authorizationMetadata(overrides = {}) {
  return {
    authorization_endpoint: `${authorizationServer}/oauth2/authorize`,
    client_id_metadata_document_supported: true,
    code_challenge_methods_supported: ["S256"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    issuer: authorizationServer,
    jwks_uri: `${authorizationServer}/oauth2/jwks`,
    registration_endpoint: `${authorizationServer}/oauth2/register`,
    response_types_supported: ["code"],
    scopes_supported: ["openid", "profile", "email", "offline_access"],
    token_endpoint: `${authorizationServer}/oauth2/token`,
    token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
    ...overrides
  };
}

function challengeResponse({ resourceMetadata = metadataUrl } = {}) {
  return jsonResponse(
    { error: "invalid_token", error_description: "No authorization provided" },
    {
      headers: {
        "Cache-Control": "no-store",
        "WWW-Authenticate": `Bearer error="invalid_token", resource_metadata="${resourceMetadata}"`
      },
      status: 401
    }
  );
}

function readinessRequest({ authorization, challenge, resource } = {}) {
  return vi.fn(async (url, options) => {
    if (url === metadataUrl) {
      return jsonResponse(resource ?? protectedResourceMetadata(), {
        headers: { "Cache-Control": "no-store" }
      });
    }
    if (url === authorizationMetadataUrl) {
      return jsonResponse(authorization ?? authorizationMetadata());
    }
    if (url === resourceUrl && options?.method === "POST") {
      return challenge ?? challengeResponse();
    }
    throw new Error(`Unexpected public readiness request: ${url}`);
  });
}

describe("production MCP release gate", () => {
  const appOrigin = new URL(resourceUrl).origin;
  const enabled = () => new Response(null, { status: 405, headers: { Allow: "POST" } });
  const disabled = () =>
    jsonResponse(
      { error: "Not found." },
      {
        status: 404,
        headers: { "Cache-Control": "no-store", "X-Uredan-MCP-Disabled": "true" }
      }
    );

  it("requires the full credential-free public audit when enabled", async () => {
    const request = readinessRequest().mockResolvedValueOnce(enabled());
    await expect(verifyMcpRelease({ appOrigin, request })).resolves.toBe("ready");
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      resourceUrl,
      metadataUrl,
      authorizationMetadataUrl,
      resourceUrl
    ]);
    for (const [, options] of request.mock.calls) {
      expect(options.redirect).toBe("error");
      expect(new Headers(options.headers).has("authorization")).toBe(false);
    }
  });

  it("rejects a broken initialize after successful discovery", async () => {
    const request = readinessRequest({
      challenge: new Response(null, { status: 500 })
    }).mockResolvedValueOnce(enabled());
    await expect(verifyMcpRelease({ appOrigin, request })).rejects.toThrow(
      "Unauthenticated MCP challenge returned HTTP 500; expected 401"
    );
  });

  it("rejects a missing route or flag", async () => {
    const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(verifyMcpRelease({ appOrigin, request })).rejects.toThrow("HTTP 404");
  });

  it("allows explicit shutdown only with an unavailable POST endpoint", async () => {
    const request = readinessRequest({ challenge: disabled() }).mockResolvedValueOnce(disabled());
    await expect(verifyMcpRelease({ appOrigin, request })).resolves.toBe("disabled");
    expect(request.mock.calls[1][1].method).toBe("POST");
    const inconsistent = readinessRequest().mockResolvedValueOnce(disabled());
    await expect(verifyMcpRelease({ appOrigin, request: inconsistent })).rejects.toThrow(
      "expected 404"
    );
  });
});

describe("public MCP readiness audit", () => {
  it("verifies discovery, least-privilege scope alignment, PKCE, and the bearer challenge", async () => {
    const request = readinessRequest();

    await expect(
      auditPublicMcpReadiness({ request, requestTimeoutMs: 100, resourceUrl })
    ).resolves.toEqual({
      authorizationServer,
      metadataUrl,
      resourceUrl,
      scopes: REQUIRED_MCP_AUTHORIZATION_SCOPES
    });

    expect(request).toHaveBeenCalledTimes(3);
    const challengeOptions = request.mock.calls[2][1];
    expect(challengeOptions.headers).not.toHaveProperty("Authorization");
    expect(JSON.parse(challengeOptions.body)).toMatchObject({
      method: "initialize",
      params: { clientInfo: { name: "uredan-public-readiness-audit" } }
    });
  });

  it("accepts authorization-server standard-scope supersets", async () => {
    const request = readinessRequest({
      authorization: authorizationMetadata({
        scopes_supported: ["openid", "profile", "email", "offline_access"]
      })
    });

    await expect(
      auditPublicMcpReadiness({ request, requestTimeoutMs: 100, resourceUrl })
    ).resolves.toMatchObject({ scopes: ["openid", "offline_access"] });
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("fails when the authorization server omits refresh access", async () => {
    const request = readinessRequest({
      authorization: authorizationMetadata({ scopes_supported: ["openid", "profile", "email"] })
    });

    await expect(
      auditPublicMcpReadiness({ request, requestTimeoutMs: 100, resourceUrl })
    ).rejects.toThrow("Authorization server scopes missing required values: offline_access.");
  });

  it("fails when protected-resource metadata points at a different MCP URL", async () => {
    const request = readinessRequest({
      resource: protectedResourceMetadata({ resource: "https://app.uredan.test/other" })
    });

    await expect(
      auditPublicMcpReadiness({ request, requestTimeoutMs: 100, resourceUrl })
    ).rejects.toThrow("does not identify the exact MCP resource URL");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("fails when the bearer challenge advertises another metadata document", async () => {
    const request = readinessRequest({
      challenge: challengeResponse({
        resourceMetadata: "https://app.uredan.test/.well-known/wrong"
      })
    });

    await expect(
      auditPublicMcpReadiness({ request, requestTimeoutMs: 100, resourceUrl })
    ).rejects.toThrow("does not advertise the exact protected-resource metadata URL");
  });

  it("requires one exact HTTPS MCP resource argument", () => {
    expect(parsePublicMcpReadinessArguments(["--resource-url", resourceUrl])).toEqual({
      resourceUrl
    });
    expect(parsePublicMcpReadinessArguments(["--", "--resource-url", resourceUrl])).toEqual({
      resourceUrl
    });
    expect(() => parsePublicMcpReadinessArguments([])).toThrow(PublicMcpReadinessError);
    expect(() =>
      parsePublicMcpReadinessArguments(["--resource-url", "http://app.uredan.test/mcp"])
    ).toThrow("absolute HTTPS URL");
    expect(() =>
      parsePublicMcpReadinessArguments(["--resource-url", resourceUrl, "--unknown", "value"])
    ).toThrow("Unsupported argument --unknown");
  });
});
