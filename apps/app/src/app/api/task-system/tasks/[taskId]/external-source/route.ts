import {
  taskExternalSourceUnlinkInputSchema,
  taskIntegrationSourceDetachInputSchema,
  taskIntegrationSourcesListInputSchema
} from "@uredan/application";
import { z } from "zod";

import { getBrowserWorkSourceApplication } from "@/lib/work-source-application-server";
import { noStoreWorkSourceResponse, workSourceRouteError } from "@/lib/work-source-route";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

type RouteContext = { params: Promise<{ taskId: string }> };

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const runtime = await getBrowserWorkSourceApplication(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.gmailRead,
      ownerId: runtime.ownerId
    });
    const input = taskIntegrationSourcesListInputSchema.parse({
      taskId: (await context.params).taskId
    });
    const output = await runtime.application.listTaskSources(runtime.principal, input);
    return noStoreWorkSourceResponse(Response.json(output));
  } catch (error) {
    return workSourceRouteError(error);
  }
}

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const runtime = await getBrowserWorkSourceApplication(request.headers);
    const taskId = z.uuid().parse((await context.params).taskId);
    const body = await request.json();
    if (
      typeof body === "object" &&
      body !== null &&
      Object.prototype.hasOwnProperty.call(body, "linkId")
    ) {
      await enforceRateLimit({
        request,
        policy: rateLimitPolicies.gmailMutation,
        ownerId: runtime.ownerId
      });
      const input = taskIntegrationSourceDetachInputSchema.parse({ ...(body as object), taskId });
      const output = await runtime.application.detachTaskSource(runtime.principal, input);
      return noStoreWorkSourceResponse(Response.json(output));
    }
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarMutation,
      ownerId: runtime.ownerId
    });
    const input = taskExternalSourceUnlinkInputSchema.parse({ ...(body as object), taskId });
    const output = await runtime.application.unlink(runtime.principal, input);
    return noStoreWorkSourceResponse(Response.json(output));
  } catch (error) {
    return workSourceRouteError(error);
  }
}
