import { Buffer } from "node:buffer";

import { z } from "zod";

import { TASK_TITLE_MAX_LENGTH } from "../../task-content-limits";
import type { VerifiedGmailAddOnCurrentMessageEventV1 } from "./add-on-event-v1";
import {
  containsUnsafeGmailTextCodePointV1,
  gmailCurrentMessageMetadataHeadersV1,
  gmailProviderContractFailV1
} from "./contract-v1";

const MAXIMUM_HEADER_BYTES = 16 * 1_024;
const MAXIMUM_REFERENCES = 50;

const providerIdSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9_-]+$/);
const temporaryTokenSchema = z
  .string()
  .min(1)
  .max(8_192)
  .refine((value) => value.trim() === value)
  .refine((value) => !/\s/u.test(value))
  .refine((value) => !containsUnsafeGmailTextCodePointV1(value));
const providerHeaderSchema = z
  .object({
    name: z.string().min(1).max(100),
    value: z.string().max(MAXIMUM_HEADER_BYTES)
  })
  .strict();
const metadataResponseSchema = z
  .object({
    id: providerIdSchema,
    threadId: providerIdSchema,
    payload: z.object({ headers: z.array(providerHeaderSchema).max(100) }).passthrough()
  })
  .passthrough();

export interface GmailCurrentMessageMetadataRequestV1 {
  readonly operation: "current_message_metadata_get";
  readonly method: "GET";
  readonly url: string;
  readonly headers: Readonly<{
    Accept: "application/json";
    Authorization: string;
    "X-Goog-Gmail-Access-Token": string;
  }>;
  readonly body: null;
  readonly redirect: "error";
  readonly cache: "no-store";
}

export interface GmailCurrentMessageMetadataProjectionV1 {
  readonly messageId: string;
  readonly threadId: string;
  readonly proposedTaskTitle: string;
  readonly replyTo: string | null;
  readonly rfcMessageId: string | null;
  readonly references: readonly string[];
}

function fail(code: "invalid_request" | "invalid_response" | "identity_mismatch"): never {
  return gmailProviderContractFailV1(code);
}

function parseRequestValue<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) return fail("invalid_request");
  return parsed.data;
}

function safeHeaderValue(value: string): string | null {
  if (
    containsUnsafeGmailTextCodePointV1(value) ||
    Buffer.byteLength(value, "utf8") > MAXIMUM_HEADER_BYTES
  ) {
    return null;
  }
  return value.normalize("NFC").trim();
}

function normalizeTitle(value: string | undefined): string {
  const safeValue = value === undefined ? "" : safeHeaderValue(value);
  if (safeValue === null) return fail("invalid_response");
  const normalized = safeValue.replace(/\s+/gu, " ");
  if (!normalized) return "Email follow-up";
  return [...normalized].slice(0, TASK_TITLE_MAX_LENGTH).join("");
}

function normalizeAddress(value: string | undefined): string | null {
  if (value === undefined) return null;
  const safeValue = safeHeaderValue(value);
  if (!safeValue) return null;
  const angleAddress = safeValue.match(/^[^<>]*<([^<>]+)>$/u);
  const candidate = (angleAddress?.[1] ?? safeValue).trim();
  if (candidate.includes(",")) return null;
  const parsed = z.email().max(320).safeParse(candidate);
  if (!parsed.success) return null;
  const at = parsed.data.lastIndexOf("@");
  if (at <= 0) return null;
  return `${parsed.data.slice(0, at)}@${parsed.data.slice(at + 1).toLowerCase()}`;
}

