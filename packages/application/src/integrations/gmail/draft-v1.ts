import { Buffer } from "node:buffer";

import { z } from "zod";

import {
  EXTERNAL_DRAFT_BODY_MAX_LENGTH,
  EXTERNAL_DRAFT_RECIPIENT_LIMIT,
  externalDraftFieldsSchema,
  externalDraftProviderContextSchema,
  type ExternalDraftFields,
  type ExternalDraftProviderContext
} from "../../external-drafts/schemas";
import { containsUnsafeGmailTextCodePointV1, gmailProviderContractFailV1 } from "./contract-v1";

export const GMAIL_DRAFT_BODY_MAX_LENGTH_V1 = EXTERNAL_DRAFT_BODY_MAX_LENGTH;
export const GMAIL_DRAFT_RECIPIENT_LIMIT_V1 = EXTERNAL_DRAFT_RECIPIENT_LIMIT;

const accessTokenSchema = z
  .string()
  .min(1)
  .max(8_192)
  .refine((value) => value.trim() === value)
  .refine((value) => !/\s/u.test(value))
  .refine((value) => !containsUnsafeGmailTextCodePointV1(value));
const rfcMessageIdSchema = z
  .string()
  .max(512)
  .regex(/^<[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+>$/u);

export type GmailReviewedDraftFieldsV1 = Readonly<{
  to: readonly string[];
  cc: readonly string[];
  bcc: readonly string[];
  subject: string;
  body: string;
}>;

export type GmailDraftProviderContextV1 =
  | Readonly<{ kind: "new_message" }>
  | Readonly<{
      kind: "retained_thread";
      threadId: string;
      inReplyTo: string;
      references: readonly string[];
    }>;

export interface GmailDraftCreateRequestV1 {
  readonly operation: "draft_create";
  readonly method: "POST";
  readonly url: "https://gmail.googleapis.com/gmail/v1/users/me/drafts";
  readonly headers: Readonly<{
    Accept: "application/json";
    Authorization: string;
    "Content-Type": "application/json; charset=UTF-8";
  }>;
  readonly body: string;
  readonly redirect: "error";
  readonly cache: "no-store";
}

function fail(): never {
  return gmailProviderContractFailV1("invalid_request");
}

function foldBase64(value: string): string {
  const encoded = Buffer.from(value, "utf8").toString("base64");
  return encoded.match(/.{1,76}/gu)?.join("\r\n") ?? "";
}

function encodedSubject(value: string): string {
  const chunks: string[] = [];
  let chunk = "";
  let chunkBytes = 0;
  for (const character of value) {
    const characterBytes = Buffer.byteLength(character, "utf8");
    if (chunk && chunkBytes + characterBytes > 30) {
      chunks.push(chunk);
      chunk = "";
      chunkBytes = 0;
    }
    chunk += character;
    chunkBytes += characterBytes;
  }
  if (chunk) chunks.push(chunk);
  return chunks
    .map((part) => `=?UTF-8?B?${Buffer.from(part, "utf8").toString("base64")}?=`)
    .join("\r\n ");
}

function foldListHeader(name: string, values: readonly string[], separatorValue = ", "): string {
  let result = `${name}: `;
  let currentLine = result;
  for (const [index, value] of values.entries()) {
    const separator = index === 0 ? "" : separatorValue;
    if (Buffer.byteLength(`${currentLine}${separator}${value}`, "utf8") > 900) {
      result += `${separator.trimEnd()}\r\n ${value}`;
      currentLine = ` ${value}`;
    } else {
      result += `${separator}${value}`;
      currentLine += `${separator}${value}`;
    }
  }
  return result;
}

function normalizedBody(value: string): string {
  return value.replace(/\r\n|\r|\n/gu, "\r\n");
}

function compileMime(
  fields: GmailReviewedDraftFieldsV1,
  providerContext: GmailDraftProviderContextV1
): string {
  const headers = ["MIME-Version: 1.0"];
  if (fields.to.length > 0) headers.push(foldListHeader("To", fields.to));
  if (fields.cc.length > 0) headers.push(foldListHeader("Cc", fields.cc));
  if (fields.bcc.length > 0) headers.push(foldListHeader("Bcc", fields.bcc));
  headers.push(`Subject: ${encodedSubject(fields.subject)}`);
  if (providerContext.kind === "retained_thread") {
    const references = [...providerContext.references, providerContext.inReplyTo].filter(
      (value, index, values) => values.indexOf(value) === index
    );
    headers.push(`In-Reply-To: ${providerContext.inReplyTo}`);
    headers.push(foldListHeader("References", references, " "));
  }
  headers.push("Content-Type: text/plain; charset=UTF-8");
  headers.push("Content-Transfer-Encoding: base64");
  return `${headers.join("\r\n")}\r\n\r\n${foldBase64(normalizedBody(fields.body))}\r\n`;
}

function freezeReviewedFields(fields: ExternalDraftFields): GmailReviewedDraftFieldsV1 {
  Object.freeze(fields.to);
  Object.freeze(fields.cc);
  Object.freeze(fields.bcc);
  return Object.freeze(fields);
}

function freezeProviderContext(context: ExternalDraftProviderContext): GmailDraftProviderContextV1 {
  if (context.kind === "retained_thread") Object.freeze(context.references);
  return Object.freeze(context);
}

/**
 * Parses the complete owner-reviewed draft fields without deriving content
 * from task notes, labels, attachments, or Gmail history.
 */
export function parseGmailReviewedDraftFieldsV1(input: unknown): GmailReviewedDraftFieldsV1 {
  const parsed = externalDraftFieldsSchema.safeParse(input);
  if (!parsed.success) return fail();
  return freezeReviewedFields(parsed.data);
}

/**
 * Revalidates the server-resolved context before it can influence a Gmail
 * thread or MIME header. Browser and MCP callers expose only the
 * provider-neutral association choice and never supply these identifiers.
 */
export function parseGmailDraftProviderContextV1(input: unknown): GmailDraftProviderContextV1 {
  const parsed = externalDraftProviderContextSchema.safeParse(input);
  if (!parsed.success) return fail();
  if (
    parsed.data.kind === "retained_thread" &&
    (!rfcMessageIdSchema.safeParse(parsed.data.inReplyTo).success ||
      parsed.data.references.some((reference) => !rfcMessageIdSchema.safeParse(reference).success))
  ) {
    return fail();
  }
  return freezeProviderContext(parsed.data);
}

/**
 * Compiles the sole Gmail mutation accepted in v1. There is intentionally no
 * generic Gmail request compiler and no send, update, get, list, delete,
 * message, label, watch, archive, or mailbox operation.
 */
export function compileGmailDraftCreateRequestV1(
  input: Readonly<{
    accessToken: string;
    reviewedFields: unknown;
    providerContext: unknown;
  }>
): GmailDraftCreateRequestV1 {
  const token = accessTokenSchema.safeParse(input.accessToken);
  if (!token.success) return fail();
  const fields = parseGmailReviewedDraftFieldsV1(input.reviewedFields);
  const providerContext = parseGmailDraftProviderContextV1(input.providerContext);
  const raw = Buffer.from(compileMime(fields, providerContext), "utf8").toString("base64url");
  const message =
    providerContext.kind === "retained_thread"
      ? { raw, threadId: providerContext.threadId }
      : { raw };
  return Object.freeze({
    operation: "draft_create",
    method: "POST",
    url: "https://gmail.googleapis.com/gmail/v1/users/me/drafts",
    headers: Object.freeze({
      Accept: "application/json",
      Authorization: `Bearer ${token.data}`,
      "Content-Type": "application/json; charset=UTF-8"
    }),
    body: JSON.stringify({ message }),
    redirect: "error",
    cache: "no-store"
  });
}
