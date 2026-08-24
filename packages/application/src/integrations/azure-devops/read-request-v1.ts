import { Buffer } from "node:buffer";

import { z } from "zod";

import {
  boundedWorkSourceDisplayText,
  WorkSourceAdapterError
} from "../../work-sources/provider-adapter";
import {
  azureDevOpsDataApiVersion,
  azureDevOpsReadOperationAllowlist,
  azureDevOpsResourceAreaApiVersion,
  azureDevOpsResourceAreaIds,
  azureDevOpsWorkItemFields,
  parseAzureDevOpsResolvedServiceBase,
  parseAzureDevOpsResourceAreaId,
  type AzureDevOpsReadOperationId
} from "./request-policy-v1";

const PROFILE_ORIGIN = "https://app.vssps.visualstudio.com";
const RESOURCE_AREA_ORIGIN = "https://dev.azure.com";
const MAXIMUM_WIQL_BYTES = 64 * 1_024;

const azureGuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase());
const positiveProviderIdSchema = z.number().int().positive().max(2_147_483_647);
const boundedPullRequestTopSchema = z.number().int().min(1).max(100);
const boundedPullRequestSkipSchema = z.number().int().min(0).max(100_000);
const boundedProjectsTopSchema = z.number().int().min(1).max(1_000);
const projectContinuationSchema = z.number().int().min(0).max(2_147_483_647);
const reportingCursorSchema = z
  .string()
  .min(1)
  .max(1_024)
  .refine((value) => value.trim() === value)
  .refine((value) => !containsUnsafeCodePoint(value));
const providerTimestampSchema = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());
const workItemTypeSchema = boundedWorkSourceDisplayText(128);
const workItemStateSchema = boundedWorkSourceDisplayText(128);
const stateCategorySchema = z.enum(["Proposed", "InProgress", "Resolved", "Completed", "Removed"]);
const wiqlStateSchema = z
  .object({
    workItemType: workItemTypeSchema,
    state: workItemStateSchema,
    category: stateCategorySchema
  })
  .strict();
const selectedWorkItemTypesSchema = z
  .array(workItemTypeSchema)
  .min(1)
  .max(1_000)
  .superRefine((values, context) => {
    if (new Set(values).size !== values.length) {
      context.addIssue({ code: "custom", message: "Work-item types must be unique." });
    }
  });
const wiqlStateCatalogSchema = z
  .array(wiqlStateSchema)
  .min(1)
  .max(1_000)
  .superRefine((values, context) => {
    const keys = values.map(({ workItemType, state }) => `${workItemType}\u0000${state}`);
    if (new Set(keys).size !== keys.length) {
      context.addIssue({ code: "custom", message: "State catalog entries must be unique." });
    }
  });

export type AzureDevOpsWiqlStateV1 = Readonly<z.output<typeof wiqlStateSchema>>;

export type AzureDevOpsResolvedServiceV1 = Readonly<{
  organizationId: string;
  resourceAreaId: string;
  serviceBase: string;
}>;

export type AzureDevOpsReadRequestInputV1 =
  | Readonly<{ operation: "profile_get" }>
  | Readonly<{ operation: "accounts_list"; memberId: string }>
  | Readonly<{
      operation: "resource_area_get";
      hostId: string;
      resourceAreaId: string;
    }>
  | Readonly<{
      operation: "projects_list";
      resolvedService: AzureDevOpsResolvedServiceV1;
      continuationToken?: number;
      top?: number;
    }>
  | Readonly<{
      operation: "repositories_list";
      resolvedService: AzureDevOpsResolvedServiceV1;
      projectId: string;
    }>
  | Readonly<{
      operation: "work_item_types_list";
      resolvedService: AzureDevOpsResolvedServiceV1;
      projectId: string;
    }>
  | Readonly<{
      operation: "work_item_states_list";
      resolvedService: AzureDevOpsResolvedServiceV1;
      projectId: string;
      referenceName: string;
    }>
  | Readonly<{
      operation: "wiql_query";
      resolvedService: AzureDevOpsResolvedServiceV1;
      projectId: string;
      stateCatalog: readonly AzureDevOpsWiqlStateV1[];
    }>
  | Readonly<{
      operation: "work_items_batch";
      resolvedService: AzureDevOpsResolvedServiceV1;
      projectId: string;
      ids: readonly number[];
    }>
  | Readonly<{
      operation: "work_item_get";
      resolvedService: AzureDevOpsResolvedServiceV1;
      projectId: string;
      workItemId: number;
    }>
  | Readonly<{
      operation: "work_item_revisions_list";
      resolvedService: AzureDevOpsResolvedServiceV1;
      projectId: string;
      workItemTypes: readonly string[];
      continuationToken?: string;
    }>
  | Readonly<{
      operation: "pull_requests_list";
      resolvedService: AzureDevOpsResolvedServiceV1;
      projectId: string;
      repositoryId: string;
      status: "active" | "completed" | "abandoned";
      skip: number;
      top: number;
      minTime?: string;
      maxTime?: string;
      queryTimeRangeType?: "created" | "closed";
    }>
  | Readonly<{
      operation: "pull_request_get";
      resolvedService: AzureDevOpsResolvedServiceV1;
      projectId: string;
      repositoryId: string;
      pullRequestId: number;
    }>;

