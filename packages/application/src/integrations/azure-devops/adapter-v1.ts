import { createHash } from "node:crypto";

import { z } from "zod";

import {
  boundedWorkSourceDisplayText,
  normalizedWorkSourceItemSchema,
  WorkSourceAdapterError,
  type NormalizedWorkSourceItem,
  type NormalizedWorkSourceProviderStateCategory,
  type WorkSourceProviderProjectionAdapter
} from "../../work-sources/provider-adapter";
import {
  createAzureDevOpsBacklink,
  parseAzureDevOpsResolvedServiceBase,
  parseAzureDevOpsResourceAreaId
} from "./request-policy-v1";

const AZURE_COLLECTION_LIMIT = 1_000;
const AZURE_WORK_ITEM_BATCH_LIMIT = 200;
const AZURE_PULL_REQUEST_PAGE_LIMIT = 100;

const azureGuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase());
const positiveProviderIdSchema = z.number().int().positive().max(2_147_483_647);
const providerTimestampSchema = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());
const profileDisplayNameSchema = boundedWorkSourceDisplayText(100);
const resourceDisplayNameSchema = boundedWorkSourceDisplayText(220);
const workItemTypeNameSchema = boundedWorkSourceDisplayText(128);
const workItemStateNameSchema = boundedWorkSourceDisplayText(128);
const titleSchema = boundedWorkSourceDisplayText(500);

const azureIdentityRefSchema = z.object({ id: azureGuidSchema }).strip();

function fail(code: WorkSourceAdapterError["code"]): never {
  throw new WorkSourceAdapterError(code);
}

function parseResponse<T>(schema: z.ZodType<T>, response: unknown): T {
  const parsed = schema.safeParse(response);
  if (!parsed.success) return fail("invalid_response");
  return parsed.data;
}

function parseContext<T>(schema: z.ZodType<T>, context: unknown): T {
  const parsed = schema.safeParse(context);
  if (!parsed.success) return fail("invalid_context");
  return parsed.data;
}

