import { describe, expect, it, vi } from "vitest";

import {
  createGmailAppsScriptCaptureRequestDigestV1,
  gmailAppsScriptCaptureScopesV1,
  type GmailProviderContractErrorV1,
  parseGmailAppsScriptCaptureRequestV1,
  parseGmailStagedWebPermalinkV1,
  type GmailAppsScriptIdentityTokenCryptoAuthorityV1,
  verifyGmailAppsScriptIdentityTokenV1
} from "../src";

const threadId = "1abc2345def67890";
const sourceUrl = `https://mail.google.com/mail/u/0/?source=sync&tf=1&view=pt&th=${threadId}&search=all`;
const audience = "123456789-addon.apps.googleusercontent.com";
const now = new Date("2026-09-02T10:00:00.000Z");
const nowSeconds = Math.floor(now.getTime() / 1_000);

function expectCode(operation: () => unknown, code: GmailProviderContractErrorV1["code"]) {
  expect(operation).toThrowError(
    expect.objectContaining({
      name: "GmailProviderContractErrorV1",
      message: "Gmail provider contract validation failed.",
      code
    })
  );
}

function request(overrides: Record<string, unknown> = {}): unknown {
  return {
    version: 1,
    interactionId: "9e43d925-d62d-4f39-9eb4-86763b904263",
    platform: "WEB",
    message: {
      messageId: "1abc2345def67891",
      threadId,
      subject: "Launch proposal",
      title: "Follow up on launch",
      replyTo: "owner@example.test",
      rfcMessageId: "<launch@example.test>",
      references: ["<earlier@example.test>"],
      externalUrl: sourceUrl
    },
    destination: { kind: "braindump" },
    ...overrides
  };
}

