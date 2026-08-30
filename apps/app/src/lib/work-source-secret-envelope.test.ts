import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  decryptWorkSourceSecret,
  encryptWorkSourceSecret,
  parseWorkSourceKeyring,
  workSourceIdentityHash,
  workSourceIdentityHashes,
  workSourceScopedIdentityHash,
  workSourceScopedIdentityHashes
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

function rotatingKeyring(activeByte: number, retainedBytes: number[]) {
  const entries = retainedBytes.map((byte) => {
    const key = Buffer.alloc(32, byte);
    const version = `sha256-${createHash("sha256").update(key).digest("base64url").slice(0, 16)}`;
    return [version, key] as const;
  });
  const active = entries.find(([, key]) => key.equals(Buffer.alloc(32, activeByte)));
  if (!active) throw new Error("The active test key must be retained.");
  return parseWorkSourceKeyring({
    activeKeyVersion: active[0],
    encodedKeys: JSON.stringify(
      Object.fromEntries(entries.map(([version, key]) => [version, key.toString("base64url")]))
    ),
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

  it("returns the active identity first and every retained-key candidate for rotation", () => {
    const keys = rotatingKeyring(3, [1, 3, 2]);
    const candidates = workSourceIdentityHashes("123456", keys);

    expect(candidates).toHaveLength(3);
    expect(candidates[0]).toEqual(workSourceIdentityHash("123456", keys));
    expect(new Set(candidates.map(({ keyVersion }) => keyVersion))).toEqual(
      new Set(keys.keys.keys())
    );
    expect(new Set(candidates.map(({ hash }) => hash)).size).toBe(3);
  });

  it("isolates Azure subject, account, and session hashes without changing GitHub hashes", () => {
    const keys = rotatingKeyring(3, [1, 3, 2]);
    const githubBefore = workSourceIdentityHash("123456", keys);
    const subject = workSourceScopedIdentityHash(
      { provider: "azure_devops", kind: "provider_subject", value: "123456" },
      keys
    );
    const account = workSourceScopedIdentityHash(
      { provider: "azure_devops", kind: "provider_account", value: "123456" },
      keys
    );
    const sessions = workSourceScopedIdentityHashes(
      { provider: "azure_devops", kind: "oauth_session", value: "123456" },
      keys
    );

    expect(subject.hash).not.toBe(account.hash);
    expect(subject.hash).not.toBe(githubBefore.hash);
    expect(sessions).toHaveLength(3);
    expect(sessions[0]?.keyVersion).toBe(keys.activeKeyVersion);
    expect(workSourceIdentityHash("123456", keys)).toEqual(githubBefore);
  });
});
