import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import {
  ApplicationError,
  assertIntegrationProviderPolicy,
  integrationProviderRegistry,
  issueReviewBindingV2Schema,
  issueReviewDigestV2,
  linearGrantedScopesSchema,
  linearProviderManifestV1,
  type ExternalIssueProtocolV2Port,
  type ExternalIssueRecordV1,
  type IntegrationProviderRegistry,
  type ValidatedIssueReviewV2
} from "@uredan/application";
import {
  createCalendarIntegrationRepository,
  createLinearAdministrationRepository,
  createLinearConnectionRepository,
  createLinearTaskSourceRepository,
  createTaskRepository,
  type IntegrationConnectionRepository,
  type LinearAdministrationRepository,
  type TaskRepository
} from "@uredan/db";

import {
  createLinearIssueProviderCandidate,
  linearIssueCandidateOperations
} from "./linear-issue-provider-candidate";
import {
  resolveLinearRolloutState,
  type LinearIntegrationEnvironment
} from "./linear-integration-config";
import { createLinearIntegrationService } from "./linear-integration-service";
import { LINEAR_IDENTITY_QUERY, readLinearOAuthIdentity } from "./linear-oauth-provider";
import { annotateRouteTelemetry } from "./route-telemetry";

/** Identifies the installed minimal protocol and its dated, bounded live evidence.
 * This fingerprint is never authority and never certifies the deferred identity
 * matrix. Current owner/cohort/consent/review and durable dispatch fences do that. */
export const linearIssuePublicationProtocolV2Digest = createHash("sha256")
  .update(
    JSON.stringify({
      protocol: "uredan-linear-reviewed-publication-v2",
      manifest: linearProviderManifestV1,
      reviewVersion: 2,
      identity: LINEAR_IDENTITY_QUERY,
      operations: linearIssueCandidateOperations,
      creationIdentity: "reserved-uuid-v4",
      default: "omitted-state-current-configured-default-or-triage-v2",
      evidence: ["linear-live-conformance-2026-10-10", "linear-destination-conformance-2026-10-10"],
      rollout: "identified-synthetic-cohort-pending-independent-identity-evidence"
    })
  )
  .digest("hex");

type Dependencies = {
  environment?: LinearIntegrationEnvironment;
  registry?: IntegrationProviderRegistry;
  now?: () => Date;
  tasks?: Pick<TaskRepository, "getById">;
  sources?: Pick<ReturnType<typeof createLinearTaskSourceRepository>, "listForTask">;
  connections?: Pick<IntegrationConnectionRepository, "getConnection">;
  administration?: Pick<LinearAdministrationRepository, "getScope">;
  ownerDeletionFence?: {
    isCalendarOwnerDeletionInProgress(owner: string, now: Date): Promise<boolean>;
  };
  access?: ReturnType<typeof createLinearIntegrationService>["access"];
  readIdentity?: typeof readLinearOAuthIdentity;
  fetch?: typeof fetch;
};
const changed = () => new ApplicationError("CONFLICT", "The issue review or account changed.");
const unavailable = () => new ApplicationError("UNAVAILABLE", "Issue publication is unavailable.");

/** Installed only for v2 publication and reserved-UUID recovery. No arbitrary
 * GraphQL, attachments, field sync, provider retry or caller-supplied credential. */