function normalizeRfcMessageId(value: string | undefined): string | null {
  if (value === undefined) return null;
  const safeValue = safeHeaderValue(value);
  if (
    !safeValue ||
    safeValue.length > 512 ||
    !/^<[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+>$/u.test(safeValue)
  ) {
    return null;
  }
  return safeValue;
}

function normalizeReferences(value: string | undefined): readonly string[] {
  if (value === undefined) return Object.freeze([]);
  const safeValue = safeHeaderValue(value);
  if (!safeValue) return Object.freeze([]);
  const references = safeValue.split(/\s+/u);
  if (
    references.length > MAXIMUM_REFERENCES ||
    references.some((reference) => normalizeRfcMessageId(reference) !== reference)
  ) {
    return Object.freeze([]);
  }
  return Object.freeze(
    references.filter((reference, index) => references.indexOf(reference) === index)
  );
}

/**
 * Compiles the only Gmail read operation accepted by ADR 0048. The caller must
 * supply a previously verified add-on event so arbitrary message identifiers
 * and temporary tokens cannot enter through browser or MCP input schemas.
 */
export function compileGmailCurrentMessageMetadataRequestV1(
  event: Pick<
    VerifiedGmailAddOnCurrentMessageEventV1,
    "messageId" | "temporaryUserOAuthToken" | "temporaryMessageAccessToken"
  >
): GmailCurrentMessageMetadataRequestV1 {
  const messageId = parseRequestValue(providerIdSchema, event.messageId);
  const userOAuthToken = parseRequestValue(temporaryTokenSchema, event.temporaryUserOAuthToken);
  const messageAccessToken = parseRequestValue(
    temporaryTokenSchema,
    event.temporaryMessageAccessToken
  );
  const query = new URLSearchParams({ format: "METADATA" });
  for (const header of gmailCurrentMessageMetadataHeadersV1) {
    query.append("metadataHeaders", header);
  }
  return Object.freeze({
    operation: "current_message_metadata_get",
    method: "GET",
    url: `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?${query.toString()}`,
    headers: Object.freeze({
      Accept: "application/json",
      Authorization: `Bearer ${userOAuthToken}`,
      "X-Goog-Gmail-Access-Token": messageAccessToken
    }),
    body: null,
    redirect: "error",
    cache: "no-store"
  });
}

/**
 * Projects only the retained metadata accepted by ADR 0048. Top-level Gmail
 * response fields are ignored, but any header outside the exact request
 * allowlist is rejected before projection.
 */
export function projectGmailCurrentMessageMetadataV1(
  response: unknown,
  expected: Pick<VerifiedGmailAddOnCurrentMessageEventV1, "messageId" | "threadId">
): GmailCurrentMessageMetadataProjectionV1 {
  const parsed = metadataResponseSchema.safeParse(response);
  if (!parsed.success) return fail("invalid_response");
  const expectedMessageId = parseRequestValue(providerIdSchema, expected.messageId);
  const expectedThreadId = parseRequestValue(providerIdSchema, expected.threadId);
  if (parsed.data.id !== expectedMessageId || parsed.data.threadId !== expectedThreadId) {
    return fail("identity_mismatch");
  }

  const requestedHeaders = new Map<string, string>();
  const allowedHeaders = new Map(
    gmailCurrentMessageMetadataHeadersV1.map((header) => [header.toLowerCase(), header])
  );
  for (const header of parsed.data.payload.headers) {
    const canonicalName = allowedHeaders.get(header.name.toLowerCase());
    if (!canonicalName) return fail("invalid_response");
    if (requestedHeaders.has(canonicalName)) return fail("invalid_response");
    requestedHeaders.set(canonicalName, header.value);
  }

  const replyTo = normalizeAddress(requestedHeaders.get("Reply-To"));
  const from = normalizeAddress(requestedHeaders.get("From"));
  const references = normalizeReferences(requestedHeaders.get("References"));
  return Object.freeze({
    messageId: parsed.data.id,
    threadId: parsed.data.threadId,
    proposedTaskTitle: normalizeTitle(requestedHeaders.get("Subject")),
    replyTo: replyTo ?? from,
    rfcMessageId: normalizeRfcMessageId(requestedHeaders.get("Message-ID")),
    references
  });
}
