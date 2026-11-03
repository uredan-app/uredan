import { createHmac, timingSafeEqual } from "node:crypto";

import { slackProviderContractFailV1 } from "./contract-v1";

export const slackSignatureVersionV1 = "v0" as const;
/** Slack recommends rejecting requests more than five minutes from local time. */
export const slackRequestReplayWindowSecondsV1 = 5 * 60;
/** Interaction and event bodies are small; larger bodies are rejected unread. */
export const slackRequestMaximumBodyBytesV1 = 64 * 1024;

const signaturePattern = /^v0=[a-f0-9]{64}$/;
const timestampPattern = /^[1-9][0-9]{0,11}$/;
const signingSecretPattern = /^[A-Za-z0-9]{16,128}$/;

export interface SlackRequestHeaderReaderV1 {
  get(name: string): string | null;
}

export interface SlackRequestVerificationInputV1 {
  /** The untouched request body bytes, before any form or JSON parsing. */
  readonly rawBody: Uint8Array;
  readonly headers: SlackRequestHeaderReaderV1;
  /**
   * Current signing secret first, optionally followed by one previous secret
   * during rotation. Order does not affect timing.
   */
  readonly signingSecrets: readonly string[];
  readonly now: Date;
}

function header(headers: SlackRequestHeaderReaderV1, name: string): string | null {
  // Fetch `Headers` is case-insensitive; plain readers may not be.
  return headers.get(name) ?? headers.get(name.toLowerCase());
}

/**
 * Verifies Slack's versioned HMAC-SHA256 signature over the untouched raw body
 * before any provider input is parsed. A valid signature proves delivery from
 * the configured Slack app only; it never identifies or authorizes an owner.
 */
export function verifySlackRequestV1(input: SlackRequestVerificationInputV1): void {
  if (
    input.signingSecrets.length < 1 ||
    input.signingSecrets.length > 2 ||
    input.signingSecrets.some((secret) => !signingSecretPattern.test(secret))
  ) {
    return slackProviderContractFailV1("invalid_configuration");
  }
  if (input.rawBody.byteLength > slackRequestMaximumBodyBytesV1) {
    return slackProviderContractFailV1("invalid_request");
  }
  const timestamp = header(input.headers, "X-Slack-Request-Timestamp");
  const signature = header(input.headers, "X-Slack-Signature");
  if (!timestamp || !timestampPattern.test(timestamp)) {
    return slackProviderContractFailV1("invalid_request");
  }
  if (!signature || !signaturePattern.test(signature)) {
    return slackProviderContractFailV1("invalid_signature");
  }
  const nowSeconds = Math.floor(input.now.getTime() / 1000);
  if (Math.abs(nowSeconds - Number(timestamp)) > slackRequestReplayWindowSecondsV1) {
    return slackProviderContractFailV1("stale_request");
  }

  const provided = Buffer.from(signature, "utf8");
  const prefix = Buffer.from(`${slackSignatureVersionV1}:${timestamp}:`, "utf8");
  let matched = false;
  // Compute every candidate so the number of secrets, not their match
  // position, determines the work performed.
  for (const secret of input.signingSecrets) {
    const expected = Buffer.from(
      `${slackSignatureVersionV1}=${createHmac("sha256", secret)
        .update(prefix)
        .update(input.rawBody)
        .digest("hex")}`,
      "utf8"
    );
    if (expected.byteLength === provided.byteLength && timingSafeEqual(expected, provided)) {
      matched = true;
    }
  }
  if (!matched) return slackProviderContractFailV1("invalid_signature");
}
