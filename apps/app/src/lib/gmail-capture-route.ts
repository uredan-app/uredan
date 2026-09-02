import { GmailCaptureServiceError, type GmailCaptureService } from "./gmail-capture-service";
import { BoundedRequestBodyError, boundedRequestText } from "./bounded-request-body";
import { noStoreGmailResponse } from "./gmail-integration-route";

export function gmailCaptureRouteError(error: unknown): Response {
  if (error instanceof GmailCaptureServiceError) {
    const status = {
      account_not_connected: 403,
      conflict: 409,
      invalid_request: 400,
      permission_required: 403,
      read_only: 403,
      rate_limited: 429,
      unauthorized: 401,
      unavailable: 503
    }[error.code];
    const message =
      error.code === "account_not_connected"
        ? "Connect this Gmail account in Uredan before adding the message."
        : error.code === "permission_required"
          ? "Reconnect this Gmail account before adding the message."
          : error.code === "read_only"
            ? "Gmail capture is unavailable while Uredan is read-only."
            : error.code === "invalid_request"
              ? "The current Gmail message could not be validated."
              : error.code === "conflict"
                ? "This Gmail capture changed. Reopen the message and try again."
                : error.code === "rate_limited"
                  ? "Uredan is receiving too many Gmail capture requests. Try again shortly."
                  : error.code === "unauthorized"
                    ? "The Gmail add-on identity could not be verified."
                    : "Gmail capture is temporarily unavailable.";
    return noStoreGmailResponse(
      Response.json(
        { code: error.code, error: message },
        {
          status,
          headers:
            error.code === "rate_limited" && error.retryAfterSeconds !== null
              ? { "Retry-After": String(error.retryAfterSeconds) }
              : undefined
        }
      )
    );
  }
  return noStoreGmailResponse(
    Response.json({ error: "Gmail capture is temporarily unavailable." }, { status: 503 })
  );
}

export async function handleGmailCaptureRequest(
  request: Request,
  service: GmailCaptureService
): Promise<Response> {
  try {
    if (
      !/^application\/json(?:\s*;\s*charset=utf-8)?$/iu.test(
        request.headers.get("content-type") ?? ""
      )
    ) {
      throw new GmailCaptureServiceError("invalid_request");
    }
    let body: unknown;
    try {
      body = JSON.parse(await boundedRequestText(request, 16_384)) as unknown;
    } catch (error) {
      if (!(error instanceof BoundedRequestBodyError) && !(error instanceof SyntaxError)) {
        throw error;
      }
      throw new GmailCaptureServiceError("invalid_request");
    }
    const result = await service.capture({
      authorizationHeader: request.headers.get("authorization"),
      body
    });
    return noStoreGmailResponse(
      Response.json(result, { status: result.result === "created" ? 201 : 200 })
    );
  } catch (error) {
    return gmailCaptureRouteError(error);
  }
}
