import { sql, type SQLWrapper } from "drizzle-orm";

import { linearIssuePublications } from "../schema";

/** A pending exact publication identity cannot be captured into another task.
 * Completed receipts do not retain this hold: active source links govern them,
 * and explicit unlink may make a completed issue available for capture again. */
export function linearPublicationBlocksCapture(
  ownerId: string,
  resource: {
    workspaceId: string | SQLWrapper;
    kind: string | SQLWrapper;
    issueId: string | SQLWrapper;
  }
) {
  return sql`exists (
    select 1 from ${linearIssuePublications} publication
    where publication.owner_id=${ownerId}::uuid
      and publication.workspace_id::text=${resource.workspaceId}
      and ${resource.kind}='issue'
      and coalesce(publication.issue_id,publication.recovery_issue_id)::text=${resource.issueId}
      and publication.state in ('dispatching','creation_uncertain','provider_acknowledged')
  )`;
}
