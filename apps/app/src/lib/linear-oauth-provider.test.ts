import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  buildLinearAuthorizationUrl,
  exchangeLinearAuthorizationCode,
  LINEAR_IDENTITY_QUERY,
  readLinearOAuthIdentity,
  refreshLinearAccessToken,
  revokeLinearToken
} from "./linear-oauth-provider";

const config = {
  callbackUrl: "https://preview.uredan.test/api/integrations/linear/callback",
  clientId: "synthetic-linear-client",
  clientSecret: "synthetic-linear-secret"
};
const now = new Date("2026-10-09T00:00:00Z");
const verifier = "v".repeat(64);
const state = "s".repeat(64);
const response = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const grant = {
  access_token: "synthetic-access",
  refresh_token: "synthetic-refresh",
  expires_in: 86_399,
  token_type: "Bearer",
  scope: "read"
};

describe("Linear OAuth provider", () => {
  it("uses user actor, fresh consent, S256 and read-only initial authority", () => {
    const url = buildLinearAuthorizationUrl({
      config,
      state,
      codeVerifier: verifier,
      includeCreate: false
    });
    expect(url.origin + url.pathname).toBe("https://linear.app/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      actor: "user",
      prompt: "consent",
      scope: "read",
      state,
      redirect_uri: config.callbackUrl,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url")
    });
    expect(url.searchParams.has("client_secret")).toBe(false);
    expect(
      buildLinearAuthorizationUrl({
        config,
        state,
        codeVerifier: verifier,
        includeCreate: true
      }).searchParams.get("scope")
    ).toBe("read,issues:create");
    for (const callbackUrl of [
      "http://evil.test/api/integrations/linear/callback",
      `${config.callbackUrl}?next=x`,
      "https://preview.uredan.test/wrong"
    ]) {
      expect(() =>
        buildLinearAuthorizationUrl({
          config: { ...config, callbackUrl },
          state,
          codeVerifier: verifier,
          includeCreate: false
        })
      ).toThrow();
    }
    expect(() =>
      buildLinearAuthorizationUrl({
        config,
        state: "short",
        codeVerifier: verifier,
        includeCreate: false
      })
    ).toThrow();
  });

  it("exchanges exact scopes and rotating refresh tokens without following redirects", async () => {
    const fetch = vi.fn(async () => response(grant));
    const result = await exchangeLinearAuthorizationCode({
      config,
      code: "synthetic-code",
      codeVerifier: verifier,
      includeCreate: false,
      now,
      fetch
    });
    expect(result).toEqual({
      accessToken: "synthetic-access",
      refreshToken: "synthetic-refresh",
      expiresAt: new Date(now.getTime() + 86_399_000),
      grantedScopes: ["read"]
    });
    expect(fetch.mock.calls[0]).toMatchObject([
      "https://api.linear.app/oauth/token",
      { method: "POST", redirect: "error", cache: "no-store" }
    ]);
    const body = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1]
      .body as URLSearchParams;
    expect(Object.fromEntries(body)).toMatchObject({
      grant_type: "authorization_code",
      code_verifier: verifier,
      redirect_uri: config.callbackUrl,
      client_id: config.clientId,
      client_secret: config.clientSecret
    });
    const refreshed = await refreshLinearAccessToken({
      config,
      refreshToken: result.refreshToken,
      includeCreate: false,
      now,
      fetch: async () => response({ ...grant, refresh_token: "rotated-refresh", scope: ["read"] })
    });
    expect(refreshed.refreshToken).toBe("rotated-refresh");
  });

  it("rejects missing rotation, broad grants, duplicate scopes and unexpected create grants", async () => {
    for (const scope of [
      "read write",
      "read admin",
      "read read",
      "read issues:create",
      ["read", "comments:create"]
    ]) {
      await expect(
        exchangeLinearAuthorizationCode({
          config,
          code: "code",
          codeVerifier: verifier,
          includeCreate: false,
          now,
          fetch: async () => response({ ...grant, scope })
        })
      ).rejects.toMatchObject({ code: "scope_mismatch" });
    }
    await expect(
      refreshLinearAccessToken({
        config,
        refreshToken: "refresh",
        includeCreate: false,
        now,
        fetch: async () => response({ ...grant, refresh_token: undefined })
      })
    ).rejects.toMatchObject({ code: "provider_response" });
    await expect(
      exchangeLinearAuthorizationCode({
        config,
        code: "code",
        codeVerifier: verifier,
        includeCreate: true,
        now,
        fetch: async () => response(grant)
      })
    ).rejects.toMatchObject({ code: "scope_mismatch" });
  });

  it("binds exact viewer/workspace UUIDs without requesting email or content", async () => {
    const viewer = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Synthetic User",
      organization: {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Synthetic Workspace",
        urlKey: "synthetic"
      }
    };
    const fetch = vi.fn(async () => response({ data: { viewer } }));
    expect(await readLinearOAuthIdentity({ accessToken: "token", fetch })).toEqual({
      viewerId: viewer.id,
      viewerName: viewer.name,
      workspaceId: viewer.organization.id,
      workspaceName: viewer.organization.name,
      workspaceUrlKey: "synthetic"
    });
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(init.body as string)).toEqual({ query: LINEAR_IDENTITY_QUERY });
    expect(LINEAR_IDENTITY_QUERY).not.toMatch(/email|description|issues|attachments/);
    for (const value of [
      { data: { viewer }, errors: [{ message: "private provider content" }] },
      { data: { viewer: { ...viewer, organization: null } } }
    ]) {
      await expect(
        readLinearOAuthIdentity({ accessToken: "token", fetch: async () => response(value) })
      ).rejects.toMatchObject({ code: "invalid_identity" });
    }
  });

  it("distinguishes invalid grant, configuration/transient failure and bounded rate backoff", async () => {
    const refresh = (fetch: typeof globalThis.fetch) =>
      refreshLinearAccessToken({
        config,
        refreshToken: "refresh",
        includeCreate: false,
        now,
        fetch
      });
    await expect(
      refresh(async () => response({ error: "invalid_grant" }, 400))
    ).rejects.toMatchObject({ code: "invalid_grant" });
    await expect(
      refresh(async () => response({ error: "invalid_client" }, 400))
    ).rejects.toMatchObject({ code: "provider_response" });
    await expect(refresh(async () => new Response(null, { status: 503 }))).rejects.toMatchObject({
      code: "provider_response"
    });
    await expect(
      refresh(async () => new Response(null, { status: 429, headers: { "retry-after": "999999" } }))
    ).rejects.toMatchObject({ code: "rate_limited", retryAt: new Date(now.getTime() + 900_000) });
    const networkFailure = await refresh(async () => {
      throw new Error("private-token-value");
    }).catch((error: unknown) => error);
    expect(networkFailure).toMatchObject({ code: "provider_response" });
    expect(networkFailure).not.toHaveProperty("cause");
    expect(String(networkFailure)).not.toContain("private-token-value");
    await expect(refresh(async () => new Response("x".repeat(32_769)))).rejects.toMatchObject({
      code: "provider_response"
    });
  });

  it("revokes using the current token field and keeps cleanup failure bounded", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 200 }));
    expect(await revokeLinearToken({ token: "refresh", fetch })).toBe("revoked");
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      token: "refresh",
      token_type_hint: "refresh_token"
    });
    expect(init.redirect).toBe("error");
    expect(
      await revokeLinearToken({
        token: "refresh",
        fetch: async () => new Response(null, { status: 400 })
      })
    ).toBe("unconfirmed");
  });
});
