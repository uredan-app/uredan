import { describe, expect, it, vi } from "vitest";

import {
  createGmailCaptureService,
  type GmailCaptureApplicationPort,
  type GmailCaptureConnectionResolver
} from "./gmail-capture-service";
import type { GmailIntegrationEnvironment } from "./gmail-integration-config";
import { gmailKeyVersion } from "./gmail-secret-envelope";

const ownerId = "11111111-1111-4111-8111-111111111111";
const connectionId = "22222222-2222-4222-8222-222222222222";
const taskId = "33333333-3333-4333-8333-333333333333";
const linkId = "44444444-4444-4444-8444-444444444444";
const threadId = "1abc2345def67890";
const audience = "gmail-addon.apps.googleusercontent.com";
const now = new Date("2026-09-02T10:00:00.000Z");
const nowSeconds = Math.floor(now.getTime() / 1_000);
const credential = Buffer.alloc(32, 31);
const identity = Buffer.alloc(32, 37);
const credentialVersion = gmailKeyVersion(credential);
const identityVersion = gmailKeyVersion(identity);

const baseScopes = [
  "openid",
  "https://www.googleapis.com/auth/gmail.addons.execute",
  "https://www.googleapis.com/auth/gmail.addons.current.message.metadata",
  "https://www.googleapis.com/auth/userinfo.email"
] as const;

function environment(
  changes: Partial<GmailIntegrationEnvironment> = {}
): GmailIntegrationEnvironment {
  return {
    NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
    UREDAN_GMAIL_PLATFORM_ENABLED: "true",
    UREDAN_GMAIL_ENABLED: "true",
    UREDAN_GMAIL_CAPTURE_ENABLED: "true",
    UREDAN_GMAIL_MODE: "live",
    GOOGLE_GMAIL_OAUTH_CLIENT_ID: "gmail-client.apps.googleusercontent.com",
    GOOGLE_GMAIL_OAUTH_CLIENT_SECRET: "gmail-client-secret-value",
    GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID: audience,
    UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY: credentialVersion,
    UREDAN_GMAIL_CREDENTIAL_KEYS: JSON.stringify({
      [credentialVersion]: credential.toString("base64url")
    }),
    UREDAN_GMAIL_IDENTITY_ACTIVE_KEY: identityVersion,
    UREDAN_GMAIL_IDENTITY_KEYS: JSON.stringify({
      [identityVersion]: identity.toString("base64url")
    }),
    ...changes
  };
}

function body(changes: Record<string, unknown> = {}) {
  return {
    version: 1,
    interactionId: "55555555-5555-4555-8555-555555555555",
    platform: "WEB",
    message: {
      messageId: "1abc2345def67891",
      threadId,
      subject: "Launch proposal",
      title: "Follow up",
      replyTo: "owner@example.test",
      rfcMessageId: "<launch@example.test>",
      references: ["<earlier@example.test>"],
      externalUrl: `https://mail.google.com/mail/u/0/?view=pt&th=${threadId}`
    },
    destination: { kind: "braindump" },
    ...changes
  };
}

function dependencies(
  changes: {
    application?: GmailCaptureApplicationPort;
    connections?: GmailCaptureConnectionResolver;
    environment?: GmailIntegrationEnvironment;
  } = {}
) {
  return {
    environment: changes.environment ?? environment(),
    now: () => now,
    tokenAuthority: {
      verifyIdentityToken: vi.fn(async () => ({
        aud: audience,
        email: "owner@example.test",
        email_verified: true,
        exp: nowSeconds + 1_800,
        iat: nowSeconds - 30,
        iss: "https://accounts.google.com",
        sub: "google-subject-42"
      }))
    },
    connections:
      changes.connections ??
      ({
        resolveConnectedSubject: vi.fn(async () => ({
          ownerId,
          connectionId,
          providerSubjectId: "77777777-7777-4777-8777-777777777777",
          health: "healthy",
          state: null,
          grantedScopes: baseScopes
        }))
      } satisfies GmailCaptureConnectionResolver),
    application:
      changes.application ??
      ({
        captureCurrentMessage: vi.fn(async (input) => ({
          taskId,
          linkId,
          result: "created" as const,
          destination: input.destination
        }))
      } satisfies GmailCaptureApplicationPort),
    enforceOwnerRateLimit: vi.fn(async () => undefined)
  };
}

