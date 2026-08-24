import { z } from "zod";

import { WorkSourceAdapterError } from "../../work-sources/provider-adapter";

export const azureDevOpsDataApiVersion = "7.1" as const;
export const azureDevOpsResourceAreaApiVersion = "5.0-preview.1" as const;
export const azureDevOpsEntraResourceId = "499b84ac-1321-427f-aa17-267ca6975798" as const;

export const azureDevOpsResourceAreaIds = {
  core: "79134c72-4a58-4b42-976c-04e7115f32bf",
  git: "4e080c62-fa21-4fbc-8fef-2a10a2b38049",
  wit: "5264459e-e5e0-4bd8-b118-0985e68a4ec5"
} as const;

export const azureDevOpsWorkItemFields = [
  "System.Id",
  "System.Rev",
  "System.Title",
  "System.WorkItemType",
  "System.State",
  "System.TeamProject",
  "System.ChangedDate",
  "System.AssignedTo",
  "System.CreatedBy"
] as const;

const fixedQuery = (name: string, value: string) =>
  ({ name, rule: "fixed", value, required: true }) as const;
const trustedGuidQuery = (name: string) =>
  ({ name, rule: "trusted_guid", required: true }) as const;
const boundedIntegerQuery = (name: string, minimum: number, maximum: number, required: boolean) =>
  ({ name, rule: "bounded_integer", minimum, maximum, required }) as const;
const opaqueCursorQuery = (name: string) =>
  ({ name, rule: "opaque_cursor", maximumLength: 1_024, required: false }) as const;
const boundedTimestampQuery = (name: string) =>
  ({ name, rule: "bounded_iso_datetime", required: false }) as const;
const selectedWorkItemTypesQuery = {
  name: "types",
  rule: "selected_work_item_types",
  maximumItems: 1_000,
  maximumItemLength: 128,
  required: true
} as const;
const exactWorkItemFieldsQuery = {
  name: "fields",
  rule: "fixed_csv",
  values: azureDevOpsWorkItemFields,
  required: true
} as const;
const noBody = { kind: "none" } as const;

