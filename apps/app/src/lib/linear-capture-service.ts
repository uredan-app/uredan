import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import {
  ApplicationError,
  assertIntegrationProviderPolicy,
  integrationProviderRegistry,
  linearResourceInSelectedScopeV1,
  linearGrantedScopesSchema,
  linearProviderManifestV1,
  linearSelectedScopeV1Schema,
  linearWorkResourceV1Schema,
  workItemCreateTaskV2InputSchema,
  workItemCreateTaskV2OutputSchema,
  type IntegrationProviderRegistry,
  type WorkItemCreateTaskV2Input,
  type WorkSourceEntitlementPort
} from "@uredan/application";
import {
  createCalendarIntegrationRepository,
  createLinearAdministrationRepository,
  createLinearCaptureResourceRepository,
  createLinearConnectionRepository,
  createProfileRepository,
  createTaskRepository,
  IntegrationConnectionError,
  TaskConflictError,
  type LinearAdministrationRepository,
  type LinearCaptureResourceRepository,
  type IntegrationConnectionRepository,
  type TaskRepository
} from "@uredan/db";
import { z } from "zod";

import {
  resolveLinearIntegrationConfig,
  resolveLinearRolloutState,
  type LinearIntegrationEnvironment
} from "./linear-integration-config";
import {
  createLinearIntegrationService,
  LinearIntegrationServiceError
} from "./linear-integration-service";
import { createLinearWorkHandles } from "./linear-work-handles";
import { createLinearWorkProvider, LinearWorkProviderError } from "./linear-work-provider";
import { annotateRouteTelemetry } from "./route-telemetry";
import { workSourceTaskDestinationMetadata } from "./work-source-task-destination";
import { dateInTimeZone } from "./zoned-date";

type Scope = NonNullable<Awaited<ReturnType<LinearAdministrationRepository["getScope"]>>>;
type Input = Extract<WorkItemCreateTaskV2Input, { provider: "linear" }>;
type Provider = Pick<
  ReturnType<typeof createLinearWorkProvider>,
  "getResource" | "getWorkspaceContext" | "getRetryAt"
>;
type Dependencies = {
  entitlements: WorkSourceEntitlementPort;
  administration?: Pick<LinearAdministrationRepository, "getScope">;
  connections?: Pick<
    IntegrationConnectionRepository,
    | "getConnection"
    | "claimConnectionDiscovery"
    | "completeConnectionDiscoveryClaim"
    | "releaseConnectionDiscoveryClaim"
  >;
  resources?: LinearCaptureResourceRepository;
  tasks?: Pick<TaskRepository, "getLinearTaskCaptureReceipt" | "createFromLinearWorkResource">;
  profiles?: Pick<ReturnType<typeof createProfileRepository>, "get">;
  access?: ReturnType<typeof createLinearIntegrationService>["access"];
  ownerDeletionFence?: {
    isCalendarOwnerDeletionInProgress(ownerId: string, now: Date): Promise<boolean>;
  };
  environment?: LinearIntegrationEnvironment;
  registry?: IntegrationProviderRegistry;
  now?: () => Date;
  fetch?: typeof fetch;
  providerFactory?: (input: Parameters<typeof createLinearWorkProvider>[0]) => Provider;
};
function digest(input: Input) {
  function sort(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(sort);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, sort(entry)])
    );
  }
  return createHash("sha256")
    .update(JSON.stringify(sort({ version: 2, ...input })))
    .digest("hex");
}
const conflict = () =>
  new ApplicationError("CONFLICT", "Available work changed. Reload and try again.");
const unavailable = () =>
  new ApplicationError("UNAVAILABLE", "Task capture is temporarily unavailable.");

