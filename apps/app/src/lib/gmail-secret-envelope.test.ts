import { describe, expect, it } from "vitest";

import {
  decryptGmailSecret,
  encryptGmailSecret,
  gmailIdentityHashCandidates,
  gmailKeyVersion,
  parseGmailKeyring
} from "./gmail-secret-envelope";

function keyring(seed: number) {
  const key = Buffer.alloc(32, seed);
  const version = gmailKeyVersion(key);
  return parseGmailKeyring({
    activeKeyVersion: version,
    encodedKeys: JSON.stringify({ [version]: key.toString("base64url") }),
    activeName: "ACTIVE",
    keysName: "KEYS"
  });
}

describe("Gmail secret envelopes", () => {
  it("authenticates owner, connection, purpose, and key version", () => {
    const keys = keyring(17);
    const context = {
      ownerId: "owner-one",
      connectionId: "connection-one",
      purpose: "provider-token" as const
    };
    const envelope = encryptGmailSecret("refresh-token", context, keys, Buffer.alloc(12, 3));

    expect(decryptGmailSecret(envelope, context, keys)).toBe("refresh-token");
    expect(() => decryptGmailSecret(envelope, { ...context, ownerId: "owner-two" }, keys)).toThrow(
      "authentication failed"
    );
    expect(() =>
      decryptGmailSecret(envelope, { ...context, purpose: "oauth-transaction" }, keys)
    ).toThrow("authentication failed");
  });

  it("uses separate deterministic domains for session, subject, and account identity", () => {
    const keys = keyring(19);
    const session = gmailIdentityHashCandidates("oauth_session", "same-value", keys)[0];
    const subject = gmailIdentityHashCandidates("provider_subject", "same-value", keys)[0];
    const account = gmailIdentityHashCandidates("provider_account", "same-value", keys)[0];

    expect(new Set([session?.hash, subject?.hash, account?.hash]).size).toBe(3);
  });
});
