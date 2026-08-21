import { z } from "zod";

export const applicationErrorCodeSchema = z.enum([
  "AUTHENTICATION_REQUIRED",
  "PERMISSION_DENIED",
  "INVALID_INPUT",
  "NOT_FOUND",
  "READ_ONLY",
  "CONFLICT",
  "RATE_LIMITED",
  "UNAVAILABLE",
  "INTERNAL"
]);

export type ApplicationErrorCode = z.output<typeof applicationErrorCodeSchema>;

export interface ApplicationErrorOptions {
  retryAfterSeconds?: number;
  cause?: unknown;
  details?: Readonly<Record<string, unknown>>;
}

/**
 * A transport-safe domain failure. Messages are deliberately content-free so
 * an adapter can return them without disclosing another owner's records or a
 * raw database/provider exception.
 */
export class ApplicationError extends Error {
  readonly code: ApplicationErrorCode;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly retryAfterSeconds?: number;

  constructor(
    code: ApplicationErrorCode,
    message: string,
    optionsOrDetails: ApplicationErrorOptions | Readonly<Record<string, unknown>> = {}
  ) {
    const isOptions =
      "retryAfterSeconds" in optionsOrDetails ||
      "cause" in optionsOrDetails ||
      "details" in optionsOrDetails;
    const options = isOptions ? (optionsOrDetails as ApplicationErrorOptions) : {};
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ApplicationError";
    this.code = code;
    this.details = isOptions
      ? options.details
      : (optionsOrDetails as Readonly<Record<string, unknown>>);
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export function invalidInputError(cause?: unknown): ApplicationError {
  return new ApplicationError("INVALID_INPUT", "The request did not match the capability schema.", {
    cause
  });
}

export function taskNotFoundError(): ApplicationError {
  return new ApplicationError("NOT_FOUND", "The task was not found.");
}

export const notFoundError = taskNotFoundError;

export function conflictError(
  message = "The task list changed. Read the current list and try again."
): ApplicationError {
  return new ApplicationError("CONFLICT", message);
}

export function readOnlyError(): ApplicationError {
  return new ApplicationError(
    "READ_ONLY",
    "Your planner is read-only. Choose a plan to continue making task changes."
  );
}

export function permissionDeniedError(): ApplicationError {
  return new ApplicationError(
    "PERMISSION_DENIED",
    "The connection does not have the required scope."
  );
}

export function rateLimitedError(retryAfterSeconds: number): ApplicationError {
  return new ApplicationError("RATE_LIMITED", "Too many requests. Try again later.", {
    retryAfterSeconds
  });
}

export function unavailableError(
  message = "The requested service is temporarily unavailable."
): ApplicationError {
  return new ApplicationError("UNAVAILABLE", message);
}

export function normalizeApplicationError(error: unknown): ApplicationError {
  if (error instanceof ApplicationError) return error;
  if (error instanceof z.ZodError) return invalidInputError(error);
  return new ApplicationError("INTERNAL", "The operation could not be completed.", {
    cause: error
  });
}
