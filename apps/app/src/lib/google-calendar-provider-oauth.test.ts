import { generateKeyPair, SignJWT } from "jose";
import { describe, expect, it, vi } from "vitest";

import {
  GOOGLE_CALENDAR_SCOPES,
  buildGoogleCalendarAuthorizationUrl,
  createGoogleCalendarIdTokenVerifier,
  exchangeGoogleCalendarAuthorizationCode,
  googleCalendarPkceChallenge,
  refreshGoogleCalendarAccessToken,
  revokeGoogleCalendarToken,
  stopGoogleCalendarWatch
} from "./google-calendar-provider";
import {
  googleCalendarJsonResponse as jsonResponse,
  googleCalendarTestConfig as config
} from "./google-calendar-provider.test-support";

describe("Google Calendar OAuth and token transport", () => {
  it("builds the exact least-privilege offline authorization request", () => {
    const verifier = "v".repeat(64);
    const url = buildGoogleCalendarAuthorizationUrl({
      config,
      state: "opaque-state",
      nonce: "opaque-nonce",
      codeChallenge: googleCalendarPkceChallenge(verifier)
    });

    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("scope")?.split(" ")).toEqual(GOOGLE_CALENDAR_SCOPES);
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent select_account");
    expect(url.searchParams.get("include_granted_scopes")).toBeNull();
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("verifies the local Google signature, audience, nonce, email, and token binding", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const accessToken = "access-token";
    const atHash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(accessToken));
    const idToken = await new SignJWT({
      sub: "google-subject",
      email: "work@example.com",
      email_verified: true,
      nonce: "expected-nonce",
      at_hash: Buffer.from(atHash).subarray(0, 16).toString("base64url")
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer("https://accounts.google.com")
      .setAudience(config.clientId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    const verifier = createGoogleCalendarIdTokenVerifier(async () => publicKey);

    await expect(
      verifier({ idToken, accessToken, clientId: config.clientId, nonce: "expected-nonce" })
    ).resolves.toEqual({
      issuer: "https://accounts.google.com",
      subject: "google-subject",
      email: "work@example.com"
    });
    await expect(
      verifier({ idToken, accessToken, clientId: config.clientId, nonce: "other-nonce" })
    ).rejects.toMatchObject({ code: "invalid_identity" });

    const issuerAliasToken = await new SignJWT({
      sub: "google-subject",
      email: "work@example.com",
      email_verified: true,
      nonce: "expected-nonce"
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer("accounts.google.com")
      .setAudience(config.clientId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    await expect(
      verifier({
        idToken: issuerAliasToken,
        accessToken,
        clientId: config.clientId,
        nonce: "expected-nonce"
      })
    ).resolves.toMatchObject({ issuer: "https://accounts.google.com" });

    const missingExpiration = await new SignJWT({
      sub: "google-subject",
      email: "work@example.com",
      email_verified: true,
      nonce: "expected-nonce"
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer("https://accounts.google.com")
      .setAudience(config.clientId)
      .setIssuedAt()
      .sign(privateKey);
    await expect(
      verifier({
        idToken: missingExpiration,
        accessToken,
        clientId: config.clientId,
        nonce: "expected-nonce"
      })
    ).rejects.toMatchObject({ code: "invalid_identity" });
  });

  it("exchanges a code without logging or accepting partial scopes", async () => {
    const fetchProvider = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) =>
      jsonResponse({
        access_token: "access-token",
        expires_in: 3600,
        id_token: "signed-id-token",
        refresh_token: "refresh-token",
        scope: GOOGLE_CALENDAR_SCOPES.join(" "),
        token_type: "Bearer"
      })
    );
    const verifyIdToken = vi.fn(async () => ({
      issuer: "https://accounts.google.com" as const,
      subject: "subject",
      email: "personal@example.com"
    }));
    const grant = await exchangeGoogleCalendarAuthorizationCode({
      config,
      code: "authorization-code",
      codeVerifier: "v".repeat(64),
      nonce: "nonce",
      now: new Date("2026-08-09T10:00:00.000Z"),
      fetch: fetchProvider,
      verifyIdToken
    });

    expect(grant.refreshToken).toBe("refresh-token");
    expect(grant.expiresAt.toISOString()).toBe("2026-08-09T11:00:00.000Z");
    const request = fetchProvider.mock.calls[0];
    expect(String(request?.[0])).toBe("https://oauth2.googleapis.com/token");
    expect(String(request?.[1]?.body)).toContain("code_verifier=");

    await expect(
      exchangeGoogleCalendarAuthorizationCode({
        config,
        code: "authorization-code",
        codeVerifier: "v".repeat(64),
        nonce: "nonce",
        fetch: async () =>
          jsonResponse({
            access_token: "access-token",
            expires_in: 3600,
            id_token: "signed-id-token",
            refresh_token: "refresh-token",
            scope: GOOGLE_CALENDAR_SCOPES.map((scope) =>
              scope === "email" ? "https://www.googleapis.com/auth/userinfo.email" : scope
            ).join(" "),
            token_type: "Bearer"
          }),
        verifyIdToken
      })
    ).resolves.toMatchObject({ grantedScopes: GOOGLE_CALENDAR_SCOPES });

    await expect(
      exchangeGoogleCalendarAuthorizationCode({
        config,
        code: "authorization-code",
        codeVerifier: "v".repeat(64),
        nonce: "nonce",
        fetch: async () =>
          jsonResponse({
            access_token: "access-token",
            expires_in: 3600,
            id_token: "signed-id-token",
            refresh_token: "refresh-token",
            scope: "openid email",
            token_type: "Bearer"
          }),
        verifyIdToken
      })
    ).rejects.toMatchObject({ code: "missing_scope" });

    await expect(
      exchangeGoogleCalendarAuthorizationCode({
        config,
        code: "authorization-code",
        codeVerifier: "v".repeat(64),
        nonce: "nonce",
        fetch: async () =>
          jsonResponse({
            access_token: "access-token",
            expires_in: 3600,
            id_token: "signed-id-token",
            refresh_token: "refresh-token",
            scope: `${GOOGLE_CALENDAR_SCOPES.join(" ")} https://www.googleapis.com/auth/calendar`,
            token_type: "Bearer"
          }),
        verifyIdToken
      })
    ).rejects.toMatchObject({ code: "missing_scope" });
  });

  it("treats provider revocation failure as unconfirmed instead of trapping local cleanup", async () => {
    await expect(
      revokeGoogleCalendarToken({
        token: "secret",
        fetch: async () => new Response(null, { status: 503 })
      })
    ).resolves.toBe("unconfirmed");
    await expect(
      revokeGoogleCalendarToken({
        token: "secret",
        fetch: async () => new Response(null, { status: 400 })
      })
    ).resolves.toBe("already_invalid");
  });

  it("propagates one external cleanup abort signal through refresh, watch stop, and revocation", async () => {
    const controller = new AbortController();
    const observed: AbortSignal[] = [];
    const fetchProvider = vi
      .fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockImplementationOnce(async (_input, init) => {
        observed.push(init?.signal as AbortSignal);
        return jsonResponse({
          access_token: "access-token",
          expires_in: 3_600,
          token_type: "Bearer"
        });
      })
      .mockImplementationOnce(async (_input, init) => {
        observed.push(init?.signal as AbortSignal);
        return new Response(null, { status: 204 });
      })
      .mockImplementationOnce(async (_input, init) => {
        observed.push(init?.signal as AbortSignal);
        return new Response(null, { status: 200 });
      });

    await refreshGoogleCalendarAccessToken({
      config,
      refreshToken: "refresh-token",
      signal: controller.signal,
      fetch: fetchProvider
    });
    await stopGoogleCalendarWatch({
      accessToken: "access-token",
      channelId: "channel",
      resourceId: "resource",
      signal: controller.signal,
      fetch: fetchProvider
    });
    await revokeGoogleCalendarToken({
      token: "refresh-token",
      signal: controller.signal,
      fetch: fetchProvider
    });

    controller.abort();
    expect(observed).toHaveLength(3);
    expect(observed.every((signal) => signal.aborted)).toBe(true);
  });
});
