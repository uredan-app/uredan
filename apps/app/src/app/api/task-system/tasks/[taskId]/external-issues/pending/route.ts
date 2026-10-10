import { externalIssueRoute } from "@/lib/external-issue-route";
import { withRouteTelemetry } from "@/lib/route-telemetry";

export const GET = withRouteTelemetry(
  { route: "/api/task-system/tasks/[taskId]/external-issues/pending", noStore: true },
  (request: Request, context: { params: Promise<{ taskId: string }> }) =>
    externalIssueRoute("external_issues.pending_read_v1", request, context)
);
