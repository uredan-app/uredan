import { describe, expect, it, vi } from "vitest";

import {
  gmailAddOnCaptureScopesV1,
  gmailConnectionBaseScopesV1,
  type GmailAddOnTokenCryptoAuthorityV1,
  GmailProviderContractErrorV1,
  verifyGmailAddOnCurrentMessageEventV1
} from "../src";

const endpoint = "https://app.example.test/api/integrations/gmail/add-on";
const clientId = "123456789-example.apps.googleusercontent.com";
const serviceAccountEmail = "workspace-addon@example.iam.gserviceaccount.com";
const expectedSubject = "google-subject-42";
const now = new Date("2026-08-30T12:00:00.000Z");
const nowSeconds = Math.floor(now.getTime() / 1_000);

const systemClaims = {
  aud: endpoint,
  exp: nowSeconds + 1_800,
  iat: nowSeconds - 30,
  iss: "https://accounts.google.com",
  sub: "workspace-addon-service-account-subject",
  email: serviceAccountEmail,
  email_verified: true
} as const;
const userClaims = {
  aud: clientId,
  exp: nowSeconds + 1_800,
  iat: nowSeconds - 30,
  iss: "accounts.google.com",
  sub: expectedSubject,
  email: "owner@example.test",
  email_verified: true
} as const;

function event(authorizedScopes: readonly string[] = gmailAddOnCaptureScopesV1): unknown {
  return {
    commonEventObject: { hostApp: "GMAIL", platform: "WEB" },
    authorizationEventObject: {
      userOAuthToken: "temporary-user-oauth-token",
      systemIdToken: "event-system-token",
      userIdToken: "user-identity-token",
      authorizedScopes
    },
    gmail: {
      messageId: "18d0f00ba4",
      threadId: "18d0f00aa1",
      accessToken: "temporary-current-message-token"
    }
  };
}

function authority(
  claims: Readonly<{
    request?: unknown;
    event?: unknown;
    user?: unknown;
  }> = {}
): GmailAddOnTokenCryptoAuthorityV1 & {
  verifyIdToken: ReturnType<typeof vi.fn>;
} {
  return {
    verifyIdToken: vi.fn(async ({ purpose }) => {
      if (purpose === "system_request") return claims.request ?? systemClaims;
      if (purpose === "system_event") return claims.event ?? systemClaims;
      return claims.user ?? userClaims;
    })
  };
}

function requestInput(
  tokenAuthority: GmailAddOnTokenCryptoAuthorityV1,
  eventPayload: unknown = event()
) {
  return {
    method: "POST",
    requestUrl: endpoint,
    contentType: "application/json; charset=UTF-8",
    authorizationHeader: "Bearer request-system-token",
    event: eventPayload,
    configuration: {
      deploymentEndpoint: endpoint,
      googleClientId: clientId,
      serviceAccountEmail,
      expectedGoogleSubject: expectedSubject,
      now,
      clockSkewSeconds: 60
    },
    tokenAuthority
  } as const;
}

async function expectCode(promise: Promise<unknown>, code: GmailProviderContractErrorV1["code"]) {
  await expect(promise).rejects.toMatchObject({
    name: "GmailProviderContractErrorV1",
    message: "Gmail provider contract validation failed.",
    code
  });
}

