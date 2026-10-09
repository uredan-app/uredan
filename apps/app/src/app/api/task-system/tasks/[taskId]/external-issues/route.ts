import { externalIssueRoute } from "@/lib/external-issue-route";
import { withRouteTelemetry } from "@/lib/route-telemetry";

export const POST = withRouteTelemetry(
  { route: "/api/task-system/tasks/[taskId]/external-issues", noStore: true },
  (request, context: { params: Promise<{ taskId: string }> }) =>
    externalIssueRoute("external_issues.publish_v1", request, context)
);
