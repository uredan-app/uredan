import { Buffer } from "node:buffer";

import {
  azureDevOpsResourceAreaIds,
  buildAzureDevOpsReadRequestV1,
  normalizeAzureDevOpsPullRequestListProjectionContextV1,
  normalizeAzureDevOpsReportingProjectionContextV1,
  projectAzureDevOpsAccountsV1,
  projectAzureDevOpsProfileV1,
  projectAzureDevOpsProjectsV1,
  projectAzureDevOpsPullRequestV1,
  projectAzureDevOpsPullRequestsV1,
  projectAzureDevOpsRateLimitHeaders,
  projectAzureDevOpsReportingPageV1,
  projectAzureDevOpsRepositoriesV1,
  projectAzureDevOpsResourceAreaV1,
  projectAzureDevOpsWiqlIdsV1,
  projectAzureDevOpsWorkItemStatesV1,
  projectAzureDevOpsWorkItemTypesV1,
  projectAzureDevOpsWorkItemV1,
  projectAzureDevOpsWorkItemsV1,
  WorkSourceAdapterError,
  type AzureDevOpsAccountProjectionV1,
  type AzureDevOpsCompiledReadRequestV1,
  type AzureDevOpsProfileProjectionV1,
  type AzureDevOpsProjectProjectionV1,
  type AzureDevOpsProjectsPageV1,
  type AzureDevOpsPullRequestListProjectionContextV1,
  type AzureDevOpsPullRequestsPageV1,
  type AzureDevOpsReadOperationId,
  type AzureDevOpsReadPortV1,
  type AzureDevOpsReadRequestInputV1,
  type AzureDevOpsReadResultV1,
  type AzureDevOpsReportingPageProjectionV1,
  type AzureDevOpsReportingProjectionContextV1,
  type AzureDevOpsRepositoryProjectionV1,
  type AzureDevOpsResolvedServiceV1,
  type AzureDevOpsResourceAreaProjectionV1,
  type AzureDevOpsWorkItemStateProjectionV1,
  type AzureDevOpsWorkItemTypeProjectionV1,
  type AzureDevOpsWiqlStateV1,
  type NormalizedWorkSourceItem
} from "@uredan/application";

const REQUEST_TIMEOUT_MILLISECONDS = 10_000;
const RESPONSE_LIMIT_BYTES = 5 * 1_024 * 1_024;
const USER_AGENT = "Uredan-Azure-DevOps-Integration";

type ProviderFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type AzureDevOpsReadProviderErrorCode =
  | "cancelled"
  | "invalid_configuration"
  | "limit_exceeded"
  | "permission_required"
  | "provider_response"
  | "provider_unavailable"
  | "rate_limited"
  | "reconnect_required"
  | "resource_unavailable";

export type AzureDevOpsReadTelemetryOutcome = "success" | AzureDevOpsReadProviderErrorCode;
export type AzureDevOpsReadTelemetryDuration =
  "under_100ms" | "under_500ms" | "under_2s" | "at_least_2s";
export type AzureDevOpsReadTelemetryHttpClass = "2xx" | "3xx" | "4xx" | "5xx" | null;
export type AzureDevOpsReadTelemetryRateState = "available" | "delayed" | "exhausted" | "unknown";

export type AzureDevOpsReadTelemetryEvent = Readonly<{
  operation: AzureDevOpsReadOperationId;
  outcome: AzureDevOpsReadTelemetryOutcome;
  duration: AzureDevOpsReadTelemetryDuration;
  httpClass: AzureDevOpsReadTelemetryHttpClass;
  rateState: AzureDevOpsReadTelemetryRateState;
}>;

export class AzureDevOpsReadProviderError extends Error {
  constructor(
    readonly code: AzureDevOpsReadProviderErrorCode,
    readonly operation: AzureDevOpsReadOperationId,
    readonly retryAt: Date | null = null
  ) {
    super(messageForError(code));
    this.name = "AzureDevOpsReadProviderError";
  }
}

