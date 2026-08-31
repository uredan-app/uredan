import { externalDraftPreviewInputSchema } from "@uredan/application";
import { z } from "zod";

import { getBrowserExternalDraftApplication } from "@/lib/external-draft-application-server";
import { externalDraftRouteError, readExternalDraftRequest } from "@/lib/external-draft-route";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import {
  annotateRouteTelemetry,
  annotateRouteTelemetryOwner,
  withRouteTelemetry
} from "@/lib/route-telemetry";

type RouteContext = { params: Promise<{ taskId: string }> };

async function handlePost(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const runtime = await getBrowserExternalDraftApplication(request.headers);
    annotateRouteTelemetryOwner(runtime.ownerId);
    annotateRouteTelemetry({ provider: "gmail", phase: "draft_preview" });
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.taskMutation,
      ownerId: runtime.ownerId
    });
    const body = await readExternalDraftRequest(request);
    const input = externalDraftPreviewInputSchema.parse({
      ...(body && typeof body === "object" ? body : {}),
      taskId: z.uuid().parse((await context.params).taskId)
    });
    const output = await runtime.application.preview(runtime.principal, input);
    return Response.json(output, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return externalDraftRouteError(error);
  }
}

export const POST = withRouteTelemetry(
  {
    route: "/api/task-system/tasks/[taskId]/external-draft/preview",
    noStore: true
  },
  handlePost
);