describe("Gmail Apps Script capture contract v1", () => {
  it("isolates the temporary readonly authority in the Apps Script manifest inventory", () => {
    expect(gmailAppsScriptCaptureScopesV1).toEqual([
      "https://www.googleapis.com/auth/gmail.addons.execute",
      "https://www.googleapis.com/auth/gmail.addons.current.message.readonly",
      "https://www.googleapis.com/auth/script.external_request",
      "openid",
      "https://www.googleapis.com/auth/userinfo.email"
    ]);
  });

  it("normalizes the exact staged-web permalink for the exact thread", () => {
    expect(parseGmailStagedWebPermalinkV1(sourceUrl, threadId)).toBe(sourceUrl);
    expect(parseGmailStagedWebPermalinkV1(sourceUrl.replace("/u/0/", "/u/12/"), threadId)).toBe(
      sourceUrl.replace("/u/0/", "/u/12/")
    );
  });

  it.each([
    `http://mail.google.com/mail/u/0/?view=pt&th=${threadId}`,
    `https://user@mail.google.com/mail/u/0/?view=pt&th=${threadId}`,
    `https://mail.google.com:443/mail/u/0/?view=pt&th=${threadId}`,
    `https://mail.google.com/mail/u/0/?view=pt&th=${threadId}#inbox`,
    `https://mail.google.com.evil.test/mail/u/0/?view=pt&th=${threadId}`,
    `https://mail.google.com/mail/u/-1/?view=pt&th=${threadId}`,
    `https://mail.google.com/mail/u/0/inbox?view=pt&th=${threadId}`,
    `https://mail.google.com/mail/u/0/?view=pt&th=${threadId}&th=${threadId}`,
    `https://mail.google.com/mail/u/0/?view=pt&th=${threadId}&owner=attacker`,
    `https://mail.google.com/mail/u/0/?view=thread&th=${threadId}`,
    `https://mail.google.com/mail/u/0/?view=pt&th=another-thread`,
    `https://mail.google.com/mail/u/0/?view=pt&th=${threadId}&search=https%3A%2F%2Fevil.test`,
    `https://mail.google.com/mail/u/0/?view=pt&th=${threadId}&search=%FF`,
    `https://mail.google.com/mail/u/0/?view=pt&th=${threadId}&search=%zz`
  ])("rejects an unsafe staged-web permalink: %s", (value) => {
    expectCode(() => parseGmailStagedWebPermalinkV1(value, threadId), "invalid_request");
  });

  it("parses a bounded capture without exposing untrusted authority fields", () => {
    const parsed = parseGmailAppsScriptCaptureRequestV1(request());
    expect(parsed).toEqual(request());
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.message)).toBe(true);
    expect(Object.isFrozen(parsed.message.references)).toBe(true);
  });

  it("binds a stable receipt digest to the raw provider command and resolved account", () => {
    const parsed = parseGmailAppsScriptCaptureRequestV1(request());
    const input = {
      connectionId: "11111111-1111-4111-8111-111111111111",
      providerSubjectId: "22222222-2222-4222-8222-222222222222",
      request: parsed
    };
    const digest = createGmailAppsScriptCaptureRequestDigestV1(input);

    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(createGmailAppsScriptCaptureRequestDigestV1(input)).toBe(digest);
    expect(
      createGmailAppsScriptCaptureRequestDigestV1({
        ...input,
        request: parseGmailAppsScriptCaptureRequestV1(request({ destination: { kind: "today" } }))
      })
    ).not.toBe(digest);
  });

  it("rejects extra authority, duplicated references, bodies, and a mismatched backlink", () => {
    expectCode(
      () => parseGmailAppsScriptCaptureRequestV1(request({ ownerId: "attacker" })),
      "invalid_request"
    );
    expectCode(
      () =>
        parseGmailAppsScriptCaptureRequestV1({
          ...(request() as Record<string, unknown>),
          message: {
            ...(request() as { message: Record<string, unknown> }).message,
            body: "forbidden"
          }
        }),
      "invalid_request"
    );
    expectCode(
      () =>
        parseGmailAppsScriptCaptureRequestV1({
          ...(request() as Record<string, unknown>),
          message: {
            ...(request() as { message: Record<string, unknown> }).message,
            references: ["<same@example.test>", "<same@example.test>"]
          }
        }),
      "invalid_request"
    );
    expectCode(
      () =>
        parseGmailAppsScriptCaptureRequestV1({
          ...(request() as Record<string, unknown>),
          message: {
            ...(request() as { message: Record<string, unknown> }).message,
            externalUrl: sourceUrl.replace(threadId, "otherThread")
          }
        }),
      "invalid_request"
    );
  });

  it("verifies exact Google identity audience, issuer, lifetime, and subject", async () => {
    const authority: GmailAppsScriptIdentityTokenCryptoAuthorityV1 = {
      verifyIdentityToken: vi.fn(async () => ({
        aud: audience,
        azp: audience,
        email: "owner@example.test",
        email_verified: true,
        exp: nowSeconds + 1_800,
        iat: nowSeconds - 30,
        iss: "accounts.google.com",
        sub: "google-subject-42"
      }))
    };
    await expect(
      verifyGmailAppsScriptIdentityTokenV1({
        token: "signed-google-identity-token",
        expectedAudience: audience,
        now,
        tokenAuthority: authority
      })
    ).resolves.toEqual({
      issuer: "https://accounts.google.com",
      subject: "google-subject-42",
      email: "owner@example.test"
    });
    expect(authority.verifyIdentityToken).toHaveBeenCalledWith("signed-google-identity-token");
  });

  it.each([
    { aud: "other.apps.googleusercontent.com" },
    { azp: "other.apps.googleusercontent.com" },
    { iss: "https://issuer.example.test" },
    { exp: nowSeconds - 120 },
    { iat: nowSeconds - 4_000, exp: nowSeconds + 1 },
    { sub: "" },
    { email_verified: false }
  ])("rejects invalid identity claims without returning provider detail: %o", async (change) => {
    const authority: GmailAppsScriptIdentityTokenCryptoAuthorityV1 = {
      verifyIdentityToken: vi.fn(async () => ({
        aud: audience,
        email: "owner@example.test",
        email_verified: true,
        exp: nowSeconds + 1_800,
        iat: nowSeconds - 30,
        iss: "https://accounts.google.com",
        sub: "google-subject-42",
        ...change
      }))
    };
    await expect(
      verifyGmailAppsScriptIdentityTokenV1({
        token: "signed-google-identity-token",
        expectedAudience: audience,
        now,
        tokenAuthority: authority
      })
    ).rejects.toMatchObject({ code: "invalid_user_identity" });
  });
});
