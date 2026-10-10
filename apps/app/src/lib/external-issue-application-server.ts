import {
  ApplicationError,
  createExternalIssueApplication,
  createTrustedBrowserPrincipal,
  type ExternalIssueApplicationPorts
} from "@uredan/application";
import { createLinearIssuePublicationRepository, LinearIssuePublicationError } from "@uredan/db";

import { createIssueReviewApplicationRuntime } from "./issue-review-application-server";
import { getReadablePlannerContext } from "./planner-server";

/** There is no accepted LIN-08 live verdict/protocol. Flags, a persisted digest,
 * mock acknowledgements and a valid review never install a production adapter. */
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
  return {
    application: createExternalIssueApplication({
      clock: dependencies.now,
      assertPrincipalCurrent: input.assertPrincipalCurrent,
      entitlements: {
        async canWrite(owner, now) {
          return owner === input.ownerId && (await input.entitlements.canWrite(owner, now));
        }
      },
      reviews: dependencies.reviews ?? {
        async validateReview(principal, value, handle) {
          if (principal.ownerId !== input.ownerId)
            throw new ApplicationError("PERMISSION_DENIED", "Issue account authority is required.");
          return createIssueReviewApplicationRuntime(
            { ownerId: input.ownerId, canWrite: true },
            { entitlements: input.entitlements, now: dependencies.now }
          ).application.validateReview(principal, value, handle);
        }
      },
      operations,
      // Local acknowledged recovery/read bypass this new-dispatch gate, including
      // rollback/disconnect. DB ownership and deletion fences remain authoritative.
      assertAvailable: unavailable,
      protocol: uncertifiedProtocol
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
