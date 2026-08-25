import { workSourceAvailableListV2InputSchema } from "@uredan/application";

import { getBrowserWorkSourceApplication } from "@/lib/work-source-application-server";
import { noStoreWorkSourceResponse, workSourceRouteError } from "@/lib/work-source-route";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

export async function GET(request: Request): Promise<Response> {
  try {
    const runtime = await getBrowserWorkSourceApplication(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarRead,
      ownerId: runtime.ownerId
    });
    const search = new URL(request.url).searchParams;
    const accepted = new Set([
      "query",
      "provider",
      "connectionId",
      "sourceOrganization",
      "sourceContainer",
      "itemKind",
      "lifecycleState",
      "relationship",
      "updatedAfter",
      "pageSize",
      "cursor"
    ]);
    if ([...search.keys()].some((key) => !accepted.has(key))) {
      throw new Error("Unsupported query parameter.");
    }
    const input = workSourceAvailableListV2InputSchema.parse({
      query: search.get("query") ?? undefined,
      provider: search.get("provider") ?? undefined,
      connectionId: search.get("connectionId") ?? undefined,
      sourceOrganization: search.get("sourceOrganization") ?? undefined,
      sourceContainer: search.get("sourceContainer") ?? undefined,
      itemKind: search.get("itemKind") ?? undefined,
      lifecycleState: search.get("lifecycleState") ?? undefined,
      relationship: search.get("relationship") ?? undefined,
      updatedAfter: search.get("updatedAfter") ?? undefined,
      pageSize: search.has("pageSize") ? Number(search.get("pageSize")) : undefined,
      cursor: search.get("cursor") ?? undefined
    });
    const output = await runtime.application.listAvailableV2(runtime.principal, input);
    return noStoreWorkSourceResponse(Response.json(output));
  } catch (error) {
    return workSourceRouteError(error);
  }
}