export type AzureDevOpsReadProviderConfiguration = Readonly<{
  accessToken: string;
  fetch?: ProviderFetch;
  now?: () => Date;
  observe?: (event: AzureDevOpsReadTelemetryEvent) => void;
  requestTimeoutMilliseconds?: number;
}>;

type CommonRequest = Readonly<{ signal?: AbortSignal }>;

type ResponseMetadata = Readonly<{
  headers: Headers;
  rateLimit: ReturnType<typeof projectAzureDevOpsRateLimitHeaders>;
  retryNotBefore: Date | null;
  status: number;
}>;

function messageForError(code: AzureDevOpsReadProviderErrorCode): string {
  switch (code) {
    case "cancelled":
      return "The Azure DevOps request was cancelled.";
    case "invalid_configuration":
      return "The Azure DevOps read provider is not configured for this request.";
    case "limit_exceeded":
      return "The Azure DevOps response exceeds this integration's safe limit.";
    case "permission_required":
      return "Azure DevOps permission is required for this request.";
    case "provider_response":
      return "Azure DevOps returned an invalid response.";
    case "provider_unavailable":
      return "Azure DevOps is temporarily unavailable.";
    case "rate_limited":
      return "Azure DevOps temporarily limited this integration.";
    case "reconnect_required":
      return "Azure DevOps authorization must be renewed.";
    case "resource_unavailable":
      return "The requested Azure DevOps resource is unavailable.";
  }
}

function readProviderError(
  code: AzureDevOpsReadProviderErrorCode,
  operation: AzureDevOpsReadOperationId,
  retryAt: Date | null = null
): AzureDevOpsReadProviderError {
  return new AzureDevOpsReadProviderError(code, operation, retryAt);
}

function validClock(now: () => Date): Date {
  const value = now();
  if (!Number.isFinite(value.getTime())) {
    throw new RangeError("The Azure DevOps provider clock is invalid.");
  }
  return value;
}

function durationBucket(milliseconds: number): AzureDevOpsReadTelemetryDuration {
  if (milliseconds < 100) return "under_100ms";
  if (milliseconds < 500) return "under_500ms";
  if (milliseconds < 2_000) return "under_2s";
  return "at_least_2s";
}

function httpClass(status: number | null): AzureDevOpsReadTelemetryHttpClass {
  if (status === null) return null;
  if (status >= 200 && status <= 299) return "2xx";
  if (status >= 300 && status <= 399) return "3xx";
  if (status >= 400 && status <= 499) return "4xx";
  if (status >= 500 && status <= 599) return "5xx";
  return null;
}

function rateState(
  rateLimit: ReturnType<typeof projectAzureDevOpsRateLimitHeaders> | null,
  retryNotBefore: Date | null
): AzureDevOpsReadTelemetryRateState {
  if (!rateLimit) return "unknown";
  if (rateLimit.remaining === 0) return "exhausted";
  if (retryNotBefore) return "delayed";
  if (rateLimit.remaining !== null) return "available";
  return "unknown";
}

function emitTelemetry(
  observe: ((event: AzureDevOpsReadTelemetryEvent) => void) | undefined,
  event: AzureDevOpsReadTelemetryEvent
): void {
  if (!observe) return;
  try {
    observe(Object.freeze(event));
  } catch {
    // Operational observers must never change provider behavior.
  }
}

function parseAccessToken(value: string, operation: AzureDevOpsReadOperationId): string {
  if (value.length < 1 || value.length > 32_768 || value.trim() !== value || /\s/.test(value)) {
    throw readProviderError("invalid_configuration", operation);
  }
  return value;
}

