import type { ApplicationPrincipal } from "../principal";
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
/** Trusted, independently certified provider port, not a client flag or digest.
 * prepare/assertReady perform no mutation and spawn no deferred mutation.
 * create makes at most one provider attempt; any exception is an unknown result.
 * resolve reads only the reserved exact identity; absence is never noncreation.
 * Implementations require LIN-08 live evidence before production registration. */
export interface ExternalIssueProtocolPort {
  prepare(
    ownerId: string,
    review: ValidatedIssueReview
  ): Promise<{
    conformanceDigest: string;
    workspaceUrlKey: string;
    recoveryIssueId: string | null;
    assertReady(ownerId: string, review: ValidatedIssueReview): Promise<void>;
    create(): Promise<unknown>;
  }>;
  resolve(
    ownerId: string,
    operation: ExternalIssueRecordV1
  ): Promise<{
    conformanceDigest: string;
    acknowledgement: unknown;
  } | null>;
}
export interface ExternalIssueApplicationPorts {
  assertPrincipalCurrent(principal: ApplicationPrincipal, now: Date): Promise<void>;
  entitlements: { canWrite(ownerId: string, now: Date): Promise<boolean> };
  reviews: Pick<IssueReviewApplication, "validateReview">;
  assertAvailable(ownerId: string): Promise<void>;
  protocol: ExternalIssueProtocolPort;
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