describe("Gmail capture provider service", () => {
  it("derives owner and connection from the verified subject and commits one bounded command", async () => {
    const deps = dependencies();
    const result = await createGmailCaptureService(deps).capture({
      authorizationHeader: "Bearer signed-identity-token",
      body: body()
    });

    expect(result).toEqual({
      taskId,
      linkId,
      result: "created",
      destination: { kind: "braindump" }
    });
    expect(result).not.toHaveProperty("messageId");
    expect(result).not.toHaveProperty("threadId");
    expect(deps.connections.resolveConnectedSubject).toHaveBeenCalledWith({
      provider: "gmail",
      providerInstance: "gmail.google.com",
      providerSubjectCandidates: [
        {
          hash: expect.stringMatching(/^[0-9a-f]{64}$/u),
          keyVersion: identityVersion
        }
      ]
    });
    expect(deps.enforceOwnerRateLimit).toHaveBeenCalledWith(ownerId);
    expect(deps.application.captureCurrentMessage).toHaveBeenCalledWith({
      ownerId,
      connectionId,
      providerSubjectId: "77777777-7777-4777-8777-777777777777",
      interactionId: "55555555-5555-4555-8555-555555555555",
      platform: "WEB",
      messageId: "1abc2345def67891",
      threadId,
      subject: "Launch proposal",
      title: "Follow up",
      replyTo: "owner@example.test",
      rfcMessageId: "<launch@example.test>",
      references: ["<earlier@example.test>"],
      externalUrl: `https://mail.google.com/mail/u/0/?view=pt&th=${threadId}`,
      capturedAt: now.toISOString(),
      providerVersion: "gmail-apps-script-v1",
      destination: { kind: "braindump" }
    });
  });

  it("fails before identity work for an unsafe backlink or extra owner field", async () => {
    const deps = dependencies();
    await expect(
      createGmailCaptureService(deps).capture({
        authorizationHeader: "Bearer signed-identity-token",
        body: body({ ownerId })
      })
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(deps.tokenAuthority.verifyIdentityToken).not.toHaveBeenCalled();
    expect(deps.connections.resolveConnectedSubject).not.toHaveBeenCalled();
  });

  it("rejects invalid bearer and token claims without attempting subject mapping", async () => {
    const deps = dependencies();
    await expect(
      createGmailCaptureService(deps).capture({ authorizationHeader: "bearer token", body: body() })
    ).rejects.toMatchObject({ code: "unauthorized" });
    expect(deps.connections.resolveConnectedSubject).not.toHaveBeenCalled();

    deps.tokenAuthority.verifyIdentityToken.mockResolvedValueOnce({
      aud: "wrong.apps.googleusercontent.com",
      email: "owner@example.test",
      email_verified: true,
      exp: nowSeconds + 1_800,
      iat: nowSeconds - 30,
      iss: "https://accounts.google.com",
      sub: "google-subject-42"
    });
    await expect(
      createGmailCaptureService(deps).capture({
        authorizationHeader: "Bearer signed-identity-token",
        body: body()
      })
    ).rejects.toMatchObject({ code: "unauthorized" });
    expect(deps.connections.resolveConnectedSubject).not.toHaveBeenCalled();
  });

  it("distinguishes an unmapped account from a reconnect-required connection", async () => {
    const missing = dependencies({
      connections: { resolveConnectedSubject: vi.fn(async () => null) }
    });
    await expect(
      createGmailCaptureService(missing).capture({
        authorizationHeader: "Bearer signed-identity-token",
        body: body()
      })
    ).rejects.toMatchObject({ code: "account_not_connected" });

    const reconnect = dependencies({
      connections: {
        resolveConnectedSubject: vi.fn(async () => ({
          ownerId,
          connectionId,
          providerSubjectId: "77777777-7777-4777-8777-777777777777",
          health: "reauthorization_required",
          state: "permission_required",
          grantedScopes: baseScopes
        }))
      }
    });
    await expect(
      createGmailCaptureService(reconnect).capture({
        authorizationHeader: "Bearer signed-identity-token",
        body: body()
      })
    ).rejects.toMatchObject({ code: "permission_required" });

    const widened = dependencies({
      connections: {
        resolveConnectedSubject: vi.fn(async () => ({
          ownerId,
          connectionId,
          providerSubjectId: "77777777-7777-4777-8777-777777777777",
          health: "healthy",
          state: null,
          grantedScopes: [...baseScopes, "https://www.googleapis.com/auth/gmail.modify"]
        }))
      }
    });
    await expect(
      createGmailCaptureService(widened).capture({
        authorizationHeader: "Bearer signed-identity-token",
        body: body()
      })
    ).rejects.toMatchObject({ code: "permission_required" });
  });

  it("enforces capability and owner cohort gates after subject mapping", async () => {
    const disabled = dependencies({
      environment: environment({ UREDAN_GMAIL_CAPTURE_ENABLED: "false" })
    });
    await expect(
      createGmailCaptureService(disabled).capture({
        authorizationHeader: "Bearer signed-identity-token",
        body: body()
      })
    ).rejects.toMatchObject({ code: "unavailable" });

    const denied = dependencies({
      environment: environment({
        UREDAN_GMAIL_ROLLOUT_OWNER_IDS: "99999999-9999-4999-8999-999999999999"
      })
    });
    await expect(
      createGmailCaptureService(denied).capture({
        authorizationHeader: "Bearer signed-identity-token",
        body: body()
      })
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(denied.application.captureCurrentMessage).not.toHaveBeenCalled();
  });

  it("fails closed before identity work for an unverified mobile host", async () => {
    const deps = dependencies();
    await expect(
      createGmailCaptureService(deps).capture({
        authorizationHeader: "Bearer signed-identity-token",
        body: body({ platform: "IOS" })
      })
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(deps.tokenAuthority.verifyIdentityToken).not.toHaveBeenCalled();
    expect(deps.application.captureCurrentMessage).not.toHaveBeenCalled();
  });
});
