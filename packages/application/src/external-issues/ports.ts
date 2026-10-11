import type { ApplicationPrincipal } from "../principal";
import type { IssueReviewApplicationV2 } from "../issue-reviews/service-v2";
import type { IssueReviewApplication } from "../issue-reviews/service";
import type {
  ExternalIssueAcknowledgementV1,
  ExternalIssueIntentV1,
  ExternalIssueOperationV1Input,
  ExternalIssueRecordV1
} from "./schemas";

export type ExternalIssueDispatchKey = {
  operationId: string;
  requestDigest: string;
  dispatchToken: string;
};
export type ValidatedIssueReview = Awaited<ReturnType<IssueReviewApplication["validateReview"]>>;
export type ValidatedIssueReviewV2 = Awaited<
  ReturnType<IssueReviewApplicationV2["validateReview"]>
>;
/** Trusted provider port, not a client flag or digest.
 * prepare/assertReady perform no mutation and spawn no deferred mutation.
 * create makes at most one provider attempt; any exception is an unknown result.
 * resolve reads only the reserved exact identity; absence is never noncreation.
 * Implementation and cohort rollout require the accepted ADR 0052 live prerequisites;
 * the deferred isolation matrix remains a gate before wider availability. */
export interface ExternalIssueProtocolCorePort<
  R extends ValidatedIssueReview | ValidatedIssueReviewV2
> {
  prepare(
    ownerId: string,
    review: R
  ): Promise<{
    conformanceDigest: string;
    workspaceUrlKey: string;
    recoveryIssueId: string | null;
    assertReady(ownerId: string, review: R): Promise<void>;
    create(dispatchFence?: () => Promise<void>): Promise<unknown>;
  }>;
  resolve(
    ownerId: string,
    operation: ExternalIssueRecordV1
  ): Promise<{
    conformanceDigest: string;
    acknowledgement: unknown;
  } | null>;
}
export interface ExternalIssueCorePorts<R extends ValidatedIssueReview | ValidatedIssueReviewV2> {
  assertPrincipalCurrent(principal: ApplicationPrincipal, now: Date): Promise<void>;
  entitlements: { canWrite(ownerId: string, now: Date): Promise<boolean> };
  reviews: {
    validateReview(
      principal: ApplicationPrincipal,
      input: Parameters<IssueReviewApplication["validateReview"]>[1],
      handle: string
    ): Promise<R>;
  };
  assertAvailable(ownerId: string): Promise<void>;
  protocol: ExternalIssueProtocolCorePort<R>;
  operations: {
    findPendingForTask(ownerId: string, taskId: string): Promise<ExternalIssueRecordV1 | null>;
    getForTask(
      ownerId: string,
      input: Pick<ExternalIssueOperationV1Input, "taskId" | "operationId">
    ): Promise<ExternalIssueRecordV1 | null>;
    begin(
      ownerId: string,
      intent: ExternalIssueIntentV1
    ): Promise<{ kind: "dispatch" | "existing"; operation: ExternalIssueRecordV1 }>;
    assertDispatchReady(ownerId: string, key: ExternalIssueDispatchKey): Promise<void>;
    recordRequestNotSent(
      ownerId: string,
      key: ExternalIssueDispatchKey
    ): Promise<ExternalIssueRecordV1>;
    markUncertain(ownerId: string, key: ExternalIssueDispatchKey): Promise<ExternalIssueRecordV1>;
    acknowledge(
      ownerId: string,
      input: ExternalIssueDispatchKey & ExternalIssueAcknowledgementV1
    ): Promise<ExternalIssueRecordV1>;
    linkAcknowledgedIssue(
      ownerId: string,
      key: ExternalIssueDispatchKey
    ): Promise<ExternalIssueRecordV1>;
  };
  clock?: () => Date;
}

export type ExternalIssueProtocolPort = ExternalIssueProtocolCorePort<ValidatedIssueReview>;
export type ExternalIssueProtocolV2Port = ExternalIssueProtocolCorePort<ValidatedIssueReviewV2>;
export type ExternalIssueApplicationPorts = ExternalIssueCorePorts<ValidatedIssueReview>;
export type ExternalIssueApplicationV2Ports = ExternalIssueCorePorts<ValidatedIssueReviewV2>;
