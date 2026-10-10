import {
  linearIssueDestinationContextV1Schema,
  type LinearIssueDestinationContextV1
} from "../integrations/linear/issue-destination-v1";
import { createIssueReviewCore, type IssueReviewCorePorts } from "./core";
import {
  issueReviewBindingV1Schema,
  issueReviewDigestV1,
  issueReviewPrepareV1OutputSchema,
  type IssueReviewBindingV1
} from "./schemas";

export type { IssueReviewConnectionV1 } from "./core";
export type IssueReviewApplicationPorts = IssueReviewCorePorts<
  LinearIssueDestinationContextV1,
  IssueReviewBindingV1
>;
/** Frozen v1 retains its documented-default projection and exact digests. */
export function createIssueReviewApplication(ports: IssueReviewApplicationPorts) {
  return createIssueReviewCore(ports, {
    version: 1,
    destination: linearIssueDestinationContextV1Schema,
    binding: issueReviewBindingV1Schema,
    output: issueReviewPrepareV1OutputSchema,
    digest: issueReviewDigestV1,
    defaultCandidate: (destination) => destination.apiDefaultCandidate
  });
}
export type IssueReviewApplication = ReturnType<typeof createIssueReviewApplication>;
