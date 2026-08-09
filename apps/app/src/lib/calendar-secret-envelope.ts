import {
  createHash,
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual
} from "node:crypto";

const KEY_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const MAX_SECRET_BYTES = 16 * 1024;

export type CalendarSecretEnvelope = Readonly<{
  authTag: string;
  ciphertext: string;
  keyVersion: string;
  nonce: string;
}>;

export type CalendarSecretKeyring = Readonly<{
  activeKeyVersion: string;
  keys: ReadonlyMap<string, Buffer>;
}>;

export type CalendarIdentityHash = Readonly<{
  hash: string;
  keyVersion: string;
}>;

export type CalendarSecretContext = Readonly<{
  connectionId: string;
  ownerId: string;
  purpose: "oauth-pkce" | "provider-refresh-token" | "provider-subject";
}>;

function canonicalBytes(value: string, expectedLength: number, label: string): Buffer {
  if (!BASE64URL_PATTERN.test(value)) throw new Error(`${label} must be canonical base64url.`);
  const bytes = Buffer.from(value, "base64url");
  if (bytes.length !== expectedLength || bytes.toString("base64url") !== value) {
    throw new Error(`${label} has an invalid length or encoding.`);
  }
  return bytes;
}

export function calendarKeyVersion(key: Buffer): string {
  if (key.length !== 32) throw new Error("Calendar key material must contain exactly 32 bytes.");
  return `sha256-${createHash("sha256").update(key).digest("base64url").slice(0, 16)}`;
}