export const azureDevOpsReadOperationAllowlist = [
  {
    id: "profile_get",
    method: "GET",
    service: "global_profile",
    pathTemplate: "/_apis/profile/profiles/me",
    apiVersion: azureDevOpsDataApiVersion,
    query: [
      fixedQuery("details", "false"),
      fixedQuery("withAttributes", "false"),
      fixedQuery("api-version", azureDevOpsDataApiVersion)
    ],
    body: noBody,
    redirect: "error"
  },
  {
    id: "accounts_list",
    method: "GET",
    service: "global_profile",
    pathTemplate: "/_apis/accounts",
    apiVersion: azureDevOpsDataApiVersion,
    query: [trustedGuidQuery("memberId"), fixedQuery("api-version", azureDevOpsDataApiVersion)],
    body: noBody,
    redirect: "error"
  },
  {
    id: "resource_area_get",
    method: "GET",
    service: "global_resource_area",
    pathTemplate: "/_apis/resourceAreas/{fixed-resource-area-id}",
    apiVersion: azureDevOpsResourceAreaApiVersion,
    query: [
      trustedGuidQuery("hostId"),
      fixedQuery("api-version", azureDevOpsResourceAreaApiVersion)
    ],
    body: noBody,
    redirect: "error"
  },
  {
    id: "projects_list",
    method: "GET",
    service: "resolved_core",
    pathTemplate: "/_apis/projects",
    apiVersion: azureDevOpsDataApiVersion,
    query: [
      boundedIntegerQuery("continuationToken", 0, 2_147_483_647, false),
      boundedIntegerQuery("$top", 1, 1_000, false),
      fixedQuery("api-version", azureDevOpsDataApiVersion)
    ],
    body: noBody,
    redirect: "error"
  },
  {
    id: "repositories_list",
    method: "GET",
    service: "resolved_git",
    pathTemplate: "/{project-guid}/_apis/git/repositories",
    apiVersion: azureDevOpsDataApiVersion,
    query: [
      fixedQuery("includeLinks", "false"),
      fixedQuery("includeAllUrls", "false"),
      fixedQuery("includeHidden", "false"),
      fixedQuery("api-version", azureDevOpsDataApiVersion)
    ],
    body: noBody,
    redirect: "error"
  },
  {
    id: "work_item_types_list",
    method: "GET",
    service: "resolved_wit",
    pathTemplate: "/{project-guid}/_apis/wit/workitemtypes",
    apiVersion: azureDevOpsDataApiVersion,
    query: [fixedQuery("api-version", azureDevOpsDataApiVersion)],
    body: noBody,
    redirect: "error"
  },
  {
    id: "work_item_states_list",
    method: "GET",
    service: "resolved_wit",
    pathTemplate: "/{project-guid}/_apis/wit/workitemtypes/{encoded-reference-name}/states",
    apiVersion: azureDevOpsDataApiVersion,
    query: [fixedQuery("api-version", azureDevOpsDataApiVersion)],
    body: noBody,
    redirect: "error"
  },
  {
    id: "wiql_query",
    method: "POST",
    service: "resolved_wit",
    pathTemplate: "/{project-guid}/_apis/wit/wiql",
    apiVersion: azureDevOpsDataApiVersion,
    query: [fixedQuery("$top", "7501"), fixedQuery("api-version", azureDevOpsDataApiVersion)],
    body: {
      kind: "generated_flat_active_category_wiql",
      callerSuppliedQuery: false,
      projectScoped: true
    },
    redirect: "error"
  },
  {
    id: "work_items_batch",
    method: "POST",
    service: "resolved_wit",
    pathTemplate: "/{project-guid}/_apis/wit/workitemsbatch",
    apiVersion: azureDevOpsDataApiVersion,
    query: [fixedQuery("api-version", azureDevOpsDataApiVersion)],
    body: {
      kind: "exact_work_item_batch",
      maximumIds: 200,
      ids: "positive_unique_int32",
      fields: azureDevOpsWorkItemFields,
      expand: "none",
      errorPolicy: "fail",
      asOf: "forbidden"
    },
    redirect: "error"
  },
  {
    id: "work_item_get",
    method: "GET",
    service: "resolved_wit",
    pathTemplate: "/{project-guid}/_apis/wit/workitems/{work-item-id}",
    apiVersion: azureDevOpsDataApiVersion,
    query: [
      exactWorkItemFieldsQuery,
      fixedQuery("$expand", "none"),
      fixedQuery("api-version", azureDevOpsDataApiVersion)
    ],
    body: noBody,
    redirect: "error"
  },
  {
    id: "work_item_revisions_list",
    method: "GET",
    service: "resolved_wit",
    pathTemplate: "/{project-guid}/_apis/wit/reporting/workitemrevisions",
    apiVersion: azureDevOpsDataApiVersion,
    query: [
      exactWorkItemFieldsQuery,
      selectedWorkItemTypesQuery,
      opaqueCursorQuery("continuationToken"),
      fixedQuery("includeIdentityRef", "true"),
      fixedQuery("includeDeleted", "false"),
      fixedQuery("includeTagRef", "false"),
      fixedQuery("includeLatestOnly", "true"),
      fixedQuery("$expand", "none"),
      fixedQuery("$maxPageSize", "200"),
      fixedQuery("api-version", azureDevOpsDataApiVersion)
    ],
    body: noBody,
    redirect: "error"
  },
  {
    id: "pull_requests_list",
    method: "GET",
    service: "resolved_git",
    pathTemplate: "/{project-guid}/_apis/git/repositories/{repository-guid}/pullrequests",
    apiVersion: azureDevOpsDataApiVersion,
    query: [
      {
        name: "searchCriteria.status",
        rule: "fixed_enum",
        values: ["active", "completed", "abandoned"],
        required: true
      },
      fixedQuery("searchCriteria.includeLinks", "false"),
      boundedTimestampQuery("searchCriteria.minTime"),
      boundedTimestampQuery("searchCriteria.maxTime"),
      {
        name: "searchCriteria.queryTimeRangeType",
        rule: "fixed_enum",
        values: ["created", "closed"],
        required: false,
        dependency: "required_with_min_or_max_time"
      },
      boundedIntegerQuery("$skip", 0, 100_000, true),
      boundedIntegerQuery("$top", 1, 100, true),
      fixedQuery("api-version", azureDevOpsDataApiVersion)
    ],
    body: noBody,
    redirect: "error"
  },
  {
    id: "pull_request_get",
    method: "GET",
    service: "resolved_git",
    pathTemplate:
      "/{project-guid}/_apis/git/repositories/{repository-guid}/pullrequests/{pull-request-id}",
    apiVersion: azureDevOpsDataApiVersion,
    query: [
      fixedQuery("includeCommits", "false"),
      fixedQuery("includeWorkItemRefs", "false"),
      fixedQuery("api-version", azureDevOpsDataApiVersion)
    ],
    body: noBody,
    redirect: "error"
  }
] as const;

