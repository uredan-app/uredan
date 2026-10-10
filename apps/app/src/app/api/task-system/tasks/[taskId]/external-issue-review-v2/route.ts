import {
  ApplicationError,
  issueReviewPrepareV2InputSchema,
  issueReviewPrepareV2OutputSchema
} from "@uredan/application";
import { z } from "zod";

import { BoundedRequestBodyError, boundedRequestText } from "@/lib/bounded-request-body";
import { externalDraftRouteError } from "@/lib/external-draft-route";
import { assertSameOrigin } from "@/lib/http";
import { getBrowserIssueReviewApplication } from "@/lib/issue-review-application-server";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import {
  annotateRouteTelemetry,
  annotateRouteTelemetryOwner,
  withRouteTelemetry
} from "@/lib/route-telemetry";

async function handlePost(request: Request, context: { params: Promise<{ taskId: string }> }) {
  try {
    assertSameOrigin(request);
    const runtime = await getBrowserIssueReviewApplication(request.headers);
    annotateRouteTelemetryOwner(runtime.ownerId);
    annotateRouteTelemetry({ provider: "linear", phase: "issue_review" });
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.taskMutation,
      ownerId: runtime.ownerId
    });
    if (
      request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !==
      "application/json"
    )
      throw new BoundedRequestBodyError();
    let body: unknown;
    try {
      body = JSON.parse(await boundedRequestText(request, 64 * 1_024));
    } catch {
      throw new BoundedRequestBodyError();
    }
    const input = issueReviewPrepareV2InputSchema.parse({
      ...(body && typeof body === "object" && !Array.isArray(body) ? body : {}),
      taskId: z.uuid().parse((await context.params).taskId)
    });
    const output = issueReviewPrepareV2OutputSchema.safeParse(
      await runtime.applicationV2.prepare(runtime.principal, input)
    );
    if (!output.success)
      throw new ApplicationError("UNAVAILABLE", "Issue preparation is temporarily unavailable.");
    return Response.json(output.data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return externalDraftRouteError(error);
  }
}
export const POST = withRouteTelemetry(
  { route: "/api/task-system/tasks/[taskId]/external-issue-review-v2", noStore: true },
  handlePost
);