export function createLinearCaptureService(dependencies: Dependencies) {
  const environment = dependencies.environment ?? process.env;
  const registry = dependencies.registry ?? integrationProviderRegistry;
  const now = dependencies.now ?? (() => new Date());
  let administration = dependencies.administration,
    connections = dependencies.connections;
  let resources = dependencies.resources,
    tasks = dependencies.tasks,
    profiles = dependencies.profiles;
  let access = dependencies.access,
    deletion = dependencies.ownerDeletionFence;
  const accounts = () => (connections ??= createLinearConnectionRepository());
  const scopes = () => (administration ??= createLinearAdministrationRepository());
  const reader = () => (resources ??= createLinearCaptureResourceRepository());
  function active(owner: string) {
    if (
      !resolveLinearRolloutState(environment, owner).available ||
      !isDeepStrictEqual(registry.getExact("linear", 1), linearProviderManifestV1)
    )
      throw unavailable();
  }
  async function allowed(owner: string, kind: "new" | "replay") {
    if (!(await dependencies.entitlements.canWrite(owner, now())))
      throw new ApplicationError(
        "READ_ONLY",
        "Task capture is unavailable while the planner is read-only."
      );
    if (kind === "new") active(owner);
  }
  const writer = () =>
    (tasks ??= createTaskRepository(undefined, { assertLinearCaptureAllowed: allowed }));
  async function current(
    owner: string,
    accountId: string,
    binding: { grantRevision: number; scopeVersion: number },
    snapshot?: Scope
  ) {
    await allowed(owner, "new");
    if (
      await (deletion ??= createCalendarIntegrationRepository()).isCalendarOwnerDeletionInProgress(
        owner,
        now()
      )
    )
      throw conflict();
    const scope = await scopes().getScope(owner, accountId);
    const connection = await accounts().getConnection(owner, accountId);
    if (
      !scope ||
      !connection ||
      scope.ownerId !== owner ||
      scope.connectionId !== accountId ||
      connection.ownerId !== owner ||
      connection.id !== accountId ||
      connection.provider !== "linear" ||
      scope.providerSubjectId !== connection.providerSubjectId ||
      scope.workspaceId !== connection.providerInstance ||
      scope.grantRevision !== binding.grantRevision ||
      connection.grantRevision !== binding.grantRevision ||
      scope.version !== binding.scopeVersion ||
      scope.paused ||
      connection.health !== "healthy" ||
      connection.state !== null
    )
      throw conflict();
    if (
      snapshot &&
      (scope.providerSubjectId !== snapshot.providerSubjectId ||
        scope.workspaceId !== snapshot.workspaceId ||
        scope.viewerId !== snapshot.viewerId ||
        scope.workspaceUrlKey !== snapshot.workspaceUrlKey ||
        !isDeepStrictEqual(scope.selectedScope, snapshot.selectedScope))
    )
      throw conflict();
    if (connection.retryNotBefore && connection.retryNotBefore > now())
      throw new ApplicationError("RATE_LIMITED", "Try again later.", {
        retryAfterSeconds: Math.max(
          1,
          Math.min(900, Math.ceil((connection.retryNotBefore.getTime() - now().getTime()) / 1_000))
        )
      });
    linearSelectedScopeV1Schema.parse(scope.selectedScope);
    return { scope, connection };
  }
  return {
    async capture(ownerValue: string, inputValue: Input) {
      let owner = "",
        accountId = "";
      let snapshot: Scope | undefined,
        claim: { claimToken: string; claimExpiresAt: Date } | undefined;
      let committed = false,
        failures = 0,
        validRequest = false;
      let request: Input;
      try {
        owner = z.uuid().parse(ownerValue).toLowerCase();
        const parsed = workItemCreateTaskV2InputSchema.parse(inputValue);
        if (parsed.provider !== "linear")
          throw new ApplicationError("INVALID_INPUT", "The request was not valid.");
        request = parsed;
        validRequest = true;
        await allowed(owner, "replay");
        const requestDigest = digest(request);
        const output = (result: {
          taskId: string;
          resourceId: string;
          linkId: string;
          result: "created" | "already_linked";
        }) =>
          workItemCreateTaskV2OutputSchema.parse({
            provider: "linear",
            itemId: result.resourceId,
            taskId: result.taskId,
            linkId: result.linkId,
            result: result.result,
            requestedDestination: request.destination
          });
        // Local committed evidence is independent of temporary handles, keys,
        // connection access and provider rollout; entitlement still applies.
        const receipt = await writer().getLinearTaskCaptureReceipt(
          owner,
          request.idempotencyKey,
          requestDigest
        );
        if (receipt) return output(receipt);
        active(owner);
        const secrets = resolveLinearIntegrationConfig(environment).secrets;
        if (!secrets) throw unavailable();
        let signed: ReturnType<ReturnType<typeof createLinearWorkHandles>["readCapture"]>;
        try {
          signed = createLinearWorkHandles(secrets.identityKeys, now).readCapture(
            owner,
            request.captureHandle
          );
        } catch {
          throw conflict();
        }
        accountId = signed.connectionId;
        const { expiresAt, ...binding } = signed;
        const resolve = () =>
          reader().resolve(owner, { ...binding, expiresAt: new Date(expiresAt) });
        const initial = await current(owner, accountId, binding);
        snapshot = structuredClone(initial.scope);
        failures = initial.connection.consecutiveFailures;
        const retained = await resolve();
        assertIntegrationProviderPolicy(linearProviderManifestV1, {
          provider: "linear",
          manifestVersion: 1,
          grantedScopes: linearGrantedScopesSchema.parse(initial.connection.grantedScopes),
          enabledCapabilities: [
            {
              capabilityId:
                retained.identity.resourceType === "issue"
                  ? "available_issues"
                  : "available_projects",
              resourceType: retained.identity.resourceType,
              direction: "capture_link"
            }
          ]
        });
        const startedAt = now().getTime();
        const claimed = await accounts().claimConnectionDiscovery(owner, accountId, {
          expectedGrantRevision: signed.grantRevision,
          leaseMilliseconds: 120_000
        });
        if (claimed.kind !== "claimed")
          throw new ApplicationError("RATE_LIMITED", "Try again later.", {
            retryAfterSeconds: Math.max(
              1,
              Math.min(900, Math.ceil((claimed.retryAt.getTime() - now().getTime()) / 1_000))
            )
          });
        claim = claimed.claim;
        const grant = await (access ??= createLinearIntegrationService({
          environment,
          now
        }).access)(owner, accountId);
        if (
          grant.connectionId !== accountId ||
          grant.grantRevision !== signed.grantRevision ||
          grant.identity.workspaceId !== snapshot.workspaceId ||
          grant.identity.viewerId !== snapshot.viewerId
        )
          throw conflict();
        const check = async () => {
          const present = await current(owner, accountId, binding, snapshot);
          if (
            now().getTime() >= expiresAt ||
            now().getTime() - startedAt >= 110_000 ||
            present.connection.discoveryClaimToken !== claim!.claimToken ||
            !present.connection.discoveryClaimExpiresAt ||
            present.connection.discoveryClaimExpiresAt <= now() ||
            claim!.claimExpiresAt <= now()
          )
            throw conflict();
          await resolve();
        };
        await check();
        const provider = (dependencies.providerFactory ?? createLinearWorkProvider)({
          accessToken: grant.accessToken,
          context: { workspaceId: snapshot.workspaceId, viewerId: snapshot.viewerId },
          now,
          fetch: dependencies.fetch,
          beforeRequest: check
        });
        const received = linearWorkResourceV1Schema.safeParse(
          await provider.getResource({
            kind: retained.identity.resourceType,
            resourceId: retained.identity.immutableResourceId,
            scope: snapshot.selectedScope
          })
        );
        if (!received.success) throw new LinearWorkProviderError("invalid_response");
        const resource = received.data;
        await check();
        if (!isDeepStrictEqual(resource.identity, retained.identity))
          throw new LinearWorkProviderError("identity_mismatch");
        const workspace = z
          .object({
            workspaceId: z.uuid(),
            workspaceName: linearWorkResourceV1Schema.shape.workspace.shape.name,
            workspaceUrlKey: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,99}$/),
            viewerId: z.uuid()
          })
          .strict()
          .safeParse(provider.getWorkspaceContext());
        if (!workspace.success) throw new LinearWorkProviderError("invalid_response");
        const verified = workspace.data;
        if (
          verified.workspaceId !== snapshot.workspaceId ||
          verified.viewerId !== snapshot.viewerId
        )
          throw new LinearWorkProviderError("identity_mismatch");
        const selectedTeams = new Set(snapshot.selectedScope.teams.map(({ teamId }) => teamId));
        if (
          resource.providerState.type === "unknown" ||
          !linearResourceInSelectedScopeV1(resource, snapshot.selectedScope) ||
          resource.teams.some(({ id }) => !selectedTeams.has(id)) ||
          new URL(resource.externalUrl).pathname.split("/")[1] !== verified.workspaceUrlKey
        )
          throw new LinearWorkProviderError("scope_mismatch");
        const profile = await (profiles ??= createProfileRepository()).get(owner);
        if (!profile) throw new ApplicationError("NOT_FOUND", "The owner profile was not found.");
        const metadata = workSourceTaskDestinationMetadata(
          request,
          dateInTimeZone(now(), profile.timezone)
        );
        const { viewerId: _viewer, ...verifiedWorkspace } = verified;
        const result = await writer().createFromLinearWorkResource(owner, {
          itemId: signed.resourceId,
          idempotencyKey: request.idempotencyKey,
          requestDigest,
          title: request.taskDraft?.title ?? resource.title,
          notes: request.taskDraft?.notes ?? null,
          plannedMinutes: request.taskDraft?.plannedMinutes ?? null,
          plannedStartMinutes: null,
          ...metadata,
          dueTime:
            request.destination.kind === "quick_add" ? (request.taskDraft?.dueTime ?? null) : null,
          authority: {
            connectionId: accountId,
            expectedProviderSubjectId: snapshot.providerSubjectId,
            expectedWorkspaceId: snapshot.workspaceId,
            expectedViewerId: snapshot.viewerId,
            expectedGrantRevision: signed.grantRevision,
            expectedScopeVersion: signed.scopeVersion,
            expectedObservationVersion: signed.observationVersion,
            claimToken: claim.claimToken,
            handleExpiresAt: new Date(expiresAt),
            verifiedWorkspace,
            resource,
            retryNotBefore: provider.getRetryAt()
          }
        });
        committed = true;
        return output(result);
      } catch (error) {
        let retryAt: Date | null = null;
        if (
          error instanceof LinearWorkProviderError &&
          !["resource_unavailable", "scope_mismatch"].includes(error.code) &&
          snapshot &&
          claim
        ) {
          const checkedAt = now();
          const nextFailures = Math.min(1_000, failures + 1);
          retryAt = new Date(
            checkedAt.getTime() +
              Math.max(
                1_000,
                Math.min(
                  900_000,
                  Math.max(
                    nextFailures >= 3 ? 900_000 : 30_000 * 2 ** (nextFailures - 1),
                    (error.retryAt?.getTime() ?? 0) - checkedAt.getTime()
                  )
                )
              )
          );
          try {
            await current(
              owner,
              accountId,
              { grantRevision: snapshot.grantRevision, scopeVersion: snapshot.version },
              snapshot
            );
            const permission = ["permission_required", "identity_mismatch"].includes(error.code);
            const recorded = await accounts().completeConnectionDiscoveryClaim(owner, accountId, {
              claimToken: claim.claimToken,
              expectedGrantRevision: snapshot.grantRevision,
              health: permission ? "reauthorization_required" : "degraded",
              state: permission ? "permission_required" : "stale",
              statusReason: permission
                ? "work_permission_required"
                : error.code === "rate_limited"
                  ? "work_rate_limited"
                  : "work_refresh_unavailable",
              consecutiveFailures: nextFailures,
              retryNotBefore: retryAt,
              now: checkedAt
            });
            if (!recorded) retryAt = null;
          } catch {
            retryAt = null;
          }
        }
        const safe =
          error instanceof ApplicationError
            ? error
            : error instanceof z.ZodError
              ? validRequest
                ? unavailable()
                : new ApplicationError("INVALID_INPUT", "The request was not valid.")
              : error instanceof TaskConflictError || error instanceof IntegrationConnectionError
                ? conflict()
                : error instanceof LinearWorkProviderError &&
                    ["resource_unavailable", "scope_mismatch"].includes(error.code)
                  ? conflict()
                  : (error instanceof LinearWorkProviderError ||
                        error instanceof LinearIntegrationServiceError) &&
                      error.code === "rate_limited"
                    ? new ApplicationError("RATE_LIMITED", "Try again later.", {
                        retryAfterSeconds: Math.max(
                          1,
                          Math.min(
                            900,
                            Math.ceil(
                              (((retryAt ?? error.retryAt)?.getTime() ?? now().getTime() + 60_000) -
                                now().getTime()) /
                                1_000
                            )
                          )
                        )
                      })
                    : (error instanceof LinearWorkProviderError ||
                          error instanceof LinearIntegrationServiceError) &&
                        ["permission_required", "identity_mismatch"].includes(error.code)
                      ? new ApplicationError("PERMISSION_DENIED", "Source permission is required.")
                      : unavailable();
        annotateRouteTelemetry({
          provider: "linear",
          phase: "work_capture",
          reason: safe.code.toLowerCase()
        });
        throw safe;
      } finally {
        if (claim && !committed)
          try {
            await accounts().releaseConnectionDiscoveryClaim(owner, accountId, {
              claimToken: claim.claimToken
            });
          } catch {
            annotateRouteTelemetry({
              provider: "linear",
              phase: "work_capture",
              reason: "claim_release_unconfirmed"
            });
          }
      }
    }
  };
}
