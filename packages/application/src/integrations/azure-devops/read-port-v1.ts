import type { NormalizedWorkSourceItem } from "../../work-sources/provider-adapter";
import type {
  AzureDevOpsAccountProjectionV1,
  AzureDevOpsProfileProjectionV1,
  AzureDevOpsProjectProjectionV1,
  AzureDevOpsPullRequestListProjectionContextV1,
  AzureDevOpsReportingPageProjectionV1,
  AzureDevOpsReportingProjectionContextV1,
  AzureDevOpsRepositoryProjectionV1,
  AzureDevOpsWorkItemStateProjectionV1,
  AzureDevOpsWorkItemTypeProjectionV1
} from "./adapter-v1";
import type { AzureDevOpsResolvedServiceV1, AzureDevOpsWiqlStateV1 } from "./read-request-v1";
import type { AzureDevOpsRateLimitSignals } from "./request-policy-v1";

export type AzureDevOpsReadResultV1<T> = Readonly<{
  value: T;
  rateLimit: Readonly<AzureDevOpsRateLimitSignals>;
  nextRequestNotBefore: Date | null;
}>;

export type AzureDevOpsProjectsPageV1 = Readonly<{
  projects: readonly AzureDevOpsProjectProjectionV1[];
  continuationToken: number | null;
  complete: boolean;
}>;

export type AzureDevOpsPullRequestsPageV1 = Readonly<{
  items: readonly NormalizedWorkSourceItem[];
  nextSkip: number | null;
  complete: boolean;
}>;

type AzureDevOpsReadCallV1 = Readonly<{ signal?: AbortSignal }>;

/**
 * Application-owned Azure DevOps v1 data-plane port. Implementations return
 * only strict retained projections; credentials and raw provider payloads
 * never cross this boundary. Every resolved service passed to a data method
 * must be the attested handle returned by this same port instance.
 */
export interface AzureDevOpsReadPortV1 {
  getProfile(
    input?: AzureDevOpsReadCallV1
  ): Promise<AzureDevOpsReadResultV1<AzureDevOpsProfileProjectionV1>>;
  listAccounts(
    input: AzureDevOpsReadCallV1 & Readonly<{ memberId: string }>
  ): Promise<AzureDevOpsReadResultV1<readonly AzureDevOpsAccountProjectionV1[]>>;
  resolveResourceArea(
    input: AzureDevOpsReadCallV1 & Readonly<{ organizationId: string; resourceAreaId: string }>
  ): Promise<AzureDevOpsReadResultV1<AzureDevOpsResolvedServiceV1>>;
  listProjectsPage(
    input: AzureDevOpsReadCallV1 &
      Readonly<{
        resolvedService: AzureDevOpsResolvedServiceV1;
        continuationToken?: number;
        top?: number;
      }>
  ): Promise<AzureDevOpsReadResultV1<AzureDevOpsProjectsPageV1>>;
  listRepositories(
    input: AzureDevOpsReadCallV1 &
      Readonly<{ resolvedService: AzureDevOpsResolvedServiceV1; projectId: string }>
  ): Promise<AzureDevOpsReadResultV1<readonly AzureDevOpsRepositoryProjectionV1[]>>;
  listWorkItemTypes(
    input: AzureDevOpsReadCallV1 &
      Readonly<{ resolvedService: AzureDevOpsResolvedServiceV1; projectId: string }>
  ): Promise<AzureDevOpsReadResultV1<readonly AzureDevOpsWorkItemTypeProjectionV1[]>>;
  listWorkItemStates(
    input: AzureDevOpsReadCallV1 &
      Readonly<{
        resolvedService: AzureDevOpsResolvedServiceV1;
        projectId: string;
        referenceName: string;
      }>
  ): Promise<AzureDevOpsReadResultV1<readonly AzureDevOpsWorkItemStateProjectionV1[]>>;
  queryActiveWorkItemIds(
    input: AzureDevOpsReadCallV1 &
      Readonly<{
        resolvedService: AzureDevOpsResolvedServiceV1;
        projectId: string;
        stateCatalog: readonly AzureDevOpsWiqlStateV1[];
      }>
  ): Promise<AzureDevOpsReadResultV1<readonly number[]>>;
  readWorkItemsBatch(
    input: AzureDevOpsReadCallV1 &
      Readonly<{
        resolvedService: AzureDevOpsResolvedServiceV1;
        context: AzureDevOpsReportingProjectionContextV1;
        ids: readonly number[];
      }>
  ): Promise<AzureDevOpsReadResultV1<readonly NormalizedWorkSourceItem[]>>;
  readWorkItem(
    input: AzureDevOpsReadCallV1 &
      Readonly<{
        resolvedService: AzureDevOpsResolvedServiceV1;
        context: AzureDevOpsReportingProjectionContextV1;
        workItemId: number;
      }>
  ): Promise<AzureDevOpsReadResultV1<NormalizedWorkSourceItem>>;
  readWorkItemRevisionsPage(
    input: AzureDevOpsReadCallV1 &
      Readonly<{
        resolvedService: AzureDevOpsResolvedServiceV1;
        context: AzureDevOpsReportingProjectionContextV1;
        workItemTypes: readonly string[];
        continuationToken?: string;
      }>
  ): Promise<AzureDevOpsReadResultV1<AzureDevOpsReportingPageProjectionV1>>;
  listPullRequestsPage(
    input: AzureDevOpsReadCallV1 &
      Readonly<{
        resolvedService: AzureDevOpsResolvedServiceV1;
        context: AzureDevOpsPullRequestListProjectionContextV1;
        status: "active" | "completed" | "abandoned";
        skip: number;
        top: number;
        minTime?: string;
        maxTime?: string;
        queryTimeRangeType?: "created" | "closed";
      }>
  ): Promise<AzureDevOpsReadResultV1<AzureDevOpsPullRequestsPageV1>>;
  readPullRequest(
    input: AzureDevOpsReadCallV1 &
      Readonly<{
        resolvedService: AzureDevOpsResolvedServiceV1;
        context: AzureDevOpsPullRequestListProjectionContextV1;
        pullRequestId: number;
      }>
  ): Promise<AzureDevOpsReadResultV1<NormalizedWorkSourceItem>>;
}
