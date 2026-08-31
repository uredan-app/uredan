import { describe, expect, it } from "vitest";

import {
  GMAIL_CONNECTION_BASE_SCOPES,
  GMAIL_DRAFT_SCOPE,
  GMAIL_PROVIDER,
  GMAIL_PROVIDER_INSTANCE,
  gmailIntegrationConnectionProviderConfig,
  normalizeGmailConnectionScopes
} from "../src";

describe("Gmail integration connection contract", () => {
  it("keeps capture and identity scopes as the exact base bundle", () => {
    expect(GMAIL_CONNECTION_BASE_SCOPES).toEqual([
      "openid",
      "https://www.googleapis.com/auth/userinfo.email",
      "https://www.googleapis.com/auth/gmail.addons.execute",
      "https://www.googleapis.com/auth/gmail.addons.current.message.metadata"
    ]);
    expect(normalizeGmailConnectionScopes([...GMAIL_CONNECTION_BASE_SCOPES].reverse())).toEqual(
      GMAIL_CONNECTION_BASE_SCOPES
    );
  });

  it("adds restricted compose authority only when it was explicitly granted", () => {
    expect(
      normalizeGmailConnectionScopes([GMAIL_DRAFT_SCOPE, ...GMAIL_CONNECTION_BASE_SCOPES])
    ).toEqual([...GMAIL_CONNECTION_BASE_SCOPES, GMAIL_DRAFT_SCOPE]);
    expect(normalizeGmailConnectionScopes(GMAIL_CONNECTION_BASE_SCOPES)).not.toContain(
      GMAIL_DRAFT_SCOPE
    );
  });

  it.each([
    [
      "mailbox read",
      [...GMAIL_CONNECTION_BASE_SCOPES, "https://www.googleapis.com/auth/gmail.readonly"]
    ],
    ["message body", GMAIL_CONNECTION_BASE_SCOPES.slice(0, -1)],
    ["duplicate", [...GMAIL_CONNECTION_BASE_SCOPES, GMAIL_CONNECTION_BASE_SCOPES[0]]]
  ])("rejects a widened or malformed %s permission bundle", (_label, scopes) => {
    expect(() => normalizeGmailConnectionScopes(scopes)).toThrow();
  });

  it("binds the generic connection repository to the canonical Gmail provider instance", () => {
    expect(gmailIntegrationConnectionProviderConfig.provider).toBe(GMAIL_PROVIDER);
    expect(
      gmailIntegrationConnectionProviderConfig.providerInstanceSchema.parse(GMAIL_PROVIDER_INSTANCE)
    ).toBe(GMAIL_PROVIDER_INSTANCE);
    expect(() =>
      gmailIntegrationConnectionProviderConfig.providerInstanceSchema.parse(
        "https://accounts.google.com"
      )
    ).toThrow();
  });
});
