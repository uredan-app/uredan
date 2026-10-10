import {
  issueReviewBindingV1Schema,
  issueReviewBindingV2Schema,
  issueReviewHandleV1Schema,
  type IssueReviewApplicationPorts,
  type IssueReviewApplicationV2Ports
} from "@uredan/application";
import { z } from "zod";

import {
  decryptLinearSecret,
  encryptLinearSecret,
  type LinearSecretKeyring
} from "./linear-secret-envelope";

/** Stateless, purpose-separated owner binding. No reviewed title/description is retained. */
export function createIssueReviewHandles(
  keys: LinearSecretKeyring,
  now: () => Date = () => new Date()
): IssueReviewApplicationPorts["handles"] {
  return createVersionedHandles(keys, now, issueReviewBindingV1Schema, "issue-review");
}
export function createIssueReviewHandlesV2(
  keys: LinearSecretKeyring,
  now: () => Date = () => new Date()
): IssueReviewApplicationV2Ports["handles"] {
  return createVersionedHandles(keys, now, issueReviewBindingV2Schema, "issue-review-v2");
}
function createVersionedHandles<B extends { issuedAt: string; expiresAt: string }>(
  keys: LinearSecretKeyring,
  now: () => Date,
  schema: z.ZodType<B>,
  purpose: "issue-review" | "issue-review-v2"
) {
  const context = (owner: string) => ({
    ownerId: z.uuid().parse(owner).toLowerCase(),
    connectionId: owner.toLowerCase(),
    purpose
  });
  const envelopeSchema = z
    .object({
      ciphertext: z.string().max(3_500),
      nonce: z.string().max(32),
      authTag: z.string().max(32),
      keyVersion: z.string().max(32)
    })
    .strict();
  function current(value: unknown) {
    const binding = schema.parse(value);
    if (
      Date.parse(binding.issuedAt) > now().getTime() + 60_000 ||
      Date.parse(binding.expiresAt) <= now().getTime()
    )
      throw new Error("Issue review expired.");
    return binding;
  }
  return {
    async seal(owner: string, value: B) {
      const binding = current(value);
      const encrypted = encryptLinearSecret(JSON.stringify(binding), context(owner), keys);
      return issueReviewHandleV1Schema.parse(
        Buffer.from(JSON.stringify(encrypted)).toString("base64url")
      );
    },
    async open(owner: string, value: string) {
      const handle = issueReviewHandleV1Schema.parse(value);
      if (!/^[A-Za-z0-9_-]+$/.test(handle)) throw new Error("Issue review invalid.");
      const decoded = Buffer.from(handle, "base64url");
      if (decoded.toString("base64url") !== handle) throw new Error("Issue review invalid.");
      const envelope = envelopeSchema.parse(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decoded))
      );
      return current(JSON.parse(decryptLinearSecret(envelope, context(owner), keys)));
    }
  };
}
