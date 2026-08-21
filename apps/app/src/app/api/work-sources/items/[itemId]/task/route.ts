import { workItemCreateTaskInputSchema } from "@uredan/application";
import { z } from "zod";

import { getBrowserWorkSourceApplication } from "@/lib/work-source-application-server";
import { noStoreWorkSourceResponse, workSourceRouteError } from "@/lib/work-source-route";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

type RouteContext = { params: Promise<{ itemId: string }> };

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const runtime = await getBrowserWorkSourceApplication(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarMutation,
      ownerId: runtime.ownerId
    });
    const itemId = z.uuid().parse((await context.params).itemId);
    const body = await request.json();
    const input = workItemCreateTaskInputSchema.parse({ ...(body as object), itemId });
    const output = await runtime.application.createTask(runtime.principal, input);
    return noStoreWorkSourceResponse(
      Response.json(output, { status: output.result === "created" ? 201 : 200 })
    );
  } catch (error) {
    return workSourceRouteError(error);
  }
}