export type AzureDevOpsReadOperationId = (typeof azureDevOpsReadOperationAllowlist)[number]["id"];

const azureGuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase());

function invalidUrl(): never {
  throw new WorkSourceAdapterError("unsafe_url");
}

function containsUnsafeCodePoint(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    if (
      codePoint <= 0x1f ||
      codePoint === 0x7f ||
      (codePoint >= 0x202a && codePoint <= 0x202e) ||
      (codePoint >= 0x2066 && codePoint <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

function safePathSegments(pathname: string): string[] {
  const segments = pathname.split("/").filter(Boolean);
  for (const segment of segments) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return invalidUrl();
    }
    if (
      !decoded ||
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      containsUnsafeCodePoint(decoded)
    ) {
      return invalidUrl();
    }
  }
  return segments;
}

function parseCredentialFreeHttps(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return invalidUrl();
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash
  ) {
    return invalidUrl();
  }
  safePathSegments(url.pathname);
  return url;
}

export function parseAzureDevOpsResolvedServiceBase(value: string): string {
  const url = parseCredentialFreeHttps(value);
  const hostname = url.hostname.toLowerCase();
  const segments = safePathSegments(url.pathname);
  const currentHost = hostname === "dev.azure.com" && segments.length === 1;
  const legacyHost =
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.visualstudio\.com$/.test(hostname) &&
    (segments.length === 0 ||
      (segments.length === 1 && segments[0]!.toLowerCase() === "defaultcollection"));
  if (!currentHost && !legacyHost) return invalidUrl();
  url.hostname = hostname;
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/`;
  return url.toString();
}

export function parseAzureDevOpsResourceAreaId(value: string): string {
  const parsed = azureGuidSchema.safeParse(value);
  if (
    !parsed.success ||
    !Object.values(azureDevOpsResourceAreaIds).some((allowed) => allowed === parsed.data)
  ) {
    throw new WorkSourceAdapterError("invalid_context");
  }
  return parsed.data;
}

export type AzureDevOpsBacklinkKind = "work_item" | "pull_request";

export interface AzureDevOpsBacklinkInput {
  readonly value: string;
  readonly resolvedServiceBase: string;
  readonly kind: AzureDevOpsBacklinkKind;
  readonly expectedNumber: number;
}

export function parseAzureDevOpsBacklink(input: AzureDevOpsBacklinkInput): string {
  if (!Number.isSafeInteger(input.expectedNumber) || input.expectedNumber <= 0) {
    throw new WorkSourceAdapterError("invalid_context");
  }
  const base = new URL(parseAzureDevOpsResolvedServiceBase(input.resolvedServiceBase));
  const url = parseCredentialFreeHttps(input.value);
  if (url.origin.toLowerCase() !== base.origin.toLowerCase()) return invalidUrl();

  const basePath = base.pathname.endsWith("/") ? base.pathname : `${base.pathname}/`;
  if (!url.pathname.startsWith(basePath)) return invalidUrl();
  const relative = safePathSegments(url.pathname.slice(basePath.length));
  const expectedNumber = String(input.expectedNumber);
  const workItem =
    input.kind === "work_item" &&
    relative.length === 4 &&
    relative[1]!.toLowerCase() === "_workitems" &&
    relative[2]!.toLowerCase() === "edit" &&
    relative[3] === expectedNumber;
  const pullRequest =
    input.kind === "pull_request" &&
    relative.length === 5 &&
    relative[1]!.toLowerCase() === "_git" &&
    relative[3]!.toLowerCase() === "pullrequest" &&
    relative[4] === expectedNumber;
  if (!workItem && !pullRequest) return invalidUrl();
  return url.toString();
}

function encodedDisplaySegment(value: string): string {
  if (
    !value ||
    value.trim() !== value ||
    value.length > 220 ||
    containsUnsafeCodePoint(value) ||
    value.includes("<") ||
    value.includes(">")
  ) {
    throw new WorkSourceAdapterError("invalid_context");
  }
  return encodeURIComponent(value);
}

export interface AzureDevOpsBacklinkBuildInput {
  readonly resolvedServiceBase: string;
  readonly kind: AzureDevOpsBacklinkKind;
  readonly projectLabel: string;
  readonly repositoryLabel?: string;
  readonly number: number;
}

export function createAzureDevOpsBacklink(input: AzureDevOpsBacklinkBuildInput): string {
  if (!Number.isSafeInteger(input.number) || input.number <= 0) {
    throw new WorkSourceAdapterError("invalid_context");
  }
  const base = parseAzureDevOpsResolvedServiceBase(input.resolvedServiceBase);
  const project = encodedDisplaySegment(input.projectLabel);
  const number = String(input.number);
  let relativePath: string;
  if (input.kind === "work_item") {
    if (input.repositoryLabel !== undefined) {
      throw new WorkSourceAdapterError("invalid_context");
    }
    relativePath = `${project}/_workitems/edit/${number}`;
  } else {
    if (input.repositoryLabel === undefined) {
      throw new WorkSourceAdapterError("invalid_context");
    }
    const repository = encodedDisplaySegment(input.repositoryLabel);
    relativePath = `${project}/_git/${repository}/pullrequest/${number}`;
  }
  const value = new URL(relativePath, base).toString();
  return parseAzureDevOpsBacklink({
    value,
    resolvedServiceBase: base,
    kind: input.kind,
    expectedNumber: input.number
  });
}

function parseBoundedHeaderNumber(value: string | undefined, maximum: number): number | null {
  if (value === undefined) return null;
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value.trim())) {
    throw new WorkSourceAdapterError("invalid_response");
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > maximum) {
    throw new WorkSourceAdapterError("invalid_response");
  }
  return parsed;
}

function normalizedHeaders(headers: Readonly<Record<string, string | undefined>>) {
  const normalized = new Map<string, string>();
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) normalized.set(name.toLowerCase(), value);
  }
  return normalized;
}

export interface AzureDevOpsRateLimitSignals {
  readonly retryAfterSeconds: number | null;
  readonly limit: number | null;
  readonly remaining: number | null;
  readonly resetUnixTime: number | null;
  readonly delaySeconds: number | null;
  readonly cost: number | null;
}

export function projectAzureDevOpsRateLimitHeaders(
  headers: Readonly<Record<string, string | undefined>>,
  now: Date
): AzureDevOpsRateLimitSignals {
  if (!Number.isFinite(now.getTime())) throw new WorkSourceAdapterError("invalid_context");
  const values = normalizedHeaders(headers);
  const retryAfter = values.get("retry-after");
  let retryAfterSeconds: number | null = null;
  if (retryAfter !== undefined) {
    if (/^\d+$/.test(retryAfter.trim())) {
      retryAfterSeconds = parseBoundedHeaderNumber(retryAfter, 86_400);
    } else {
      const retryAt = Date.parse(retryAfter);
      if (!Number.isFinite(retryAt)) throw new WorkSourceAdapterError("invalid_response");
      retryAfterSeconds = Math.min(
        86_400,
        Math.max(0, Math.ceil((retryAt - now.getTime()) / 1_000))
      );
    }
  }
  return Object.freeze({
    retryAfterSeconds,
    limit: parseBoundedHeaderNumber(values.get("x-ratelimit-limit"), 1_000_000),
    remaining: parseBoundedHeaderNumber(values.get("x-ratelimit-remaining"), 1_000_000),
    resetUnixTime: parseBoundedHeaderNumber(values.get("x-ratelimit-reset"), 4_102_444_800),
    delaySeconds: parseBoundedHeaderNumber(values.get("x-ratelimit-delay"), 86_400),
    cost: parseBoundedHeaderNumber(values.get("x-ratelimit-cost"), 1_000_000)
  });
}