export type AzureDevOpsCompiledReadRequestV1 = Readonly<{
  operation: AzureDevOpsReadOperationId;
  method: "GET" | "POST";
  url: string;
  body: string | null;
}>;

function fail(code: WorkSourceAdapterError["code"] = "invalid_context"): never {
  throw new WorkSourceAdapterError(code);
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) return fail();
  return parsed.data;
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

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function encodedSegment(value: string, schema: z.ZodType<string>): string {
  return encodeURIComponent(parse(schema, value));
}

function appendQuery(url: URL, entries: readonly (readonly [string, string | undefined])[]): URL {
  for (const [name, value] of entries) {
    if (value !== undefined) url.searchParams.append(name, value);
  }
  return url;
}

function resolvedUrl(
  serviceValue: AzureDevOpsResolvedServiceV1,
  expectedResourceAreaId: string,
  relativePath: string
): URL {
  const organizationId = parse(azureGuidSchema, serviceValue.organizationId);
  const resourceAreaId = parseAzureDevOpsResourceAreaId(serviceValue.resourceAreaId);
  if (
    resourceAreaId !== expectedResourceAreaId ||
    organizationId !== serviceValue.organizationId.toLowerCase()
  ) {
    return fail();
  }
  const base = parseAzureDevOpsResolvedServiceBase(serviceValue.serviceBase);
  if (relativePath.startsWith("/") || relativePath.includes("\\")) return fail("unsafe_url");
  const url = new URL(relativePath, base);
  if (!url.toString().startsWith(base)) return fail("unsafe_url");
  return url;
}

function exactRequest(
  operation: AzureDevOpsReadOperationId,
  method: "GET" | "POST",
  url: URL,
  body: string | null = null
): AzureDevOpsCompiledReadRequestV1 {
  const policy = azureDevOpsReadOperationAllowlist.find((candidate) => candidate.id === operation);
  if (!policy || policy.method !== method) return fail();
  return Object.freeze({ operation, method, url: url.toString(), body });
}

function wiqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function buildActiveWiql(stateCatalogValue: readonly AzureDevOpsWiqlStateV1[]): string {
  const stateCatalog = parse(wiqlStateCatalogSchema, stateCatalogValue);
  const statesByType = new Map<string, string[]>();
  for (const entry of stateCatalog) {
    if (
      entry.category !== "Proposed" &&
      entry.category !== "InProgress" &&
      entry.category !== "Resolved"
    ) {
      continue;
    }
    const states = statesByType.get(entry.workItemType) ?? [];
    states.push(entry.state);
    statesByType.set(entry.workItemType, states);
  }
  if (statesByType.size === 0) return fail();
  const predicates = [...statesByType]
    .sort(([left], [right]) => compareText(left, right))
    .map(([workItemType, states]) => {
      const stateList = [...states]
        .sort(compareText)
        .map((state) => wiqlLiteral(state))
        .join(", ");
      return `([System.WorkItemType] = ${wiqlLiteral(workItemType)} AND [System.State] IN (${stateList}))`;
    });
  const query =
    "SELECT [System.Id] FROM WorkItems " +
    "WHERE [System.TeamProject] = @project AND (" +
    predicates.join(" OR ") +
    ") ORDER BY [System.Id] ASC";
  if (Buffer.byteLength(query, "utf8") > MAXIMUM_WIQL_BYTES) return fail("limit_exceeded");
  return query;
}

function parseIds(values: readonly number[]): number[] {
  const parsed = parse(z.array(positiveProviderIdSchema).min(1).max(200), values);
  if (new Set(parsed).size !== parsed.length) return fail();
  return [...parsed].sort((left, right) => left - right);
}