export function createLinearIssuePublicationProtocol(
  input: {
    ownerId: string;
    entitlements: { canWrite(owner: string, now: Date): Promise<boolean> };
  },
  dependencies: Dependencies = {}
): { assertAvailable(owner: string): Promise<void>; protocol: ExternalIssueProtocolV2Port } {
  const environment = dependencies.environment ?? process.env;
  const registry = dependencies.registry ?? integrationProviderRegistry;
  const now = dependencies.now ?? (() => new Date());
  let connections = dependencies.connections,
    administration = dependencies.administration,
    tasks = dependencies.tasks,
    sources = dependencies.sources,
    deletion = dependencies.ownerDeletionFence,
    access = dependencies.access;

  async function available(owner: string, create: boolean) {
    const rollout = resolveLinearRolloutState(environment, owner);
    if (
      owner !== input.ownerId ||
      !environment.UREDAN_LINEAR_ROLLOUT_OWNER_IDS?.trim() ||
      !(create ? rollout.issueCreateAvailable : rollout.available) ||
      !isDeepStrictEqual(registry.getExact("linear", 1), linearProviderManifestV1)
    )
      throw unavailable();
    if (
      await (deletion ??= createCalendarIntegrationRepository()).isCalendarOwnerDeletionInProgress(
        owner,
        now()
      )
    )
      throw changed();
    if (create && !(await input.entitlements.canWrite(owner, now())))
      throw new ApplicationError("READ_ONLY", "Your planner is read-only.");
  }
  async function account(owner: string, id: string, create: boolean) {
    await available(owner, create);
    const connection = await (connections ??= createLinearConnectionRepository()).getConnection(
      owner,
      id
    );
    const scope = await (administration ??= createLinearAdministrationRepository()).getScope(
      owner,
      id
    );
    if (
      !connection ||
      !scope ||
      connection.ownerId !== owner ||
      connection.id !== id ||
      connection.provider !== "linear" ||
      scope.ownerId !== owner ||
      scope.connectionId !== id ||
      scope.paused ||
      scope.providerSubjectId !== connection.providerSubjectId ||
      scope.workspaceId !== connection.providerInstance ||
      scope.grantRevision !== connection.grantRevision
    )
      throw changed();
    if (
      connection.health === "reauthorization_required" ||
      connection.state === "permission_required"
    )
      throw new ApplicationError("PERMISSION_DENIED", "Linear permission is required.");
    if (connection.health !== "healthy" || connection.state !== null) throw unavailable();
    if (connection.retryNotBefore && connection.retryNotBefore > now())
      throw new ApplicationError("RATE_LIMITED", "Try again later.", { retryAfterSeconds: 60 });
    const grantedScopes = linearGrantedScopesSchema.parse(connection.grantedScopes);
    if (create && !grantedScopes.includes("issues:create"))
      throw new ApplicationError("PERMISSION_DENIED", "Issue creation permission is required.");
    assertIntegrationProviderPolicy(linearProviderManifestV1, {
      provider: "linear",
      manifestVersion: 1,
      grantedScopes,
      enabledCapabilities: [
        {
          capabilityId: create ? "reviewed_issue_creation" : "available_issues",
          resourceType: "issue",
          direction: create ? "publish_after_review" : "observe"
        }
      ]
    });
    return { connection, scope, grantedScopes };
  }
  function destination(
    scope: Awaited<ReturnType<typeof account>>["scope"],
    teamId: string,
    projectId: string | null
  ) {
    const team = scope.selectedScope.teams.find((team) => team.teamId === teamId);
    if (
      !team ||
      (!projectId && !team.includeUnprojected) ||
      (projectId && team.projectIds !== null && !team.projectIds.includes(projectId))
    )
      throw changed();
  }
  async function reviewed(owner: string, review: ValidatedIssueReviewV2) {
    const binding = issueReviewBindingV2Schema.parse(review.binding);
    if (
      Date.parse(binding.expiresAt) <= now().getTime() ||
      Date.parse(binding.issuedAt) > now().getTime()
    )
      throw changed();
    const current = await account(owner, binding.connectionId, true);
    const { connection, scope } = current;
    if (
      connection.providerSubjectId !== binding.providerSubjectId ||
      connection.providerInstance !== binding.workspaceId ||
      scope.viewerId !== binding.viewerId ||
      scope.version !== binding.scopeVersion ||
      connection.grantRevision !== binding.grantRevision ||
      binding.policyDigest !== issueReviewDigestV2("policy", linearProviderManifestV1)
    )
      throw changed();
    destination(scope, binding.teamId, binding.projectId);
    const task = await (tasks ??= createTaskRepository()).getById(owner, binding.taskId);
    if (
      !task ||
      task.id !== binding.taskId ||
      task.version !== binding.taskVersion ||
      task.completedAt
    )
      throw changed();
    if (
      (await (sources ??= createLinearTaskSourceRepository()).listForTask(owner, binding.taskId))
        .length
    )
      throw changed();
    return current;
  }
  async function credential(owner: string, current: Awaited<ReturnType<typeof account>>) {
    const grant = await (access ??= createLinearIntegrationService({ environment, now }).access)(
      owner,
      current.connection.id
    );
    if (
      grant.connectionId !== current.connection.id ||
      grant.grantRevision !== current.connection.grantRevision ||
      grant.identity.workspaceId !== current.scope.workspaceId ||
      grant.identity.viewerId !== current.scope.viewerId ||
      grant.identity.workspaceUrlKey !== current.scope.workspaceUrlKey
    )
      throw changed();
    return grant;
  }
  async function identity(grant: Awaited<ReturnType<typeof credential>>) {
    const live = await (dependencies.readIdentity ?? readLinearOAuthIdentity)({
      accessToken: grant.accessToken,
      fetch: dependencies.fetch,
      now: now()
    });
    if (
      live.workspaceId !== grant.identity.workspaceId ||
      live.viewerId !== grant.identity.viewerId ||
      live.workspaceUrlKey !== grant.identity.workspaceUrlKey
    )
      throw changed();
  }
  return {
    assertAvailable: (owner) => available(owner, true),
    protocol: {
      async prepare(owner, review) {
        const initial = await reviewed(owner, review);
        const recoveryIssueId = randomUUID();
        let provider: ReturnType<typeof createLinearIssueProviderCandidate> | undefined;
        let attempted = false;
        let dispatchFence: (() => Promise<void>) | undefined;
        return {
          conformanceDigest: linearIssuePublicationProtocolV2Digest,
          workspaceUrlKey: initial.scope.workspaceUrlKey,
          recoveryIssueId,
          async assertReady(currentOwner, currentReview) {
            if (currentOwner !== owner || !isDeepStrictEqual(currentReview.binding, review.binding))
              throw changed();
            const current = await reviewed(owner, currentReview);
            const grant = await credential(owner, current);
            await identity(grant);
            await reviewed(owner, currentReview);
            provider = createLinearIssueProviderCandidate({
              accessToken: grant.accessToken,
              grantedScopes: current.grantedScopes,
              context: {
                workspaceId: grant.identity.workspaceId,
                workspaceUrlKey: grant.identity.workspaceUrlKey,
                viewerId: grant.identity.viewerId
              },
              beforeRequest: async () => {
                await reviewed(owner, currentReview);
                if (!dispatchFence) throw unavailable();
                await dispatchFence();
              },
              fetch: dependencies.fetch,
              now
            });
          },
          async create(fence) {
            if (!provider || attempted || !fence) throw unavailable();
            attempted = true;
            dispatchFence = fence;
            const result = await provider.createIssue({
              issueId: recoveryIssueId,
              teamId: review.binding.teamId,
              projectId: review.binding.projectId,
              title: review.review.fields.title,
              description: review.review.exportedDescription
            });
            return result.acknowledgement;
          }
        };
      },
      async resolve(owner, operation: ExternalIssueRecordV1) {
        if (
          operation.ownerId !== owner ||
          operation.conformanceDigest !== linearIssuePublicationProtocolV2Digest ||
          !operation.recoveryIssueId
        )
          return null;
        try {
          const current = await account(owner, operation.connectionId, false);
          if (
            current.connection.providerSubjectId !== operation.providerSubjectId ||
            current.scope.workspaceId !== operation.workspaceId ||
            current.scope.viewerId !== operation.viewerId ||
            current.scope.workspaceUrlKey !== operation.workspaceUrlKey
          )
            return null;
          destination(current.scope, operation.teamId, operation.projectId);
          const grant = await credential(owner, current);
          const provider = createLinearIssueProviderCandidate({
            accessToken: grant.accessToken,
            grantedScopes: current.grantedScopes,
            context: {
              workspaceId: grant.identity.workspaceId,
              workspaceUrlKey: grant.identity.workspaceUrlKey,
              viewerId: grant.identity.viewerId
            },
            async beforeRequest() {
              const latest = await account(owner, operation.connectionId, false);
              if (!isDeepStrictEqual(latest, current)) throw changed();
            },
            fetch: dependencies.fetch,
            now
          });
          const result = await provider.readExactIssue({
            issueId: operation.recoveryIssueId,
            teamId: operation.teamId,
            projectId: operation.projectId
          });
          if (
            !result ||
            !isDeepStrictEqual(await account(owner, operation.connectionId, false), current)
          )
            return null;
          return {
            conformanceDigest: linearIssuePublicationProtocolV2Digest,
            acknowledgement: result.acknowledgement
          };
        } catch {
          annotateRouteTelemetry({
            provider: "linear",
            phase: "issue_publication",
            reason: "exact_result_unconfirmed"
          });
          return null;
        }
      }
    }
  };
}