function rateLimitHeaders(headers: Headers): Record<string, string | undefined> {
  return {
    "retry-after": headers.get("retry-after") ?? undefined,
    "x-ratelimit-limit": headers.get("x-ratelimit-limit") ?? undefined,
    "x-ratelimit-remaining": headers.get("x-ratelimit-remaining") ?? undefined,
    "x-ratelimit-reset": headers.get("x-ratelimit-reset") ?? undefined,
    "x-ratelimit-delay": headers.get("x-ratelimit-delay") ?? undefined,
    "x-ratelimit-cost": headers.get("x-ratelimit-cost") ?? undefined
  };
}

function retryNotBefore(
  rateLimit: ReturnType<typeof projectAzureDevOpsRateLimitHeaders>,
  now: Date
): Date | null {
  const candidates: number[] = [];
  if (rateLimit.retryAfterSeconds !== null && rateLimit.retryAfterSeconds > 0) {
    candidates.push(now.getTime() + rateLimit.retryAfterSeconds * 1_000);
  }
  if (rateLimit.delaySeconds !== null && rateLimit.delaySeconds > 0) {
    candidates.push(now.getTime() + rateLimit.delaySeconds * 1_000);
  }
  if (rateLimit.remaining === 0 && rateLimit.resetUnixTime !== null) {
    candidates.push(rateLimit.resetUnixTime * 1_000);
  }
  const future = candidates.filter((candidate) => candidate > now.getTime());
  return future.length === 0 ? null : new Date(Math.max(...future));
}

function validJsonContentType(response: Response): boolean {
  const mediaType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  return mediaType === "application/json" || mediaType?.endsWith("+json") === true;
}

