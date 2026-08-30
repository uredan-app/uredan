import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";

const KEY_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const MAX_SECRET_BYTES = 16 * 1024;

export type WorkSourceSecretEnvelope = Readonly<{
  authTag: string;
  ciphertext: string;
  keyVersion: string;
  nonce: string;
}>;

export type WorkSourceSecretKeyring = Readonly<{
  activeKeyVersion: string;
  keys: ReadonlyMap<string, Buffer>;
}>;

export type WorkSourceSecretContext = Readonly<{
  connectionId: string;
  ownerId: string;
  purpose: "oauth-transaction" | "provider-token";
}>;

function canonicalBytes(value: string, expectedLength: number, label: string): Buffer {
  if (!BASE64URL_PATTERN.test(value)) throw new Error(`${label} must be canonical base64url.`);
  const bytes = Buffer.from(value, "base64url");
  if (bytes.length !== expectedLength || bytes.toString("base64url") !== value) {
    throw new Error(`${label} has an invalid length or encoding.`);
  }
  return bytes;
}

function keyVersion(key: Buffer): string {
  if (key.length !== 32) throw new Error("Work-source key material must contain 32 bytes.");
  return `sha256-${createHash("sha256").update(key).digest("base64url").slice(0, 16)}`;
}

export function parseWorkSourceKeyring(input: {
  activeKeyVersion: string | undefined;
  encodedKeys: string | undefined;
  activeName: string;
  keysName: string;
}): WorkSourceSecretKeyring {
  const activeKeyVersion = input.activeKeyVersion?.trim();
  if (!activeKeyVersion || !KEY_VERSION_PATTERN.test(activeKeyVersion)) {
    throw new Error(`${input.activeName} is not valid.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.encodedKeys ?? "");
  } catch {
    throw new Error(`${input.keysName} must be a JSON object.`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${input.keysName} must be a JSON object.`);
  }
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length < 1 || entries.length > 8) {
    throw new Error(`${input.keysName} must contain between one and eight keys.`);
  }
  const keys = new Map<string, Buffer>();
  for (const [version, encoded] of entries) {
    if (!KEY_VERSION_PATTERN.test(version) || typeof encoded !== "string") {
      throw new Error(`${input.keysName} contains an invalid key entry.`);
    }
    const key = canonicalBytes(encoded, 32, `${input.keysName} ${version}`);
    if (version !== keyVersion(key)) {
      throw new Error(`${input.keysName} key names must match their deterministic SHA-256 IDs.`);
    }
    keys.set(version, key);
  }
  if (!keys.has(activeKeyVersion)) {
    throw new Error(`${input.activeName} is not present in ${input.keysName}.`);
  }
  return { activeKeyVersion, keys };
}

function contextBytes(context: WorkSourceSecretContext): Buffer {
  if (!context.ownerId || !context.connectionId) {
    throw new Error("Work-source secret context is invalid.");
  }
  return Buffer.from(
    `uredan-work-source-secret-v1\0${context.purpose}\0${context.ownerId}\0${context.connectionId}`,
    "utf8"
  );
}

export function encryptWorkSourceSecret(
  plaintext: string,
  context: WorkSourceSecretContext,
  keyring: WorkSourceSecretKeyring,
  nonce = randomBytes(12)
): WorkSourceSecretEnvelope {
  const value = Buffer.from(plaintext, "utf8");
  if (value.length < 1 || value.length > MAX_SECRET_BYTES || nonce.length !== 12) {
    throw new Error("Work-source secret plaintext or nonce is invalid.");
  }
  const key = keyring.keys.get(keyring.activeKeyVersion);
  if (!key) throw new Error("The active work-source key is unavailable.");
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(contextBytes(context));
  const ciphertext = Buffer.concat([cipher.update(value), cipher.final()]);
  return {
    authTag: cipher.getAuthTag().toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
    keyVersion: keyring.activeKeyVersion,
    nonce: nonce.toString("base64url")
  };
}

