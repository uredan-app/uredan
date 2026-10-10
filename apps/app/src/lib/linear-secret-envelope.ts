import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";

const KEY_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const MAX_SECRET_BYTES = 16 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type LinearSecretEnvelope = Readonly<{
  authTag: string;
  ciphertext: string;
  keyVersion: string;
  nonce: string;
}>;

export type LinearSecretKeyring = Readonly<{
  activeKeyVersion: string;
  keys: ReadonlyMap<string, Buffer>;
}>;

export type LinearSecretContext = Readonly<{
  connectionId: string;
  ownerId: string;
  purpose: "oauth-transaction" | "provider-token" | "issue-review" | "issue-review-v2";
}>;

export type LinearIdentityHash = Readonly<{
  hash: string;
  keyVersion: string;
}>;

export type LinearIdentityKind = "oauth_session" | "provider_account" | "provider_subject";

function canonicalBytes(value: string, expectedLength: number, label: string): Buffer {
  if (!BASE64URL_PATTERN.test(value)) throw new Error(`${label} must be canonical base64url.`);
  const bytes = Buffer.from(value, "base64url");
  if (bytes.length !== expectedLength || bytes.toString("base64url") !== value) {
    throw new Error(`${label} has an invalid length or encoding.`);
  }
  return bytes;
}

export function linearKeyVersion(key: Buffer): string {
  if (key.length !== 32) throw new Error("Linear key material must contain exactly 32 bytes.");
  return `sha256-${createHash("sha256").update(key).digest("base64url").slice(0, 16)}`;
}

export function parseLinearKeyring(input: {
  activeKeyVersion: string | undefined;
  encodedKeys: string | undefined;
  activeName: string;
  keysName: string;
}): LinearSecretKeyring {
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
    if (linearKeyVersion(key) !== version) {
      throw new Error(`${input.keysName} key names must match their deterministic SHA-256 IDs.`);
    }
    keys.set(version, key);
  }
  if (!keys.has(activeKeyVersion)) {
    throw new Error(`${input.activeName} is not present in ${input.keysName}.`);
  }
  return { activeKeyVersion, keys };
}

function contextBytes(context: LinearSecretContext): Buffer {
  if (
    !UUID_PATTERN.test(context.ownerId) ||
    !UUID_PATTERN.test(context.connectionId) ||
    !["oauth-transaction", "provider-token", "issue-review", "issue-review-v2"].includes(
      context.purpose
    )
  ) {
    throw new Error("Linear secret context is invalid.");
  }
  return Buffer.from(
    `uredan-linear-secret-v1\0${context.purpose}\0${context.ownerId}\0${context.connectionId}`,
    "utf8"
  );
}

export function encryptLinearSecret(
  plaintext: string,
  context: LinearSecretContext,
  keyring: LinearSecretKeyring,
  nonce = randomBytes(12)
): LinearSecretEnvelope {
  const value = Buffer.from(plaintext, "utf8");
  if (value.length < 1 || value.length > MAX_SECRET_BYTES || nonce.length !== 12) {
    throw new Error("Linear secret plaintext or nonce is invalid.");
  }
  const key = keyring.keys.get(keyring.activeKeyVersion);
  if (!key) throw new Error("The active Linear key is unavailable.");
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

export function decryptLinearSecret(
  envelope: LinearSecretEnvelope,
  context: LinearSecretContext,
  keyring: LinearSecretKeyring
): string {
  if (!KEY_VERSION_PATTERN.test(envelope.keyVersion)) {
    throw new Error("Linear secret key version is invalid.");
  }
  const key = keyring.keys.get(envelope.keyVersion);
  if (!key) throw new Error("The Linear key version is unavailable.");
  const nonce = canonicalBytes(envelope.nonce, 12, "Linear nonce");
  const authTag = canonicalBytes(envelope.authTag, 16, "Linear authentication tag");
  if (!BASE64URL_PATTERN.test(envelope.ciphertext)) {
    throw new Error("Linear ciphertext is invalid.");
  }
  const ciphertext = Buffer.from(envelope.ciphertext, "base64url");
  if (
    ciphertext.length < 1 ||
    ciphertext.length > MAX_SECRET_BYTES + 16 ||
    ciphertext.toString("base64url") !== envelope.ciphertext
  ) {
    throw new Error("Linear ciphertext is invalid.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAAD(contextBytes(context));
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Linear secret authentication failed.");
  }
}

function identityHash(
  kind: LinearIdentityKind,
  value: string,
  keyVersion: string,
  key: Buffer
): LinearIdentityHash {
  if (
    !value ||
    value.length > 512 ||
    !["oauth_session", "provider_account", "provider_subject"].includes(kind)
  ) {
    throw new Error("Linear identity input is invalid.");
  }
  return {
    hash: createHmac("sha256", key)
      .update("uredan-linear-identity-v1")
      .update(`\0${kind}\0`)
      .update(value)
      .digest("hex"),
    keyVersion
  };
}

export function linearIdentityHashCandidates(
  kind: LinearIdentityKind,
  value: string,
  keyring: LinearSecretKeyring
): readonly LinearIdentityHash[] {
  const versions = [
    keyring.activeKeyVersion,
    ...[...keyring.keys.keys()]
      .filter((version) => version !== keyring.activeKeyVersion)
      .sort((left, right) => left.localeCompare(right))
  ];
  return versions.map((version) => {
    const key = keyring.keys.get(version);
    if (!key) throw new Error("The Linear identity key is unavailable.");
    return identityHash(kind, value, version, key);
  });
}
