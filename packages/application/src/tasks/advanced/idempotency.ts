import { z } from "zod";

import { idempotencyKeySchema } from "./shared";

export const operationNameSchema = z.string().regex(/^[a-z][a-z0-9_.-]{2,99}$/);
export const operationFingerprintSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{16,256}$/, "Expected an opaque operation digest.");

export const idempotencyRequestSchema = z
  .object({
    key: idempotencyKeySchema,
    operation: operationNameSchema,
    fingerprint: operationFingerprintSchema
  })
  .strict();

export type IdempotencyRequest = z.output<typeof idempotencyRequestSchema>;

export type IdempotencyReceipt<TResult> = Readonly<
  IdempotencyRequest & {
    result: TResult;
  }
>;

export type IdempotencyDecision<TResult> =
  | Readonly<{ kind: "apply"; request: IdempotencyRequest }>
  | Readonly<{ kind: "replay"; receipt: IdempotencyReceipt<TResult> }>
  | Readonly<{
      kind: "conflict";
      key: string;
      existingOperation: string;
      requestedOperation: string;
    }>;

export type IdempotencyDigestPort = Readonly<{
  digest(canonicalRequest: string): string;
}>;

function canonicalize(value: unknown, seen: Set<object>): string {
  if (value === null) return "null";

  switch (typeof value) {
    case "boolean":
    case "string":
      return JSON.stringify(value);
    case "number":
      if (!Number.isFinite(value))
        throw new TypeError("Idempotency payload numbers must be finite.");
      return Object.is(value, -0) ? "0" : JSON.stringify(value);
    case "object": {
      if (seen.has(value)) throw new TypeError("Idempotency payloads cannot contain cycles.");
      const prototype = Object.getPrototypeOf(value);
      if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
        throw new TypeError("Idempotency payloads must contain only plain JSON objects.");
      }
      seen.add(value);
      try {
        if (Array.isArray(value)) {
          return `[${value.map((item) => canonicalize(item, seen)).join(",")}]`;
        }

        const record = value as Record<string, unknown>;
        const entries = Object.keys(record)
          .filter((key) => record[key] !== undefined)
          .sort()
          .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key], seen)}`);
        return `{${entries.join(",")}}`;
      } finally {
        seen.delete(value);
      }
    }
    default:
      throw new TypeError("Idempotency payloads must contain only JSON-compatible values.");
  }
}

export function canonicalizeOperation(operation: string, payload: unknown): string {
  return `${operationNameSchema.parse(operation)}\n${canonicalize(payload, new Set())}`;
}

export function fingerprintOperation(
  operation: string,
  payload: unknown,
  digest: IdempotencyDigestPort
): string {
  return operationFingerprintSchema.parse(digest.digest(canonicalizeOperation(operation, payload)));
}

export function decideIdempotency<TResult>(
  requestValue: unknown,
  receipt: IdempotencyReceipt<TResult> | null
): IdempotencyDecision<TResult> {
  const request = idempotencyRequestSchema.parse(requestValue);
  if (!receipt) return { kind: "apply", request };

  const existing = idempotencyRequestSchema.parse({
    key: receipt.key,
    operation: receipt.operation,
    fingerprint: receipt.fingerprint
  });
  if (
    existing.key === request.key &&
    existing.operation === request.operation &&
    existing.fingerprint === request.fingerprint
  ) {
    return { kind: "replay", receipt };
  }

  return {
    kind: "conflict",
    key: request.key,
    existingOperation: existing.operation,
    requestedOperation: request.operation
  };
}

export function createIdempotencyReceipt<TResult>(
  requestValue: unknown,
  result: TResult
): IdempotencyReceipt<TResult> {
  return {
    ...idempotencyRequestSchema.parse(requestValue),
    result
  };
}
