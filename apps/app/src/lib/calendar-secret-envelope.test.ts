import { describe, expect, it } from "vitest";

import {
  calendarProviderSubjectHash,
  calendarProviderSubjectHashCandidates,
  calendarKeyVersion,
  decryptCalendarSecret,
  encryptCalendarSecret,
  equalCalendarSubjectHash,
  parseCalendarIdentityKeyring,
  parseCalendarSecretKeyring,
  type CalendarSecretContext
} from "./calendar-secret-envelope";

const v1 = "sha256-cs1uhCLEB_ttCYaQ";
const v2 = "sha256-dYd7tB05O1-4RVzm";

const context: CalendarSecretContext = {
  purpose: "provider-refresh-token",
  ownerId: "00000000-0000-4000-8000-000000000000",
  connectionId: "11111111-1111-4111-8111-111111111111"
};

function keyring(activeKeyVersion = v1) {
  return parseCalendarSecretKeyring({
    activeKeyVersion,
    encodedKeys: JSON.stringify({
      [v1]: Buffer.alloc(32, 1).toString("base64url"),
      [v2]: Buffer.alloc(32, 2).toString("base64url")
    })
  });
}

describe("calendar secret envelope", () => {
  it("derives immutable content-addressed key versions", () => {
    expect(calendarKeyVersion(Buffer.alloc(32, 1))).toBe(v1);
    expect(calendarKeyVersion(Buffer.alloc(32, 2))).toBe(v2);
    expect(() => calendarKeyVersion(Buffer.alloc(31, 1))).toThrow("exactly 32 bytes");
  });

  it("encrypts with AES-256-GCM and decrypts only in the bound context", () => {
    const envelope = encryptCalendarSecret(
      "refresh-token-secret",
      context,
      keyring(),
      Buffer.alloc(12, 3)
    );

    expect(envelope).toEqual({
      authTag: expect.stringMatching(/^[A-Za-z0-9_-]+$/),
      ciphertext: expect.stringMatching(/^[A-Za-z0-9_-]+$/),
      keyVersion: v1,
      nonce: Buffer.alloc(12, 3).toString("base64url")
    });
    expect(decryptCalendarSecret(envelope, context, keyring())).toBe("refresh-token-secret");
    expect(() =>
      decryptCalendarSecret(envelope, { ...context, ownerId: "another-owner" }, keyring())
    ).toThrow("authentication failed");
    expect(() =>
      decryptCalendarSecret(envelope, { ...context, purpose: "provider-subject" }, keyring())
    ).toThrow("authentication failed");
  });

  it("decrypts an old envelope after rotating the active key", () => {
    const beforeRotation = encryptCalendarSecret(
      "old-refresh-token",
      context,
      keyring(v1),
      Buffer.alloc(12, 4)
    );
    const afterRotation = keyring(v2);

    expect(decryptCalendarSecret(beforeRotation, context, afterRotation)).toBe("old-refresh-token");
    expect(
      encryptCalendarSecret("new-refresh-token", context, afterRotation, Buffer.alloc(12, 5))
        .keyVersion
    ).toBe(v2);
  });

  it("rejects tampering, missing historical keys, and malformed keyrings", () => {
    const envelope = encryptCalendarSecret(
      "refresh-token-secret",
      context,
      keyring(),
      Buffer.alloc(12, 6)
    );
    expect(() =>
      decryptCalendarSecret(
        { ...envelope, ciphertext: `${envelope.ciphertext.slice(0, -1)}A` },
        context,
        keyring()
      )
    ).toThrow();
    expect(() =>
      decryptCalendarSecret(
        envelope,
        context,
        parseCalendarSecretKeyring({
          activeKeyVersion: v2,
          encodedKeys: JSON.stringify({ [v2]: Buffer.alloc(32, 2).toString("base64url") })
        })
      )
    ).toThrow("key version is unavailable");
    expect(() => parseCalendarSecretKeyring({ activeKeyVersion: v1, encodedKeys: "{}" })).toThrow(
      "between one and eight keys"
    );
    expect(() =>
      parseCalendarSecretKeyring({
        activeKeyVersion: v1,
        encodedKeys: JSON.stringify({ [v1]: Buffer.alloc(32, 2).toString("base64url") })
      })
    ).toThrow("deterministic SHA-256 key IDs");
  });

  it("creates stable domain-separated subject hashes without exposing provider identity", () => {
    const secret = Buffer.alloc(32, 8);
    const first = calendarProviderSubjectHash(
      "https://accounts.google.com",
      "google-subject-123",
      secret
    );
    const same = calendarProviderSubjectHash("accounts.google.com", "google-subject-123", secret);
    const other = calendarProviderSubjectHash(
      "https://accounts.google.com",
      "google-subject-456",
      secret
    );

    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(first).not.toContain("google-subject");
    expect(equalCalendarSubjectHash(first, same)).toBe(true);
    expect(equalCalendarSubjectHash(first, other)).toBe(false);
    expect(equalCalendarSubjectHash(first, "invalid")).toBe(false);
  });

  it("orders active and historical provider identity candidates by immutable key ID", () => {
    const identityKeys = parseCalendarIdentityKeyring({
      activeKeyVersion: v2,
      encodedKeys: JSON.stringify({
        [v2]: Buffer.alloc(32, 2).toString("base64url"),
        [v1]: Buffer.alloc(32, 1).toString("base64url")
      })
    });

    expect(
      calendarProviderSubjectHashCandidates(
        "https://accounts.google.com",
        "google-subject-123",
        identityKeys
      ).map(({ keyVersion }) => keyVersion)
    ).toEqual([v2, v1]);
  });
});
