import { azureDevOpsEntraConfiguredPermissions } from "@uredan/application";
import { generateKeyPair, SignJWT } from "jose";
import { describe, expect, it, vi } from "vitest";

import {
  AZURE_DEVOPS_ENTRA_AUTHORIZATION_SCOPES,
  AZURE_DEVOPS_ENTRA_CALLBACK_PATH,
  AZURE_DEVOPS_ENTRA_RESOURCE_SCOPE,
  AzureDevOpsEntraProviderError,
  azureDevOpsEntraPkceChallenge,
  buildAzureDevOpsEntraAuthorizationUrl,
  createAzureDevOpsEntraIdTokenVerifier,
  exchangeAzureDevOpsEntraAuthorizationCode,
  refreshAzureDevOpsEntraAccessToken,
  type AzureDevOpsEntraOAuthConfiguration
} from "./azure-devops-entra-provider";

const tenantId = "11111111-2222-3333-4444-555555555555";
const objectId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const clientId = "99999999-8888-7777-6666-555555555555";
const config: AzureDevOpsEntraOAuthConfiguration = {
  callbackUrl: `https://app.uredan.example${AZURE_DEVOPS_ENTRA_CALLBACK_PATH}`,
  clientId,
  clientSecret: "entra-client-secret-value"
};
const state = "s".repeat(43);
const nonce = "n".repeat(43);
const verifier = "v".repeat(64);

function jsonResponse(value: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    ...init,
    headers: { "content-type": "application/json", ...init.headers }
  });
}

async function idToken(input: {
  privateKey: CryptoKey;
  audience?: string;
  issuer?: string;
  name?: string;
  nonce?: string;
  tenant?: string;
}): Promise<string> {
  const tokenTenant = input.tenant ?? tenantId;
  return new SignJWT({
    name: input.name ?? "Azure Owner",
    nonce: input.nonce ?? nonce,
    oid: objectId,
    sub: "stable-entra-subject",
    tid: tokenTenant,
    ver: "2.0"
  })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(input.issuer ?? `https://login.microsoftonline.com/${tokenTenant}/v2.0`)
    .setAudience(input.audience ?? clientId)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(input.privateKey);
}