export function decryptWorkSourceSecret(
  envelope: WorkSourceSecretEnvelope,
  context: WorkSourceSecretContext,
  keyring: WorkSourceSecretKeyring
): string {
  if (!KEY_VERSION_PATTERN.test(envelope.keyVersion)) {
    throw new Error("Work-source secret key version is invalid.");
  }
  const key = keyring.keys.get(envelope.keyVersion);
  if (!key) throw new Error("The work-source key version is unavailable.");
  const nonce = canonicalBytes(envelope.nonce, 12, "Work-source nonce");
  const authTag = canonicalBytes(envelope.authTag, 16, "Work-source authentication tag");
  if (!BASE64URL_PATTERN.test(envelope.ciphertext)) {
    throw new Error("Work-source ciphertext is invalid.");
  }
  const ciphertext = Buffer.from(envelope.ciphertext, "base64url");
  if (ciphertext.length < 1 || ciphertext.length > MAX_SECRET_BYTES + 16) {
    throw new Error("Work-source ciphertext is invalid.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAAD(contextBytes(context));
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Work-source secret authentication failed.");
  }
}

export type WorkSourceProviderIdentityHash = Readonly<{
  hash: string;
  keyVersion: string;
}>;

export type WorkSourceScopedIdentity = Readonly<{
  provider: "azure_devops";
  kind: "oauth_session" | "provider_account" | "provider_subject";
  value: string;
}>;

function providerIdentityHash(
  providerUserId: string,
  keyVersion: string,
  key: Buffer
): WorkSourceProviderIdentityHash {
  return {
    hash: createHmac("sha256", key)
      .update("uredan-work-source-provider-subject-v1")
      .update("\0github\0")
      .update(providerUserId)
      .digest("hex"),
    keyVersion
  };
}

export function workSourceIdentityHashes(
  providerUserId: string,
  keyring: WorkSourceSecretKeyring
): readonly WorkSourceProviderIdentityHash[] {
  if (!providerUserId || providerUserId.length > 128) {
    throw new Error("Work-source provider identity is invalid.");
  }
  const versions = [
    keyring.activeKeyVersion,
    ...[...keyring.keys.keys()]
      .filter((version) => version !== keyring.activeKeyVersion)
      .sort((left, right) => left.localeCompare(right))
  ];
  return versions.map((version) => {
    const key = keyring.keys.get(version);
    if (!key) throw new Error("The work-source identity key is unavailable.");
    return providerIdentityHash(providerUserId, version, key);
  });
}

export function workSourceIdentityHash(
  providerUserId: string,
  keyring: WorkSourceSecretKeyring
): WorkSourceProviderIdentityHash {
  const identity = workSourceIdentityHashes(providerUserId, keyring)[0];
  if (!identity) throw new Error("The work-source identity key is unavailable.");
  return identity;
}

function scopedIdentityHash(
  identity: WorkSourceScopedIdentity,
  keyVersion: string,
  key: Buffer
): WorkSourceProviderIdentityHash {
  return {
    hash: createHmac("sha256", key)
      .update("uredan-work-source-scoped-identity-v1")
      .update(`\0${identity.provider}\0${identity.kind}\0`)
      .update(identity.value)
      .digest("hex"),
    keyVersion
  };
}

export function workSourceScopedIdentityHashes(
  identity: WorkSourceScopedIdentity,
  keyring: WorkSourceSecretKeyring
): readonly WorkSourceProviderIdentityHash[] {
  if (!identity.value || identity.value.length > 512) {
    throw new Error("Work-source scoped identity is invalid.");
  }
  const versions = [
    keyring.activeKeyVersion,
    ...[...keyring.keys.keys()]
      .filter((version) => version !== keyring.activeKeyVersion)
      .sort((left, right) => left.localeCompare(right))
  ];
  return versions.map((version) => {
    const key = keyring.keys.get(version);
    if (!key) throw new Error("The work-source identity key is unavailable.");
    return scopedIdentityHash(identity, version, key);
  });
}

export function workSourceScopedIdentityHash(
  identity: WorkSourceScopedIdentity,
  keyring: WorkSourceSecretKeyring
): WorkSourceProviderIdentityHash {
  const first = workSourceScopedIdentityHashes(identity, keyring)[0];
  if (!first) throw new Error("The work-source identity key is unavailable.");
  return first;
}
