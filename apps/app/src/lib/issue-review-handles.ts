import {
  issueReviewBindingV1Schema,
  issueReviewHandleV1Schema,
  type IssueReviewApplicationPorts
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
  const context = (owner: string) => ({
    ownerId: z.uuid().parse(owner).toLowerCase(),
    connectionId: owner.toLowerCase(),
    purpose: "issue-review" as const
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
    const binding = issueReviewBindingV1Schema.parse(value);
    if (
      Date.parse(binding.issuedAt) > now().getTime() + 60_000 ||
      Date.parse(binding.expiresAt) <= now().getTime()
    )
      throw new Error("Issue review expired.");
    return binding;
  }
  return {
    async seal(owner, value) {
      const binding = current(value);
      const encrypted = encryptLinearSecret(JSON.stringify(binding), context(owner), keys);
      return issueReviewHandleV1Schema.parse(
        Buffer.from(JSON.stringify(encrypted)).toString("base64url")
      );
    },
    async open(owner, value) {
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
