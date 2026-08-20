import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  decryptWorkSourceSecret,
  encryptWorkSourceSecret,
  parseWorkSourceKeyring,
  workSourceIdentityHash
} from "./work-source-secret-envelope";

const ownerId = "11111111-1111-4111-8111-111111111111";
const connectionId = "22222222-2222-4222-8222-222222222222";

function keyring(byte: number) {
  const key = Buffer.alloc(32, byte);
  const version = `sha256-${createHash("sha256").update(key).digest("base64url").slice(0, 16)}`;
  return parseWorkSourceKeyring({
    activeKeyVersion: version,
    encodedKeys: JSON.stringify({ [version]: key.toString("base64url") }),
    activeName: "ACTIVE",
    keysName: "KEYS"
  });
}

describe("work-source secret envelopes", () => {
  it("encrypts credentials with owner, connection, purpose, and key-version binding", () => {
    const keys = keyring(7);
    const context = { ownerId, connectionId, purpose: "provider-token" as const };
    const envelope = encryptWorkSourceSecret(
      "access-and-refresh-token",
      context,
      keys,
      Buffer.alloc(12, 3)
    );
    expect(envelope.ciphertext).not.toContain("access");
    expect(decryptWorkSourceSecret(envelope, context, keys)).toBe("access-and-refresh-token");
    expect(() =>
      decryptWorkSourceSecret(envelope, { ...context, ownerId: connectionId }, keys)
    ).toThrow("authentication failed");
    expect(() =>
      decryptWorkSourceSecret(envelope, { ...context, purpose: "oauth-transaction" }, keys)
    ).toThrow("authentication failed");
  });

  it("rejects key aliases that do not match deterministic key IDs", () => {
    expect(() =>
      parseWorkSourceKeyring({
        activeKeyVersion: "wrong",
        encodedKeys: JSON.stringify({ wrong: Buffer.alloc(32, 9).toString("base64url") }),
        activeName: "ACTIVE",
        keysName: "KEYS"
      })
    ).toThrow("deterministic SHA-256 IDs");
  });

  it("creates stable environment-keyed provider identity hashes without exposing the ID", () => {
    const first = workSourceIdentityHash("123456", keyring(1));
    const repeated = workSourceIdentityHash("123456", keyring(1));
    const isolated = workSourceIdentityHash("123456", keyring(2));
    expect(first.hash).toBe(repeated.hash);
    expect(first.hash).not.toBe(isolated.hash);
    expect(first.hash).not.toContain("123456");
  });
});
