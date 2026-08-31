import { EXTERNAL_DRAFT_PAYLOAD_MAX_BYTES } from "@uredan/application";

import { BoundedRequestBodyError, boundedRequestText } from "./bounded-request-body";
import { taskSystemRouteError } from "./task-system-server";

export async function readExternalDraftRequest(request: Request): Promise<unknown> {
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") throw new BoundedRequestBodyError();
  try {
    return JSON.parse(
      await boundedRequestText(request, EXTERNAL_DRAFT_PAYLOAD_MAX_BYTES)
    ) as unknown;
  } catch (error) {
    if (error instanceof BoundedRequestBodyError) throw error;
    throw new BoundedRequestBodyError();
  }
}

export function externalDraftRouteError(error: unknown): Response {
  if (error instanceof BoundedRequestBodyError) {
    return Response.json(
      { error: "The request was not valid.", code: "invalid_request" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }
  return taskSystemRouteError(error);
}
