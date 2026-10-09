import {
  linearCatalogInputV1Schema,
  linearCatalogOutputV1Schema,
  linearPauseUpdateInputV1Schema,
  linearScopeInputV1Schema,
  linearScopeOutputV1Schema,
  linearScopeUpdateInputV1Schema,
  type LinearScopeStateV1
} from "@uredan/application";
import {
  createCalendarIntegrationRepository,
  createLinearAdministrationRepository,
  createLinearConnectionRepository,
  IntegrationConnectionError,
  type LinearAdministrationRepository,
  type IntegrationConnectionRepository
} from "@uredan/db";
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
  type LinearProviderContinuation,
  type LinearProviderPage
} from "./linear-work-provider";
import { annotateRouteTelemetry } from "./route-telemetry";

type Scope = NonNullable<Awaited<ReturnType<LinearAdministrationRepository["getScope"]>>>;
type Access = ReturnType<typeof createLinearIntegrationService>["access"];
type Provider = ReturnType<typeof createLinearWorkProvider>;
type Fetch = typeof globalThis.fetch;

function errorFor(error: unknown): LinearIntegrationServiceError {
  if (error instanceof LinearIntegrationServiceError) return error;
  if (error instanceof z.ZodError) return new LinearIntegrationServiceError("invalid_request");
  if (error instanceof IntegrationConnectionError)
    return new LinearIntegrationServiceError("conflict");
  if (error instanceof LinearWorkProviderError) {
    if (error.code === "rate_limited")
      return new LinearIntegrationServiceError("rate_limited", error.retryAt);
    if (error.code === "permission_required")
      return new LinearIntegrationServiceError("permission_required");
    if (error.code === "identity_mismatch")
      return new LinearIntegrationServiceError("permission_required");
  }
  return new LinearIntegrationServiceError("unavailable");
}

async function collect<T extends { id: string }>(
  read: (continuation?: LinearProviderContinuation) => Promise<LinearProviderPage<T>>,
  maximum: number,
  requireComplete = false
) {
  const items: T[] = [];
  const ids = new Set<string>();
  let continuation: LinearProviderContinuation | undefined;
  for (;;) {
    const page = await read(continuation);
    for (const item of page.items) {
      if (ids.has(item.id)) throw new LinearWorkProviderError("invalid_response");
      ids.add(item.id);
      items.push(item);
    }
    if (items.length > maximum) throw new LinearWorkProviderError("budget_exceeded");
    if (page.complete) return { items, hasMore: false };
    if (!page.continuation) throw new LinearWorkProviderError("invalid_response");
    if (page.retryAt) throw new LinearWorkProviderError("rate_limited", page.retryAt);
    if (items.length === maximum) {
      if (requireComplete) throw new LinearWorkProviderError("budget_exceeded");
      return { items, hasMore: true };
    }
    continuation = page.continuation;
  }
}

