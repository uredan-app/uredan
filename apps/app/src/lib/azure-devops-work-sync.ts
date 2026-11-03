import {
  azureDevOpsResourceAreaIds,
  WorkSourceAdapterError,
  type AzureDevOpsReadOperationId,
  type AzureDevOpsReadPortV1,
  type AzureDevOpsReadResultV1,
  type AzureDevOpsResolvedServiceV1,
  type AzureDevOpsWiqlStateV1,
  type NormalizedWorkSourceItem
} from "@uredan/application";

import { IntegrationItemError } from "@uredan/db";

import { AzureDevOpsReadProviderError } from "./azure-devops-read-provider";

/**
 * Runtime limits adopted before the per-item replacement transaction is
 * replaced with bounded bulk writes. A scope above its limit fails closed with
 * `limit_exceeded`; it is never persisted as a silently capped set.
 */
export const azureDevOpsWorkSyncLimits = Object.freeze({
  itemsPerScope: 500,
  itemsPerRun: 2_000,
  workItemTypesPerProject: 64,
  pullRequestPageSize: 100
});

const WORK_ITEM_BATCH_SIZE = 200;

export type AzureDevOpsSyncReadPort = Pick<
  AzureDevOpsReadPortV1,
  | "resolveResourceArea"
  | "listWorkItemTypes"
  | "listWorkItemStates"
  | "queryActiveWorkItemIds"
  | "readWorkItemsBatch"
  | "listPullRequestsPage"
>;

export type AzureDevOpsSyncScope = Readonly<{
  kind: "project" | "repository";
  organization: Readonly<{ azureId: string; label: string }>;
  project: Readonly<{ azureId: string; label: string }>;
  repository: Readonly<{ azureId: string; label: string }> | null;
}>;

export type AzureDevOpsScopeFailureReason =
  | "permission_required"
  | "resource_unavailable"
  | "limit_exceeded"
  | "provider_response"
  | "conflict";

export type AzureDevOpsSyncStopReason =
  "rate_limited" | "reconnect_required" | "provider_unavailable" | "item_quota";

export type AzureDevOpsSyncRunResult = Readonly<{
  confirmedScopes: number;
  failures: readonly Readonly<{
    scope: AzureDevOpsSyncScope;
    reason: AzureDevOpsScopeFailureReason;
  }>[];
  items: number;
  stop: Readonly<{ reason: AzureDevOpsSyncStopReason; retryAt: Date | null }> | null;
}>;

class ScopeFailure extends Error {
  constructor(readonly reason: AzureDevOpsScopeFailureReason) {
    super("The Azure DevOps scope could not be confirmed.");
  }
}

function classify(
  error: unknown
):
  | { kind: "scope"; reason: AzureDevOpsScopeFailureReason }
  | { kind: "stop"; reason: AzureDevOpsSyncStopReason; retryAt: Date | null }
  | null {
  if (error instanceof ScopeFailure) return { kind: "scope", reason: error.reason };
  if (error instanceof WorkSourceAdapterError)
    return {
      kind: "scope",
      reason: error.code === "limit_exceeded" ? "limit_exceeded" : "provider_response"
    };
  if (error instanceof AzureDevOpsReadProviderError) {
    switch (error.code) {
      case "permission_required":
      case "resource_unavailable":
      case "limit_exceeded":
      case "provider_response":
        return { kind: "scope", reason: error.code };
      case "rate_limited":
        return { kind: "stop", reason: "rate_limited", retryAt: error.retryAt };
      case "reconnect_required":
        return { kind: "stop", reason: "reconnect_required", retryAt: null };
      default:
        return { kind: "stop", reason: "provider_unavailable", retryAt: null };
    }
  }
  if (error instanceof IntegrationItemError) return { kind: "scope", reason: "conflict" };
  return null;
}