function parseCalendarKeyring(input: {
  activeKeyVersion: string | undefined;
  encodedKeys: string | undefined;
  activeEnvironmentName: string;
  keysEnvironmentName: string;
  label: string;
}): CalendarSecretKeyring {
  const activeKeyVersion = input.activeKeyVersion?.trim();
  if (!activeKeyVersion || !KEY_VERSION_PATTERN.test(activeKeyVersion)) {
    throw new Error(`${input.activeEnvironmentName} is not valid.`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.encodedKeys ?? "");
  } catch {
    throw new Error(`${input.keysEnvironmentName} must be a JSON object.`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${input.keysEnvironmentName} must be a JSON object.`);
  }

  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length < 1 || entries.length > 8) {
    throw new Error(`${input.keysEnvironmentName} must contain between one and eight keys.`);
  }
  const keys = new Map<string, Buffer>();
  for (const [version, encoded] of entries) {
    if (!KEY_VERSION_PATTERN.test(version) || typeof encoded !== "string") {
      throw new Error(`${input.keysEnvironmentName} contains an invalid key entry.`);
    }
    const key = canonicalBytes(encoded, 32, `${input.label} ${version}`);
    if (version !== calendarKeyVersion(key)) {
      throw new Error(
        `${input.keysEnvironmentName} key names must match their deterministic SHA-256 key IDs.`
      );
    }
    keys.set(version, key);
  }
  if (!keys.has(activeKeyVersion)) {
    throw new Error(`The active ${input.label.toLowerCase()} is not present in the keyring.`);
  }
  return { activeKeyVersion, keys };
}

export function parseCalendarSecretKeyring(input: {
  activeKeyVersion: string | undefined;
  encodedKeys: string | undefined;
}): CalendarSecretKeyring {
  return parseCalendarKeyring({
    ...input,
    activeEnvironmentName: "UREDAN_CALENDAR_CREDENTIAL_ACTIVE_KEY",
    keysEnvironmentName: "UREDAN_CALENDAR_CREDENTIAL_KEYS",
    label: "Calendar credential key"
  });
}

export function parseCalendarIdentityKeyring(input: {
  activeKeyVersion: string | undefined;
  encodedKeys: string | undefined;
}): CalendarSecretKeyring {
  return parseCalendarKeyring({
    ...input,
    activeEnvironmentName: "UREDAN_CALENDAR_IDENTITY_ACTIVE_KEY",
    keysEnvironmentName: "UREDAN_CALENDAR_IDENTITY_KEYS",
    label: "Calendar identity key"
  });
}

function contextValue(context: CalendarSecretContext): Buffer {
  if (
    !context.ownerId ||
    context.ownerId.length > 256 ||
    !context.connectionId ||
    context.connectionId.length > 256
  ) {
    throw new Error("Calendar secret context is not valid.");
  }
  return Buffer.from(
    `uredan-calendar-secret-v1\0${context.purpose}\0${context.ownerId}\0${context.connectionId}`,
    "utf8"
  );
}

export function encryptCalendarSecret(
  plaintext: string,
  context: CalendarSecretContext,
  keyring: CalendarSecretKeyring,
  nonce = randomBytes(12)
): CalendarSecretEnvelope {
  const value = Buffer.from(plaintext, "utf8");
  if (value.length < 1 || value.length > MAX_SECRET_BYTES || nonce.length !== 12) {
    throw new Error("Calendar secret plaintext or nonce is not valid.");
  }
  const key = keyring.keys.get(keyring.activeKeyVersion);
  if (!key) throw new Error("The active calendar credential key is unavailable.");

  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(contextValue(context));
  const ciphertext = Buffer.concat([cipher.update(value), cipher.final()]);
  return {
    authTag: cipher.getAuthTag().toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
    keyVersion: keyring.activeKeyVersion,
    nonce: nonce.toString("base64url")
  };
}

export function decryptCalendarSecret(
  envelope: CalendarSecretEnvelope,
  context: CalendarSecretContext,
  keyring: CalendarSecretKeyring
): string {
  if (!KEY_VERSION_PATTERN.test(envelope.keyVersion)) {
    throw new Error("Calendar secret key version is not valid.");
  }
  const key = keyring.keys.get(envelope.keyVersion);
  if (!key) throw new Error("The calendar credential key version is unavailable.");
  const nonce = canonicalBytes(envelope.nonce, 12, "Calendar secret nonce");
  const authTag = canonicalBytes(envelope.authTag, 16, "Calendar secret authentication tag");
  if (!BASE64URL_PATTERN.test(envelope.ciphertext)) {
    throw new Error("Calendar secret ciphertext is not valid.");
  }
  const ciphertext = Buffer.from(envelope.ciphertext, "base64url");
  if (
    ciphertext.length < 1 ||
    ciphertext.length > MAX_SECRET_BYTES + 16 ||
    ciphertext.toString("base64url") !== envelope.ciphertext
  ) {
    throw new Error("Calendar secret ciphertext is not valid.");
  }

  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAAD(contextValue(context));
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Calendar secret authentication failed.");
  }
}

export function calendarProviderSubjectHash(
  issuer: string,
  subject: string,
  identitySecret: Buffer
): string {
  if (
    identitySecret.length !== 32 ||
    !issuer ||
    issuer.length > 512 ||
    !subject ||
    subject.length > 512
  ) {
    throw new Error("Calendar provider identity input is not valid.");
  }
  const canonicalIssuer = issuer === "accounts.google.com" ? "https://accounts.google.com" : issuer;
  return createHmac("sha256", identitySecret)
    .update("uredan-calendar-provider-subject-v1")
    .update("\0issuer\0")
    .update(canonicalIssuer)
    .update("\0subject\0")
    .update(subject)
    .digest("hex");
}

export function calendarProviderSubjectHashCandidates(
  issuer: string,
  subject: string,
  keyring: CalendarSecretKeyring
): CalendarIdentityHash[] {
  const activeKey = keyring.keys.get(keyring.activeKeyVersion);
  if (!activeKey) throw new Error("The active calendar identity key is unavailable.");
  const historicalVersions = [...keyring.keys.keys()]
    .filter((version) => version !== keyring.activeKeyVersion)
    .sort();
  return [keyring.activeKeyVersion, ...historicalVersions].map((keyVersion) => ({
    keyVersion,
    hash: calendarProviderSubjectHash(issuer, subject, keyring.keys.get(keyVersion)!)
  }));
}

export function equalCalendarSubjectHash(left: string, right: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(left) || !/^[a-f0-9]{64}$/.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}
