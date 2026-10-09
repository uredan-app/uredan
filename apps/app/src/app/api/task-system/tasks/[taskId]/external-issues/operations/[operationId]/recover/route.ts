import { externalIssueRoute } from "@/lib/external-issue-route";
import { withRouteTelemetry } from "@/lib/route-telemetry";

export const POST = withRouteTelemetry(
  {
    route: "/api/task-system/tasks/[taskId]/external-issues/operations/[operationId]/recover",
    noStore: true
  },
  (request, context: { params: Promise<{ taskId: string; operationId: string }> }) =>
    externalIssueRoute("external_issues.recover_v1", request, context)
);
