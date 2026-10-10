import { isDeepStrictEqual } from "node:util";

import {
  ApplicationError,
  assertIntegrationProviderPolicy,
  createIssueReviewApplication,
  createIssueReviewApplicationV2,
  createTrustedBrowserPrincipal,
  integrationProviderRegistry,
  issueReviewDigestV1,
  issueReviewDigestV2,
  linearIssueDestinationContextV1Schema,
  linearIssueDestinationContextV2Schema,
  type IssueReviewPrepareV1Input,
  linearGrantedScopesSchema,
  linearProviderManifestV1,
  type IntegrationProviderRegistry,
  type IssueReviewApplicationPorts,
  type IssueReviewConnectionV1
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

import { createIssueReviewHandles, createIssueReviewHandlesV2 } from "./issue-review-handles";
import {
  resolveLinearIntegrationConfig,
  resolveLinearRolloutState,
  type LinearIntegrationEnvironment
} from "./linear-integration-config";
import {
  createLinearIntegrationService,
  LinearIntegrationServiceError
} from "./linear-integration-service";
import { createLinearWorkProvider, LinearWorkProviderError } from "./linear-work-provider";
import { annotateRouteTelemetry } from "./route-telemetry";
import { getReadablePlannerContext } from "./planner-server";

type Provider = Pick<
  ReturnType<typeof createLinearWorkProvider>,
  "getIssueDestination" | "getIssueDestinationV2" | "getResource" | "getRetryAt"
>;
type Dependencies = {
  environment?: LinearIntegrationEnvironment;
  registry?: IntegrationProviderRegistry;
  now?: () => Date;
  tasks?: Pick<TaskRepository, "getById">;
  sources?: Pick<ReturnType<typeof createLinearTaskSourceRepository>, "listForTask">;
  administration?: Pick<LinearAdministrationRepository, "getScope">;
  connections?: Pick<
    IntegrationConnectionRepository,
    | "getConnection"
    | "claimConnectionDiscovery"
    | "completeConnectionDiscoveryClaim"
    | "releaseConnectionDiscoveryClaim"
  >;
  ownerDeletionFence?: {
    isCalendarOwnerDeletionInProgress(ownerId: string, now: Date): Promise<boolean>;
  };
  access?: ReturnType<typeof createLinearIntegrationService>["access"];
  providerFactory?: (input: Parameters<typeof createLinearWorkProvider>[0]) => Provider;
  fetch?: typeof fetch;
  entitlements?: IssueReviewApplicationPorts["entitlements"];
};
const unavailable = () =>
  new ApplicationError("UNAVAILABLE", "Issue preparation is temporarily unavailable.");
const conflict = () =>
  new ApplicationError("CONFLICT", "The issue destination changed. Review it again.");
function safeProviderError(error: unknown) {
  if (error instanceof ApplicationError) return error;
  if (error instanceof LinearWorkProviderError || error instanceof LinearIntegrationServiceError) {
    if (error.code === "rate_limited")
      return new ApplicationError("RATE_LIMITED", "Try again later.", { retryAfterSeconds: 60 });
    if (["permission_required", "identity_mismatch"].includes(error.code))
      return new ApplicationError("PERMISSION_DENIED", "Linear permission is required.");
    if (["resource_unavailable", "scope_mismatch", "conflict", "not_found"].includes(error.code))
      return conflict();
  }
  return unavailable();
}

export function createIssueReviewApplicationRuntime(
  input: { ownerId: string; canWrite: boolean },
  dependencies: Dependencies = {}
) {
  const environment = dependencies.environment ?? process.env;
  const registry = dependencies.registry ?? integrationProviderRegistry;
  const now = dependencies.now ?? (() => new Date());
  let tasks = dependencies.tasks,
    sources = dependencies.sources;
  let administration = dependencies.administration,
    connections = dependencies.connections;
  let deletion = dependencies.ownerDeletionFence,
    access = dependencies.access;
  const accounts = () => (connections ??= createLinearConnectionRepository());
  const scopes = () => (administration ??= createLinearAdministrationRepository());
  function active(owner: string) {
    if (
      owner !== input.ownerId ||
      !resolveLinearRolloutState(environment, owner).issueCreateAvailable ||
      !isDeepStrictEqual(registry.getExact("linear", 1), linearProviderManifestV1)
    )
      throw unavailable();
  }
  async function assertAvailable(owner: string) {
    active(owner);
    if (
      await (deletion ??= createCalendarIntegrationRepository()).isCalendarOwnerDeletionInProgress(
        owner,
        now()
      )
    )
      throw conflict();
  }
  async function owned(owner: string, accountId: string): Promise<IssueReviewConnectionV1 | null> {
    await assertAvailable(owner);
    const scope = await scopes().getScope(owner, accountId);
    const connection = await accounts().getConnection(owner, accountId);
    if (!scope || !connection) return null;
    if (
      scope.ownerId !== owner ||
      connection.ownerId !== owner ||
      scope.connectionId !== accountId ||
      connection.id !== accountId ||
      connection.provider !== "linear" ||
      scope.paused ||
      scope.providerSubjectId !== connection.providerSubjectId ||
      scope.workspaceId !== connection.providerInstance ||
      scope.grantRevision !== connection.grantRevision
    )
      throw conflict();
    if (
      connection.health === "reauthorization_required" ||
      connection.state === "permission_required"
    )
      throw new ApplicationError("PERMISSION_DENIED", "Linear permission is required.");
    if (connection.health !== "healthy" || connection.state !== null) throw unavailable();
    if (connection.retryNotBefore && connection.retryNotBefore > now())
      throw new ApplicationError("RATE_LIMITED", "Try again later.", {
        retryAfterSeconds: Math.max(
          1,
          Math.min(900, Math.ceil((connection.retryNotBefore.getTime() - now().getTime()) / 1_000))
        )
      });
    const grantedScopes = linearGrantedScopesSchema.parse(connection.grantedScopes);
    assertIntegrationProviderPolicy(linearProviderManifestV1, {
      provider: "linear",
      manifestVersion: 1,
      grantedScopes,
      enabledCapabilities: [
        {
          capabilityId: "reviewed_issue_creation",
          resourceType: "issue",
          direction: "prepare_externally"
        }
      ]
    });
    return {
      id: accountId,
      providerSubjectId: scope.providerSubjectId,
      workspaceId: scope.workspaceId,
      viewerId: scope.viewerId,
      grantRevision: connection.grantRevision,
      scopeVersion: scope.version,
      selectedScope: {
        teams: scope.selectedScope.teams
          .map((team) => ({ ...team, projectIds: team.projectIds?.slice().sort() ?? null }))
          .sort((a, b) => a.teamId.localeCompare(b.teamId))
      },
      accountLabel: connection.accountLabel,
      grantedScopes,
      policyDigest: issueReviewDigestV1("policy", linearProviderManifestV1)
    };
  }
  const common: Omit<IssueReviewApplicationPorts, "handles" | "destinations"> = {
    appOrigin: resolveLinearIntegrationConfig(environment).appOrigin,
    clock: now,
    entitlements: dependencies.entitlements ?? {
      async canWrite(owner) {
        return owner === input.ownerId && input.canWrite;
      }
    },
    assertAvailable,
    tasks: {
      async getTask(owner, taskId) {
        if (owner !== input.ownerId) return null;
        const task = await (tasks ??= createTaskRepository()).getById(owner, taskId);
        if (!task) return null;
        const retained = await (sources ??= createLinearTaskSourceRepository()).listForTask(
          owner,
          taskId
        );
        return {
          id: task.id,
          version: task.version,
          state: task.completedAt ? "completed" : "active",
          hasLinearSource: retained.length > 0
        };
      }
    },
    connections: { getConnection: owned }
  };
  const handles: IssueReviewApplicationPorts["handles"] = {
    async seal(owner, value) {
      active(owner);
      const keys = resolveLinearIntegrationConfig(environment).secrets?.identityKeys;
      if (!keys) throw unavailable();
      return createIssueReviewHandles(keys, now).seal(owner, value);
    },
    async open(owner, handle) {
      active(owner);
      const keys = resolveLinearIntegrationConfig(environment).secrets?.identityKeys;
      if (!keys) throw unavailable();
      return createIssueReviewHandles(keys, now).open(owner, handle);
    }
  };
  async function ownedForVersion(owner: string, accountId: string, version: 1 | 2) {
    const connection = await owned(owner, accountId);
    return connection && version === 2
      ? { ...connection, policyDigest: issueReviewDigestV2("policy", linearProviderManifestV1) }
      : connection;
  }
  async function readDestination(
    owner: string,
    binding: IssueReviewConnectionV1,
    request: IssueReviewPrepareV1Input,
    version: 1 | 2
  ) {
    let claim: { claimToken: string; claimExpiresAt: Date } | undefined;
    let finished = false;
    let provider: Provider | undefined;
    const started = now().getTime();
    const check = async () => {
      await assertAvailable(owner);
      if (
        !(await (
          dependencies.entitlements ?? {
            async canWrite() {
              return input.canWrite;
            }
          }
        ).canWrite(owner, now()))
      )
        throw new ApplicationError("READ_ONLY", "The planner is read-only.");
      if (!isDeepStrictEqual(binding, await ownedForVersion(owner, binding.id, version)))
        throw conflict();
      const present = await accounts().getConnection(owner, binding.id);
      if (
        !claim ||
        !present ||
        present.discoveryClaimToken !== claim.claimToken ||
        !present.discoveryClaimExpiresAt ||
        present.discoveryClaimExpiresAt <= now() ||
        claim.claimExpiresAt <= now() ||
        now().getTime() - started >= 110_000
      )
        throw conflict();
    };
    try {
      const claimed = await accounts().claimConnectionDiscovery(owner, binding.id, {
        expectedGrantRevision: binding.grantRevision,
        leaseMilliseconds: 120_000
      });
      if (claimed.kind !== "claimed")
        throw new ApplicationError("RATE_LIMITED", "Try again later.", {
          retryAfterSeconds: 60
        });
      claim = claimed.claim;
      const grant = await (access ??= createLinearIntegrationService({
        environment,
        now
      }).access)(owner, binding.id);
      if (
        grant.connectionId !== binding.id ||
        grant.grantRevision !== binding.grantRevision ||
        grant.identity.workspaceId !== binding.workspaceId ||
        grant.identity.viewerId !== binding.viewerId
      )
        throw conflict();
      await check();
      provider = (dependencies.providerFactory ?? createLinearWorkProvider)({
        accessToken: grant.accessToken,
        context: { workspaceId: binding.workspaceId, viewerId: binding.viewerId },
        now,
        fetch: dependencies.fetch,
        beforeRequest: check
      });
      const destination = await (
        version === 1 ? provider.getIssueDestination : provider.getIssueDestinationV2
      )({
        teamId: request.teamId,
        scope: binding.selectedScope
      });
      const project = request.projectId
        ? await provider.getResource({
            kind: "project",
            resourceId: request.projectId,
            scope: binding.selectedScope
          })
        : null;
      await check();
      finished = Boolean(
        await accounts().completeConnectionDiscoveryClaim(owner, binding.id, {
          claimToken: claim.claimToken,
          expectedGrantRevision: binding.grantRevision,
          health: "healthy",
          state: null,
          statusReason: null,
          consecutiveFailures: 0,
          retryNotBefore: provider.getRetryAt(),
          now: now()
        })
      );
      if (!finished) throw conflict();
      return { destination, project };
    } catch (error) {
      if (
        claim &&
        error instanceof LinearWorkProviderError &&
        !["resource_unavailable", "scope_mismatch"].includes(error.code)
      ) {
        try {
          await check();
          const present = await accounts().getConnection(owner, binding.id);
          const failures = Math.min(1_000, (present?.consecutiveFailures ?? 0) + 1);
          const permission = ["permission_required", "identity_mismatch"].includes(error.code);
          finished = Boolean(
            await accounts().completeConnectionDiscoveryClaim(owner, binding.id, {
              claimToken: claim.claimToken,
              expectedGrantRevision: binding.grantRevision,
              health: permission ? "reauthorization_required" : "degraded",
              state: permission ? "permission_required" : "stale",
              statusReason: permission ? "work_permission_required" : "work_refresh_unavailable",
              consecutiveFailures: failures,
              retryNotBefore: new Date(
                now().getTime() +
                  Math.min(
                    900_000,
                    Math.max(
                      30_000 * 2 ** Math.min(failures - 1, 5),
                      (error.retryAt?.getTime() ?? 0) - now().getTime()
                    )
                  )
              ),
              now: now()
            })
          );
        } catch {
          /* Replaced authority cannot receive a provider outcome. */
        }
      }
      const safe = safeProviderError(error);
      annotateRouteTelemetry({
        provider: "linear",
        phase: "issue_review",
        reason: safe.code.toLowerCase()
      });
      throw safe;
    } finally {
      if (claim && !finished) {
        try {
          await accounts().releaseConnectionDiscoveryClaim(owner, binding.id, {
            claimToken: claim.claimToken
          });
        } catch {
          annotateRouteTelemetry({
            provider: "linear",
            phase: "issue_review",
            reason: "claim_release_unconfirmed"
          });
        }
      }
    }
  }
  const application = createIssueReviewApplication({
    ...common,
    handles,
    destinations: {
      async read(owner, binding, request) {
        const result = await readDestination(owner, binding, request, 1);
        return {
          ...result,
          destination: linearIssueDestinationContextV1Schema.parse(result.destination)
        };
      }
    }
  });
  const applicationV2 = createIssueReviewApplicationV2({
    ...common,
    connections: { getConnection: (owner, accountId) => ownedForVersion(owner, accountId, 2) },
    handles: {
      async seal(owner, binding) {
        active(owner);
        const keys = resolveLinearIntegrationConfig(environment).secrets?.identityKeys;
        if (!keys) throw unavailable();
        return createIssueReviewHandlesV2(keys, now).seal(owner, binding);
      },
      async open(owner, handle) {
        active(owner);
        const keys = resolveLinearIntegrationConfig(environment).secrets?.identityKeys;
        if (!keys) throw unavailable();
        return createIssueReviewHandlesV2(keys, now).open(owner, handle);
      }
    },
    destinations: {
      async read(owner, binding, request) {
        const result = await readDestination(owner, binding, request, 2);
        return {
          ...result,
          destination: linearIssueDestinationContextV2Schema.parse(result.destination)
        };
      }
    }
  });
  return { application, applicationV2 };
}

export async function getBrowserIssueReviewApplication(requestHeaders: Headers) {
  const context = await getReadablePlannerContext(requestHeaders);
  const ownerId = context.session.user.id;
  return {
    ...createIssueReviewApplicationRuntime(
      { ownerId, canWrite: context.entitlement.canWrite },
      {
        entitlements: {
          async canWrite(owner) {
            const current = await getReadablePlannerContext(requestHeaders);
            return current.session.user.id === owner && current.entitlement.canWrite;
          }
        }
      }
    ),
    ownerId,
    principal: createTrustedBrowserPrincipal(ownerId)
  };
}
