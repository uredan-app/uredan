import { AsyncLocalStorage } from "node:async_hooks";

import { routeError } from "./http";
import {
  recordRouteTelemetry,
  resolveRequestId,
  telemetryErrorCode,
  type TelemetryDetail,
  type TelemetryErrorCode
} from "./telemetry";

export const REQUEST_ID_HEADER = "x-request-id";

interface RouteTelemetryScope {
  detail: TelemetryDetail;
  ownerId: string | null;
}

const scope = new AsyncLocalStorage<RouteTelemetryScope>();

/**
 * Adds bounded fields to the record the surrounding route emits. Values are
 * still filtered by the telemetry allowlist, so a handler cannot widen the
 * privacy contract by annotating.
 */
export function annotateRouteTelemetry(detail: TelemetryDetail): void {
  const active = scope.getStore();
  if (!active) return;
  Object.assign(active.detail, detail);
}

/** Correlates a record with one owner as a keyed hash, never as an identity. */
export function annotateRouteTelemetryOwner(ownerId: string | null): void {
  const active = scope.getStore();
  if (active) active.ownerId = ownerId;
}

export interface RouteTelemetryOptions {
  /** The stable route template, used as the alert and dashboard dimension. */
  route: string;
  /** The Vercel Cron Job name, present only on scheduled routes. */
  job?: string;
  /**
   * Skips the success record for a high-frequency probe. Rejections, failures,
   * and unavailability are always recorded.
   */
  quietSuccess?: boolean;
  /** Marks every response, including a failure, as uncacheable. */
  noStore?: boolean;
}

export type RouteHandler<TArgs extends unknown[]> = (
  request: Request,
  ...args: TArgs
) => Promise<Response> | Response;

function decorate(response: Response, requestId: string, noStore: boolean): Response {
  const apply = (headers: Headers) => {
    headers.set(REQUEST_ID_HEADER, requestId);
    if (noStore) headers.set("Cache-Control", "no-store");
  };

  try {
    apply(response.headers);
    return response;
  } catch {
    const headers = new Headers(response.headers);
    apply(headers);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers
    });
  }
}

/**
 * Wraps a route handler so every outcome produces one correlated, structured,
 * content-free record and every response carries its request ID.
 */
export function withRouteTelemetry<TArgs extends unknown[]>(
  options: RouteTelemetryOptions,
  handler: RouteHandler<TArgs>
): (request: Request, ...args: TArgs) => Promise<Response> {
  return async (request: Request, ...args: TArgs): Promise<Response> => {
    const startedAt = Date.now();
    const requestId = resolveRequestId(request);
    const active: RouteTelemetryScope = { detail: {}, ownerId: null };
    let errorCode: TelemetryErrorCode | null = null;

    let response: Response;
    try {
      response = await scope.run(active, async () => handler(request, ...args));
    } catch (error) {
      response = routeError(error, { logUnexpected: false });
      errorCode = telemetryErrorCode(error, response.status);
    }

    if (!options.quietSuccess || response.status >= 400) {
      recordRouteTelemetry({
        route: options.route,
        method: request.method,
        requestId,
        status: response.status,
        durationMs: Date.now() - startedAt,
        errorCode,
        ownerId: active.ownerId,
        detail: options.job ? { ...active.detail, job: options.job } : active.detail
      });
    }

    return decorate(response, requestId, options.noStore === true);
  };
}