function containsUnsafeControlCodePoint(value: string): boolean {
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

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const key of Reflect.ownKeys(value)) {
      deepFreeze((value as Record<PropertyKey, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

function projectionDigest(parts: readonly unknown[]): `sha256:${string}` {
  return `sha256:${createHash("sha256").update(JSON.stringify(parts), "utf8").digest("hex")}`;
}

function parseCollection<T>(response: unknown, itemSchema: z.ZodType<T>, maximum: number): T[] {
  const schema = z
    .object({
      count: z.number().int().nonnegative().max(maximum),
      value: z.array(itemSchema).max(maximum)
    })
    .strip();
  const parsed = parseResponse(schema, response);
  if (parsed.count !== parsed.value.length) return fail("invalid_response");
  return parsed.value;
}

function assertUnique(values: readonly string[]): void {
  if (new Set(values).size !== values.length) return fail("identity_mismatch");
}

export const azureDevOpsAccountStatuses = [
  "none",
  "enabled",
  "disabled",
  "deleted",
  "moved"
] as const;
export const azureDevOpsProjectStates = [
  "deleting",
  "new",
  "wellFormed",
  "createPending",
  "all",
  "unchanged",
  "deleted"
] as const;
export const azureDevOpsWorkItemStateCategories = [
  "Proposed",
  "InProgress",
  "Resolved",
  "Completed",
  "Removed"
] as const;

export type AzureDevOpsWorkItemStateCategory = (typeof azureDevOpsWorkItemStateCategories)[number];

const profileResponseSchema = z
  .object({ id: azureGuidSchema, displayName: profileDisplayNameSchema })
  .strip();

export interface AzureDevOpsProfileProjectionV1 {
  readonly id: string;
  readonly displayName: string;
}

export function projectAzureDevOpsProfileV1(response: unknown): AzureDevOpsProfileProjectionV1 {
  return deepFreeze(parseResponse(profileResponseSchema, response));
}

const accountResponseSchema = z
  .object({
    accountId: azureGuidSchema,
    accountName: profileDisplayNameSchema,
    accountStatus: z.enum(azureDevOpsAccountStatuses).optional()
  })
  .strip();

export interface AzureDevOpsAccountProjectionV1 {
  readonly id: string;
  readonly label: string;
  readonly status: (typeof azureDevOpsAccountStatuses)[number] | null;
  readonly selectable: boolean;
}

export function projectAzureDevOpsAccountsV1(
  response: unknown
): readonly AzureDevOpsAccountProjectionV1[] {
  const accounts = parseCollection(response, accountResponseSchema, AZURE_COLLECTION_LIMIT);
  assertUnique(accounts.map(({ accountId }) => accountId));
  return deepFreeze(
    accounts.map(({ accountId, accountName, accountStatus }) => ({
      id: accountId,
      label: accountName,
      status: accountStatus ?? null,
      selectable: accountStatus === undefined || accountStatus === "enabled"
    }))
  );
}

const projectResponseSchema = z
  .object({
    id: azureGuidSchema,
    name: resourceDisplayNameSchema,
    state: z.enum(azureDevOpsProjectStates)
  })
  .strip();

export interface AzureDevOpsProjectProjectionV1 {
  readonly id: string;
  readonly label: string;
  readonly state: (typeof azureDevOpsProjectStates)[number];
  readonly selectable: boolean;
}

export function projectAzureDevOpsProjectsV1(
  response: unknown
): readonly AzureDevOpsProjectProjectionV1[] {
  const projects = parseCollection(response, projectResponseSchema, AZURE_COLLECTION_LIMIT);
  assertUnique(projects.map(({ id }) => id));
  return deepFreeze(
    projects.map(({ id, name, state }) => ({
      id,
      label: name,
      state,
      selectable: state === "wellFormed" || state === "unchanged"
    }))
  );
}

const repositoryResponseSchema = z
  .object({
    id: azureGuidSchema,
    name: resourceDisplayNameSchema,
    project: z.object({ id: azureGuidSchema, name: resourceDisplayNameSchema }).strip(),
    isDisabled: z.boolean().optional(),
    isInMaintenance: z.boolean().optional(),
    webUrl: z.string().url().max(2_048).optional()
  })
  .strip();

export interface AzureDevOpsRepositoryProjectionV1 {
  readonly id: string;
  readonly label: string;
  readonly project: { readonly id: string; readonly label: string };
  readonly selectable: boolean;
}

export function projectAzureDevOpsRepositoriesV1(
  response: unknown,
  expectedProjectId: string
): readonly AzureDevOpsRepositoryProjectionV1[] {
  const parsedProjectId = parseContext(azureGuidSchema, expectedProjectId);
  const repositories = parseCollection(response, repositoryResponseSchema, AZURE_COLLECTION_LIMIT);
  assertUnique(repositories.map(({ id }) => id));
  return deepFreeze(
    repositories.map(({ id, name, project, isDisabled, isInMaintenance }) => {
      if (project.id !== parsedProjectId) return fail("identity_mismatch");
      return {
        id,
        label: name,
        project: { id: project.id, label: project.name },
        selectable: isDisabled !== true && isInMaintenance !== true
      };
    })
  );
}

const workItemTypeResponseSchema = z
  .object({ name: workItemTypeNameSchema, referenceName: workItemTypeNameSchema })
  .strip();

export interface AzureDevOpsWorkItemTypeProjectionV1 {
  readonly name: string;
  readonly referenceName: string;
}

export function projectAzureDevOpsWorkItemTypesV1(
  response: unknown
): readonly AzureDevOpsWorkItemTypeProjectionV1[] {
  const types = parseCollection(response, workItemTypeResponseSchema, AZURE_COLLECTION_LIMIT);
  assertUnique(types.map(({ referenceName }) => referenceName));
  return deepFreeze(types);
}

const workItemStateResponseSchema = z
  .object({ name: workItemStateNameSchema, category: z.enum(azureDevOpsWorkItemStateCategories) })
  .strip();

export interface AzureDevOpsWorkItemStateProjectionV1 {
  readonly name: string;
  readonly category: AzureDevOpsWorkItemStateCategory;
}

export function projectAzureDevOpsWorkItemStatesV1(
  response: unknown
): readonly AzureDevOpsWorkItemStateProjectionV1[] {
  const states = parseCollection(response, workItemStateResponseSchema, AZURE_COLLECTION_LIMIT);
  assertUnique(states.map(({ name }) => name));
  return deepFreeze(states);
}

const resourceAreaResponseSchema = z
  .object({ id: azureGuidSchema, locationUrl: z.string().url().max(2_048) })
  .strip();

export interface AzureDevOpsResourceAreaProjectionV1 {
  readonly id: string;
  readonly serviceBase: string;
}

export function projectAzureDevOpsResourceAreaV1(
  response: unknown,
  expectedResourceAreaId: string
): AzureDevOpsResourceAreaProjectionV1 {
  const expectedId = parseAzureDevOpsResourceAreaId(expectedResourceAreaId);
  const parsed = parseResponse(resourceAreaResponseSchema, response);
  if (parsed.id !== expectedId) return fail("identity_mismatch");
  return deepFreeze({
    id: parsed.id,
    serviceBase: parseAzureDevOpsResolvedServiceBase(parsed.locationUrl)
  });
}

const wiqlResponseSchema = z
  .object({
    queryType: z.literal("flat"),
    workItems: z.array(z.object({ id: positiveProviderIdSchema }).strip()).max(7_501)
  })
  .strip();

export function projectAzureDevOpsWiqlIdsV1(response: unknown): readonly number[] {
  const parsed = parseResponse(wiqlResponseSchema, response);
  if (parsed.workItems.length > 7_500) return fail("limit_exceeded");
  const ids = parsed.workItems.map(({ id }) => id);
  assertUnique(ids.map(String));
  return Object.freeze(ids);
}

const workItemResponseSchema = z
  .object({
    id: positiveProviderIdSchema,
    rev: positiveProviderIdSchema,
    fields: z
      .object({
        "System.Id": positiveProviderIdSchema,
        "System.Rev": positiveProviderIdSchema,
        "System.Title": titleSchema,
        "System.WorkItemType": workItemTypeNameSchema,
        "System.State": workItemStateNameSchema,
        "System.TeamProject": resourceDisplayNameSchema,
        "System.ChangedDate": providerTimestampSchema,
        "System.AssignedTo": azureIdentityRefSchema.nullable().optional(),
        "System.CreatedBy": azureIdentityRefSchema
      })
      .strip()
  })
  .strip();

const stateCatalogEntrySchema = z
  .object({
    workItemType: workItemTypeNameSchema,
    state: workItemStateNameSchema,
    category: z.enum(azureDevOpsWorkItemStateCategories)
  })
  .strict();

const workItemContextBaseSchema = z
  .object({
    organizationId: azureGuidSchema,
    organizationLabel: profileDisplayNameSchema,
    projectId: azureGuidSchema,
    projectLabel: resourceDisplayNameSchema,
    verifiedProfileId: azureGuidSchema,
    resolvedServiceBase: z.string().min(1).max(2_048),
    stateCatalog: z.array(stateCatalogEntrySchema).min(1).max(AZURE_COLLECTION_LIMIT),
    lastConfirmedAt: providerTimestampSchema
  })
  .strict();

const reportingContextSchema = workItemContextBaseSchema.superRefine(
  ({ stateCatalog }, context) => {
    const keys = stateCatalog.map(({ workItemType, state }) => `${workItemType}\u0000${state}`);
    if (new Set(keys).size !== keys.length) {
      context.addIssue({ code: "custom", message: "State catalog entries must be unique." });
    }
  }
);

const workItemContextSchema = workItemContextBaseSchema
  .extend({
    expectedWorkItemIds: z.array(positiveProviderIdSchema).min(1).max(AZURE_WORK_ITEM_BATCH_LIMIT)
  })
  .superRefine(({ expectedWorkItemIds, stateCatalog }, context) => {
    const keys = stateCatalog.map(({ workItemType, state }) => `${workItemType}\u0000${state}`);
    if (new Set(keys).size !== keys.length) {
      context.addIssue({ code: "custom", message: "State catalog entries must be unique." });
    }
    if (new Set(expectedWorkItemIds).size !== expectedWorkItemIds.length) {
      context.addIssue({ code: "custom", message: "Expected work-item IDs must be unique." });
    }
  });

export type AzureDevOpsWorkItemProjectionContextV1 = Readonly<
  z.input<typeof workItemContextSchema>
>;
export type AzureDevOpsReportingProjectionContextV1 = Readonly<
  z.input<typeof reportingContextSchema>
>;

export function normalizeAzureDevOpsReportingProjectionContextV1(
  context: unknown
): AzureDevOpsReportingProjectionContextV1 {
  return deepFreeze(parseContext(reportingContextSchema, context));
}

function activeWorkItemCategory(category: AzureDevOpsWorkItemStateCategory): boolean {
  return category === "Proposed" || category === "InProgress" || category === "Resolved";
}

const normalizedWorkItemStateCategory = {
  Proposed: "proposed",
  InProgress: "in_progress",
  Resolved: "resolved",
  Completed: "completed",
  Removed: "removed"
} as const satisfies Record<
  AzureDevOpsWorkItemStateCategory,
  NormalizedWorkSourceProviderStateCategory
>;

export function projectAzureDevOpsWorkItemV1(
  response: unknown,
  context: AzureDevOpsWorkItemProjectionContextV1
): NormalizedWorkSourceItem {
  const parsed = parseResponse(workItemResponseSchema, response);
  const trusted = parseContext(workItemContextSchema, context);
  if (!trusted.expectedWorkItemIds.includes(parsed.id)) return fail("identity_mismatch");
  if (parsed.id !== parsed.fields["System.Id"] || parsed.rev !== parsed.fields["System.Rev"]) {
    return fail("identity_mismatch");
  }
  if (parsed.fields["System.TeamProject"] !== trusted.projectLabel) {
    return fail("identity_mismatch");
  }
  const state = trusted.stateCatalog.find(
    (entry) =>
      entry.workItemType === parsed.fields["System.WorkItemType"] &&
      entry.state === parsed.fields["System.State"]
  );
  if (!state) return fail("unsupported_state");

  const assigned = parsed.fields["System.AssignedTo"]?.id === trusted.verifiedProfileId;
  const authored = parsed.fields["System.CreatedBy"].id === trusted.verifiedProfileId;
  const relationship = assigned ? "assigned" : authored ? "author" : "none";
  const availableForCapture = activeWorkItemCategory(state.category);
  const externalUrl = createAzureDevOpsBacklink({
    resolvedServiceBase: trusted.resolvedServiceBase,
    kind: "work_item",
    projectLabel: trusted.projectLabel,
    number: parsed.id
  });
  const digest = projectionDigest([
    "azure-devops-work-item-v1",
    trusted.organizationId,
    trusted.projectId,
    parsed.id,
    parsed.rev,
    parsed.fields["System.Title"],
    parsed.fields["System.WorkItemType"],
    parsed.fields["System.State"],
    state.category,
    relationship,
    parsed.fields["System.ChangedDate"],
    externalUrl
  ]);
  const projection = parseResponse(normalizedWorkSourceItemSchema, {
    identity: {
      provider: "azure_devops",
      providerInstanceId: trusted.organizationId,
      resourceType: "work_item",
      immutableResourceId: String(parsed.id)
    },
    itemKind: "work_item",
    sourceNumber: parsed.id,
    title: parsed.fields["System.Title"],
    providerTypeLabel: parsed.fields["System.WorkItemType"],
    providerState: {
      label: parsed.fields["System.State"],
      category: normalizedWorkItemStateCategory[state.category]
    },
    lifecycleState: availableForCapture ? "open" : "closed",
    relationship,
    containers: [
      {
        kind: "organization",
        immutableId: trusted.organizationId,
        label: trusted.organizationLabel
      },
      { kind: "project", immutableId: trusted.projectId, label: trusted.projectLabel }
    ],
    externalUrl,
    revision: `rev:${parsed.rev}`,
    projectionDigest: digest,
    providerCreatedAt: null,
    providerUpdatedAt: parsed.fields["System.ChangedDate"],
    providerClosedAt: null,
    lastConfirmedAt: trusted.lastConfirmedAt,
    stale: false,
    availableForCapture
  });
  return deepFreeze(projection);
}

export function projectAzureDevOpsWorkItemsV1(
  response: unknown,
  context: AzureDevOpsWorkItemProjectionContextV1
): readonly NormalizedWorkSourceItem[] {
  const trusted = parseContext(workItemContextSchema, context);
  const workItems = parseCollection(response, workItemResponseSchema, AZURE_WORK_ITEM_BATCH_LIMIT);
  const actualIds = workItems.map(({ id }) => id).sort((left, right) => left - right);
  const expectedIds = [...trusted.expectedWorkItemIds].sort((left, right) => left - right);
  if (
    actualIds.length !== expectedIds.length ||
    actualIds.some((id, index) => id !== expectedIds[index])
  ) {
    return fail("identity_mismatch");
  }
  const items = workItems.map((workItem) => projectAzureDevOpsWorkItemV1(workItem, trusted));
  assertUnique(items.map(({ identity }) => identity.immutableResourceId));
  return deepFreeze(items);
}

const reportingResponseSchema = z
  .object({
    values: z.array(workItemResponseSchema).max(AZURE_WORK_ITEM_BATCH_LIMIT),
    continuationToken: z
      .string()
      .min(1)
      .max(1_024)
      .refine((value) => value.trim() === value)
      .refine((value) => !containsUnsafeControlCodePoint(value))
      .optional(),
    isLastBatch: z.boolean(),
    nextLink: z.string().url().max(2_048).optional()
  })
  .strip();

export interface AzureDevOpsReportingPageProjectionV1 {
  readonly items: readonly NormalizedWorkSourceItem[];
  readonly continuationToken: string | null;
  readonly isLastBatch: boolean;
}

export function projectAzureDevOpsReportingPageV1(
  response: unknown,
  context: AzureDevOpsReportingProjectionContextV1
): AzureDevOpsReportingPageProjectionV1 {
  const parsed = parseResponse(reportingResponseSchema, response);
  const trusted = parseContext(reportingContextSchema, context);
  if (!parsed.isLastBatch && !parsed.continuationToken) return fail("invalid_response");

  // The fixed request uses includeLatestOnly=true. More than one row for an
  // item would make page-local current-state authority ambiguous, so fail
  // closed instead of selecting a page-local maximum revision.
  assertUnique(parsed.values.map(({ id }) => String(id)));
  const items = [...parsed.values]
    .sort((left, right) => left.id - right.id)
    .map((item) =>
      projectAzureDevOpsWorkItemV1(item, {
        ...trusted,
        expectedWorkItemIds: [item.id]
      })
    );
  return deepFreeze({
    items,
    continuationToken: parsed.continuationToken ?? null,
    isLastBatch: parsed.isLastBatch
  });
}

const pullRequestResponseSchema = z
  .object({
    artifactId: z.string().trim().min(1).max(512).optional(),
    pullRequestId: positiveProviderIdSchema,
    title: titleSchema,
    status: boundedWorkSourceDisplayText(32),
    isDraft: z.boolean(),
    creationDate: providerTimestampSchema,
    closedDate: providerTimestampSchema.nullable().optional(),
    createdBy: azureIdentityRefSchema,
    reviewers: z.array(azureIdentityRefSchema).max(100),
    repository: z
      .object({
        id: azureGuidSchema,
        project: z.object({ id: azureGuidSchema }).strip()
      })
      .strip()
  })
  .strip();

const pullRequestContextBaseSchema = z
  .object({
    organizationId: azureGuidSchema,
    organizationLabel: profileDisplayNameSchema,
    projectId: azureGuidSchema,
    projectLabel: resourceDisplayNameSchema,
    repositoryId: azureGuidSchema,
    repositoryLabel: resourceDisplayNameSchema,
    verifiedProfileId: azureGuidSchema,
    resolvedServiceBase: z.string().min(1).max(2_048),
    lastConfirmedAt: providerTimestampSchema
  })
  .strict();

const pullRequestContextSchema = pullRequestContextBaseSchema.extend({
  expectedPullRequestId: positiveProviderIdSchema
});

export type AzureDevOpsPullRequestProjectionContextV1 = Readonly<
  z.input<typeof pullRequestContextSchema>
>;
export type AzureDevOpsPullRequestListProjectionContextV1 = Readonly<
  z.input<typeof pullRequestContextBaseSchema>
>;

export function normalizeAzureDevOpsPullRequestListProjectionContextV1(
  context: unknown
): AzureDevOpsPullRequestListProjectionContextV1 {
  return deepFreeze(parseContext(pullRequestContextBaseSchema, context));
}

export function createAzureDevOpsPullRequestArtifactIdV1(
  projectId: string,
  repositoryId: string,
  pullRequestId: number
): string {
  const project = parseContext(azureGuidSchema, projectId);
  const repository = parseContext(azureGuidSchema, repositoryId);
  const pullRequest = parseContext(positiveProviderIdSchema, pullRequestId);
  return `vstfs:///Git/PullRequestId/${project}%2f${repository}%2f${pullRequest}`;
}

function normalizedArtifactId(value: string): string | null {
  const match =
    /^vstfs:\/\/\/Git\/PullRequestId\/([0-9a-f-]{36})(?:%2f|\/)([0-9a-f-]{36})(?:%2f|\/)([1-9]\d*)$/i.exec(
      value
    );
  if (!match) return null;
  const project = azureGuidSchema.safeParse(match[1]);
  const repository = azureGuidSchema.safeParse(match[2]);
  const pullRequest = positiveProviderIdSchema.safeParse(Number(match[3]));
  if (!project.success || !repository.success || !pullRequest.success) return null;
  return createAzureDevOpsPullRequestArtifactIdV1(project.data, repository.data, pullRequest.data);
}

export function projectAzureDevOpsPullRequestV1(
  response: unknown,
  context: AzureDevOpsPullRequestProjectionContextV1
): NormalizedWorkSourceItem {
  const parsed = parseResponse(pullRequestResponseSchema, response);
  const trusted = parseContext(pullRequestContextSchema, context);
  if (parsed.pullRequestId !== trusted.expectedPullRequestId) {
    return fail("identity_mismatch");
  }
  if (
    parsed.repository.id !== trusted.repositoryId ||
    parsed.repository.project.id !== trusted.projectId
  ) {
    return fail("identity_mismatch");
  }
  if (!(["active", "completed", "abandoned"] as const).some((value) => value === parsed.status)) {
    return fail("unsupported_state");
  }
  const artifactId = createAzureDevOpsPullRequestArtifactIdV1(
    trusted.projectId,
    trusted.repositoryId,
    parsed.pullRequestId
  );
  if (parsed.artifactId !== undefined && normalizedArtifactId(parsed.artifactId) !== artifactId) {
    return fail("identity_mismatch");
  }
  const reviewRequested = parsed.reviewers.some(({ id }) => id === trusted.verifiedProfileId);
  const authored = parsed.createdBy.id === trusted.verifiedProfileId;
  const relationship = reviewRequested ? "review_requested" : authored ? "author" : "none";
  const lifecycleState =
    parsed.status === "active"
      ? parsed.isDraft
        ? "draft"
        : "open"
      : parsed.status === "completed"
        ? "merged"
        : "closed";
  const providerStateCategory =
    parsed.status === "active"
      ? "active"
      : parsed.status === "completed"
        ? "completed"
        : "abandoned";
  const externalUrl = createAzureDevOpsBacklink({
    resolvedServiceBase: trusted.resolvedServiceBase,
    kind: "pull_request",
    projectLabel: trusted.projectLabel,
    repositoryLabel: trusted.repositoryLabel,
    number: parsed.pullRequestId
  });
  const closedDate = parsed.closedDate ?? null;
  const digest = projectionDigest([
    "azure-devops-pull-request-v1",
    trusted.organizationId,
    trusted.projectId,
    trusted.repositoryId,
    artifactId,
    parsed.pullRequestId,
    parsed.title,
    parsed.status,
    parsed.isDraft,
    relationship,
    parsed.creationDate,
    closedDate,
    externalUrl
  ]);
  const projection = parseResponse(normalizedWorkSourceItemSchema, {
    identity: {
      provider: "azure_devops",
      providerInstanceId: trusted.organizationId,
      resourceType: "pull_request",
      immutableResourceId: artifactId
    },
    itemKind: "pull_request",
    sourceNumber: parsed.pullRequestId,
    title: parsed.title,
    providerTypeLabel: "Pull request",
    providerState: {
      label: parsed.status,
      category: providerStateCategory
    },
    lifecycleState,
    relationship,
    containers: [
      {
        kind: "organization",
        immutableId: trusted.organizationId,
        label: trusted.organizationLabel
      },
      { kind: "project", immutableId: trusted.projectId, label: trusted.projectLabel },
      {
        kind: "repository",
        immutableId: trusted.repositoryId,
        label: trusted.repositoryLabel
      }
    ],
    externalUrl,
    revision: digest,
    projectionDigest: digest,
    providerCreatedAt: parsed.creationDate,
    providerUpdatedAt: null,
    providerClosedAt: closedDate,
    lastConfirmedAt: trusted.lastConfirmedAt,
    stale: false,
    availableForCapture: parsed.status === "active"
  });
  return deepFreeze(projection);
}

export function projectAzureDevOpsPullRequestsV1(
  response: unknown,
  context: AzureDevOpsPullRequestListProjectionContextV1
): readonly NormalizedWorkSourceItem[] {
  const trusted = parseContext(pullRequestContextBaseSchema, context);
  const pullRequests = parseCollection(
    response,
    pullRequestResponseSchema,
    AZURE_PULL_REQUEST_PAGE_LIMIT
  );
  const items = pullRequests.map((pullRequest) =>
    projectAzureDevOpsPullRequestV1(pullRequest, {
      ...trusted,
      expectedPullRequestId: pullRequest.pullRequestId
    })
  );
  assertUnique(items.map(({ identity }) => identity.immutableResourceId));
  return deepFreeze(items);
}

export const azureDevOpsWorkItemProjectionAdapterV1: WorkSourceProviderProjectionAdapter<AzureDevOpsWorkItemProjectionContextV1> =
  Object.freeze({
    provider: "azure_devops",
    project: projectAzureDevOpsWorkItemV1
  });

export const azureDevOpsPullRequestProjectionAdapterV1: WorkSourceProviderProjectionAdapter<AzureDevOpsPullRequestProjectionContextV1> =
  Object.freeze({
    provider: "azure_devops",
    project: projectAzureDevOpsPullRequestV1
  });
