import { createDecipheriv } from "node:crypto";

import { EXTERNAL_DRAFT_PAYLOAD_MAX_BYTES } from "@uredan/application";
import { describe, expect, it } from "vitest";

import { sealExternalDraftCommand } from "./external-draft-command-encryption";
import { gmailKeyVersion, type GmailSecretKeyring } from "./gmail-secret-envelope";

const ownerId = "11111111-1111-4111-8111-111111111111";
const key = Buffer.alloc(32, 7);
const keyVersion = gmailKeyVersion(key);
const keyring: GmailSecretKeyring = {
  activeKeyVersion: keyVersion,
  keys: new Map([[keyVersion, key]])
};
const input = {
  idempotencyKey: "22222222-2222-4222-8222-222222222222",
  provider: "gmail" as const,
  connectionId: "33333333-3333-4333-8333-333333333333",
  connectionGrantRevision: 2,
  taskId: "44444444-4444-4444-8444-444444444444",
  taskVersion: 3,
  previewRevision: 1,
  previewDigest: "a".repeat(64),
  association: { kind: "new_message" as const },
  providerContext: { kind: "new_message" as const },
  fields: {
    to: ["person@example.com"],
    cc: [],
    bcc: [],
    subject: "Reviewed subject",
    body: "Reviewed body"
  }
};

function aad(taskVersion = input.taskVersion): Buffer {
  return Buffer.from(
    JSON.stringify([
      "uredan-external-draft-command-v1",
      ownerId,
      input.idempotencyKey,
      input.provider,
      input.connectionId,
      input.connectionGrantRevision,
      input.taskId,
      taskVersion,
      input.previewRevision,
      input.previewDigest
    ]),
    "utf8"
  );
}

describe("external draft command encryption", () => {
  it("seals reviewed content with the complete immutable command binding", () => {
    const sealed = sealExternalDraftCommand(ownerId, input, keyring, Buffer.alloc(12, 9));
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.nonce, "base64url"));
    decipher.setAAD(aad());
    decipher.setAuthTag(Buffer.from(sealed.authTag, "base64url"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(sealed.ciphertext, "base64url")),
      decipher.final()
    ]).toString("utf8");

    expect(JSON.parse(plaintext)).toEqual({
      association: input.association,
      providerContext: input.providerContext,
      fields: input.fields
    });
  });

  it("rejects an envelope replayed under another task version", () => {
    const sealed = sealExternalDraftCommand(ownerId, input, keyring, Buffer.alloc(12, 5));
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.nonce, "base64url"));
    decipher.setAAD(aad(input.taskVersion + 1));
    decipher.setAuthTag(Buffer.from(sealed.authTag, "base64url"));

    expect(() =>
      Buffer.concat([
        decipher.update(Buffer.from(sealed.ciphertext, "base64url")),
        decipher.final()
      ])
    ).toThrow();
  });

  it("uses the shared payload bound for schema-valid escaped reviewed content", () => {
    const largeInput = {
      ...input,
      fields: {
        ...input.fields,
        body: "\u0001".repeat(50_000)
      }
    };
    const plaintextBytes = Buffer.byteLength(
      JSON.stringify({
        association: largeInput.association,
        providerContext: largeInput.providerContext,
        fields: largeInput.fields
      })
    );

    expect(plaintextBytes).toBeGreaterThan(256 * 1_024);
    expect(plaintextBytes).toBeLessThan(EXTERNAL_DRAFT_PAYLOAD_MAX_BYTES);
    expect(() => sealExternalDraftCommand(ownerId, largeInput, keyring)).not.toThrow();
  });
});