describe("Azure DevOps Microsoft Entra OAuth transport", () => {
  it("builds the exact organization-only, code-only, fixed-bundle authorization request", () => {
    const url = buildAzureDevOpsEntraAuthorizationUrl({
      config,
      state,
      nonce,
      codeVerifier: verifier
    });

    expect(url.origin + url.pathname).toBe(
      "https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize"
    );
    expect(url.searchParams.get("client_id")).toBe(clientId);
    expect(url.searchParams.get("redirect_uri")).toBe(config.callbackUrl);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("response_mode")).toBe("query");
    expect(url.searchParams.get("scope")?.split(" ")).toEqual(
      AZURE_DEVOPS_ENTRA_AUTHORIZATION_SCOPES
    );
    expect(url.searchParams.get("code_challenge")).toBe(azureDevOpsEntraPkceChallenge(verifier));
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("prompt")).toBe("select_account");
    expect(url.searchParams.get("nonce")).toBe(nonce);
    expect(url.searchParams.get("state")).toBe(state);
    expect(AZURE_DEVOPS_ENTRA_RESOURCE_SCOPE).toBe("499b84ac-1321-427f-aa17-267ca6975798/.default");

    const request = url.toString();
    expect(request).not.toContain("consumers");
    expect(request).not.toContain("user_impersonation");
    expect(request).not.toContain("vso.code_write");
    expect(request).not.toContain("vso.work_write");
    expect(request).not.toContain("email");
    expect(request).not.toContain("graph.microsoft.com");

    expect(
      buildAzureDevOpsEntraAuthorizationUrl({
        config,
        state,
        nonce,
        codeVerifier: verifier,
        intent: "repair_permissions"
      }).searchParams.get("prompt")
    ).toBe("consent");
  });

  it("fails closed for nonexact callback, client, secret, and transaction configuration", () => {
    expect(() =>
      buildAzureDevOpsEntraAuthorizationUrl({
        config: { ...config, callbackUrl: "https://app.uredan.example/wrong" },
        state,
        nonce,
        codeVerifier: verifier
      })
    ).toThrow("callback URL");
    expect(() =>
      buildAzureDevOpsEntraAuthorizationUrl({
        config: {
          ...config,
          callbackUrl: `http://app.uredan.example${AZURE_DEVOPS_ENTRA_CALLBACK_PATH}`
        },
        state,
        nonce,
        codeVerifier: verifier
      })
    ).toThrow("callback URL");
    expect(() =>
      buildAzureDevOpsEntraAuthorizationUrl({
        config: { ...config, clientId: "not-a-guid" },
        state,
        nonce,
        codeVerifier: verifier
      })
    ).toThrow("client ID");
    expect(() =>
      buildAzureDevOpsEntraAuthorizationUrl({
        config: { ...config, clientSecret: "too-short" },
        state,
        nonce,
        codeVerifier: verifier
      })
    ).toThrow("client secret");
    expect(() =>
      buildAzureDevOpsEntraAuthorizationUrl({
        config,
        state: "short",
        nonce,
        codeVerifier: verifier
      })
    ).toThrow("state");
    expect(() => azureDevOpsEntraPkceChallenge("short")).toThrow("PKCE verifier");

    expect(
      buildAzureDevOpsEntraAuthorizationUrl({
        config: {
          ...config,
          callbackUrl: `http://localhost:3000${AZURE_DEVOPS_ENTRA_CALLBACK_PATH}`
        },
        state,
        nonce,
        codeVerifier: verifier
      }).searchParams.get("redirect_uri")
    ).toBe(`http://localhost:3000${AZURE_DEVOPS_ENTRA_CALLBACK_PATH}`);
  });

  it("verifies signature, audience, nonce, tenant-bound issuer, object identity, and account class", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const resolveTenantJwks = vi.fn(() => async () => publicKey);
    const verify = createAzureDevOpsEntraIdTokenVerifier(resolveTenantJwks);
    const validToken = await idToken({ privateKey });

    await expect(verify({ idToken: validToken, clientId, nonce })).resolves.toEqual({
      issuer: `https://login.microsoftonline.com/${tenantId}/v2.0`,
      tenantId,
      objectId,
      subject: "stable-entra-subject",
      displayName: "Azure Owner"
    });
    expect(resolveTenantJwks).toHaveBeenCalledWith(tenantId);
    await expect(
      verify({
        idToken: await idToken({ privateKey, name: `  ${"x".repeat(150)}  ` }),
        clientId,
        nonce
      })
    ).resolves.toMatchObject({ displayName: "x".repeat(100) });
    await expect(
      verify({ idToken: validToken, clientId, nonce: "x".repeat(43) })
    ).rejects.toMatchObject({ code: "invalid_identity" });
    await expect(
      verify({
        idToken: await idToken({
          privateKey,
          issuer: "https://login.microsoftonline.com/aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb/v2.0"
        }),
        clientId,
        nonce
      })
    ).rejects.toMatchObject({ code: "invalid_identity" });
    await expect(
      verify({
        idToken: await idToken({ privateKey, audience: "22222222-3333-4444-5555-666666666666" }),
        clientId,
        nonce
      })
    ).rejects.toMatchObject({ code: "invalid_identity" });

    const consumerTenant = "9188040d-6c67-4c5b-b112-36a304b66dad";
    await expect(
      verify({
        idToken: await idToken({ privateKey, tenant: consumerTenant }),
        clientId,
        nonce
      })
    ).rejects.toMatchObject({
      code: "unsupported_account",
      message: "Azure DevOps currently requires a work or school account for this connection."
    });
  });

  it("selects tenant-specific signing keys and rejects a cross-tenant signature", async () => {
    const otherTenantId = "22222222-3333-4444-5555-666666666666";
    const tenantKeys = await generateKeyPair("RS256");
    const otherTenantKeys = await generateKeyPair("RS256");
    const resolveTenantJwks = vi.fn((requestedTenantId: string) => async () => {
      if (requestedTenantId === tenantId) return tenantKeys.publicKey;
      if (requestedTenantId === otherTenantId) return otherTenantKeys.publicKey;
      throw new Error("Unknown test tenant");
    });
    const verify = createAzureDevOpsEntraIdTokenVerifier(resolveTenantJwks);

    await expect(
      verify({
        idToken: await idToken({ privateKey: otherTenantKeys.privateKey, tenant: tenantId }),
        clientId,
        nonce
      })
    ).rejects.toMatchObject({ code: "invalid_identity" });
    expect(resolveTenantJwks).toHaveBeenCalledWith(tenantId);
  });

  it("exchanges a PKCE code server-side and keeps the Azure access token opaque", async () => {
    const verifyIdToken = vi.fn(async () => ({
      issuer: `https://login.microsoftonline.com/${tenantId}/v2.0`,
      tenantId,
      objectId,
      subject: "stable-entra-subject",
      displayName: "Azure Owner"
    }));
    const fetchProvider = vi.fn<
      (input: string | URL | Request, init?: RequestInit) => Promise<Response>
    >(async () =>
      jsonResponse({
        access_token: "opaque.not-a-decoded-interface",
        expires_in: 3_599,
        id_token: "signed-id-token",
        refresh_token: "rotating-refresh-token",
        scope: "vso.profile vso.work vso.code",
        token_type: "Bearer"
      })
    );
    const grant = await exchangeAzureDevOpsEntraAuthorizationCode({
      config,
      code: "authorization-code",
      codeVerifier: verifier,
      nonce,
      now: new Date("2026-08-24T10:00:00.000Z"),
      fetch: fetchProvider,
      verifyIdToken
    });

    expect(grant).toMatchObject({
      accessToken: "opaque.not-a-decoded-interface",
      refreshToken: "rotating-refresh-token",
      grantedPermissions: azureDevOpsEntraConfiguredPermissions,
      identity: { tenantId, objectId }
    });
    expect(grant.expiresAt.toISOString()).toBe("2026-08-24T10:59:59.000Z");
    const [requestUrl, requestInit] = fetchProvider.mock.calls[0] ?? [];
    expect(String(requestUrl)).toBe(
      "https://login.microsoftonline.com/organizations/oauth2/v2.0/token"
    );
    const body = new URLSearchParams(String(requestInit?.body));
    expect(body.get("client_id")).toBe(clientId);
    expect(body.get("client_secret")).toBe(config.clientSecret);
    expect(body.get("redirect_uri")).toBe(config.callbackUrl);
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code_verifier")).toBe(verifier);
    expect(body.get("scope")?.split(" ")).toEqual(AZURE_DEVOPS_ENTRA_AUTHORIZATION_SCOPES);
    expect(verifyIdToken).toHaveBeenCalledWith({
      idToken: "signed-id-token",
      clientId,
      nonce
    });
  });

  it("requires the exact configured Azure DevOps permission bundle before accepting a grant", async () => {
    const verifyIdToken = vi.fn(async () => ({
      issuer: `https://login.microsoftonline.com/${tenantId}/v2.0`,
      tenantId,
      objectId,
      subject: "stable-entra-subject",
      displayName: null
    }));
    const exchangeWithScope = (scope: string | undefined) =>
      exchangeAzureDevOpsEntraAuthorizationCode({
        config,
        code: "authorization-code",
        codeVerifier: verifier,
        nonce,
        fetch: async () =>
          jsonResponse({
            access_token: "opaque-access-token",
            expires_in: 3_600,
            id_token: "signed-id-token",
            refresh_token: "refresh-token",
            ...(scope ? { scope } : {}),
            token_type: "Bearer"
          }),
        verifyIdToken
      });

    await expect(
      exchangeWithScope(
        `openid offline_access ${azureDevOpsEntraConfiguredPermissions
          .map((permission) => `https://app.vssps.visualstudio.com/${permission}`)
          .join(" ")}`
      )
    ).resolves.toMatchObject({ grantedPermissions: azureDevOpsEntraConfiguredPermissions });
    await expect(exchangeWithScope("vso.profile vso.work")).rejects.toMatchObject({
      code: "invalid_grant",
      failureReason: "consent_required"
    });
    await expect(exchangeWithScope(undefined)).rejects.toMatchObject({
      code: "invalid_grant",
      failureReason: "consent_required"
    });
    await expect(
      exchangeWithScope("vso.profile vso.work vso.code vso.code_write")
    ).rejects.toMatchObject({ code: "provider_response", failureReason: "invalid_scope" });
    expect(verifyIdToken).toHaveBeenCalledTimes(1);
  });

  it("rotates a returned refresh token and preserves the prior token when Entra omits rotation", async () => {
    const responses = [
      {
        access_token: "next-access-token",
        expires_in: 3_600,
        refresh_token: "next-refresh-token",
        token_type: "Bearer"
      },
      { access_token: "last-access-token", expires_in: 3_600, token_type: "Bearer" }
    ];
    const fetchProvider = vi.fn(async () => jsonResponse(responses.shift()));

    await expect(
      refreshAzureDevOpsEntraAccessToken({
        config,
        refreshToken: "current-refresh-token",
        confirmedPermissions: azureDevOpsEntraConfiguredPermissions,
        now: new Date("2026-08-24T10:00:00.000Z"),
        fetch: fetchProvider
      })
    ).resolves.toEqual({
      accessToken: "next-access-token",
      refreshToken: "next-refresh-token",
      expiresAt: new Date("2026-08-24T11:00:00.000Z"),
      grantedPermissions: azureDevOpsEntraConfiguredPermissions
    });
    await expect(
      refreshAzureDevOpsEntraAccessToken({
        config,
        refreshToken: "next-refresh-token",
        confirmedPermissions: azureDevOpsEntraConfiguredPermissions,
        now: new Date("2026-08-24T11:00:00.000Z"),
        fetch: fetchProvider
      })
    ).resolves.toEqual({
      accessToken: "last-access-token",
      refreshToken: "next-refresh-token",
      expiresAt: new Date("2026-08-24T12:00:00.000Z"),
      grantedPermissions: azureDevOpsEntraConfiguredPermissions
    });

    const refreshWithScope = (scope: string) =>
      refreshAzureDevOpsEntraAccessToken({
        config,
        refreshToken: "next-refresh-token",
        confirmedPermissions: azureDevOpsEntraConfiguredPermissions,
        fetch: async () =>
          jsonResponse({
            access_token: "scoped-access-token",
            expires_in: 3_600,
            scope,
            token_type: "Bearer"
          })
      });
    await expect(refreshWithScope("vso.profile vso.work")).rejects.toMatchObject({
      code: "reconnect_required",
      failureReason: "consent_required"
    });
    await expect(
      refreshWithScope("vso.profile vso.work vso.code vso.code_write")
    ).rejects.toMatchObject({ code: "provider_response", failureReason: "invalid_scope" });
  });

  it("returns only bounded static provider failure reasons and rejects malformed grants", async () => {
    let caught: unknown;
    try {
      await exchangeAzureDevOpsEntraAuthorizationCode({
        config,
        code: "authorization-code",
        codeVerifier: verifier,
        nonce,
        fetch: async () =>
          jsonResponse(
            {
              error: "invalid_grant",
              error_description: "secret provider diagnostic that must not escape"
            },
            { status: 400 }
          )
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AzureDevOpsEntraProviderError);
    expect(caught).toMatchObject({ code: "invalid_grant", failureReason: "invalid_grant" });
    expect((caught as Error).message).not.toContain("secret provider diagnostic");

    await expect(
      exchangeAzureDevOpsEntraAuthorizationCode({
        config,
        code: "authorization-code",
        codeVerifier: verifier,
        nonce,
        fetch: async () =>
          jsonResponse({
            access_token: "access-token",
            expires_in: 3_600,
            id_token: "id-token",
            token_type: "Bearer"
          })
      })
    ).rejects.toMatchObject({ code: "provider_response", failureReason: "invalid_response" });

    await expect(
      refreshAzureDevOpsEntraAccessToken({
        config,
        refreshToken: "refresh-token",
        confirmedPermissions: azureDevOpsEntraConfiguredPermissions,
        fetch: async () => jsonResponse({ error: "interaction_required" }, { status: 400 })
      })
    ).rejects.toMatchObject({
      code: "reconnect_required",
      failureReason: "interaction_required"
    });
  });

  it("keeps rate limits and provider outages retryable instead of forcing reconnection", async () => {
    const refreshWithFailure = (response: Response) =>
      refreshAzureDevOpsEntraAccessToken({
        config,
        refreshToken: "refresh-token",
        confirmedPermissions: azureDevOpsEntraConfiguredPermissions,
        fetch: async () => response
      });

    await expect(
      refreshWithFailure(new Response("not-json", { status: 429 }))
    ).rejects.toMatchObject({ code: "provider_response", failureReason: "rate_limited" });
    await expect(refreshWithFailure(new Response(null, { status: 503 }))).rejects.toMatchObject({
      code: "provider_response",
      failureReason: "provider_unavailable"
    });
    await expect(
      refreshWithFailure(jsonResponse({ error: "invalid_client" }, { status: 400 }))
    ).rejects.toMatchObject({ code: "provider_response", failureReason: "invalid_client" });
    await expect(refreshWithFailure(jsonResponse({ unexpected: true }))).rejects.toMatchObject({
      code: "provider_response",
      failureReason: "invalid_response"
    });
  });

  it("bounds provider response parsing before retaining any token material", async () => {
    await expect(
      exchangeAzureDevOpsEntraAuthorizationCode({
        config,
        code: "authorization-code",
        codeVerifier: verifier,
        nonce,
        fetch: async () =>
          new Response("{}", {
            status: 200,
            headers: { "content-length": String(64 * 1_024 + 1) }
          })
      })
    ).rejects.toMatchObject({ code: "provider_response" });

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(40 * 1_024));
        controller.enqueue(new Uint8Array(40 * 1_024));
        controller.close();
      }
    });
    await expect(
      exchangeAzureDevOpsEntraAuthorizationCode({
        config,
        code: "authorization-code",
        codeVerifier: verifier,
        nonce,
        fetch: async () => new Response(stream, { status: 200 })
      })
    ).rejects.toMatchObject({ code: "provider_response" });
  });
});
