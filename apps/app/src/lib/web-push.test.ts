import { createDecipheriv, createECDH, createHmac, createPublicKey, verify } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { encryptWebPushPayload, sendWebPush, type WebPushConfiguration } from "./web-push";

const taskId = "11111111-1111-4111-8111-111111111111";
const deliveryKey = "reminder-11111111-v1";
const payload = {
  taskId,
  deliveryKey,
  title: "Uredan reminder" as const,
  body: "Open Uredan to review your reminder." as const
};

function extract(salt: Buffer, value: Buffer): Buffer {
  return createHmac("sha256", salt).update(value).digest();
}

function expand(key: Buffer, info: string | Buffer, length: number): Buffer {
  return createHmac("sha256", key)
    .update(Buffer.concat([Buffer.isBuffer(info) ? info : Buffer.from(info), Buffer.from([1])]))
    .digest()
    .subarray(0, length);
}

function decrypt(
  body: Buffer,
  client: ReturnType<typeof createECDH>,
  clientPublicKey: Buffer,
  auth: Buffer
): unknown {
  const salt = body.subarray(0, 16);
  expect(body.readUInt32BE(16)).toBe(4096);
  const keyLength = body[20]!;
  const serverPublicKey = body.subarray(21, 21 + keyLength);
  const encrypted = body.subarray(21 + keyLength);
  const authenticationPrk = extract(auth, client.computeSecret(serverPublicKey));
  const inputKeyMaterial = expand(
    authenticationPrk,
    Buffer.concat([Buffer.from("WebPush: info\0"), clientPublicKey, serverPublicKey]),
    32
  );
  const contentPrk = extract(salt, inputKeyMaterial);
  const key = expand(contentPrk, "Content-Encoding: aes128gcm\0", 16);
  const nonce = expand(contentPrk, "Content-Encoding: nonce\0", 12);
  const decipher = createDecipheriv("aes-128-gcm", key, nonce);
  decipher.setAuthTag(encrypted.subarray(-16));
  const plaintext = Buffer.concat([decipher.update(encrypted.subarray(0, -16)), decipher.final()]);
  expect(plaintext.at(-1)).toBe(2);
  return JSON.parse(plaintext.subarray(0, -1).toString("utf8"));
}

function keyPair(privateByte: number) {
  const pair = createECDH("prime256v1");
  const privateKey = Buffer.alloc(32);
  privateKey[31] = privateByte;
  pair.setPrivateKey(privateKey);
  return { pair, privateKey, publicKey: pair.getPublicKey() };
}

describe("Web Push standards adapter", () => {
  it("round-trips deterministic RFC 8291 aes128gcm content", () => {
    const client = keyPair(3);
    const server = keyPair(7);
    const auth = Buffer.alloc(16, 5);
    const body = encryptWebPushPayload(
      payload,
      {
        endpoint: "https://fcm.googleapis.com/fcm/send/test",
        p256dh: client.publicKey.toString("base64url"),
        auth: auth.toString("base64url")
      },
      Buffer.alloc(16, 9),
      server.privateKey
    );
    expect(decrypt(body, client.pair, client.publicKey, auth)).toEqual(payload);
  });

  it("signs VAPID, sets non-redirecting delivery headers, and sends only generic copy", async () => {
    const client = keyPair(11);
    const vapid = keyPair(13);
    const auth = Buffer.alloc(16, 17);
    const configuration: WebPushConfiguration = {
      publicKey: vapid.publicKey.toString("base64url"),
      privateKey: vapid.privateKey.toString("base64url"),
      subject: "mailto:notifications@uredan.example"
    };
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 201 }));
    const result = await sendWebPush(
      {
        endpoint: "https://updates.push.services.mozilla.com/wpush/test",
        p256dh: client.publicKey.toString("base64url"),
        auth: auth.toString("base64url")
      },
      payload,
      configuration,
      { fetch: fetchMock, now: new Date("2026-07-29T08:00:00.000Z") }
    );

    expect(result).toEqual({
      ok: true,
      expired: false,
      retryable: false,
      systemError: false,
      status: 201
    });
    const [, init] = fetchMock.mock.calls[0]!;
    const headers = new Headers(init?.headers);
    expect(init?.redirect).toBe("error");
    expect(headers.get("content-encoding")).toBe("aes128gcm");
    expect(headers.get("ttl")).toBe("3600");
    expect(headers.get("topic")).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const token = headers.get("authorization")!.match(/^vapid t=([^,]+), k=(.+)$/)![1]!;
    const [encodedHeader, encodedClaims, encodedSignature] = token.split(".");
    expect(JSON.parse(Buffer.from(encodedHeader!, "base64url").toString("utf8"))).toEqual({
      typ: "JWT",
      alg: "ES256"
    });
    expect(JSON.parse(Buffer.from(encodedClaims!, "base64url").toString("utf8"))).toEqual({
      aud: "https://updates.push.services.mozilla.com",
      exp: 1785355200,
      sub: "mailto:notifications@uredan.example"
    });
    const publicKey = createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: vapid.publicKey.subarray(1, 33).toString("base64url"),
        y: vapid.publicKey.subarray(33).toString("base64url")
      },
      format: "jwk"
    });
    expect(
      verify(
        "sha256",
        Buffer.from(`${encodedHeader}.${encodedClaims}`),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(encodedSignature!, "base64url")
      )
    ).toBe(true);
    expect(
      decrypt(
        Buffer.from(new Uint8Array(init?.body as ArrayBuffer)),
        client.pair,
        client.publicKey,
        auth
      )
    ).toEqual(payload);
  });

  it.each([
    [401, { ok: false, expired: false, retryable: false, systemError: true, status: 401 }],
    [410, { ok: false, expired: true, retryable: false, systemError: false, status: 410 }],
    [503, { ok: false, expired: false, retryable: true, systemError: false, status: 503 }]
  ])(
    "classifies push-service status %s without expiring a valid subscription",
    async (status, expected) => {
      const client = keyPair(19);
      const vapid = keyPair(23);
      const configuration: WebPushConfiguration = {
        publicKey: vapid.publicKey.toString("base64url"),
        privateKey: vapid.privateKey.toString("base64url"),
        subject: "mailto:notifications@uredan.example"
      };

      await expect(
        sendWebPush(
          {
            endpoint: "https://updates.push.services.mozilla.com/wpush/test",
            p256dh: client.publicKey.toString("base64url"),
            auth: Buffer.alloc(16, 29).toString("base64url")
          },
          payload,
          configuration,
          {
            fetch: vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }))
          }
        )
      ).resolves.toEqual(expected);
    }
  );
});
