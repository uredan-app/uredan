import {
  ApplicationError,
  createExternalIssueApplication,
  createExternalIssueApplicationV2,
  type ExternalIssueApplicationV2Ports,
  createTrustedBrowserPrincipal,
  type ExternalIssueApplicationPorts
} from "@uredan/application";
import { createLinearIssuePublicationRepository, LinearIssuePublicationError } from "@uredan/db";

import { createIssueReviewApplicationRuntime } from "./issue-review-application-server";
import { createLinearIssuePublicationProtocol } from "./linear-issue-publication-protocol";
import { getReadablePlannerContext } from "./planner-server";

/** Frozen v1 preparation cannot authorize a configured-default v2 publication. */
const uncertifiedProtocol: ExternalIssueApplicationPorts["protocol"] = {
  async prepare() {
    throw new ApplicationError(
      "UNAVAILABLE",
      "Linear issue creation awaits provider verification."
    );
  },
  async resolve() {
    return null;
  }
};
export function createExternalIssueApplicationRuntime(
  input: {
    ownerId: string;
    entitlements: ExternalIssueApplicationPorts["entitlements"];
    assertPrincipalCurrent: ExternalIssueApplicationPorts["assertPrincipalCurrent"];
  },
  dependencies: {
    operations?: ExternalIssueApplicationPorts["operations"];
    reviews?: ExternalIssueApplicationPorts["reviews"];
    reviewsV2?: ExternalIssueApplicationV2Ports["reviews"];
    linear?: Parameters<typeof createLinearIssuePublicationProtocol>[1];
    reviewDependencies?: Parameters<typeof createIssueReviewApplicationRuntime>[1];
    now?: () => Date;
  } = {}
) {
  let repository: ReturnType<typeof createLinearIssuePublicationRepository> | undefined;
  async function stored<T>(
    work: (repository: ReturnType<typeof createLinearIssuePublicationRepository>) => Promise<T>
  ): Promise<T> {
    try {
      return await work((repository ??= createLinearIssuePublicationRepository()));
    } catch (error) {
      if (error instanceof LinearIssuePublicationError)
        throw new ApplicationError(
          error.code === "not_found" ? "NOT_FOUND" : "CONFLICT",
          "The issue publication changed."
        );
      throw error;
    }
  }
  const operations: ExternalIssueApplicationPorts["operations"] = dependencies.operations ?? {
    findPendingForTask: (owner, taskId) =>
      stored((repository) => repository.findPendingForTask(owner, taskId)),
    getForTask: (owner, input) => stored((repository) => repository.getForTask(owner, input)),
    begin: (owner, input) => stored((repository) => repository.begin(owner, input)),
    assertDispatchReady: (owner, input) =>
      stored((repository) => repository.assertDispatchReady(owner, input)),
    recordRequestNotSent: (owner, input) =>
      stored((repository) => repository.recordRequestNotSent(owner, input)),
    markUncertain: (owner, input) => stored((repository) => repository.markUncertain(owner, input)),
    acknowledge: (owner, input) => stored((repository) => repository.acknowledge(owner, input)),
    linkAcknowledgedIssue: (owner, input) =>
      stored((repository) => repository.linkAcknowledgedIssue(owner, input))
  };
  const unavailable = async () => {
    throw new ApplicationError(
      "UNAVAILABLE",
      "Linear issue creation awaits provider verification."
    );
  };
  const entitlements = {
    async canWrite(owner: string, now: Date) {
      return owner === input.ownerId && (await input.entitlements.canWrite(owner, now));
    }
  };
  const installed = createLinearIssuePublicationProtocol(
    { ownerId: input.ownerId, entitlements },
    { ...dependencies.linear, now: dependencies.now ?? dependencies.linear?.now }
  );
  function reviewRuntime() {
    return createIssueReviewApplicationRuntime(
      { ownerId: input.ownerId, canWrite: true },
      {
        environment: dependencies.linear?.environment,
        ...dependencies.reviewDependencies,
        entitlements,
        now: dependencies.now
      }
    );
  }
  function reviewOwner(
    principal: Parameters<ExternalIssueApplicationPorts["reviews"]["validateReview"]>[0]
  ) {
    if (principal.ownerId !== input.ownerId)
      throw new ApplicationError("PERMISSION_DENIED", "Issue account authority is required.");
  }
  const common = {
    clock: dependencies.now,
    assertPrincipalCurrent: input.assertPrincipalCurrent,
    entitlements,
    operations
  };
  return {
    application: createExternalIssueApplication({
      ...common,
      reviews: dependencies.reviews ?? {
        async validateReview(principal, value, handle) {
          reviewOwner(principal);
          return reviewRuntime().application.validateReview(principal, value, handle);
        }
      },
      // Frozen new publication; shared retained read/local/exact recovery may
      // reconcile recognized v2 receipts without permitting a v1 create.
      assertAvailable: unavailable,
      protocol: { ...uncertifiedProtocol, resolve: installed.protocol.resolve }
    }),
    applicationV2: createExternalIssueApplicationV2({
      ...common,
      reviews: dependencies.reviewsV2 ?? {
        async validateReview(principal, value, handle) {
          reviewOwner(principal);
          return reviewRuntime().applicationV2.validateReview(principal, value, handle);
        }
      },
      assertAvailable: installed.assertAvailable,
      protocol: installed.protocol
    })
  };
}
export async function getBrowserExternalIssueApplication(requestHeaders: Headers) {
  const context = await getReadablePlannerContext(requestHeaders);
  const ownerId = context.session.user.id;
  return {
    ...createExternalIssueApplicationRuntime({
      ownerId,
      async assertPrincipalCurrent(principal) {
        const current = await getReadablePlannerContext(requestHeaders);
        if (principal.transport !== "browser" || current.session.user.id !== principal.ownerId)
          throw new ApplicationError("AUTHENTICATION_REQUIRED", "Your sign-in changed.");
      },
      entitlements: {
        async canWrite(owner) {
          const current = await getReadablePlannerContext(requestHeaders);
          return current.session.user.id === owner && current.entitlement.canWrite;
        }
      }
    }),
    ownerId,
    principal: createTrustedBrowserPrincipal(ownerId)
  };
}