describe("Gmail HTTP add-on event verifier v1", () => {
  it("verifies both system tokens and the exact connected Google subject", async () => {
    const tokenAuthority = authority();
    const verified = await verifyGmailAddOnCurrentMessageEventV1(
      requestInput(tokenAuthority, event([...gmailAddOnCaptureScopesV1, "openid"].reverse()))
    );

    expect(verified).toEqual({
      account: {
        issuer: "https://accounts.google.com",
        subject: expectedSubject,
        email: "owner@example.test"
      },
      platform: "WEB",
      messageId: "18d0f00ba4",
      threadId: "18d0f00aa1",
      authorizedScopes: gmailConnectionBaseScopesV1,
      temporaryUserOAuthToken: "temporary-user-oauth-token",
      temporaryMessageAccessToken: "temporary-current-message-token"
    });
    expect(Object.isFrozen(verified)).toBe(true);
    expect(Object.isFrozen(verified.account)).toBe(true);
    expect(Object.isFrozen(verified.authorizedScopes)).toBe(true);
    expect(tokenAuthority.verifyIdToken.mock.calls).toEqual([
      [{ purpose: "system_request", token: "request-system-token" }],
      [{ purpose: "system_event", token: "event-system-token" }],
      [{ purpose: "user_identity", token: "user-identity-token" }]
    ]);
  });

  it("accepts the exact add-on operation grant without requiring openid in the event", async () => {
    const verified = await verifyGmailAddOnCurrentMessageEventV1(requestInput(authority()));
    expect(verified.authorizedScopes).toEqual(gmailAddOnCaptureScopesV1);
  });

  it("rejects a non-exact HTTP boundary before cryptographic work", async () => {
    for (const override of [
      { method: "GET" },
      { requestUrl: `${endpoint}?owner=attacker` },
      { requestUrl: "https://other.example.test/api/integrations/gmail/add-on" },
      { contentType: "text/plain" }
    ]) {
      const tokenAuthority = authority();
      await expectCode(
        verifyGmailAddOnCurrentMessageEventV1({
          ...requestInput(tokenAuthority),
          ...override
        }),
        "invalid_authorization"
      );
      expect(tokenAuthority.verifyIdToken).not.toHaveBeenCalled();
    }
  });

  it("rejects malformed bearer credentials, host context, and untrusted card parameters", async () => {
    const badHost = event() as Record<string, unknown>;
    badHost.commonEventObject = { hostApp: "CALENDAR", platform: "WEB" };
    const extraParameter = { ...(event() as Record<string, unknown>), ownerId: "owner-b" };

    await expectCode(
      verifyGmailAddOnCurrentMessageEventV1({
        ...requestInput(authority()),
        authorizationHeader: "bearer request-system-token"
      }),
      "invalid_authorization"
    );
    await expectCode(
      verifyGmailAddOnCurrentMessageEventV1(requestInput(authority(), badHost)),
      "invalid_event"
    );
    await expectCode(
      verifyGmailAddOnCurrentMessageEventV1(requestInput(authority(), extraParameter)),
      "invalid_event"
    );
  });

  it("requires all three operation scopes and rejects authority widening", async () => {
    await expectCode(
      verifyGmailAddOnCurrentMessageEventV1(
        requestInput(authority(), event(gmailAddOnCaptureScopesV1.slice(1)))
      ),
      "missing_scope"
    );
    await expectCode(
      verifyGmailAddOnCurrentMessageEventV1(
        requestInput(
          authority(),
          event([...gmailAddOnCaptureScopesV1, "https://www.googleapis.com/auth/gmail.readonly"])
        )
      ),
      "unexpected_scope"
    );
    await expectCode(
      verifyGmailAddOnCurrentMessageEventV1(
        requestInput(
          authority(),
          event([...gmailAddOnCaptureScopesV1, gmailAddOnCaptureScopesV1[0]])
        )
      ),
      "invalid_event"
    );
  });

  it("enforces exact system audiences, service identity, equality, and lifetime", async () => {
    const invalidSystemFixtures = [
      { request: { ...systemClaims, aud: `${endpoint}/other` } },
      { event: { ...systemClaims, email: "other@example.iam.gserviceaccount.com" } },
      { event: { ...systemClaims, sub: "different-service-subject" } },
      { request: { ...systemClaims, iat: nowSeconds - 4_000, exp: nowSeconds + 1 } },
      { request: { ...systemClaims, exp: nowSeconds - 120 } },
      { request: { ...systemClaims, email_verified: false } }
    ];
    for (const fixture of invalidSystemFixtures) {
      await expectCode(
        verifyGmailAddOnCurrentMessageEventV1(requestInput(authority(fixture))),
        "invalid_system_identity"
      );
    }
  });

  it("distinguishes invalid user claims from a valid but wrong connected account", async () => {
    for (const user of [
      { ...userClaims, aud: "wrong-client.apps.googleusercontent.com" },
      { ...userClaims, iss: "https://issuer.example.test" },
      { ...userClaims, exp: nowSeconds - 120 },
      { ...userClaims, email_verified: false }
    ]) {
      await expectCode(
        verifyGmailAddOnCurrentMessageEventV1(requestInput(authority({ user }))),
        "invalid_user_identity"
      );
    }
    await expectCode(
      verifyGmailAddOnCurrentMessageEventV1(
        requestInput(authority({ user: { ...userClaims, sub: "another-google-subject" } }))
      ),
      "identity_mismatch"
    );
  });

  it("turns crypto authority rejection into a content-free contract error", async () => {
    const tokenAuthority: GmailAddOnTokenCryptoAuthorityV1 = {
      verifyIdToken: vi.fn(async ({ purpose }) => {
        if (purpose === "system_request") throw new Error("secret provider token detail");
        return purpose === "system_event" ? systemClaims : userClaims;
      })
    };
    try {
      await verifyGmailAddOnCurrentMessageEventV1(requestInput(tokenAuthority));
    } catch (error) {
      expect(error).toBeInstanceOf(GmailProviderContractErrorV1);
      expect(error).toMatchObject({ code: "invalid_system_identity" });
      expect(String(error)).not.toContain("secret provider token detail");
      return;
    }
    throw new Error("Expected verification to fail.");
  });
});
