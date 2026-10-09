import { createHmac, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import type { LinearSecretKeyring } from "./linear-secret-envelope";

const revision = z.number().int().min(1).max(2_147_483_647);
const cursorPayload = z
  .object({
    queryDigest: z.string().regex(/^[a-f0-9]{64}$/),
    snapshot: z.string().regex(/^[a-f0-9]{64}$/),
    position: z.object({ at: z.iso.datetime({ offset: true }), id: z.uuid() }).strict(),
    expiresAt: z.number().int().positive()
  })
  .strict();
const capturePayload = z
  .object({
    resourceId: z.uuid(),
    connectionId: z.uuid(),
    grantRevision: revision,
    scopeVersion: revision,
    observationVersion: revision,
    expiresAt: z.number().int().positive()
  })
  .strict();
const lifetime = 600_000;
const clockSkew = 60_000;
function mac(key: Buffer, purpose: string, owner: string, version: string, body: string) {
  return createHmac("sha256", key)
    .update(`uredan-linear-work-handle-v1\0${purpose}\0${owner}\0${version}\0${body}`)
    .digest();
}
/** Purpose-separated, owner-bound authority. No content or provider cursor is signed. */
export function createLinearWorkHandles(
  keyring: LinearSecretKeyring,
  now: () => Date = () => new Date()
) {
  function seal(
    purpose: "cursor" | "capture",
    payload: object,
    expiresAt = now().getTime() + lifetime,
    owner: string
  ) {
    z.uuid().parse(owner);
    const version = keyring.activeKeyVersion;
    const key = keyring.keys.get(version);
    if (!key || key.length !== 32) throw new Error("Linear handle key unavailable.");
    const body = Buffer.from(JSON.stringify({ ...payload, expiresAt })).toString("base64url");
    return `${version}.${body}.${mac(key, purpose, owner.toLowerCase(), version, body).toString("base64url")}`;
  }
  function open(purpose: "cursor" | "capture", token: string, owner: string): unknown {
    z.uuid().parse(owner);
    if (token.length > 2_048) throw new Error("Linear handle invalid.");
    const parts = token.split(".");
    // Key IDs can contain dots; encoded body and MAC cannot.
    const signature = parts.pop();
    const body = parts.pop();
    const version = parts.join(".");
    const key = keyring.keys.get(version);
    if (
      !key ||
      !body ||
      !signature ||
      !/^[A-Za-z0-9_-]+$/.test(body) ||
      !/^[A-Za-z0-9_-]+$/.test(signature)
    )
      throw new Error("Linear handle invalid.");
    const actual = Buffer.from(signature, "base64url");
    const expected = mac(key, purpose, owner.toLowerCase(), version, body);
    const decoded = Buffer.from(body, "base64url");
    if (
      actual.length !== 32 ||
      actual.toString("base64url") !== signature ||
      decoded.toString("base64url") !== body ||
      !timingSafeEqual(actual, expected)
    )
      throw new Error("Linear handle invalid.");
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decoded));
    return parsed;
  }
  function validExpiry(value: number) {
    const current = now().getTime();
    // The signed deadline is never extended. A bounded future check tolerates
    // the verifier being behind the issuer/database clock; capture additionally
    // enforces the exact deadline against PostgreSQL at resolution and commit.
    if (value <= current || value > current + lifetime + clockSkew)
      throw new Error("Linear handle expired.");
  }
  return {
    cursor(
      owner: string,
      input: Omit<z.output<typeof cursorPayload>, "expiresAt">,
      expiresAt?: number
    ) {
      return seal("cursor", input, expiresAt, owner);
    },
    readCursor(owner: string, token: string) {
      const value = cursorPayload.parse(open("cursor", token, owner));
      validExpiry(value.expiresAt);
      return value;
    },
    capture(
      owner: string,
      input: Omit<z.output<typeof capturePayload>, "expiresAt">,
      expiresAt?: number
    ) {
      return seal("capture", input, expiresAt, owner);
    },
    readCapture(owner: string, token: string) {
      const value = capturePayload.parse(open("capture", token, owner));
      validExpiry(value.expiresAt);
      return value;
    }
  };
}
