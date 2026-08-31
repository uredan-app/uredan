import { generateKeyPair, SignJWT } from "jose";
import { describe, expect, it, vi } from "vitest";

import { gmailConnectionBaseScopesV1, gmailDraftScopeV1 } from "@uredan/application";

import {
  buildGmailAuthorizationUrl,
  createGmailIdTokenVerifier,
  exchangeGmailAuthorizationCode,
  GMAIL_OAUTH_CALLBACK_PATH,
  refreshGmailAccessToken,
  revokeGmailToken,
  type GmailOAuthConfiguration
} from "./gmail-oauth-provider";

const config: GmailOAuthConfiguration = {
  callbackUrl: `https://app.uredan.example${GMAIL_OAUTH_CALLBACK_PATH}`,
  clientId: "gmail-client.apps.googleusercontent.com",
  clientSecret: "gmail-client-secret-value"
};
const state = "s".repeat(43);
const nonce = "n".repeat(43);
const verifier = "v".repeat(64);

function jsonResponse(value: unknown, status = 200): Response {
  return Response.json(value, { status });
}

describe("Gmail OAuth provider", () => {
  it("requests only the base connection grant until drafts are explicitly enabled", () => {
    const base = buildGmailAuthorizationUrl({
      config,
      state,
      nonce,
      codeVerifier: verifier,
      includeDraft: false
    });
    const draft = buildGmailAuthorizationUrl({
      config,
      state,
      nonce,
      codeVerifier: verifier,
      includeDraft: true,
      loginHint: "owner@example.com"
    });

    expect(base.searchParams.get("scope")?.split(" ")).toEqual(gmailConnectionBaseScopesV1);
    expect(base.searchParams.get("access_type")).toBe("offline");
    expect(base.searchParams.get("include_granted_scopes")).toBe("true");
    expect(base.searchParams.get("code_challenge_method")).toBe("S256");
    expect(draft.searchParams.get("scope")?.split(" ")).toEqual([
      ...gmailConnectionBaseScopesV1,
      gmailDraftScopeV1
    ]);
    expect(draft.searchParams.get("login_hint")).toBe("owner@example.com");
  });

  it("verifies signature, audience, issuer, nonce, verified email, and token binding", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const accessToken = "access-token";
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(accessToken));
    const idToken = await new SignJWT({
      sub: "immutable-google-subject",
      email: "owner@example.com",
      email_verified: true,
      nonce,
      at_hash: Buffer.from(digest).subarray(0, 16).toString("base64url")
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer("accounts.google.com")
      .setAudience(config.clientId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    const verify = createGmailIdTokenVerifier(async () => publicKey);

    await expect(
      verify({ idToken, accessToken, clientId: config.clientId, nonce })
    ).resolves.toEqual({
      issuer: "https://accounts.google.com",
      subject: "immutable-google-subject",
      email: "owner@example.com"
    });
    await expect(
      verify({ idToken, accessToken, clientId: config.clientId, nonce: "x".repeat(43) })
    ).rejects.toMatchObject({ code: "invalid_identity" });

    const widenedAudience = await new SignJWT({
      sub: "immutable-google-subject",
      email: "owner@example.com",
      email_verified: true,
      nonce
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer("https://accounts.google.com")
      .setAudience([config.clientId, "other-client.apps.googleusercontent.com"])
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    await expect(
      verify({ idToken: widenedAudience, accessToken, clientId: config.clientId, nonce })
    ).rejects.toMatchObject({ code: "invalid_identity" });
  });

  it("accepts the exact base grant, accepts the exact incremental grant, and rejects widening", async () => {
    const verifyIdToken = vi.fn(async () => ({
      issuer: "https://accounts.google.com" as const,
      subject: "subject",
      email: "owner@example.com"
    }));
    const grant = await exchangeGmailAuthorizationCode({
      config,
      code: "4/authorization-code",
      codeVerifier: verifier,
      nonce,
      includeDraft: false,
      now: new Date("2026-08-30T10:00:00.000Z"),
      verifyIdToken,
      fetch: async () =>
        jsonResponse({
          access_token: "access-token",
          expires_in: 3600,
          id_token: "id-token",
          refresh_token: "refresh-token",
          scope: gmailConnectionBaseScopesV1.join(" "),
          token_type: "Bearer"
        })
    });
    expect(grant.expiresAt.toISOString()).toBe("2026-08-30T11:00:00.000Z");
    expect(grant.grantedScopes).toEqual(gmailConnectionBaseScopesV1);

    await expect(
      exchangeGmailAuthorizationCode({
        config,
        code: "4/authorization-code",
        codeVerifier: verifier,
        nonce,
        includeDraft: true,
        requireRefreshToken: false,
        verifyIdToken,
        fetch: async () =>
          jsonResponse({
            access_token: "access-token",
            expires_in: 3600,
            id_token: "id-token",
            scope: [...gmailConnectionBaseScopesV1, gmailDraftScopeV1].join(" "),
            token_type: "Bearer"
          })
      })
    ).resolves.toMatchObject({ refreshToken: null });

    await expect(
      exchangeGmailAuthorizationCode({
        config,
        code: "4/authorization-code",
        codeVerifier: verifier,
        nonce,
        includeDraft: false,
        verifyIdToken,
        fetch: async () =>
          jsonResponse({
            access_token: "access-token",
            expires_in: 3600,
            id_token: "id-token",
            refresh_token: "refresh-token",
            scope: `${gmailConnectionBaseScopesV1.join(" ")} https://www.googleapis.com/auth/gmail.readonly`,
            token_type: "Bearer"
          })
      })
    ).rejects.toMatchObject({ code: "missing_scope" });
  });

  it("validates refresh scopes and treats revocation uncertainty conservatively", async () => {
    const refreshFetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      expect(init?.redirect).toBe("error");
      return jsonResponse({
        access_token: "new-access-token",
        expires_in: 3600,
        scope: [...gmailConnectionBaseScopesV1, gmailDraftScopeV1].join(" "),
        token_type: "Bearer"
      });
    });
    await expect(
      refreshGmailAccessToken({
        config,
        refreshToken: "refresh-token",
        includeDraft: true,
        now: new Date("2026-08-30T10:00:00.000Z"),
        fetch: refreshFetch
      })
    ).resolves.toMatchObject({
      expiresAt: new Date("2026-08-30T11:00:00.000Z")
    });
    const revocationFetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      expect(init?.redirect).toBe("error");
      return new Response(null, { status: 503 });
    });
    await expect(
      revokeGmailToken({
        token: "refresh-token",
        fetch: revocationFetch
      })
    ).resolves.toBe("unconfirmed");
    await expect(
      revokeGmailToken({
        token: "refresh-token",
        fetch: async () => new Response(null, { status: 400 })
      })
    ).resolves.toBe("unconfirmed");
  });

  it("rejects redirects for the authorization-code exchange", async () => {
    const fetchProvider = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      expect(init?.redirect).toBe("error");
      return jsonResponse({
        access_token: "access-token",
        expires_in: 3600,
        id_token: "id-token",
        refresh_token: "refresh-token",
        scope: gmailConnectionBaseScopesV1.join(" "),
        token_type: "Bearer"
      });
    });

    await exchangeGmailAuthorizationCode({
      config,
      code: "4/authorization-code",
      codeVerifier: verifier,
      nonce,
      includeDraft: false,
      verifyIdToken: async () => ({
        issuer: "https://accounts.google.com",
        subject: "subject",
        email: "owner@example.com"
      }),
      fetch: fetchProvider
    });

    expect(fetchProvider).toHaveBeenCalledOnce();
  });

  it("stops reading an oversized chunked token response", async () => {
    let pulls = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(32 * 1024));
      },
      cancel() {
        cancelled = true;
      }
    });

    await expect(
      refreshGmailAccessToken({
        config,
        refreshToken: "refresh-token",
        includeDraft: false,
        fetch: async () => new Response(body)
      })
    ).rejects.toMatchObject({ code: "provider_response" });

    expect(pulls).toBeLessThanOrEqual(4);
    expect(cancelled).toBe(true);
  });
});
