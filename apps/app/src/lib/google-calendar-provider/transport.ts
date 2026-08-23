import { z } from "zod";

import { GoogleCalendarProviderError, type ProviderFetch } from "./contracts";

export const GOOGLE_PROVIDER_REQUEST_TIMEOUT_MILLISECONDS = 4_000;
export const GOOGLE_PROVIDER_RESPONSE_LIMIT_BYTES = 10 * 1024 * 1024;

const googleProviderErrorSchema = z
  .object({
    error: z.union([
      z.string().trim().min(1).max(100),
      z
        .object({
          errors: z
            .array(z.object({ reason: z.string().trim().min(1).max(100) }).passthrough())
            .max(10)
            .optional()
        })
        .passthrough()
    ])
  })
  .passthrough();

export function providerRequest(
  fetchProvider: ProviderFetch,
  input: string | URL | Request,
  init?: RequestInit,
  timeoutMilliseconds = GOOGLE_PROVIDER_REQUEST_TIMEOUT_MILLISECONDS
): Promise<Response> {
  if (
    !Number.isSafeInteger(timeoutMilliseconds) ||
    timeoutMilliseconds < 1 ||
    timeoutMilliseconds > 30_000
  ) {
    throw new GoogleCalendarProviderError(
      "invalid_configuration",
      "The provider request timeout is invalid."
    );
  }
  const timeout = AbortSignal.timeout(timeoutMilliseconds);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetchProvider(input, { ...init, signal });
}

export function formBody(values: Record<string, string>): URLSearchParams {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) body.set(key, value);
  return body;
}

export async function providerJson(response: Response): Promise<unknown> {
  try {
    const contentLength = response.headers.get("content-length");
    if (contentLength && Number(contentLength) > GOOGLE_PROVIDER_RESPONSE_LIMIT_BYTES) {
      throw new Error("Provider response exceeded the accepted size.");
    }
    if (!response.body) throw new Error("Provider response did not contain a body.");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.byteLength;
      if (length > GOOGLE_PROVIDER_RESPONSE_LIMIT_BYTES) {
        await reader.cancel();
        throw new Error("Provider response exceeded the accepted size.");
      }
      chunks.push(result.value);
    }
    const value = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      value.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(value)) as unknown;
  } catch (error) {
    throw new GoogleCalendarProviderError(
      "provider_response",
      "Google Calendar returned an unreadable response.",
      { cause: error }
    );
  }
}

export async function providerResponseError(response: Response, operation: string): Promise<never> {
  if (response.status === 410) {
    throw new GoogleCalendarProviderError(
      "sync_token_gone",
      "The Google Calendar sync token is no longer valid."
    );
  }
  if (response.status === 429) {
    throw new GoogleCalendarProviderError(
      "rate_limited",
      "Google Calendar temporarily limited synchronization."
    );
  }
  let reasons: string[] = [];
  try {
    const parsed = googleProviderErrorSchema.safeParse(await providerJson(response));
    if (parsed.success) {
      reasons =
        typeof parsed.data.error === "string"
          ? [parsed.data.error]
          : (parsed.data.error.errors ?? []).map(({ reason }) => reason);
    }
  } catch {
    // Status plus an allowlisted reason is the only accepted error classification input.
  }
  if (
    reasons.some((reason) =>
      ["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded"].includes(reason)
    )
  ) {
    throw new GoogleCalendarProviderError(
      "rate_limited",
      "Google Calendar temporarily limited synchronization."
    );
  }
  if (
    response.status === 401 ||
    reasons.some((reason) =>
      ["invalid_grant", "authError", "insufficientPermissions"].includes(reason)
    )
  ) {
    throw new GoogleCalendarProviderError("invalid_grant", `${operation} could not be completed.`);
  }
  throw new GoogleCalendarProviderError(
    "provider_response",
    `${operation} could not be completed.`
  );
}

export function providerDisplayText(value: string, fallback: string): string {
  let accepted = "";
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    if (codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f)) {
      accepted += " ";
      continue;
    }
    if (
      codePoint === 0x061c ||
      codePoint === 0x200b ||
      codePoint === 0x200e ||
      codePoint === 0x200f ||
      (codePoint >= 0x202a && codePoint <= 0x202e) ||
      (codePoint >= 0x2060 && codePoint <= 0x206f) ||
      codePoint === 0xfeff
    ) {
      continue;
    }
    accepted += character;
  }
  const normalized = accepted.replace(/\s+/g, " ").trim();
  return normalized || fallback;
}

export function equalTokenValue(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

import { timingSafeEqual } from "node:crypto";