async function boundedJson(
  response: Response,
  signal: AbortSignal,
  callerSignal: AbortSignal | undefined,
  operation: AzureDevOpsReadOperationId
): Promise<unknown> {
  if (!validJsonContentType(response)) {
    await discardBody(response);
    throw readProviderError("provider_response", operation);
  }
  const declaredValue = response.headers.get("content-length");
  if (declaredValue !== null) {
    if (!/^(?:0|[1-9]\d*)$/.test(declaredValue.trim())) {
      await discardBody(response);
      throw readProviderError("provider_response", operation);
    }
    if (Number(declaredValue) > RESPONSE_LIMIT_BYTES) {
      await discardBody(response);
      throw readProviderError("provider_response", operation);
    }
  }
  if (!response.body) throw readProviderError("provider_response", operation);

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let totalBytes = 0;
  let text = "";
  try {
    for (;;) {
      if (signal.aborted) {
        try {
          await reader.cancel();
        } catch {
          // The static timeout/cancellation outcome remains authoritative.
        }
        throw readProviderError(
          callerSignal?.aborted ? "cancelled" : "provider_unavailable",
          operation
        );
      }
      const chunk = await reader.read();
      if (chunk.done) break;
      totalBytes += chunk.value.byteLength;
      if (totalBytes > RESPONSE_LIMIT_BYTES) {
        await reader.cancel();
        throw readProviderError("provider_response", operation);
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
  } catch (error) {
    try {
      await reader.cancel();
    } catch {
      // A failed stream cancellation must not expose or replace the safe error.
    }
    if (error instanceof AzureDevOpsReadProviderError) throw error;
    if (signal.aborted) {
      throw readProviderError(
        callerSignal?.aborted ? "cancelled" : "provider_unavailable",
        operation
      );
    }
    throw readProviderError("provider_response", operation);
  } finally {
    reader.releaseLock();
  }
  if (Buffer.byteLength(text, "utf8") > RESPONSE_LIMIT_BYTES) {
    throw readProviderError("provider_response", operation);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw readProviderError("provider_response", operation);
  }
}

function continuationToken(headers: Headers, operation: AzureDevOpsReadOperationId): number | null {
  const value = headers.get("x-ms-continuationtoken");
  if (value === null) return null;
  if (!/^(?:0|[1-9]\d*)$/.test(value)) {
    throw readProviderError("provider_response", operation);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > 2_147_483_647) {
    throw readProviderError("provider_response", operation);
  }
  return parsed;
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // A failed discard never authorizes parsing or retrying a non-success body.
  }
}

function assertServiceContext(
  service: AzureDevOpsResolvedServiceV1,
  organizationId: string,
  expectedAreaId: string,
  operation: AzureDevOpsReadOperationId
): void {
  if (
    service.organizationId.toLowerCase() !== organizationId.toLowerCase() ||
    service.resourceAreaId.toLowerCase() !== expectedAreaId
  ) {
    throw readProviderError("invalid_configuration", operation);
  }
}

export function createAzureDevOpsReadProvider(configuration: AzureDevOpsReadProviderConfiguration) {
  const boundAccessToken = configuration.accessToken;
  const fetchProvider = configuration.fetch ?? fetch;
  const now = configuration.now ?? (() => new Date());
  const observe = configuration.observe;
  const requestTimeoutMilliseconds =
    configuration.requestTimeoutMilliseconds ?? REQUEST_TIMEOUT_MILLISECONDS;
  const resolvedServices = new WeakSet<object>();

  function assertBoundResolvedService(
    value: AzureDevOpsResolvedServiceV1,
    expectedAreaId: string,
    operation: AzureDevOpsReadOperationId
  ): void {
    if (
      value === null ||
      typeof value !== "object" ||
      !resolvedServices.has(value) ||
      value.resourceAreaId !== expectedAreaId
    ) {
      throw readProviderError("invalid_configuration", operation);
    }
  }

  function reportingContext(
    value: AzureDevOpsReportingProjectionContextV1,
    resolvedService: AzureDevOpsResolvedServiceV1,
    operation: AzureDevOpsReadOperationId
  ): AzureDevOpsReportingProjectionContextV1 {
    try {
      return normalizeAzureDevOpsReportingProjectionContextV1({
        ...value,
        resolvedServiceBase: resolvedService.serviceBase
      });
    } catch {
      throw readProviderError("invalid_configuration", operation);
    }
  }

  function pullRequestContext(
    value: AzureDevOpsPullRequestListProjectionContextV1,
    resolvedService: AzureDevOpsResolvedServiceV1,
    operation: AzureDevOpsReadOperationId
  ): AzureDevOpsPullRequestListProjectionContextV1 {
    try {
      return normalizeAzureDevOpsPullRequestListProjectionContextV1({
        ...value,
        resolvedServiceBase: resolvedService.serviceBase
      });
    } catch {
      throw readProviderError("invalid_configuration", operation);
    }
  }

  async function run<T>(
    requestInput: AzureDevOpsReadRequestInputV1,
    common: CommonRequest,
    project: (value: unknown, metadata: ResponseMetadata) => T,
    recordMetadata: (metadata: ResponseMetadata) => void
  ): Promise<AzureDevOpsReadResultV1<T>> {
    const operation = requestInput.operation;
    const callerSignal = common.signal;
    try {
      if (callerSignal?.aborted) throw readProviderError("cancelled", operation);
      let compiled: AzureDevOpsCompiledReadRequestV1;
      try {
        compiled = buildAzureDevOpsReadRequestV1(requestInput);
      } catch (error) {
        if (error instanceof WorkSourceAdapterError) {
          throw readProviderError("invalid_configuration", operation);
        }
        throw error;
      }
      const accessToken = parseAccessToken(boundAccessToken, operation);
      if (
        !Number.isInteger(requestTimeoutMilliseconds) ||
        requestTimeoutMilliseconds < 1 ||
        requestTimeoutMilliseconds > 60_000
      ) {
        throw readProviderError("invalid_configuration", operation);
      }
      const timeoutSignal = AbortSignal.timeout(requestTimeoutMilliseconds);
      const signal = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;
      let response: Response;
      try {
        response = await fetchProvider(compiled.url, {
          method: compiled.method,
          cache: "no-store",
          redirect: "error",
          signal,
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${accessToken}`,
            "User-Agent": USER_AGENT,
            ...(compiled.body === null ? {} : { "Content-Type": "application/json" })
          },
          ...(compiled.body === null ? {} : { body: compiled.body })
        });
      } catch {
        if (callerSignal?.aborted) throw readProviderError("cancelled", operation);
        throw readProviderError("provider_unavailable", operation);
      }
      const responseTime = validClock(now);
      let projectedRateLimit: ReturnType<typeof projectAzureDevOpsRateLimitHeaders>;
      try {
        projectedRateLimit = projectAzureDevOpsRateLimitHeaders(
          rateLimitHeaders(response.headers),
          responseTime
        );
      } catch {
        await discardBody(response);
        throw readProviderError("provider_response", operation);
      }
      const projectedRetryNotBefore = retryNotBefore(projectedRateLimit, responseTime);
      const metadata = {
        headers: response.headers,
        rateLimit: projectedRateLimit,
        retryNotBefore: projectedRetryNotBefore,
        status: response.status
      } satisfies ResponseMetadata;
      recordMetadata(metadata);
      if (response.status === 401) {
        await discardBody(response);
        throw readProviderError("reconnect_required", operation);
      }
      if (response.status === 403) {
        await discardBody(response);
        throw readProviderError("permission_required", operation);
      }
      if (response.status === 404 || response.status === 410) {
        await discardBody(response);
        throw readProviderError("resource_unavailable", operation);
      }
      if (response.status === 429) {
        await discardBody(response);
        throw readProviderError(
          "rate_limited",
          operation,
          projectedRetryNotBefore ?? new Date(responseTime.getTime() + 60_000)
        );
      }
      if (response.status === 408 || response.status === 425 || response.status >= 500) {
        await discardBody(response);
        throw readProviderError("provider_unavailable", operation, projectedRetryNotBefore);
      }
      if (!response.ok) {
        await discardBody(response);
        throw readProviderError("provider_response", operation);
      }
      const value = await boundedJson(response, signal, callerSignal, operation);
      if (signal.aborted) {
        throw readProviderError(
          callerSignal?.aborted ? "cancelled" : "provider_unavailable",
          operation
        );
      }
      let projected: T;
      try {
        projected = project(value, metadata);
      } catch (error) {
        if (error instanceof AzureDevOpsReadProviderError) throw error;
        if (error instanceof WorkSourceAdapterError && error.code === "limit_exceeded") {
          throw readProviderError("limit_exceeded", operation);
        }
        throw readProviderError("provider_response", operation);
      }
      return Object.freeze({
        value: projected,
        rateLimit: projectedRateLimit,
        nextRequestNotBefore: projectedRetryNotBefore
      });
    } catch (error) {
      if (error instanceof AzureDevOpsReadProviderError) throw error;
      throw readProviderError("provider_response", operation);
    }
  }

  async function observed<T>(
    requestInput: AzureDevOpsReadRequestInputV1,
    common: CommonRequest,
    project: (value: unknown, metadata: ResponseMetadata) => T
  ): Promise<AzureDevOpsReadResultV1<T>> {
    const startedAt = validClock(now);
    let outcome: AzureDevOpsReadTelemetryOutcome = "success";
    let status: number | null = null;
    let observedRateLimit: ReturnType<typeof projectAzureDevOpsRateLimitHeaders> | null = null;
    let observedRetryNotBefore: Date | null = null;
    try {
      return await run(requestInput, common, project, (metadata) => {
        status = metadata.status;
        observedRateLimit = metadata.rateLimit;
        observedRetryNotBefore = metadata.retryNotBefore;
      });
    } catch (error) {
      outcome = error instanceof AzureDevOpsReadProviderError ? error.code : "provider_response";
      throw error;
    } finally {
      const completedAt = validClock(now);
      emitTelemetry(observe, {
        operation: requestInput.operation,
        outcome,
        duration: durationBucket(Math.max(0, completedAt.getTime() - startedAt.getTime())),
        httpClass: httpClass(status),
        rateState: rateState(observedRateLimit, observedRetryNotBefore)
      });
    }
  }

  return Object.freeze({
    async getProfile(
      common: CommonRequest = {}
    ): Promise<AzureDevOpsReadResultV1<AzureDevOpsProfileProjectionV1>> {
      return observed({ operation: "profile_get" }, common, (value) =>
        projectAzureDevOpsProfileV1(value)
      );
    },

    async listAccounts(
      input: CommonRequest & Readonly<{ memberId: string }>
    ): Promise<AzureDevOpsReadResultV1<readonly AzureDevOpsAccountProjectionV1[]>> {
      const memberId = input.memberId;
      return observed({ operation: "accounts_list", memberId }, input, (value) =>
        projectAzureDevOpsAccountsV1(value)
      );
    },

    async resolveResourceArea(
      input: CommonRequest & Readonly<{ organizationId: string; resourceAreaId: string }>
    ): Promise<AzureDevOpsReadResultV1<AzureDevOpsResolvedServiceV1>> {
      const organizationId = input.organizationId;
      const resourceAreaId = input.resourceAreaId;
      return observed(
        {
          operation: "resource_area_get",
          hostId: organizationId,
          resourceAreaId
        },
        input,
        (value) => {
          const projected = projectAzureDevOpsResourceAreaV1(value, resourceAreaId);
          const resolvedService = Object.freeze({
            organizationId: organizationId.toLowerCase(),
            resourceAreaId: projected.id,
            serviceBase: projected.serviceBase
          });
          resolvedServices.add(resolvedService);
          return resolvedService;
        }
      );
    },

    async listProjectsPage(
      input: CommonRequest &
        Readonly<{
          resolvedService: AzureDevOpsResolvedServiceV1;
          continuationToken?: number;
          top?: number;
        }>
    ): Promise<AzureDevOpsReadResultV1<AzureDevOpsProjectsPageV1>> {
      const resolvedService = input.resolvedService;
      assertBoundResolvedService(resolvedService, azureDevOpsResourceAreaIds.core, "projects_list");
      const continuation = input.continuationToken;
      const top = input.top;
      return observed(
        {
          operation: "projects_list",
          resolvedService,
          continuationToken: continuation,
          top
        },
        input,
        (value, metadata) => {
          const projects = projectAzureDevOpsProjectsV1(value);
          const nextToken = continuationToken(metadata.headers, "projects_list");
          if (nextToken !== null && continuation !== undefined && nextToken <= continuation) {
            throw readProviderError("provider_response", "projects_list");
          }
          return Object.freeze({
            projects,
            continuationToken: nextToken,
            complete: nextToken === null
          });
        }
      );
    },

    async listRepositories(
      input: CommonRequest &
        Readonly<{ resolvedService: AzureDevOpsResolvedServiceV1; projectId: string }>
    ): Promise<AzureDevOpsReadResultV1<readonly AzureDevOpsRepositoryProjectionV1[]>> {
      const resolvedService = input.resolvedService;
      assertBoundResolvedService(
        resolvedService,
        azureDevOpsResourceAreaIds.git,
        "repositories_list"
      );
      const projectId = input.projectId;
      return observed(
        {
          operation: "repositories_list",
          resolvedService,
          projectId
        },
        input,
        (value) => projectAzureDevOpsRepositoriesV1(value, projectId)
      );
    },

    async listWorkItemTypes(
      input: CommonRequest &
        Readonly<{ resolvedService: AzureDevOpsResolvedServiceV1; projectId: string }>
    ): Promise<AzureDevOpsReadResultV1<readonly AzureDevOpsWorkItemTypeProjectionV1[]>> {
      const resolvedService = input.resolvedService;
      assertBoundResolvedService(
        resolvedService,
        azureDevOpsResourceAreaIds.wit,
        "work_item_types_list"
      );
      const projectId = input.projectId;
      return observed(
        {
          operation: "work_item_types_list",
          resolvedService,
          projectId
        },
        input,
        (value) => projectAzureDevOpsWorkItemTypesV1(value)
      );
    },

    async listWorkItemStates(
      input: CommonRequest &
        Readonly<{
          resolvedService: AzureDevOpsResolvedServiceV1;
          projectId: string;
          referenceName: string;
        }>
    ): Promise<AzureDevOpsReadResultV1<readonly AzureDevOpsWorkItemStateProjectionV1[]>> {
      const resolvedService = input.resolvedService;
      assertBoundResolvedService(
        resolvedService,
        azureDevOpsResourceAreaIds.wit,
        "work_item_states_list"
      );
      const projectId = input.projectId;
      const referenceName = input.referenceName;
      return observed(
        {
          operation: "work_item_states_list",
          resolvedService,
          projectId,
          referenceName
        },
        input,
        (value) => projectAzureDevOpsWorkItemStatesV1(value)
      );
    },

    async queryActiveWorkItemIds(
      input: CommonRequest &
        Readonly<{
          resolvedService: AzureDevOpsResolvedServiceV1;
          projectId: string;
          stateCatalog: readonly AzureDevOpsWiqlStateV1[];
        }>
    ): Promise<AzureDevOpsReadResultV1<readonly number[]>> {
      const resolvedService = input.resolvedService;
      assertBoundResolvedService(resolvedService, azureDevOpsResourceAreaIds.wit, "wiql_query");
      const projectId = input.projectId;
      const stateCatalog = input.stateCatalog.map((entry) => ({ ...entry }));
      return observed(
        {
          operation: "wiql_query",
          resolvedService,
          projectId,
          stateCatalog
        },
        input,
        (value) => projectAzureDevOpsWiqlIdsV1(value)
      );
    },

    async readWorkItemsBatch(
      input: CommonRequest &
        Readonly<{
          resolvedService: AzureDevOpsResolvedServiceV1;
          context: AzureDevOpsReportingProjectionContextV1;
          ids: readonly number[];
        }>
    ): Promise<AzureDevOpsReadResultV1<readonly NormalizedWorkSourceItem[]>> {
      const resolvedService = input.resolvedService;
      assertBoundResolvedService(
        resolvedService,
        azureDevOpsResourceAreaIds.wit,
        "work_items_batch"
      );
      const context = reportingContext(input.context, resolvedService, "work_items_batch");
      const ids = [...input.ids];
      assertServiceContext(
        resolvedService,
        context.organizationId,
        azureDevOpsResourceAreaIds.wit,
        "work_items_batch"
      );
      return observed(
        {
          operation: "work_items_batch",
          resolvedService,
          projectId: context.projectId,
          ids
        },
        input,
        (value) =>
          projectAzureDevOpsWorkItemsV1(value, {
            ...context,
            expectedWorkItemIds: ids
          })
      );
    },

    async readWorkItem(
      input: CommonRequest &
        Readonly<{
          resolvedService: AzureDevOpsResolvedServiceV1;
          context: AzureDevOpsReportingProjectionContextV1;
          workItemId: number;
        }>
    ): Promise<AzureDevOpsReadResultV1<NormalizedWorkSourceItem>> {
      const resolvedService = input.resolvedService;
      assertBoundResolvedService(resolvedService, azureDevOpsResourceAreaIds.wit, "work_item_get");
      const context = reportingContext(input.context, resolvedService, "work_item_get");
      const workItemId = input.workItemId;
      assertServiceContext(
        resolvedService,
        context.organizationId,
        azureDevOpsResourceAreaIds.wit,
        "work_item_get"
      );
      return observed(
        {
          operation: "work_item_get",
          resolvedService,
          projectId: context.projectId,
          workItemId
        },
        input,
        (value) =>
          projectAzureDevOpsWorkItemV1(value, {
            ...context,
            expectedWorkItemIds: [workItemId]
          })
      );
    },

    async readWorkItemRevisionsPage(
      input: CommonRequest &
        Readonly<{
          resolvedService: AzureDevOpsResolvedServiceV1;
          context: AzureDevOpsReportingProjectionContextV1;
          workItemTypes: readonly string[];
          continuationToken?: string;
        }>
    ): Promise<AzureDevOpsReadResultV1<AzureDevOpsReportingPageProjectionV1>> {
      const resolvedService = input.resolvedService;
      assertBoundResolvedService(
        resolvedService,
        azureDevOpsResourceAreaIds.wit,
        "work_item_revisions_list"
      );
      const context = reportingContext(input.context, resolvedService, "work_item_revisions_list");
      const workItemTypes = [...input.workItemTypes];
      const continuation = input.continuationToken;
      assertServiceContext(
        resolvedService,
        context.organizationId,
        azureDevOpsResourceAreaIds.wit,
        "work_item_revisions_list"
      );
      return observed(
        {
          operation: "work_item_revisions_list",
          resolvedService,
          projectId: context.projectId,
          workItemTypes,
          continuationToken: continuation
        },
        input,
        (value) => {
          const page = projectAzureDevOpsReportingPageV1(value, context);
          if (!page.isLastBatch && page.continuationToken === continuation) {
            throw readProviderError("provider_response", "work_item_revisions_list");
          }
          return page;
        }
      );
    },

    async listPullRequestsPage(
      input: CommonRequest &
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
    ): Promise<AzureDevOpsReadResultV1<AzureDevOpsPullRequestsPageV1>> {
      const resolvedService = input.resolvedService;
      assertBoundResolvedService(
        resolvedService,
        azureDevOpsResourceAreaIds.git,
        "pull_requests_list"
      );
      const context = pullRequestContext(input.context, resolvedService, "pull_requests_list");
      const status = input.status;
      const skip = input.skip;
      const top = input.top;
      const minTime = input.minTime;
      const maxTime = input.maxTime;
      const queryTimeRangeType = input.queryTimeRangeType;
      assertServiceContext(
        resolvedService,
        context.organizationId,
        azureDevOpsResourceAreaIds.git,
        "pull_requests_list"
      );
      return observed(
        {
          operation: "pull_requests_list",
          resolvedService,
          projectId: context.projectId,
          repositoryId: context.repositoryId,
          status,
          skip,
          top,
          minTime,
          maxTime,
          queryTimeRangeType
        },
        input,
        (value) => {
          const items = projectAzureDevOpsPullRequestsV1(value, context);
          const complete = items.length < top;
          const nextSkip = complete ? null : skip + top;
          if (nextSkip !== null && nextSkip > 100_000) {
            throw readProviderError("provider_response", "pull_requests_list");
          }
          return Object.freeze({ items, nextSkip, complete });
        }
      );
    },

    async readPullRequest(
      input: CommonRequest &
        Readonly<{
          resolvedService: AzureDevOpsResolvedServiceV1;
          context: AzureDevOpsPullRequestListProjectionContextV1;
          pullRequestId: number;
        }>
    ): Promise<AzureDevOpsReadResultV1<NormalizedWorkSourceItem>> {
      const resolvedService = input.resolvedService;
      assertBoundResolvedService(
        resolvedService,
        azureDevOpsResourceAreaIds.git,
        "pull_request_get"
      );
      const context = pullRequestContext(input.context, resolvedService, "pull_request_get");
      const pullRequestId = input.pullRequestId;
      assertServiceContext(
        resolvedService,
        context.organizationId,
        azureDevOpsResourceAreaIds.git,
        "pull_request_get"
      );
      return observed(
        {
          operation: "pull_request_get",
          resolvedService,
          projectId: context.projectId,
          repositoryId: context.repositoryId,
          pullRequestId
        },
        input,
        (value) =>
          projectAzureDevOpsPullRequestV1(value, {
            ...context,
            expectedPullRequestId: pullRequestId
          })
      );
    }
  }) satisfies AzureDevOpsReadPortV1;
}

export type AzureDevOpsReadProvider = ReturnType<typeof createAzureDevOpsReadProvider>;