export function createLinearResourceAdministrationService(
  dependencies: {
    administration?: LinearAdministrationRepository;
    connections?: IntegrationConnectionRepository;
    access?: Access;
    environment?: LinearIntegrationEnvironment;
    now?: () => Date;
    fetch?: Fetch;
    providerFactory?: typeof createLinearWorkProvider;
    ownerDeletionFence?: {
      isCalendarOwnerDeletionInProgress(ownerId: string, now: Date): Promise<boolean>;
    };
  } = {}
) {
  const environment = dependencies.environment ?? process.env;
  const now = dependencies.now ?? (() => new Date());
  let administration = dependencies.administration;
  let connections = dependencies.connections;
  let access = dependencies.access;
  let deletion = dependencies.ownerDeletionFence;
  const repository = () => (administration ??= createLinearAdministrationRepository());
  const connectionRepository = () => (connections ??= createLinearConnectionRepository());

  async function protect<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      const safe = errorFor(error);
      annotateRouteTelemetry({
        provider: "linear",
        phase: "resource_administration",
        reason: safe.code
      });
      throw safe;
    }
  }
  async function activeOwner(ownerId: string) {
    deletion ??= createCalendarIntegrationRepository();
    if (await deletion.isCalendarOwnerDeletionInProgress(ownerId, now()))
      throw new LinearIntegrationServiceError("conflict");
  }
  async function owned(ownerId: string, accountId: string): Promise<Scope> {
    const scope = await repository().getScope(ownerId, accountId);
    if (!scope) throw new LinearIntegrationServiceError("not_found");
    return scope;
  }
  function writable(ownerId: string, canWrite: boolean) {
    if (!canWrite) throw new LinearIntegrationServiceError("read_only");
    if (!resolveLinearRolloutState(environment, ownerId).available)
      throw new LinearIntegrationServiceError("unavailable");
  }
  function dto(ownerId: string, scope: Scope, readOnly: boolean): LinearScopeStateV1 {
    return linearScopeOutputV1Schema.parse({
      accountId: scope.connectionId,
      workspaceId: scope.workspaceId,
      scopeVersion: scope.version,
      grantRevision: scope.grantRevision,
      paused: scope.paused,
      selectedScope: scope.selectedScope,
      available: resolveLinearRolloutState(environment, ownerId).available,
      readOnly
    });
  }
  async function current(ownerId: string, snapshot: Scope) {
    if (!resolveLinearRolloutState(environment, ownerId).available)
      throw new LinearIntegrationServiceError("unavailable");
    await activeOwner(ownerId);
    const scope = await owned(ownerId, snapshot.connectionId);
    if (
      scope.version !== snapshot.version ||
      scope.grantRevision !== snapshot.grantRevision ||
      scope.paused ||
      ["revoked", "reauthorization_required"].includes(scope.health)
    )
      throw new LinearIntegrationServiceError("conflict");
    return scope;
  }
  function sameReview(
    scope: Scope,
    input: { expectedScopeVersion: number; expectedGrantRevision: number }
  ) {
    if (
      scope.version !== input.expectedScopeVersion ||
      scope.grantRevision !== input.expectedGrantRevision
    )
      throw new LinearIntegrationServiceError("conflict");
  }
  async function readProvider<T>(
    ownerId: string,
    snapshot: Scope,
    operation: (provider: Provider) => Promise<T>
  ) {
    if (!resolveLinearRolloutState(environment, ownerId).available)
      throw new LinearIntegrationServiceError("unavailable");
    await current(ownerId, snapshot);
    access ??= createLinearIntegrationService({ environment, now }).access;
    const grant = await access(ownerId, snapshot.connectionId);
    if (
      grant.grantRevision !== snapshot.grantRevision ||
      grant.identity.workspaceId !== snapshot.workspaceId ||
      grant.identity.viewerId !== snapshot.viewerId
    )
      throw new LinearIntegrationServiceError("conflict");
    const connection = await connectionRepository().getConnection(ownerId, snapshot.connectionId);
    if (!connection || connection.grantRevision !== snapshot.grantRevision)
      throw new LinearIntegrationServiceError("conflict");
    const discovery = await connectionRepository().claimConnectionDiscovery(
      ownerId,
      snapshot.connectionId,
      { expectedGrantRevision: snapshot.grantRevision, leaseMilliseconds: 120_000 }
    );
    if (discovery.kind !== "claimed")
      throw new LinearIntegrationServiceError("rate_limited", discovery.retryAt);
    try {
      const provider = (dependencies.providerFactory ?? createLinearWorkProvider)({
        accessToken: grant.accessToken,
        context: { workspaceId: snapshot.workspaceId, viewerId: snapshot.viewerId },
        now,
        // Keep local fence errors distinct from sanitized provider failures.
        beforeRequest: () => current(ownerId, snapshot).then(() => undefined),
        fetch: dependencies.fetch ?? fetch
      });
      const result = await operation(provider);
      await current(ownerId, snapshot);
      return result;
    } catch (error) {
      if (error instanceof LinearWorkProviderError) {
        const permission = ["permission_required", "identity_mismatch"].includes(error.code);
        const retryAt = error.retryAt ?? new Date(now().getTime() + 60_000);
        try {
          await connectionRepository().completeConnectionDiscoveryClaim(
            ownerId,
            snapshot.connectionId,
            {
              claimToken: discovery.claim.claimToken,
              expectedGrantRevision: snapshot.grantRevision,
              health: permission ? "reauthorization_required" : "degraded",
              state: permission ? "permission_required" : "stale",
              statusReason:
                error.code === "identity_mismatch"
                  ? "provider_identity_mismatch"
                  : error.code === "rate_limited"
                    ? "resource_catalog_rate_limited"
                    : "resource_catalog_unavailable",
              consecutiveFailures: Math.min(1_000, connection.consecutiveFailures + 1),
              retryNotBefore: retryAt,
              now: now()
            }
          );
        } catch {
          /* A replaced claim cannot overwrite current health. */
        }
      }
      throw error;
    } finally {
      try {
        await connectionRepository().releaseConnectionDiscoveryClaim(
          ownerId,
          snapshot.connectionId,
          { claimToken: discovery.claim.claimToken }
        );
      } catch {
        annotateRouteTelemetry({
          provider: "linear",
          phase: "resource_administration",
          reason: "claim_release_unconfirmed"
        });
      }
    }
  }

  return {
    scope(ownerIdValue: string, inputValue: unknown, readOnly: boolean) {
      return protect(async () => {
        const ownerId = z.uuid().parse(ownerIdValue);
        const input = linearScopeInputV1Schema.parse(inputValue);
        return dto(ownerId, await owned(ownerId, input.accountId), readOnly);
      });
    },
    catalog(ownerIdValue: string, inputValue: unknown) {
      return protect(async () => {
        const ownerId = z.uuid().parse(ownerIdValue);
        const input = linearCatalogInputV1Schema.parse(inputValue);
        const snapshot = await owned(ownerId, input.accountId);
        return readProvider(ownerId, snapshot, async (provider) => {
          const teams = await collect(
            (continuation) => provider.listTeams({ search: input.teamSearch, continuation }),
            100
          );
          const projects = input.teamIds.length
            ? await collect(
                (continuation) =>
                  provider.listProjectCatalog({
                    teamIds: input.teamIds,
                    search: input.projectSearch,
                    continuation
                  }),
                100
              )
            : { items: [], hasMore: false };
          const selectedTeamIds = snapshot.selectedScope.teams.map(({ teamId }) => teamId);
          const projectIds = [
            ...new Set(snapshot.selectedScope.teams.flatMap(({ projectIds }) => projectIds ?? []))
          ];
          const selectedTeams = selectedTeamIds.length
            ? (
                await collect(
                  (continuation) => provider.listTeams({ teamIds: selectedTeamIds, continuation }),
                  100,
                  true
                )
              ).items
            : [];
          const selectedProjects = projectIds.length
            ? (
                await collect(
                  (continuation) =>
                    provider.listProjectCatalog({
                      teamIds: selectedTeamIds,
                      projectIds,
                      continuation
                    }),
                  500,
                  true
                )
              ).items
            : [];
          const projectDto = (project: (typeof selectedProjects)[number]) => ({
            id: project.id,
            name: project.name,
            teamIds: project.teams.map(({ id }) => id)
          });
          return linearCatalogOutputV1Schema.parse({
            accountId: snapshot.connectionId,
            scopeVersion: snapshot.version,
            grantRevision: snapshot.grantRevision,
            teams: teams.items,
            projects: projects.items.map(projectDto),
            teamHasMore: teams.hasMore,
            projectHasMore: projects.hasMore,
            selectedTeams,
            selectedProjects: selectedProjects.map(projectDto)
          });
        });
      });
    },
    updateScope(ownerIdValue: string, inputValue: unknown, canWrite: boolean) {
      return protect(async () => {
        const ownerId = z.uuid().parse(ownerIdValue);
        const input = linearScopeUpdateInputV1Schema.parse(inputValue);
        writable(ownerId, canWrite);
        const snapshot = await owned(ownerId, input.accountId);
        sameReview(snapshot, input);
        await readProvider(ownerId, snapshot, async (provider) => {
          const teamIds = input.selectedScope.teams.map(({ teamId }) => teamId);
          const projectIds = [
            ...new Set(input.selectedScope.teams.flatMap(({ projectIds }) => projectIds ?? []))
          ];
          const teams = teamIds.length
            ? (
                await collect(
                  (continuation) => provider.listTeams({ teamIds, continuation }),
                  100,
                  true
                )
              ).items
            : [];
          if (teams.length !== teamIds.length)
            throw new LinearIntegrationServiceError("permission_required");
          const projects = projectIds.length
            ? (
                await collect(
                  (continuation) =>
                    provider.listProjectCatalog({ teamIds, projectIds, continuation }),
                  500,
                  true
                )
              ).items
            : [];
          if (
            input.selectedScope.teams.some((team) =>
              team.projectIds?.some(
                (projectId) =>
                  !projects.some(
                    (project) =>
                      project.id === projectId && project.teams.some(({ id }) => id === team.teamId)
                  )
              )
            )
          )
            throw new LinearIntegrationServiceError("permission_required");
        });
        await repository().updateScope(ownerId, input.accountId, { ...input });
        return dto(ownerId, await owned(ownerId, input.accountId), false);
      });
    },
    updatePause(ownerIdValue: string, inputValue: unknown, canWrite: boolean) {
      return protect(async () => {
        const ownerId = z.uuid().parse(ownerIdValue);
        const input = linearPauseUpdateInputV1Schema.parse(inputValue);
        if (!input.paused) writable(ownerId, canWrite);
        await activeOwner(ownerId);
        const snapshot = await owned(ownerId, input.accountId);
        sameReview(snapshot, input);
        await repository().updateScope(ownerId, input.accountId, {
          expectedGrantRevision: input.expectedGrantRevision,
          expectedScopeVersion: input.expectedScopeVersion,
          paused: input.paused
        });
        return dto(ownerId, await owned(ownerId, input.accountId), !canWrite);
      });
    }
  };
}
