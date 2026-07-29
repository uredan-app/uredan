import {
  createCipheriv,
  createECDH,
  createHash,
  createHmac,
  createPrivateKey,
  randomBytes,
  sign
} from "node:crypto";

import { isAllowedWebPushEndpoint } from "@uredan/db";
import { z } from "zod";

const base64UrlSchema = z.string().regex(/^[A-Za-z0-9_-]+$/);

const pushSubscriptionSchema = z
  .object({
    endpoint: z.url().refine(isAllowedWebPushEndpoint),
    p256dh: base64UrlSchema,
    auth: base64UrlSchema
  })
  .strict();

export const privacySafePushPayloadSchema = z
  .object({
    taskId: z.uuid(),
    deliveryKey: z.string().min(16).max(256),
    title: z.literal("Uredan reminder"),
    body: z.literal("Open Uredan to review your reminder.")
  })
  .strict();

export type WebPushConfiguration = Readonly<{
  publicKey: string;
  privateKey: string;
  subject: string;
}>;

export type WebPushResult = Readonly<{
  ok: boolean;
  expired: boolean;
  retryable: boolean;
  systemError: boolean;
  status: number;
}>;

function hkdfExtract(salt: Buffer, inputKeyMaterial: Buffer): Buffer {
  return createHmac("sha256", salt).update(inputKeyMaterial).digest();
}

function hkdfExpand(pseudoRandomKey: Buffer, info: Buffer, length: number): Buffer {
  const output = createHmac("sha256", pseudoRandomKey)
    .update(Buffer.concat([info, Buffer.from([1])]))
    .digest();
  return output.subarray(0, length);
}

function encodeUint32(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value);
  return buffer;
}

export function encryptWebPushPayload(
  payloadValue: unknown,
  subscriptionValue: unknown,
  salt = randomBytes(16),
  serverPrivateKey = randomBytes(32)
): Buffer {
  const payload = Buffer.from(
    JSON.stringify(privacySafePushPayloadSchema.parse(payloadValue)),
    "utf8"
  );
  const subscription = pushSubscriptionSchema.parse(subscriptionValue);
  const clientPublicKey = Buffer.from(subscription.p256dh, "base64url");
  const authSecret = Buffer.from(subscription.auth, "base64url");
  if (clientPublicKey.length !== 65 || clientPublicKey[0] !== 4 || authSecret.length !== 16) {
    throw new Error("The push subscription keys are not valid.");
  }
  if (salt.length !== 16 || serverPrivateKey.length !== 32) {
    throw new Error("The Web Push encryption inputs are not valid.");
  }

  const server = createECDH("prime256v1");
  server.setPrivateKey(serverPrivateKey);
  const serverPublicKey = server.getPublicKey();
  const sharedSecret = server.computeSecret(clientPublicKey);
  const authenticationPrk = hkdfExtract(authSecret, sharedSecret);
  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "utf8"),
    clientPublicKey,
    serverPublicKey
  ]);
  const inputKeyMaterial = hkdfExpand(authenticationPrk, keyInfo, 32);
  const contentPrk = hkdfExtract(salt, inputKeyMaterial);
  const contentEncryptionKey = hkdfExpand(
    contentPrk,
    Buffer.from("Content-Encoding: aes128gcm\0", "utf8"),
    16
  );
  const nonce = hkdfExpand(contentPrk, Buffer.from("Content-Encoding: nonce\0", "utf8"), 12);
  const cipher = createCipheriv("aes-128-gcm", contentEncryptionKey, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.concat([payload, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag()
  ]);

  return Buffer.concat([
    salt,
    encodeUint32(4096),
    Buffer.from([serverPublicKey.length]),
    serverPublicKey,
    ciphertext
  ]);
}

function vapidToken(endpoint: string, configuration: WebPushConfiguration, now: Date): string {
  const publicKey = Buffer.from(configuration.publicKey, "base64url");
  const privateKey = Buffer.from(configuration.privateKey, "base64url");
  if (publicKey.length !== 65 || publicKey[0] !== 4 || privateKey.length !== 32) {
    throw new Error("The VAPID key pair is not valid.");
  }
  const header = Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })).toString("base64url");
  const claims = Buffer.from(
    JSON.stringify({
      aud: new URL(endpoint).origin,
      exp: Math.floor(now.getTime() / 1000) + 12 * 60 * 60,
      sub: configuration.subject
    })
  ).toString("base64url");
  const unsigned = `${header}.${claims}`;
  const privateKeyObject = createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      d: privateKey.toString("base64url"),
      x: publicKey.subarray(1, 33).toString("base64url"),
      y: publicKey.subarray(33, 65).toString("base64url")
    },
    format: "jwk"
  });
  const signature = sign("sha256", Buffer.from(unsigned), {
    key: privateKeyObject,
    dsaEncoding: "ieee-p1363"
  }).toString("base64url");
  return `${unsigned}.${signature}`;
}

export async function sendWebPush(
  subscriptionValue: unknown,
  payloadValue: unknown,
  configuration: WebPushConfiguration,
  options: {
    fetch?: typeof fetch;
    now?: Date;
    signal?: AbortSignal;
    ttlSeconds?: number;
  } = {}
): Promise<WebPushResult> {
  const subscription = pushSubscriptionSchema.parse(subscriptionValue);
  const parsedPayload = privacySafePushPayloadSchema.parse(payloadValue);
  const payload = encryptWebPushPayload(parsedPayload, subscription);
  const token = vapidToken(subscription.endpoint, configuration, options.now ?? new Date());
  const ttlSeconds = z
    .number()
    .int()
    .min(0)
    .max(60 * 60)
    .parse(options.ttlSeconds ?? 60 * 60);
  const response = await (options.fetch ?? fetch)(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: `vapid t=${token}, k=${configuration.publicKey}`,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(ttlSeconds),
      Urgency: "normal",
      Topic: createHash("sha256").update(parsedPayload.deliveryKey).digest("base64url").slice(0, 32)
    },
    body: new Uint8Array(payload),
    redirect: "error",
    signal: options.signal
  });
  const expired = response.status === 404 || response.status === 410;
  const retryable =
    !response.ok && (response.status === 408 || response.status === 429 || response.status >= 500);
  return {
    ok: response.ok,
    expired,
    retryable,
    systemError: !response.ok && !expired && !retryable,
    status: response.status
  };
}
