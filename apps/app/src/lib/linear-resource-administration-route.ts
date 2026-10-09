import {
  linearPauseUpdateInputV1Schema,
  linearScopeUpdateInputV1Schema
} from "@uredan/application";

import { assertSameOrigin } from "./http";
import { linearRouteError, linearSession, noStoreLinearResponse } from "./linear-integration-route";
import { LinearIntegrationServiceError } from "./linear-integration-service";
import { createLinearResourceAdministrationService } from "./linear-resource-administration-service";
import { enforceRateLimit, rateLimitPolicies } from "./rate-limit";
import { withRouteTelemetry } from "./route-telemetry";

type Operation = "scope.read" | "scope.update" | "pause.update" | "catalog.read";
type RouteContext = { params: Promise<{ accountId: string }> };

async function boundedBody(request: Request): Promise<unknown> {
  const maximum = 65_536;
  const length = request.headers.get("content-length");
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json" ||
    !request.body ||
    (length && /^\d+$/.test(length) && Number(length) > maximum)
  )
    throw new LinearIntegrationServiceError("invalid_request");
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let timeout: ReturnType<typeof setTimeout>;
  const expired = new Promise<never>((_, reject) => {
    timeout = setTimeout(
      () => reject(new LinearIntegrationServiceError("invalid_request")),
      10_000
    );
  });
  let bytes = 0;
  let body = "";
  try {
    for (;;) {
      const chunk = await Promise.race([reader.read(), expired]);
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maximum) throw new LinearIntegrationServiceError("invalid_request");
      body += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch {
    throw new LinearIntegrationServiceError("invalid_request");
  } finally {
    clearTimeout(timeout!);
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function catalogQuery(request: Request) {
  const search = new URL(request.url).searchParams;
  const allowed = new Set(["teamIds", "teamSearch", "projectSearch"]);
  if (
    [...search.keys()].some((key) => !allowed.has(key) || search.getAll(key).length !== 1) ||
    [...search.values()].some((value) => value.length > 4_096)
  )
    throw new LinearIntegrationServiceError("invalid_request");
  return {
    teamIds: search.has("teamIds") ? search.get("teamIds")!.split(",") : [],
    ...(search.has("teamSearch") ? { teamSearch: search.get("teamSearch")! } : {}),
    ...(search.has("projectSearch") ? { projectSearch: search.get("projectSearch")! } : {})
  };
}

export function createLinearResourceAdministrationRoute(operation: Operation, route: string) {
  async function handle(request: Request, context: RouteContext): Promise<Response> {
    try {
      const mutation = operation.endsWith("update");
      if (mutation) assertSameOrigin(request);
      const session = await linearSession(request.headers);
      await enforceRateLimit({
        request,
        ownerId: session.ownerId,
        policy: mutation ? rateLimitPolicies.linearMutation : rateLimitPolicies.linearRead
      });
      const { accountId } = await context.params;
      const service = createLinearResourceAdministrationService();
      let result: unknown;
      if (operation === "catalog.read")
        result = await service.catalog(session.ownerId, { accountId, ...catalogQuery(request) });
      else if (operation === "scope.read") {
        if (new URL(request.url).search) throw new LinearIntegrationServiceError("invalid_request");
        result = await service.scope(session.ownerId, { accountId }, !session.canWrite);
      } else if (operation === "scope.update") {
        const input = linearScopeUpdateInputV1Schema
          .omit({ accountId: true })
          .safeParse(await boundedBody(request));
        if (!input.success) throw new LinearIntegrationServiceError("invalid_request");
        result = await service.updateScope(
          session.ownerId,
          { ...input.data, accountId },
          session.canWrite
        );
      } else {
        const input = linearPauseUpdateInputV1Schema
          .omit({ accountId: true })
          .safeParse(await boundedBody(request));
        if (!input.success) throw new LinearIntegrationServiceError("invalid_request");
        result = await service.updatePause(
          session.ownerId,
          { ...input.data, accountId },
          session.canWrite
        );
      }
      return noStoreLinearResponse(Response.json(result));
    } catch (error) {
      return linearRouteError(error);
    }
  }
  return withRouteTelemetry({ route, noStore: true }, handle);
}
