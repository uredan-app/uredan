import { isDeepStrictEqual } from "node:util";

import {
  assertIntegrationProviderPolicy,
  integrationProviderRegistry,
  linearGrantedScopesSchema,
  linearProviderManifestV1,
  linearResourceInSelectedScopeV1,
  linearSelectedScopeV1Schema,
  linearWorkResourceV1Schema,
  type IntegrationProviderRegistry,
  type LinearWorkResourceV1
} from "@uredan/application";
import {
  createCalendarIntegrationRepository,
  createLinearAdministrationRepository,
  createLinearConnectionRepository,
  createLinearObservationRepository,
  createLinearReconciliationRepository,
  IntegrationConnectionError,
  LinearObservationError,
  type IntegrationConnectionRepository,
  type LinearAdministrationRepository,
  type LinearObservationRepository
} from "@uredan/db";
import type { LinearReconciliationPlan, LinearReconciliationRepository } from "@uredan/db";
import { z } from "zod";

import {
  resolveLinearRolloutState,
  type LinearIntegrationEnvironment
} from "./linear-integration-config";
import {
  createLinearIntegrationService,
  LinearIntegrationServiceError
} from "./linear-integration-service";
import {
  createLinearWorkProvider,
  LinearWorkProviderError,
  LinearWorkResourceOutOfScopeError,
  type LinearProviderContinuation
} from "./linear-work-provider";
import { annotateRouteTelemetry } from "./route-telemetry";

type Scope = NonNullable<Awaited<ReturnType<LinearAdministrationRepository["getScope"]>>>;
type Access = ReturnType<typeof createLinearIntegrationService>["access"];
type Provider = Pick<
  ReturnType<typeof createLinearWorkProvider>,
  "listIssues" | "listProjects" | "getWorkspaceContext"
> &
  Partial<Pick<ReturnType<typeof createLinearWorkProvider>, "getResource" | "getRetryAt">>;
type Dependencies = {
  administration?: Pick<LinearAdministrationRepository, "getScope">;
  connections?: Pick<
    IntegrationConnectionRepository,
    | "getConnection"
    | "listConnections"
    | "claimConnectionDiscovery"
    | "completeConnectionDiscoveryClaim"
    | "releaseConnectionDiscoveryClaim"
  >;
  observations?: Pick<LinearObservationRepository, "confirmSnapshot"> &
    Partial<Pick<LinearObservationRepository, "confirmRefresh">>;
  reconciliation?: Pick<LinearReconciliationRepository, "prepare">;
  access?: Access;
  environment?: LinearIntegrationEnvironment;
  registry?: IntegrationProviderRegistry;
  ownerDeletionFence?: {
    isCalendarOwnerDeletionInProgress(ownerId: string, now: Date): Promise<boolean>;
  };
  now?: () => Date;
  fetch?: typeof fetch;
  providerFactory?: (input: Parameters<typeof createLinearWorkProvider>[0]) => Provider;
};
export type LinearObservationRefreshResult =
  | { status: "confirmed"; accountId: string; resourceCount: number; confirmedAt: string }
  | { status: "coalesced" | "deferred"; accountId: string; retryAt: string }
  | { status: "not_configured"; accountId: string };

function safeError(error: unknown) {
  if (error instanceof LinearIntegrationServiceError) return error;
  if (error instanceof z.ZodError) return new LinearIntegrationServiceError("invalid_request");
  if (error instanceof IntegrationConnectionError || error instanceof LinearObservationError)
    return new LinearIntegrationServiceError("conflict");
  if (error instanceof LinearWorkProviderError) {
    if (error.code === "rate_limited")
      return new LinearIntegrationServiceError("rate_limited", error.retryAt);
    if (["permission_required", "identity_mismatch"].includes(error.code))
      return new LinearIntegrationServiceError("permission_required");
  }
  return new LinearIntegrationServiceError("unavailable");
}

