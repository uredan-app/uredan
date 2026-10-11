import {
  ApplicationError,
  externalIssueOperationV1InputSchema,
  externalIssueOperationV1OutputSchema,
  externalIssuePendingReadV1InputSchema,
  externalIssuePendingReadV1OutputSchema,
  externalIssuePublishV1InputSchema,
  externalIssuePublishV2InputSchema,
  type ExternalIssueCapabilityId
} from "@uredan/application";
import { z } from "zod";

import { BoundedRequestBodyError, boundedRequestText } from "./bounded-request-body";
import { assertSameOrigin } from "./http";
import { getBrowserExternalIssueApplication } from "./external-issue-application-server";
import { externalDraftRouteError } from "./external-draft-route";
import { enforceRateLimit, rateLimitPolicies } from "./rate-limit";
import { annotateRouteTelemetry, annotateRouteTelemetryOwner } from "./route-telemetry";

async function readExternalIssueRequest(request: Request): Promise<unknown> {
  if (
    request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !==
    "application/json"
  )
    throw new BoundedRequestBodyError();
  try {
    return JSON.parse(await boundedRequestText(request, 64 * 1_024));
  } catch {
    throw new BoundedRequestBodyError();
  }
}

type Context = { params: Promise<{ taskId: string; operationId?: string }> };
export async function externalIssueRoute(
  id: ExternalIssueCapabilityId,
  request: Request,
  context: Context
) {
  let publicationInput: z.output<typeof externalIssuePublishV2InputSchema> | undefined;
  try {
    // Correlate a canonical no-send error to this one v2 invocation, including
    // authentication/limiting failures. Parsing is bounded and performs no I/O.
    if (id === "external_issues.publish_v2") {
      assertSameOrigin(request);
      const params = await context.params;
      const body = await readExternalIssueRequest(request);
      publicationInput = externalIssuePublishV2InputSchema.parse({
        ...(body && typeof body === "object" && !Array.isArray(body) ? body : {}),
        taskId: z.uuid().parse(params.taskId)
      });
    }
    const publishing = id === "external_issues.publish_v1" || id === "external_issues.publish_v2";
    const mutation = publishing || id === "external_issues.recover_v1";
    if (mutation) assertSameOrigin(request);
    const runtime = await getBrowserExternalIssueApplication(request.headers);
    annotateRouteTelemetryOwner(runtime.ownerId);
    annotateRouteTelemetry({ provider: "linear", phase: "issue_publication" });
    if (mutation)
      await enforceRateLimit({
        request,
        policy: rateLimitPolicies.taskMutation,
        ownerId: runtime.ownerId
      });
    const params = await context.params;
    let input: unknown;
    if (publishing) {
      if (publicationInput) input = publicationInput;
      else {
        const body = await readExternalIssueRequest(request);
        input = externalIssuePublishV1InputSchema.parse({
          ...(body && typeof body === "object" && !Array.isArray(body) ? body : {}),
          taskId: z.uuid().parse(params.taskId)
        });
      }
    } else if (id === "external_issues.pending_read_v1") {
      input = externalIssuePendingReadV1InputSchema.parse({
        provider: "linear",
        taskId: params.taskId
      });
    } else {
      // Recovery has no editable provider fields and never accepts a supplied
      // result, credentials, owner, recovery UUID or conformance digest.
      if (mutation)
        z.object({})
          .strict()
          .parse(await readExternalIssueRequest(request));
      input = externalIssueOperationV1InputSchema.parse({
        provider: "linear",
        taskId: params.taskId,
        operationId: params.operationId
      });
    }
    const output = (
      id === "external_issues.pending_read_v1"
        ? externalIssuePendingReadV1OutputSchema
        : externalIssueOperationV1OutputSchema
    ).safeParse(
      await (id === "external_issues.publish_v2"
        ? runtime.applicationV2.execute(id, runtime.principal, input)
        : runtime.application.execute(id, runtime.principal, input))
    );
    if (!output.success)
      throw new ApplicationError("UNAVAILABLE", "Issue publication is temporarily unavailable.");
    return Response.json(output.data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = externalDraftRouteError(error);
    // The coordinator contains every provider attempt and returns its durable
    // receipt, including ambiguity. These canonical 4xx failures precede any
    // attempt by this invocation. This is never an absence/404 recovery proof
    // or permission to resend an already submitted operation UUID.
    if (publicationInput && [400, 401, 403, 404, 409, 429].includes(response.status)) {
      return Response.json(
        {
          ...(await response.json()),
          publicationRequest: {
            version: 2,
            taskId: publicationInput.taskId,
            operationId: publicationInput.operationId,
            disposition: "not_dispatched"
          }
        },
        { status: response.status, headers: response.headers }
      );
    }
    return response;
  }
}
