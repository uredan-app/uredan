import { createCipheriv, randomBytes } from "node:crypto";

import type {
  ExternalDraftCommandEncryptionPort,
  ExternalDraftEncryptedCommand
} from "@uredan/application";
import { EXTERNAL_DRAFT_PAYLOAD_MAX_BYTES } from "@uredan/application";

import type { GmailSecretKeyring } from "./gmail-secret-envelope";

type SealInput = Parameters<ExternalDraftCommandEncryptionPort["seal"]>[1];

function commandContext(ownerId: string, input: SealInput): Buffer {
  return Buffer.from(
    JSON.stringify([
      "uredan-external-draft-command-v1",
      ownerId,
      input.idempotencyKey,
      input.provider,
      input.connectionId,
      input.connectionGrantRevision,
      input.taskId,
      input.taskVersion,
      input.previewRevision,
      input.previewDigest
    ]),
    "utf8"
  );
}

export function sealExternalDraftCommand(
  ownerId: string,
  input: SealInput,
  keyring: GmailSecretKeyring,
  nonce = randomBytes(12)
): ExternalDraftEncryptedCommand {
  if (nonce.length !== 12) throw new Error("The draft-command nonce is invalid.");
  const key = keyring.keys.get(keyring.activeKeyVersion);
  if (!key || key.length !== 32) throw new Error("The draft-command key is unavailable.");
  const plaintext = Buffer.from(
    JSON.stringify({
      association: input.association,
      providerContext: input.providerContext,
      fields: input.fields
    }),
    "utf8"
  );
  if (plaintext.length < 1 || plaintext.length > EXTERNAL_DRAFT_PAYLOAD_MAX_BYTES) {
    throw new Error("The draft command is too large.");
  }

  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(commandContext(ownerId, input));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64url"),
    nonce: nonce.toString("base64url"),
    authTag: cipher.getAuthTag().toString("base64url"),
    keyVersion: keyring.activeKeyVersion
  };
}

export function createExternalDraftCommandEncryptionPort(
  keyring: () => GmailSecretKeyring
): ExternalDraftCommandEncryptionPort {
  return {
    async seal(ownerId, input) {
      return sealExternalDraftCommand(ownerId, input, keyring());
    }
  };
}