export async function synchronizeAzureDevOpsScopes(input: {
  port: AzureDevOpsSyncReadPort;
  scopes: readonly AzureDevOpsSyncScope[];
  verifiedProfileId: string;
  now: () => Date;
  renew: () => Promise<void>;
  persist: (
    scope: AzureDevOpsSyncScope,
    items: readonly NormalizedWorkSourceItem[],
    confirmedAt: Date
  ) => Promise<void>;
  limits?: Partial<Record<keyof typeof azureDevOpsWorkSyncLimits, number>>;
}): Promise<AzureDevOpsSyncRunResult> {
  const limits = { ...azureDevOpsWorkSyncLimits, ...input.limits };
  const services = new Map<string, AzureDevOpsResolvedServiceV1>();
  const failures: { scope: AzureDevOpsSyncScope; reason: AzureDevOpsScopeFailureReason }[] = [];
  let confirmedScopes = 0;
  let items = 0;

  // Retry-After can accompany a successful response. The value is usable, but
  // no further request may be sent before the provider deadline.
  function checked<T>(
    result: AzureDevOpsReadResultV1<T>,
    operation: AzureDevOpsReadOperationId
  ): T {
    if (result.nextRequestNotBefore && result.nextRequestNotBefore > input.now())
      throw new AzureDevOpsReadProviderError(
        "rate_limited",
        operation,
        result.nextRequestNotBefore
      );
    return result.value;
  }

  async function service(organizationId: string, resourceAreaId: string) {
    const key = `${organizationId}:${resourceAreaId}`;
    const cached = services.get(key);
    if (cached) return cached;
    await input.renew();
    const resolved = checked(
      await input.port.resolveResourceArea({ organizationId, resourceAreaId }),
      "resource_area_get"
    );
    services.set(key, resolved);
    return resolved;
  }

  async function workItems(scope: AzureDevOpsSyncScope, confirmedAt: Date) {
    const wit = await service(scope.organization.azureId, azureDevOpsResourceAreaIds.wit);
    await input.renew();
    const types = checked(
      await input.port.listWorkItemTypes({
        resolvedService: wit,
        projectId: scope.project.azureId
      }),
      "work_item_types_list"
    );
    if (types.length > limits.workItemTypesPerProject) throw new ScopeFailure("limit_exceeded");
    const stateCatalog: AzureDevOpsWiqlStateV1[] = [];
    for (const type of [...types].sort((left, right) =>
      left.referenceName.localeCompare(right.referenceName)
    )) {
      await input.renew();
      const states = checked(
        await input.port.listWorkItemStates({
          resolvedService: wit,
          projectId: scope.project.azureId,
          referenceName: type.referenceName
        }),
        "work_item_states_list"
      );
      for (const state of states)
        stateCatalog.push({ workItemType: type.name, state: state.name, category: state.category });
    }
    const active = stateCatalog.some(({ category }) =>
      ["Proposed", "InProgress", "Resolved"].includes(category)
    );
    // A process without active states has a confirmed empty active set.
    if (!active) return [];
    await input.renew();
    const ids = checked(
      await input.port.queryActiveWorkItemIds({
        resolvedService: wit,
        projectId: scope.project.azureId,
        stateCatalog
      }),
      "wiql_query"
    );
    if (ids.length > limits.itemsPerScope) throw new ScopeFailure("limit_exceeded");
    const context = {
      organizationId: scope.organization.azureId,
      organizationLabel: scope.organization.label,
      projectId: scope.project.azureId,
      projectLabel: scope.project.label,
      verifiedProfileId: input.verifiedProfileId,
      resolvedServiceBase: wit.serviceBase,
      stateCatalog,
      lastConfirmedAt: confirmedAt.toISOString()
    };
    const found: NormalizedWorkSourceItem[] = [];
    for (let offset = 0; offset < ids.length; offset += WORK_ITEM_BATCH_SIZE) {
      await input.renew();
      found.push(
        ...checked(
          await input.port.readWorkItemsBatch({
            resolvedService: wit,
            context,
            ids: ids.slice(offset, offset + WORK_ITEM_BATCH_SIZE)
          }),
          "work_items_batch"
        )
      );
    }
    // The WIQL snapshot and batch read are separate requests; an item that
    // left its active category in between is not available for capture.
    return found.filter(({ availableForCapture }) => availableForCapture);
  }

  async function pullRequests(scope: AzureDevOpsSyncScope, confirmedAt: Date) {
    const repository = scope.repository;
    if (!repository) throw new ScopeFailure("provider_response");
    const git = await service(scope.organization.azureId, azureDevOpsResourceAreaIds.git);
    const context = {
      organizationId: scope.organization.azureId,
      organizationLabel: scope.organization.label,
      projectId: scope.project.azureId,
      projectLabel: scope.project.label,
      repositoryId: repository.azureId,
      repositoryLabel: repository.label,
      verifiedProfileId: input.verifiedProfileId,
      resolvedServiceBase: git.serviceBase,
      lastConfirmedAt: confirmedAt.toISOString()
    };
    const byIdentity = new Map<string, NormalizedWorkSourceItem>();
    const maximumPages = Math.ceil(limits.itemsPerScope / limits.pullRequestPageSize) + 1;
    let skip = 0;
    for (let page = 1; ; page += 1) {
      if (page > maximumPages) throw new ScopeFailure("limit_exceeded");
      await input.renew();
      const result = checked(
        await input.port.listPullRequestsPage({
          resolvedService: git,
          context,
          status: "active",
          skip,
          top: limits.pullRequestPageSize
        }),
        "pull_requests_list"
      );
      // Skip-based pages can overlap when a pull request closes mid-scan; the
      // exact artifact identity keeps one observation.
      for (const item of result.items)
        if (!byIdentity.has(item.identity.immutableResourceId))
          byIdentity.set(item.identity.immutableResourceId, item);
      if (byIdentity.size > limits.itemsPerScope) throw new ScopeFailure("limit_exceeded");
      if (result.complete || result.nextSkip === null) break;
      skip = result.nextSkip;
    }
    return [...byIdentity.values()].filter(({ availableForCapture }) => availableForCapture);
  }

  for (const scope of input.scopes) {
    if (items >= limits.itemsPerRun)
      return { confirmedScopes, failures, items, stop: { reason: "item_quota", retryAt: null } };
    const confirmedAt = input.now();
    try {
      const observed =
        scope.kind === "project"
          ? await workItems(scope, confirmedAt)
          : await pullRequests(scope, confirmedAt);
      await input.renew();
      await input.persist(scope, observed, confirmedAt);
      confirmedScopes += 1;
      items += observed.length;
    } catch (error) {
      const classified = classify(error);
      if (!classified) throw error;
      if (classified.kind === "stop")
        return {
          confirmedScopes,
          failures,
          items,
          stop: { reason: classified.reason, retryAt: classified.retryAt }
        };
      failures.push({ scope, reason: classified.reason });
    }
  }
  return { confirmedScopes, failures, items, stop: null };
}
