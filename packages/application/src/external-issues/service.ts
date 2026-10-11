import { createExternalIssueCore } from "./core";
import type { ExternalIssueApplicationPorts } from "./ports";
import {
  externalIssuePublishV1InputSchema,
  externalIssueRequestDigestV1,
  type ExternalIssueCapabilityId
} from "./schemas";

/** Frozen v1 review/dispatch semantics. A v2 handle is never v1 authority. */
export function createExternalIssueApplication(ports: ExternalIssueApplicationPorts) {
  const core = createExternalIssueCore(ports, {
    input: externalIssuePublishV1InputSchema,
    requestDigest: externalIssueRequestDigestV1
  });
  return {
    ...core,
    execute(
      id: Exclude<ExternalIssueCapabilityId, "external_issues.publish_v2">,
      principal: Parameters<typeof core.publish>[0],
      value: unknown
    ) {
      switch (id) {
        case "external_issues.pending_read_v1":
          return core.readPending(principal, value);
        case "external_issues.publish_v1":
          return core.publish(principal, value);
        case "external_issues.operation_read_v1":
          return core.read(principal, value);
        case "external_issues.recover_v1":
          return core.recover(principal, value);
      }
    }
  };
}
export type ExternalIssueApplication = ReturnType<typeof createExternalIssueApplication>;
