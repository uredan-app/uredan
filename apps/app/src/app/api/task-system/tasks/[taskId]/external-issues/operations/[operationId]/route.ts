import { externalIssueRoute } from "@/lib/external-issue-route";
import { withRouteTelemetry } from "@/lib/route-telemetry";

export const GET = withRouteTelemetry(
  {
    route: "/api/task-system/tasks/[taskId]/external-issues/operations/[operationId]",
    noStore: true
  },
  (request, context: { params: Promise<{ taskId: string; operationId: string }> }) =>
    externalIssueRoute("external_issues.operation_read_v1", request, context)
);
