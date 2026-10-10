import {
  linearIssueDestinationContextV2Schema,
  type LinearIssueDestinationContextV2
} from "../integrations/linear/issue-destination-v2";
import { createIssueReviewCore, type IssueReviewCorePorts } from "./core";
import {
  issueReviewBindingV2Schema,
  issueReviewDigestV2,
  issueReviewPrepareV2OutputSchema,
  type IssueReviewBindingV2
} from "./schemas-v2";

export type IssueReviewApplicationV2Ports = IssueReviewCorePorts<
  LinearIssueDestinationContextV2,
  IssueReviewBindingV2
>;
/** Preparation only. A configured default and a review handle never grant publication. */
export function createIssueReviewApplicationV2(ports: IssueReviewApplicationV2Ports) {
  return createIssueReviewCore(ports, {
    version: 2,
    destination: linearIssueDestinationContextV2Schema,
    binding: issueReviewBindingV2Schema,
    output: issueReviewPrepareV2OutputSchema,
    digest: issueReviewDigestV2,
    defaultCandidate: (destination) => destination.effectiveDefaultCandidate
  });
}
export type IssueReviewApplicationV2 = ReturnType<typeof createIssueReviewApplicationV2>;
