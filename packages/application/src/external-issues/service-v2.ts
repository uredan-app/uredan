import { createExternalIssueCore } from "./core";
import type { ExternalIssueApplicationV2Ports } from "./ports";
import { externalIssuePublishV2InputSchema, externalIssueRequestDigestV2 } from "./schemas";

/** Explicit v2 binding; shared receipt/read/recovery contracts remain v1. */
export function createExternalIssueApplicationV2(ports: ExternalIssueApplicationV2Ports) {
  const core = createExternalIssueCore(ports, {
    input: externalIssuePublishV2InputSchema,
    requestDigest: externalIssueRequestDigestV2,
    repeatDispatchFence: true
  });
  return {
    ...core,
    execute(
      _id: "external_issues.publish_v2",
      principal: Parameters<typeof core.publish>[0],
      value: unknown
    ) {
      return core.publish(principal, value);
    }
  };
}
export type ExternalIssueApplicationV2 = ReturnType<typeof createExternalIssueApplicationV2>;