/**
 * Compiles only the exact read operations accepted by ADR 0043. Every host,
 * path, query key, API version, expansion, and request body is server-owned.
 */
export function buildAzureDevOpsReadRequestV1(
  input: AzureDevOpsReadRequestInputV1
): AzureDevOpsCompiledReadRequestV1 {
  switch (input.operation) {
    case "profile_get": {
      const url = appendQuery(new URL("/_apis/profile/profiles/me", PROFILE_ORIGIN), [
        ["details", "false"],
        ["withAttributes", "false"],
        ["api-version", azureDevOpsDataApiVersion]
      ]);
      return exactRequest(input.operation, "GET", url);
    }
    case "accounts_list": {
      const memberId = parse(azureGuidSchema, input.memberId);
      const url = appendQuery(new URL("/_apis/accounts", PROFILE_ORIGIN), [
        ["memberId", memberId],
        ["api-version", azureDevOpsDataApiVersion]
      ]);
      return exactRequest(input.operation, "GET", url);
    }
    case "resource_area_get": {
      const hostId = parse(azureGuidSchema, input.hostId);
      const resourceAreaId = parseAzureDevOpsResourceAreaId(input.resourceAreaId);
      const url = appendQuery(
        new URL(`/_apis/resourceAreas/${resourceAreaId}`, RESOURCE_AREA_ORIGIN),
        [
          ["hostId", hostId],
          ["api-version", azureDevOpsResourceAreaApiVersion]
        ]
      );
      return exactRequest(input.operation, "GET", url);
    }
    case "projects_list": {
      const url = appendQuery(
        resolvedUrl(input.resolvedService, azureDevOpsResourceAreaIds.core, "_apis/projects"),
        [
          [
            "continuationToken",
            input.continuationToken === undefined
              ? undefined
              : String(parse(projectContinuationSchema, input.continuationToken))
          ],
          [
            "$top",
            input.top === undefined ? undefined : String(parse(boundedProjectsTopSchema, input.top))
          ],
          ["api-version", azureDevOpsDataApiVersion]
        ]
      );
      return exactRequest(input.operation, "GET", url);
    }
    case "repositories_list": {
      const project = encodedSegment(input.projectId, azureGuidSchema);
      const url = appendQuery(
        resolvedUrl(
          input.resolvedService,
          azureDevOpsResourceAreaIds.git,
          `${project}/_apis/git/repositories`
        ),
        [
          ["includeLinks", "false"],
          ["includeAllUrls", "false"],
          ["includeHidden", "false"],
          ["api-version", azureDevOpsDataApiVersion]
        ]
      );
      return exactRequest(input.operation, "GET", url);
    }
    case "work_item_types_list": {
      const project = encodedSegment(input.projectId, azureGuidSchema);
      const url = appendQuery(
        resolvedUrl(
          input.resolvedService,
          azureDevOpsResourceAreaIds.wit,
          `${project}/_apis/wit/workitemtypes`
        ),
        [["api-version", azureDevOpsDataApiVersion]]
      );
      return exactRequest(input.operation, "GET", url);
    }
    case "work_item_states_list": {
      const project = encodedSegment(input.projectId, azureGuidSchema);
      const referenceName = encodedSegment(input.referenceName, workItemTypeSchema);
      const url = appendQuery(
        resolvedUrl(
          input.resolvedService,
          azureDevOpsResourceAreaIds.wit,
          `${project}/_apis/wit/workitemtypes/${referenceName}/states`
        ),
        [["api-version", azureDevOpsDataApiVersion]]
      );
      return exactRequest(input.operation, "GET", url);
    }
    case "wiql_query": {
      const project = encodedSegment(input.projectId, azureGuidSchema);
      const url = appendQuery(
        resolvedUrl(
          input.resolvedService,
          azureDevOpsResourceAreaIds.wit,
          `${project}/_apis/wit/wiql`
        ),
        [
          ["$top", "7501"],
          ["api-version", azureDevOpsDataApiVersion]
        ]
      );
      return exactRequest(
        input.operation,
        "POST",
        url,
        JSON.stringify({ query: buildActiveWiql(input.stateCatalog) })
      );
    }
    case "work_items_batch": {
      const project = encodedSegment(input.projectId, azureGuidSchema);
      const url = appendQuery(
        resolvedUrl(
          input.resolvedService,
          azureDevOpsResourceAreaIds.wit,
          `${project}/_apis/wit/workitemsbatch`
        ),
        [["api-version", azureDevOpsDataApiVersion]]
      );
      return exactRequest(
        input.operation,
        "POST",
        url,
        JSON.stringify({
          ids: parseIds(input.ids),
          fields: azureDevOpsWorkItemFields,
          $expand: "none",
          errorPolicy: "fail"
        })
      );
    }
    case "work_item_get": {
      const project = encodedSegment(input.projectId, azureGuidSchema);
      const workItemId = parse(positiveProviderIdSchema, input.workItemId);
      const url = appendQuery(
        resolvedUrl(
          input.resolvedService,
          azureDevOpsResourceAreaIds.wit,
          `${project}/_apis/wit/workitems/${workItemId}`
        ),
        [
          ["fields", azureDevOpsWorkItemFields.join(",")],
          ["$expand", "none"],
          ["api-version", azureDevOpsDataApiVersion]
        ]
      );
      return exactRequest(input.operation, "GET", url);
    }
    case "work_item_revisions_list": {
      const project = encodedSegment(input.projectId, azureGuidSchema);
      const workItemTypes = parse(selectedWorkItemTypesSchema, input.workItemTypes);
      const url = appendQuery(
        resolvedUrl(
          input.resolvedService,
          azureDevOpsResourceAreaIds.wit,
          `${project}/_apis/wit/reporting/workitemrevisions`
        ),
        [
          ["fields", azureDevOpsWorkItemFields.join(",")],
          ["types", [...workItemTypes].sort(compareText).join(",")],
          [
            "continuationToken",
            input.continuationToken === undefined
              ? undefined
              : parse(reportingCursorSchema, input.continuationToken)
          ],
          ["includeIdentityRef", "true"],
          ["includeDeleted", "false"],
          ["includeTagRef", "false"],
          ["includeLatestOnly", "true"],
          ["$expand", "none"],
          ["$maxPageSize", "200"],
          ["api-version", azureDevOpsDataApiVersion]
        ]
      );
      return exactRequest(input.operation, "GET", url);
    }
    case "pull_requests_list": {
      const project = encodedSegment(input.projectId, azureGuidSchema);
      const repository = encodedSegment(input.repositoryId, azureGuidSchema);
      const status = parse(z.enum(["active", "completed", "abandoned"]), input.status);
      const skip = parse(boundedPullRequestSkipSchema, input.skip);
      const top = parse(boundedPullRequestTopSchema, input.top);
      const minTime =
        input.minTime === undefined ? undefined : parse(providerTimestampSchema, input.minTime);
      const maxTime =
        input.maxTime === undefined ? undefined : parse(providerTimestampSchema, input.maxTime);
      const rangeType =
        input.queryTimeRangeType === undefined
          ? undefined
          : parse(z.enum(["created", "closed"]), input.queryTimeRangeType);
      if ((minTime !== undefined || maxTime !== undefined) !== (rangeType !== undefined)) {
        return fail();
      }
      if (minTime !== undefined && maxTime !== undefined && minTime > maxTime) return fail();
      const url = appendQuery(
        resolvedUrl(
          input.resolvedService,
          azureDevOpsResourceAreaIds.git,
          `${project}/_apis/git/repositories/${repository}/pullrequests`
        ),
        [
          ["searchCriteria.status", status],
          ["searchCriteria.includeLinks", "false"],
          ["searchCriteria.minTime", minTime],
          ["searchCriteria.maxTime", maxTime],
          ["searchCriteria.queryTimeRangeType", rangeType],
          ["$skip", String(skip)],
          ["$top", String(top)],
          ["api-version", azureDevOpsDataApiVersion]
        ]
      );
      return exactRequest(input.operation, "GET", url);
    }
    case "pull_request_get": {
      const project = encodedSegment(input.projectId, azureGuidSchema);
      const repository = encodedSegment(input.repositoryId, azureGuidSchema);
      const pullRequestId = parse(positiveProviderIdSchema, input.pullRequestId);
      const url = appendQuery(
        resolvedUrl(
          input.resolvedService,
          azureDevOpsResourceAreaIds.git,
          `${project}/_apis/git/repositories/${repository}/pullrequests/${pullRequestId}`
        ),
        [
          ["includeCommits", "false"],
          ["includeWorkItemRefs", "false"],
          ["api-version", azureDevOpsDataApiVersion]
        ]
      );
      return exactRequest(input.operation, "GET", url);
    }
    default:
      return fail();
  }
}