/** Bounded provider adapter; scheduled use still requires exact registration
 * and explicit read rollout. It never captures a task or publishes. */
export function createLinearObservationService(dependencies: Dependencies = {}) {
  const environment = dependencies.environment ?? process.env;
  const registry = dependencies.registry ?? integrationProviderRegistry;
  const now = dependencies.now ?? (() => new Date());
  let administration = dependencies.administration;
  let connections = dependencies.connections;
  let observations = dependencies.observations;
  let access = dependencies.access;
  let deletion = dependencies.ownerDeletionFence;
  let reconciliation = dependencies.reconciliation;
  const scopes = () => (administration ??= createLinearAdministrationRepository());
  const accounts = () => (connections ??= createLinearConnectionRepository());
  const writer = () => (observations ??= createLinearObservationRepository());
  function active(ownerId: string) {
    if (
      !resolveLinearRolloutState(environment, ownerId).available ||
      !isDeepStrictEqual(registry.getExact("linear", 1), linearProviderManifestV1)
    )
      throw new LinearIntegrationServiceError("unavailable");
  }
  async function current(ownerId: string, snapshot?: Scope, accountId = snapshot?.connectionId) {
    active(ownerId);
    deletion ??= createCalendarIntegrationRepository();
    if (await deletion.isCalendarOwnerDeletionInProgress(ownerId, now()))
      throw new LinearIntegrationServiceError("conflict");
    if (!accountId) throw new LinearIntegrationServiceError("invalid_request");
    const scope = await scopes().getScope(ownerId, accountId);
    if (!scope) throw new LinearIntegrationServiceError("not_found");
    const connection = await accounts().getConnection(ownerId, accountId);
    if (
      !connection ||
      scope.ownerId !== ownerId ||
      scope.connectionId !== accountId ||
      connection.provider !== "linear" ||
      connection.providerSubjectId !== scope.providerSubjectId ||
      connection.providerInstance !== scope.workspaceId ||
      connection.grantRevision !== scope.grantRevision ||
      scope.paused ||
      ["revoked", "reauthorization_required"].includes(connection.health) ||
      ["connecting", "paused", "disconnected", "permission_required"].includes(
        connection.state ?? ""
      )
    )
      throw new LinearIntegrationServiceError("conflict");
    if (
      snapshot &&
      (scope.providerSubjectId !== snapshot.providerSubjectId ||
        scope.version !== snapshot.version ||
        scope.grantRevision !== snapshot.grantRevision ||
        scope.workspaceId !== snapshot.workspaceId ||
        scope.viewerId !== snapshot.viewerId ||
        scope.workspaceUrlKey !== snapshot.workspaceUrlKey ||
        !isDeepStrictEqual(scope.selectedScope, snapshot.selectedScope))
    )
      throw new LinearIntegrationServiceError("conflict");
    if (snapshot && connection.retryNotBefore && connection.retryNotBefore > now())
      throw new LinearIntegrationServiceError("rate_limited", connection.retryNotBefore);
    const grantedScopes = linearGrantedScopesSchema.parse(connection.grantedScopes);
    assertIntegrationProviderPolicy(linearProviderManifestV1, {
      provider: "linear",
      manifestVersion: 1,
      grantedScopes,
      enabledCapabilities: [
        { capabilityId: "available_issues", resourceType: "issue", direction: "observe" },
        { capabilityId: "available_projects", resourceType: "project", direction: "observe" }
      ]
    });
    linearSelectedScopeV1Schema.parse(scope.selectedScope);
    return { scope, connection };
  }

  async function refresh(
    ownerIdValue: string,
    accountIdValue: string,
    scheduled = false
  ): Promise<LinearObservationRefreshResult> {
    let claim: { claimToken: string; claimExpiresAt: Date } | undefined;
    let ownerId: string | undefined;
    let accountId: string | undefined;
    let snapshot: Scope | undefined;
    let consecutiveFailures = 0;
    let committed = false;
    try {
      ownerId = z.uuid().parse(ownerIdValue).toLowerCase();
      accountId = z.uuid().parse(accountIdValue).toLowerCase();
      const initial = await current(ownerId, undefined, accountId);
      snapshot = structuredClone(initial.scope);
      consecutiveFailures = initial.connection.consecutiveFailures;
      if (
        !snapshot.selectedScope.teams.some(
          ({ projectIds, includeUnprojected }) =>
            projectIds === null || projectIds.length > 0 || includeUnprojected
        )
      )
        return { status: "not_configured", accountId };
      const discovery = await accounts().claimConnectionDiscovery(ownerId, accountId, {
        expectedGrantRevision: snapshot.grantRevision,
        leaseMilliseconds: 120_000
      });
      if (discovery.kind !== "claimed")
        return { status: discovery.kind, accountId, retryAt: discovery.retryAt.toISOString() };
      claim = discovery.claim;
      const progress: LinearReconciliationPlan | undefined = scheduled
        ? await (reconciliation ??= createLinearReconciliationRepository()).prepare(
            ownerId,
            accountId,
            claim.claimToken
          )
        : undefined;
      const grant = await (access ??= createLinearIntegrationService({ environment, now }).access)(
        ownerId,
        accountId
      );
      if (
        grant.connectionId !== accountId ||
        grant.grantRevision !== snapshot.grantRevision ||
        grant.identity.workspaceId !== snapshot.workspaceId ||
        grant.identity.viewerId !== snapshot.viewerId
      )
        throw new LinearIntegrationServiceError("conflict");
      const startedAt = now().getTime();
      const check = async () => {
        await current(ownerId!, snapshot!);
        if (
          claim!.claimExpiresAt.getTime() <= now().getTime() ||
          now().getTime() - startedAt >= 110_000
        )
          throw new LinearIntegrationServiceError("conflict");
      };
      await check();
      const provider = (dependencies.providerFactory ?? createLinearWorkProvider)({
        accessToken: grant.accessToken,
        context: { workspaceId: snapshot.workspaceId, viewerId: snapshot.viewerId },
        now,
        beforeRequest: check,
        fetch: dependencies.fetch
      });
      const resources: LinearWorkResourceV1[] = [];
      const unavailableResourceIds: string[] = [];
      const workspaceContext = () => {
        const parsed = z
          .object({
            workspaceId: z.uuid(),
            viewerId: z.uuid(),
            workspaceName: linearWorkResourceV1Schema.shape.workspace.shape.name,
            workspaceUrlKey: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,99}$/)
          })
          .strict()
          .safeParse(provider.getWorkspaceContext());
        if (
          !parsed.success ||
          parsed.data.workspaceId !== snapshot!.workspaceId ||
          parsed.data.viewerId !== snapshot!.viewerId
        )
          throw new LinearWorkProviderError("invalid_response");
        return parsed.data;
      };
      const identities = new Set<string>();
      const teamIds = new Set(snapshot.selectedScope.teams.map(({ teamId }) => teamId));
      let pages = 0;
      let retryNotBefore: Date | null = null;
      for (const kind of ["issue", "project"] as const) {
        let continuation: LinearProviderContinuation | undefined;
        for (;;) {
          await check();
          if (++pages > 250) throw new LinearWorkProviderError("budget_exceeded");
          const page = await (kind === "issue" ? provider.listIssues : provider.listProjects)({
            scope: snapshot.selectedScope,
            continuation,
            ...(progress?.updatedSince ? { updatedSince: progress.updatedSince } : {})
          });
          if (page.complete ? Boolean(page.continuation) : !page.continuation)
            throw new LinearWorkProviderError("invalid_response");
          if (page.retryAt && (!retryNotBefore || page.retryAt > retryNotBefore))
            retryNotBefore = page.retryAt;
          const workspace = workspaceContext();
          for (const candidate of page.items) {
            const parsed = linearWorkResourceV1Schema.safeParse(candidate);
            if (!parsed.success) throw new LinearWorkProviderError("invalid_response");
            const resource = parsed.data;
            if (
              resource.identity.resourceType !== kind ||
              resource.identity.providerInstanceId !== snapshot.workspaceId ||
              resource.teams.some(({ id }) => !teamIds.has(id)) ||
              !linearResourceInSelectedScopeV1(resource, snapshot.selectedScope) ||
              new URL(resource.externalUrl).pathname.split("/")[1] !== workspace.workspaceUrlKey
            )
              throw new LinearWorkProviderError("scope_mismatch");
            const key = `${kind}:${resource.identity.immutableResourceId}`;
            if (identities.has(key)) throw new LinearWorkProviderError("invalid_response");
            identities.add(key);
            resources.push(resource);
          }
          if (resources.length > 7_500) throw new LinearWorkProviderError("budget_exceeded");
          if (page.complete) break;
          if (page.retryAt) throw new LinearWorkProviderError("rate_limited", page.retryAt);
          continuation = page.continuation!;
        }
      }
      if (progress) {
        for (const target of progress.linked) {
          await check();
          if (!provider.getResource) throw new LinearWorkProviderError("invalid_response");
          try {
            const exact = linearWorkResourceV1Schema.parse(
              await provider.getResource({
                kind: target.kind,
                resourceId: target.resourceUuid,
                scope: snapshot.selectedScope
              })
            );
            if (
              exact.identity.resourceType !== target.kind ||
              exact.identity.immutableResourceId !== target.resourceUuid ||
              exact.identity.providerInstanceId !== snapshot.workspaceId ||
              exact.teams.some(({ id }) => !teamIds.has(id)) ||
              !linearResourceInSelectedScopeV1(exact, snapshot.selectedScope) ||
              new URL(exact.externalUrl).pathname.split("/")[1] !==
                workspaceContext().workspaceUrlKey
            )
              throw new LinearWorkProviderError("identity_mismatch");
            const key = `${target.kind}:${target.resourceUuid}`;
            if (identities.has(key)) {
              const index = resources.findIndex(
                (resource) =>
                  resource.identity.resourceType === target.kind &&
                  resource.identity.immutableResourceId === target.resourceUuid
              );
              if (new Date(exact.providerUpdatedAt) < new Date(resources[index]!.providerUpdatedAt))
                throw new LinearWorkProviderError("invalid_response");
              resources[index] = exact;
            } else {
              identities.add(key);
              resources.push(exact);
            }
            if (resources.length > 7_500) throw new LinearWorkProviderError("budget_exceeded");
          } catch (error) {
            if (
              error instanceof LinearWorkResourceOutOfScopeError ||
              (error instanceof LinearWorkProviderError && error.code === "resource_unavailable")
            )
              unavailableResourceIds.push(target.resourceId);
            else throw error;
          }
        }
      }
      await check();
      // Exact reads share the provider session's response-driven quota. The
      // final successful read can exhaust it without throwing; persist its
      // reset deadline together with the confirmed projections.
      const finalRetry = provider.getRetryAt?.();
      if (finalRetry && (!retryNotBefore || finalRetry > retryNotBefore))
        retryNotBefore = z.date().parse(finalRetry);
      const { viewerId: _viewerId, ...verifiedWorkspace } = workspaceContext();
      const input = {
        expectedProviderSubjectId: snapshot.providerSubjectId,
        expectedWorkspaceId: snapshot.workspaceId,
        expectedViewerId: snapshot.viewerId,
        expectedGrantRevision: snapshot.grantRevision,
        expectedScopeVersion: snapshot.version,
        claimToken: claim.claimToken,
        resources,
        verifiedWorkspace,
        retryNotBefore
      };
      const observations = writer();
      if (progress && !observations.confirmRefresh)
        throw new LinearIntegrationServiceError("unavailable");
      const confirmed = progress
        ? await observations.confirmRefresh!(ownerId, accountId, {
            ...input,
            progress: {
              version: progress.version,
              mode: progress.mode,
              startedAt: progress.startedAt,
              updatedSince: progress.updatedSince,
              linkedCursor: progress.linkedCursor,
              unavailableResourceIds
            }
          })
        : await observations.confirmSnapshot(ownerId, accountId, input);
      committed = true;
      return {
        status: "confirmed",
        accountId,
        resourceCount: confirmed.resourceIds.length,
        confirmedAt: confirmed.confirmedAt.toISOString()
      };
    } catch (error) {
      let persistedRetryAt: Date | null = null;
      if (claim && snapshot && ownerId && accountId && error instanceof LinearWorkProviderError) {
        const permission = ["permission_required", "identity_mismatch"].includes(error.code);
        const failures = Math.min(1_000, consecutiveFailures + 1);
        const checkedAt = now();
        const backoff = failures >= 3 ? 900_000 : 30_000 * 2 ** (failures - 1);
        const retryAt = new Date(
          checkedAt.getTime() +
            Math.max(
              1_000,
              Math.min(
                900_000,
                Math.max(backoff, (error.retryAt?.getTime() ?? 0) - checkedAt.getTime())
              )
            )
        );
        try {
          await current(ownerId, snapshot);
          const recorded = await accounts().completeConnectionDiscoveryClaim(ownerId, accountId, {
            claimToken: claim.claimToken,
            expectedGrantRevision: snapshot.grantRevision,
            health: permission ? "reauthorization_required" : "degraded",
            state: permission ? "permission_required" : "stale",
            statusReason: permission
              ? "work_permission_required"
              : error.code === "rate_limited"
                ? "work_rate_limited"
                : "work_refresh_unavailable",
            consecutiveFailures: failures,
            retryNotBefore: retryAt,
            now: checkedAt
          });
          if (recorded) persistedRetryAt = retryAt;
        } catch {
          /* A replaced scope, claim or grant keeps its current authority. */
        }
      }
      const safe =
        error instanceof LinearWorkProviderError &&
        error.code === "rate_limited" &&
        persistedRetryAt
          ? new LinearIntegrationServiceError("rate_limited", persistedRetryAt)
          : safeError(error);
      annotateRouteTelemetry({ provider: "linear", phase: "work_observation", reason: safe.code });
      throw safe;
    } finally {
      if (claim && ownerId && accountId && !committed) {
        try {
          await accounts().releaseConnectionDiscoveryClaim(ownerId, accountId, {
            claimToken: claim.claimToken
          });
        } catch {
          annotateRouteTelemetry({
            provider: "linear",
            phase: "work_observation",
            reason: "claim_release_unconfirmed"
          });
        }
      }
    }
  }
  return {
    refresh: (owner: string, account: string) => refresh(owner, account),
    refreshScheduled: (owner: string, account: string) => refresh(owner, account, true),
    async refreshOwner(ownerIdValue: string) {
      let ownerId: string;
      let connections: Awaited<ReturnType<IntegrationConnectionRepository["listConnections"]>>;
      try {
        ownerId = z.uuid().parse(ownerIdValue).toLowerCase();
        active(ownerId);
        deletion ??= createCalendarIntegrationRepository();
        if (await deletion.isCalendarOwnerDeletionInProgress(ownerId, now()))
          throw new LinearIntegrationServiceError("conflict");
        connections = await accounts().listConnections(ownerId);
      } catch (error) {
        throw safeError(error);
      }
      if (connections.length > 25) throw new LinearIntegrationServiceError("conflict");
      const results: Array<
        | LinearObservationRefreshResult
        | { status: "failed"; accountId: string; reason: LinearIntegrationServiceError["code"] }
      > = [];
      for (const account of connections) {
        try {
          results.push(await refresh(ownerId, account.id));
        } catch (error) {
          results.push({ status: "failed", accountId: account.id, reason: safeError(error).code });
        }
      }
      return { accounts: results };
    }
  };
}
