import { createHash } from "node:crypto";

import { and, asc, desc, eq, getTableColumns, isNull, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  integrationConnections,
  integrationItemCollections,
  integrationItemObservations,
  integrationProviderSubjects,
  integrationResourceObservations,
  integrationSourceResources,
  type IntegrationItemCollection,
  type IntegrationItemObservation,
  type IntegrationSourceResource
} from "../schema";

export const INTEGRATION_ITEM_REPLACEMENT_LIMIT = 7_500;

const AZURE_DEVOPS_PROVIDER = "azure_devops" as const;
const RETENTION_MILLISECONDS = 7 * 24 * 60 * 60 * 1_000;
const MAXIMUM_CONFIRMATION_FUTURE_SKEW_MILLISECONDS = 5 * 60 * 1_000;
const MAXIMUM_VERSION = 2_147_483_647;

const itemScopeObservation = alias(
  integrationResourceObservations,
  "integration_item_scope_observation"
);
const itemScopeResource = alias(integrationSourceResources, "integration_item_scope_resource");
const itemParentObservation = alias(
  integrationResourceObservations,
  "integration_item_parent_observation"
);
const itemParentResource = alias(integrationSourceResources, "integration_item_parent_resource");
const itemRootObservation = alias(
  integrationResourceObservations,
  "integration_item_root_observation"
);
const itemRootResource = alias(integrationSourceResources, "integration_item_root_resource");

const azureGuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase());
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const projectionDigestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const itemKindSchema = z.enum(["work_item", "pull_request"]);
const scopeResourceTypeSchema = z.enum(["project", "repository"]);
const relationshipSchema = z.enum(["none", "assigned", "review_requested", "author"]);
const lifecycleSchema = z.enum(["open", "draft", "closed", "merged"]);
const providerStateCategorySchema = z.enum([
  "proposed",
  "in_progress",
  "resolved",
  "active",
  "completed",
  "removed",
  "abandoned"
]);

function containsUnsafeDisplayCodePoint(value: string): boolean {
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

function boundedDisplayText(maximum: number) {
  return z
    .string()
    .trim()
    .min(1)
    .max(maximum)
    .refine((value) => !containsUnsafeDisplayCodePoint(value))
    .refine((value) => !/[<>]/.test(value));
}

const containerSchema = z
  .object({
    kind: z.enum(["organization", "project", "repository"]),
    immutableId: azureGuidSchema,
    label: boundedDisplayText(220)
  })
  .strict();

const itemIdentitySchema = z
  .object({
    provider: z.literal(AZURE_DEVOPS_PROVIDER),
    providerInstanceId: azureGuidSchema,
    resourceType: itemKindSchema,
    immutableResourceId: z.string().trim().min(1).max(512),
    sourceIdentityDigest: digestSchema
  })
  .strict();

const itemObservationSchema = z
  .object({
    identity: itemIdentitySchema,
    itemKind: itemKindSchema,
    sourceNumber: z.number().int().positive().max(MAXIMUM_VERSION),
    title: boundedDisplayText(500),
    providerTypeLabel: boundedDisplayText(128),
    providerState: z
      .object({
        label: boundedDisplayText(128),
        category: providerStateCategorySchema
      })
      .strict(),
    lifecycleState: lifecycleSchema,
    relationship: relationshipSchema,
    containers: z.array(containerSchema).min(2).max(3),
    externalUrl: z.url().max(2_048),
    revision: z.string().trim().min(1).max(512),
    projectionDigest: projectionDigestSchema,
    providerCreatedAt: z.date().nullable(),
    providerUpdatedAt: z.date().nullable(),
    providerClosedAt: z.date().nullable(),
    availableForCapture: z.boolean()
  })
  .strict();

const scopeSchema = z
  .object({
    providerInstanceId: azureGuidSchema,
    resourceType: scopeResourceTypeSchema,
    immutableResourceId: azureGuidSchema
  })
  .strict();
const scopeObservationVersionsSchema = z
  .object({
    scope: z.number().int().min(1).max(MAXIMUM_VERSION),
    parent: z.number().int().min(1).max(MAXIMUM_VERSION),
    root: z.number().int().min(1).max(MAXIMUM_VERSION).nullable()
  })
  .strict();

export type AzureDevOpsItemKind = z.output<typeof itemKindSchema>;
export type AzureDevOpsItemScope = z.output<typeof scopeSchema>;
export type AzureDevOpsItemObservationInput = z.input<typeof itemObservationSchema>;

export type ReplaceIntegrationItemsInput = Readonly<{
  expectedProviderSubjectId: string;
  expectedGrantRevision: number;
  expectedScopeObservationVersions: Readonly<z.input<typeof scopeObservationVersionsSchema>>;
  scope: AzureDevOpsItemScope;
  itemKind: AzureDevOpsItemKind;
  items: readonly AzureDevOpsItemObservationInput[];
  confirmedAt: Date;
}>;

export type IntegrationItemObservationProjection = IntegrationItemObservation &
  Readonly<{
    immutableResourceId: string;
    sourceIdentityDigest: string;
    sourceLifecycleState: IntegrationSourceResource["lifecycleState"];
    sourceLifecycleVersion: number;
    sourceTombstonedAt: Date | null;
    sourceTombstoneReason: IntegrationSourceResource["tombstoneReason"];
    scopeResourceId: string;
    scopeResourceType: IntegrationItemCollection["scopeResourceType"];
    setDigest: string;
    generation: number;
    collectionLastConfirmedAt: Date;
  }>;

export type IntegrationItemErrorCode =
  | "conflict"
  | "connection_not_found"
  | "identity_digest_collision"
  | "invalid_item"
  | "item_limit"
  | "item_tombstoned"
  | "revision_regressed"
  | "scope_not_found"
  | "scope_unavailable";

export class IntegrationItemError extends Error {
  constructor(readonly code: IntegrationItemErrorCode) {
    super("Integration item operation failed.");
    this.name = "IntegrationItemError";
  }
}

type ParsedItem = z.output<typeof itemObservationSchema>;
type ParsedScope = z.output<typeof scopeSchema>;

type ScopeRow = Readonly<{
  observationId: string;
  resourceId: string;
  parentResourceId: string | null;
  providerSubjectId: string;
  confirmedGrantRevision: number;
  version: number;
  label: string;
  selected: boolean;
  providerAvailable: boolean;
  providerInstance: string;
  resourceType: string;
  immutableResourceId: string;
  lifecycleState: IntegrationSourceResource["lifecycleState"];
}>;

function itemIdentityKey(item: ParsedItem): string {
  return JSON.stringify([
    item.identity.provider,
    item.identity.providerInstanceId,
    item.identity.resourceType,
    item.identity.immutableResourceId
  ]);
}

function sameInstant(left: Date | null, right: Date | null): boolean {
  return left?.getTime() === right?.getTime();
}

function expectedContainerKinds(itemKind: AzureDevOpsItemKind): readonly string[] {
  return itemKind === "work_item"
    ? ["organization", "project"]
    : ["organization", "project", "repository"];
}

function parsePullRequestArtifact(value: string): {
  projectId: string;
  repositoryId: string;
  pullRequestId: number;
} | null {
  const match =
    /^vstfs:\/\/\/Git\/PullRequestId\/([0-9a-f-]{36})%2f([0-9a-f-]{36})%2f([1-9][0-9]*)$/.exec(
      value
    );
  if (!match) return null;
  const projectId = azureGuidSchema.safeParse(match[1]);
  const repositoryId = azureGuidSchema.safeParse(match[2]);
  const pullRequestId = z
    .number()
    .int()
    .positive()
    .max(MAXIMUM_VERSION)
    .safeParse(Number(match[3]));
  if (!projectId.success || !repositoryId.success || !pullRequestId.success) return null;
  return {
    projectId: projectId.data,
    repositoryId: repositoryId.data,
    pullRequestId: pullRequestId.data
  };
}

function isSafeAzureBacklink(item: ParsedItem): boolean {
  let url: URL;
  try {
    url = new URL(item.externalUrl);
  } catch {
    return false;
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash
  ) {
    return false;
  }
  const hostname = url.hostname.toLowerCase();
  const currentHost = hostname === "dev.azure.com";
  const legacyHost = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.visualstudio\.com$/.test(hostname);
  if (!currentHost && !legacyHost) return false;

  let segments: string[];
  try {
    segments = url.pathname
      .split("/")
      .filter(Boolean)
      .map((segment) => decodeURIComponent(segment));
  } catch {
    return false;
  }
  const projectLabel = item.containers.find(({ kind }) => kind === "project")?.label;
  const repositoryLabel = item.containers.find(({ kind }) => kind === "repository")?.label;
  const number = String(item.sourceNumber);
  const suffix =
    item.itemKind === "work_item"
      ? [projectLabel, "_workitems", "edit", number]
      : [projectLabel, "_git", repositoryLabel, "pullrequest", number];
  if (suffix.some((segment) => segment === undefined) || segments.length < suffix.length) {
    return false;
  }
  const tail = segments.slice(-suffix.length);
  if (tail.some((segment, index) => segment !== suffix[index])) return false;
  const prefix = segments.slice(0, -suffix.length);
  if (currentHost) return prefix.length === 1 && prefix[0]!.length > 0;
  return (
    prefix.length === 0 || (prefix.length === 1 && prefix[0]!.toLowerCase() === "defaultcollection")
  );
}

function validateItemShape(item: ParsedItem, expectedKind: AzureDevOpsItemKind): void {
  if (item.itemKind !== expectedKind || item.identity.resourceType !== expectedKind) {
    throw new IntegrationItemError("invalid_item");
  }
  const kinds = item.containers.map(({ kind }) => kind);
  if (JSON.stringify(kinds) !== JSON.stringify(expectedContainerKinds(expectedKind))) {
    throw new IntegrationItemError("invalid_item");
  }
  if (
    item.identity.providerInstanceId !== item.containers[0]!.immutableId ||
    new Set(item.containers.map(({ kind }) => kind)).size !== item.containers.length
  ) {
    throw new IntegrationItemError("invalid_item");
  }

  if (expectedKind === "work_item") {
    if (
      item.identity.immutableResourceId !== String(item.sourceNumber) ||
      !/^rev:[1-9][0-9]{0,9}$/.test(item.revision) ||
      Number(item.revision.slice(4)) > MAXIMUM_VERSION ||
      item.providerCreatedAt !== null ||
      item.providerUpdatedAt === null ||
      item.providerClosedAt !== null ||
      !["none", "assigned", "author"].includes(item.relationship) ||
      !["proposed", "in_progress", "resolved", "completed", "removed"].includes(
        item.providerState.category
      ) ||
      (["proposed", "in_progress", "resolved"].includes(item.providerState.category)
        ? item.lifecycleState !== "open"
        : item.lifecycleState !== "closed")
    ) {
      throw new IntegrationItemError("invalid_item");
    }
  } else {
    const artifact = parsePullRequestArtifact(item.identity.immutableResourceId);
    const projectId = item.containers[1]?.immutableId;
    const repositoryId = item.containers[2]?.immutableId;
    if (
      !artifact ||
      artifact.projectId !== projectId ||
      artifact.repositoryId !== repositoryId ||
      artifact.pullRequestId !== item.sourceNumber ||
      item.revision !== item.projectionDigest ||
      item.providerCreatedAt === null ||
      item.providerUpdatedAt !== null ||
      !["none", "review_requested", "author"].includes(item.relationship) ||
      !["active", "completed", "abandoned"].includes(item.providerState.category) ||
      (item.providerState.category === "active" &&
        !["open", "draft"].includes(item.lifecycleState)) ||
      (item.providerState.category === "completed" && item.lifecycleState !== "merged") ||
      (item.providerState.category === "abandoned" && item.lifecycleState !== "closed")
    ) {
      throw new IntegrationItemError("invalid_item");
    }
  }
  if (item.availableForCapture && !["open", "draft"].includes(item.lifecycleState)) {
    throw new IntegrationItemError("invalid_item");
  }
  if (!isSafeAzureBacklink(item)) throw new IntegrationItemError("invalid_item");
}

function normalizeItems(
  input: readonly AzureDevOpsItemObservationInput[],
  itemKind: AzureDevOpsItemKind,
  scope: ParsedScope
): ParsedItem[] {
  if (input.length > INTEGRATION_ITEM_REPLACEMENT_LIMIT) {
    throw new IntegrationItemError("item_limit");
  }
  const result = z.array(itemObservationSchema).safeParse(input);
  if (!result.success) throw new IntegrationItemError("invalid_item");
  const items = result.data;
  const identities = new Set<string>();
  const identityByDigest = new Map<string, string>();

  for (const item of items) {
    validateItemShape(item, itemKind);
    const key = itemIdentityKey(item);
    if (identities.has(key)) throw new IntegrationItemError("invalid_item");
    const retainedKey = identityByDigest.get(item.identity.sourceIdentityDigest);
    if (retainedKey && retainedKey !== key) {
      throw new IntegrationItemError("identity_digest_collision");
    }
    identities.add(key);
    identityByDigest.set(item.identity.sourceIdentityDigest, key);
    const scopeContainer = item.containers.at(-1)!;
    if (
      item.identity.providerInstanceId !== scope.providerInstanceId ||
      scopeContainer.kind !== scope.resourceType ||
      scopeContainer.immutableId !== scope.immutableResourceId
    ) {
      throw new IntegrationItemError("invalid_item");
    }
  }
  return [...items].sort((left, right) =>
    itemIdentityKey(left).localeCompare(itemIdentityKey(right))
  );
}

function canonicalSetDigest(
  ownerId: string,
  connectionId: string,
  scope: ParsedScope,
  itemKind: AzureDevOpsItemKind,
  items: readonly ParsedItem[]
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "uredan-integration-item-set-v1",
        ownerId,
        connectionId,
        AZURE_DEVOPS_PROVIDER,
        scope.providerInstanceId,
        scope.resourceType,
        scope.immutableResourceId,
        itemKind,
        items.map((item) => ({
          identity: item.identity,
          sourceNumber: item.sourceNumber,
          title: item.title,
          providerTypeLabel: item.providerTypeLabel,
          providerState: item.providerState,
          lifecycleState: item.lifecycleState,
          relationship: item.relationship,
          containers: item.containers,
          externalUrl: item.externalUrl,
          revision: item.revision,
          projectionDigest: item.projectionDigest,
          providerCreatedAt: item.providerCreatedAt?.toISOString() ?? null,
          providerUpdatedAt: item.providerUpdatedAt?.toISOString() ?? null,
          providerClosedAt: item.providerClosedAt?.toISOString() ?? null,
          availableForCapture: item.availableForCapture
        }))
      ]),
      "utf8"
    )
    .digest("hex");
}

function queryResultRows<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (
    typeof result === "object" &&
    result !== null &&
    "rows" in result &&
    Array.isArray((result as { rows: unknown }).rows)
  ) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

function expectedSourceIdentityDigest(ownerId: string, item: ParsedItem): SQL<string> {
  return sql<string>`pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        '[' ||
        pg_catalog.to_json('uredan-source-identity-v1'::text)::text || ',' ||
        pg_catalog.to_json(${ownerId}::uuid::text)::text || ',' ||
        pg_catalog.to_json(${item.identity.provider}::text)::text || ',' ||
        pg_catalog.to_json(${item.identity.providerInstanceId}::text)::text || ',' ||
        pg_catalog.to_json(${item.identity.resourceType}::text)::text || ',' ||
        pg_catalog.to_json(${item.identity.immutableResourceId}::text)::text ||
        ']',
        'UTF8'
      )
    ),
    'hex'
  )`;
}

async function validateIdentityDigests(
  database: Database,
  ownerId: string,
  items: readonly ParsedItem[]
): Promise<void> {
  for (let offset = 0; offset < items.length; offset += 250) {
    const checks = items.slice(offset, offset + 250).map(
      (item) => sql`
        select ${expectedSourceIdentityDigest(ownerId, item)} as expected_digest,
               ${item.identity.sourceIdentityDigest}::text as supplied_digest
      `
    );
    if (checks.length === 0) continue;
    const result = await database.execute(sql`
      select 1 as invalid
        from (${sql.join(checks, sql` union all `)}) integration_item_identity_checks
       where expected_digest is distinct from supplied_digest
       limit 1
    `);
    if (queryResultRows<{ invalid: number }>(result).length > 0) {
      throw new IntegrationItemError("invalid_item");
    }
  }
}

async function lockAzureConnection(
  database: Database,
  ownerId: string,
  connectionId: string,
  expectedProviderSubjectId: string,
  expectedGrantRevision: number
): Promise<void> {
  const [connection] = await database
    .select({
      providerSubjectId: integrationConnections.providerSubjectId,
      grantRevision: integrationConnections.grantRevision
    })
    .from(integrationConnections)
    .innerJoin(
      integrationProviderSubjects,
      and(
        eq(integrationProviderSubjects.ownerId, integrationConnections.ownerId),
        eq(integrationProviderSubjects.id, integrationConnections.providerSubjectId)
      )
    )
    .where(
      and(
        eq(integrationConnections.ownerId, ownerId),
        eq(integrationConnections.id, connectionId),
        eq(integrationProviderSubjects.provider, AZURE_DEVOPS_PROVIDER)
      )
    )
    .for("update")
    .limit(1);
  if (!connection) throw new IntegrationItemError("connection_not_found");
  if (
    connection.providerSubjectId !== expectedProviderSubjectId ||
    connection.grantRevision !== expectedGrantRevision
  ) {
    throw new IntegrationItemError("conflict");
  }
}

async function lockScopeChain(
  database: Database,
  ownerId: string,
  connectionId: string,
  expectedProviderSubjectId: string,
  expectedGrantRevision: number,
  expectedScopeObservationVersions: z.output<typeof scopeObservationVersionsSchema>,
  scope: ParsedScope,
  itemKind: AzureDevOpsItemKind
): Promise<{
  scope: ScopeRow;
  containers: ParsedItem["containers"];
  observationVersions: { scope: number; parent: number; root: number | null };
}> {
  const rows = (await database
    .select({
      observationId: integrationResourceObservations.id,
      resourceId: integrationResourceObservations.resourceId,
      parentResourceId: integrationResourceObservations.parentResourceId,
      providerSubjectId: integrationResourceObservations.providerSubjectId,
      confirmedGrantRevision: integrationResourceObservations.confirmedGrantRevision,
      version: integrationResourceObservations.version,
      label: integrationResourceObservations.label,
      selected: integrationResourceObservations.selected,
      providerAvailable: integrationResourceObservations.providerAvailable,
      providerInstance: integrationSourceResources.providerInstance,
      resourceType: integrationSourceResources.resourceType,
      immutableResourceId: integrationSourceResources.immutableResourceId,
      lifecycleState: integrationSourceResources.lifecycleState
    })
    .from(integrationResourceObservations)
    .innerJoin(
      integrationSourceResources,
      and(
        eq(integrationSourceResources.ownerId, integrationResourceObservations.ownerId),
        eq(integrationSourceResources.id, integrationResourceObservations.resourceId),
        eq(integrationSourceResources.provider, integrationResourceObservations.provider)
      )
    )
    .where(
      and(
        eq(integrationResourceObservations.ownerId, ownerId),
        eq(integrationResourceObservations.connectionId, connectionId),
        eq(integrationResourceObservations.provider, AZURE_DEVOPS_PROVIDER),
        eq(integrationSourceResources.provider, AZURE_DEVOPS_PROVIDER),
        eq(integrationSourceResources.providerInstance, scope.providerInstanceId)
      )
    )
    .orderBy(asc(integrationSourceResources.resourceType), asc(integrationSourceResources.id))
    .for("update")) as ScopeRow[];
  const terminal = rows.find(
    (row) =>
      row.resourceType === scope.resourceType &&
      row.immutableResourceId === scope.immutableResourceId
  );
  if (!terminal) throw new IntegrationItemError("scope_not_found");
  if (
    terminal.providerSubjectId !== expectedProviderSubjectId ||
    terminal.confirmedGrantRevision !== expectedGrantRevision
  ) {
    throw new IntegrationItemError("conflict");
  }

  const byResourceId = new Map(rows.map((row) => [row.resourceId, row]));
  const chain: ScopeRow[] = [];
  let current: ScopeRow | undefined = terminal;
  while (current) {
    chain.push(current);
    current = current.parentResourceId ? byResourceId.get(current.parentResourceId) : undefined;
  }
  chain.reverse();
  if (
    JSON.stringify(chain.map(({ resourceType }) => resourceType)) !==
      JSON.stringify(expectedContainerKinds(itemKind)) ||
    chain[0]?.resourceType !== "organization" ||
    chain[0]?.immutableResourceId !== scope.providerInstanceId ||
    chain.some(
      (row) =>
        row.providerSubjectId !== expectedProviderSubjectId ||
        row.confirmedGrantRevision !== expectedGrantRevision ||
        !row.selected ||
        !row.providerAvailable ||
        row.lifecycleState !== "available"
    )
  ) {
    throw new IntegrationItemError("scope_unavailable");
  }
  const observationVersions = {
    scope: chain.at(-1)!.version,
    parent: chain.at(-2)!.version,
    root: itemKind === "pull_request" ? chain[0]!.version : null
  };
  if (
    observationVersions.scope !== expectedScopeObservationVersions.scope ||
    observationVersions.parent !== expectedScopeObservationVersions.parent ||
    observationVersions.root !== expectedScopeObservationVersions.root
  ) {
    throw new IntegrationItemError("conflict");
  }
  return {
    scope: terminal,
    containers: chain.map(({ resourceType, immutableResourceId, label }) => ({
      kind: resourceType as "organization" | "project" | "repository",
      immutableId: immutableResourceId,
      label
    })),
    observationVersions
  };
}

function sameContainers(
  left: readonly ParsedItem["containers"][number][],
  right: readonly ParsedItem["containers"][number][]
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

async function findOrCreateItemResource(
  database: Database,
  ownerId: string,
  item: ParsedItem,
  now: Date
): Promise<{ resource: IntegrationSourceResource; created: boolean }> {
  const [existing] = await database
    .select()
    .from(integrationSourceResources)
    .where(
      and(
        eq(integrationSourceResources.ownerId, ownerId),
        eq(integrationSourceResources.sourceIdentityDigest, item.identity.sourceIdentityDigest)
      )
    )
    .for("update")
    .limit(1);
  if (existing) {
    if (
      existing.provider !== item.identity.provider ||
      existing.providerInstance !== item.identity.providerInstanceId ||
      existing.resourceType !== item.identity.resourceType ||
      existing.immutableResourceId !== item.identity.immutableResourceId
    ) {
      throw new IntegrationItemError("identity_digest_collision");
    }
    if (existing.lifecycleState !== "available") {
      throw new IntegrationItemError("item_tombstoned");
    }
    return { resource: existing, created: false };
  }
  const [created] = await database
    .insert(integrationSourceResources)
    .values({
      ownerId,
      provider: item.identity.provider,
      providerInstance: item.identity.providerInstanceId,
      resourceType: item.identity.resourceType,
      immutableResourceId: item.identity.immutableResourceId,
      sourceIdentityDigest: item.identity.sourceIdentityDigest,
      createdAt: now,
      updatedAt: now
    })
    .returning();
  if (!created) throw new IntegrationItemError("conflict");
  return { resource: created, created: true };
}

function currentCollectionEligibility(): SQL {
  const currentScopeObservation = and(
    eq(itemScopeObservation.providerSubjectId, integrationItemCollections.providerSubjectId),
    eq(
      itemScopeObservation.confirmedGrantRevision,
      integrationItemCollections.confirmedGrantRevision
    ),
    eq(itemScopeObservation.selected, true),
    eq(itemScopeObservation.providerAvailable, true),
    eq(itemScopeObservation.health, "healthy"),
    isNull(itemScopeObservation.state),
    eq(itemScopeObservation.version, integrationItemCollections.scopeObservationVersion),
    eq(itemScopeResource.providerInstance, integrationItemCollections.providerInstance),
    eq(itemScopeResource.lifecycleState, "available")
  );
  const currentParentObservation = and(
    eq(itemParentObservation.providerSubjectId, integrationItemCollections.providerSubjectId),
    eq(
      itemParentObservation.confirmedGrantRevision,
      integrationItemCollections.confirmedGrantRevision
    ),
    eq(itemParentObservation.selected, true),
    eq(itemParentObservation.providerAvailable, true),
    eq(itemParentObservation.health, "healthy"),
    isNull(itemParentObservation.state),
    eq(itemParentObservation.version, integrationItemCollections.parentObservationVersion),
    eq(itemParentResource.providerInstance, integrationItemCollections.providerInstance),
    eq(itemParentResource.lifecycleState, "available")
  );
  const currentRootObservation = and(
    eq(itemRootObservation.providerSubjectId, integrationItemCollections.providerSubjectId),
    eq(
      itemRootObservation.confirmedGrantRevision,
      integrationItemCollections.confirmedGrantRevision
    ),
    eq(itemRootObservation.selected, true),
    eq(itemRootObservation.providerAvailable, true),
    eq(itemRootObservation.health, "healthy"),
    isNull(itemRootObservation.state),
    eq(itemRootObservation.version, integrationItemCollections.rootObservationVersion),
    eq(itemRootResource.providerInstance, integrationItemCollections.providerInstance),
    eq(itemRootResource.lifecycleState, "available")
  );

  return and(
    eq(integrationConnections.grantRevision, integrationItemCollections.confirmedGrantRevision),
    eq(integrationConnections.health, "healthy"),
    isNull(integrationConnections.state),
    eq(integrationSourceResources.lifecycleState, "available"),
    sql`${integrationItemObservations.retentionExpiresAt} > current_timestamp`,
    currentScopeObservation,
    currentParentObservation,
    or(
      and(
        eq(integrationItemCollections.itemKind, "work_item"),
        eq(integrationItemCollections.scopeResourceType, "project"),
        eq(itemScopeResource.resourceType, "project"),
        eq(itemParentResource.resourceType, "organization"),
        eq(itemParentResource.immutableResourceId, integrationItemCollections.providerInstance),
        isNull(itemParentObservation.parentResourceId)
      ),
      and(
        eq(integrationItemCollections.itemKind, "pull_request"),
        eq(integrationItemCollections.scopeResourceType, "repository"),
        eq(itemScopeResource.resourceType, "repository"),
        eq(itemParentResource.resourceType, "project"),
        eq(itemRootResource.resourceType, "organization"),
        eq(itemRootResource.immutableResourceId, integrationItemCollections.providerInstance),
        isNull(itemRootObservation.parentResourceId),
        currentRootObservation
      )
    )
  )!;
}

function observationProjectionColumns() {
  const eligible = currentCollectionEligibility();
  return {
    ...getTableColumns(integrationItemObservations),
    stale: sql<boolean>`${integrationItemObservations.stale} or not coalesce((${eligible}), false)`,
    availableForCapture: sql<boolean>`${integrationItemObservations.availableForCapture} and not ${integrationItemObservations.stale} and coalesce((${eligible}), false)`,
    immutableResourceId: integrationSourceResources.immutableResourceId,
    sourceIdentityDigest: integrationSourceResources.sourceIdentityDigest,
    sourceLifecycleState: integrationSourceResources.lifecycleState,
    sourceLifecycleVersion: integrationSourceResources.lifecycleVersion,
    sourceTombstonedAt: integrationSourceResources.tombstonedAt,
    sourceTombstoneReason: integrationSourceResources.tombstoneReason,
    scopeResourceId: integrationItemCollections.scopeResourceId,
    scopeResourceType: integrationItemCollections.scopeResourceType,
    setDigest: integrationItemCollections.setDigest,
    generation: integrationItemCollections.generation,
    collectionLastConfirmedAt: integrationItemCollections.lastConfirmedAt
  };
}

async function readItems(
  database: Database,
  ownerId: string,
  connectionId: string
): Promise<IntegrationItemObservationProjection[]> {
  return database
    .select(observationProjectionColumns())
    .from(integrationItemObservations)
    .innerJoin(
      integrationSourceResources,
      and(
        eq(integrationSourceResources.ownerId, integrationItemObservations.ownerId),
        eq(integrationSourceResources.id, integrationItemObservations.itemResourceId),
        eq(integrationSourceResources.provider, integrationItemObservations.provider),
        eq(
          integrationSourceResources.providerInstance,
          integrationItemObservations.providerInstance
        ),
        eq(integrationSourceResources.resourceType, integrationItemObservations.itemKind)
      )
    )
    .innerJoin(
      integrationItemCollections,
      and(
        eq(integrationItemCollections.ownerId, integrationItemObservations.ownerId),
        eq(integrationItemCollections.id, integrationItemObservations.collectionId),
        eq(integrationItemCollections.connectionId, integrationItemObservations.connectionId),
        eq(integrationItemCollections.provider, integrationItemObservations.provider),
        eq(
          integrationItemCollections.providerInstance,
          integrationItemObservations.providerInstance
        ),
        eq(integrationItemCollections.itemKind, integrationItemObservations.itemKind)
      )
    )
    .innerJoin(
      integrationConnections,
      and(
        eq(integrationConnections.ownerId, integrationItemCollections.ownerId),
        eq(integrationConnections.id, integrationItemCollections.connectionId),
        eq(integrationConnections.providerSubjectId, integrationItemCollections.providerSubjectId)
      )
    )
    .innerJoin(
      integrationProviderSubjects,
      and(
        eq(integrationProviderSubjects.ownerId, integrationConnections.ownerId),
        eq(integrationProviderSubjects.id, integrationConnections.providerSubjectId)
      )
    )
    .innerJoin(
      itemScopeObservation,
      and(
        eq(itemScopeObservation.ownerId, integrationItemCollections.ownerId),
        eq(itemScopeObservation.connectionId, integrationItemCollections.connectionId),
        eq(itemScopeObservation.provider, integrationItemCollections.provider),
        eq(itemScopeObservation.resourceId, integrationItemCollections.scopeResourceId)
      )
    )
    .innerJoin(
      itemScopeResource,
      and(
        eq(itemScopeResource.ownerId, itemScopeObservation.ownerId),
        eq(itemScopeResource.id, itemScopeObservation.resourceId),
        eq(itemScopeResource.provider, itemScopeObservation.provider)
      )
    )
    .innerJoin(
      itemParentObservation,
      and(
        eq(itemParentObservation.ownerId, itemScopeObservation.ownerId),
        eq(itemParentObservation.connectionId, itemScopeObservation.connectionId),
        eq(itemParentObservation.provider, itemScopeObservation.provider),
        eq(itemParentObservation.resourceId, itemScopeObservation.parentResourceId)
      )
    )
    .innerJoin(
      itemParentResource,
      and(
        eq(itemParentResource.ownerId, itemParentObservation.ownerId),
        eq(itemParentResource.id, itemParentObservation.resourceId),
        eq(itemParentResource.provider, itemParentObservation.provider)
      )
    )
    .leftJoin(
      itemRootObservation,
      and(
        eq(itemRootObservation.ownerId, itemParentObservation.ownerId),
        eq(itemRootObservation.connectionId, itemParentObservation.connectionId),
        eq(itemRootObservation.provider, itemParentObservation.provider),
        eq(itemRootObservation.resourceId, itemParentObservation.parentResourceId)
      )
    )
    .leftJoin(
      itemRootResource,
      and(
        eq(itemRootResource.ownerId, itemRootObservation.ownerId),
        eq(itemRootResource.id, itemRootObservation.resourceId),
        eq(itemRootResource.provider, itemRootObservation.provider)
      )
    )
    .where(
      and(
        eq(integrationItemObservations.ownerId, ownerId),
        eq(integrationItemObservations.connectionId, connectionId),
        eq(integrationItemObservations.provider, AZURE_DEVOPS_PROVIDER),
        eq(integrationSourceResources.provider, AZURE_DEVOPS_PROVIDER),
        eq(integrationItemCollections.provider, AZURE_DEVOPS_PROVIDER),
        eq(integrationProviderSubjects.provider, AZURE_DEVOPS_PROVIDER)
      )
    )
    .orderBy(
      desc(integrationItemObservations.lastConfirmedAt),
      asc(integrationSourceResources.sourceIdentityDigest),
      asc(integrationItemObservations.id)
    ) as Promise<IntegrationItemObservationProjection[]>;
}

function semanticObservationChanged(
  existing: IntegrationItemObservation,
  collectionId: string,
  item: ParsedItem
): boolean {
  return (
    existing.collectionId !== collectionId ||
    existing.sourceNumber !== item.sourceNumber ||
    existing.title !== item.title ||
    existing.providerTypeLabel !== item.providerTypeLabel ||
    existing.providerStateLabel !== item.providerState.label ||
    existing.providerStateCategory !== item.providerState.category ||
    existing.lifecycleState !== item.lifecycleState ||
    existing.relationship !== item.relationship ||
    existing.externalUrl !== item.externalUrl ||
    existing.revision !== item.revision ||
    existing.projectionDigest !== item.projectionDigest ||
    !sameInstant(existing.providerCreatedAt, item.providerCreatedAt) ||
    !sameInstant(existing.providerUpdatedAt, item.providerUpdatedAt) ||
    !sameInstant(existing.providerClosedAt, item.providerClosedAt) ||
    existing.stale ||
    existing.availableForCapture !== item.availableForCapture
  );
}

function assertRevisionDoesNotRegress(
  existing: IntegrationItemObservation,
  item: ParsedItem
): void {
  if (existing.itemKind !== item.itemKind) throw new IntegrationItemError("invalid_item");
  if (item.itemKind !== "work_item") return;
  const existingRevision = Number(existing.revision.slice(4));
  const candidateRevision = Number(item.revision.slice(4));
  if (
    !Number.isInteger(existingRevision) ||
    candidateRevision < existingRevision ||
    (existing.providerUpdatedAt !== null &&
      item.providerUpdatedAt !== null &&
      item.providerUpdatedAt < existing.providerUpdatedAt)
  ) {
    throw new IntegrationItemError("revision_regressed");
  }
}

export function createIntegrationItemRepository(database: Database = getDb()) {
  return {
    async listItems(
      ownerIdValue: string,
      connectionIdValue: string
    ): Promise<IntegrationItemObservationProjection[]> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      return readItems(database, ownerId, connectionId);
    },

    async replaceItems(
      ownerIdValue: string,
      connectionIdValue: string,
      input: ReplaceIntegrationItemsInput
    ): Promise<{
      outcome: "applied" | "unchanged" | "ignored_stale";
      collection: IntegrationItemCollection;
      items: IntegrationItemObservationProjection[];
      createdItems: number;
      createdObservations: number;
      updatedObservations: number;
      staledObservations: number;
    }> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const expectedProviderSubjectId = z.uuid().parse(input.expectedProviderSubjectId);
      const expectedGrantRevision = z.number().int().min(1).parse(input.expectedGrantRevision);
      const expectedScopeObservationVersionsResult = scopeObservationVersionsSchema.safeParse(
        input.expectedScopeObservationVersions
      );
      const scopeResult = scopeSchema.safeParse(input.scope);
      const kindResult = itemKindSchema.safeParse(input.itemKind);
      const confirmedAtResult = z.date().safeParse(input.confirmedAt);
      if (
        !scopeResult.success ||
        !kindResult.success ||
        !confirmedAtResult.success ||
        !expectedScopeObservationVersionsResult.success
      ) {
        throw new IntegrationItemError("invalid_item");
      }
      const scope = scopeResult.data;
      const itemKind = kindResult.data;
      const confirmedAt = confirmedAtResult.data;
      const expectedScopeObservationVersions = expectedScopeObservationVersionsResult.data;
      if (confirmedAt.getTime() > Date.now() + MAXIMUM_CONFIRMATION_FUTURE_SKEW_MILLISECONDS) {
        throw new IntegrationItemError("invalid_item");
      }
      if (
        (itemKind === "work_item" && scope.resourceType !== "project") ||
        (itemKind === "pull_request" && scope.resourceType !== "repository") ||
        (itemKind === "work_item" && expectedScopeObservationVersions.root !== null) ||
        (itemKind === "pull_request" && expectedScopeObservationVersions.root === null)
      ) {
        throw new IntegrationItemError("invalid_item");
      }
      const items = normalizeItems(input.items, itemKind, scope);
      const setDigest = canonicalSetDigest(ownerId, connectionId, scope, itemKind, items);

      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        await lockAzureConnection(
          scoped,
          ownerId,
          connectionId,
          expectedProviderSubjectId,
          expectedGrantRevision
        );
        const retainedScope = await lockScopeChain(
          scoped,
          ownerId,
          connectionId,
          expectedProviderSubjectId,
          expectedGrantRevision,
          expectedScopeObservationVersions,
          scope,
          itemKind
        );
        for (const item of items) {
          if (!sameContainers(item.containers, retainedScope.containers)) {
            throw new IntegrationItemError("invalid_item");
          }
        }
        await validateIdentityDigests(scoped, ownerId, items);

        const [existingCollection] = await scoped
          .select()
          .from(integrationItemCollections)
          .where(
            and(
              eq(integrationItemCollections.ownerId, ownerId),
              eq(integrationItemCollections.connectionId, connectionId),
              eq(integrationItemCollections.provider, AZURE_DEVOPS_PROVIDER),
              eq(integrationItemCollections.scopeResourceId, retainedScope.scope.resourceId),
              eq(integrationItemCollections.itemKind, itemKind)
            )
          )
          .for("update")
          .limit(1);
        if (existingCollection) {
          if (
            existingCollection.providerSubjectId !== expectedProviderSubjectId ||
            existingCollection.providerInstance !== scope.providerInstanceId
          ) {
            throw new IntegrationItemError("conflict");
          }
          if (existingCollection.lastConfirmedAt > confirmedAt) {
            return {
              outcome: "ignored_stale" as const,
              collection: existingCollection,
              items: await readItems(scoped, ownerId, connectionId),
              createdItems: 0,
              createdObservations: 0,
              updatedObservations: 0,
              staledObservations: 0
            };
          }
          if (
            sameInstant(existingCollection.lastConfirmedAt, confirmedAt) &&
            (existingCollection.setDigest !== setDigest ||
              existingCollection.scopeObservationVersion !==
                retainedScope.observationVersions.scope ||
              existingCollection.parentObservationVersion !==
                retainedScope.observationVersions.parent ||
              existingCollection.rootObservationVersion !== retainedScope.observationVersions.root)
          ) {
            throw new IntegrationItemError("conflict");
          }
        }

        const semanticSetChanged = existingCollection?.setDigest !== setDigest;
        if (semanticSetChanged && existingCollection?.generation === MAXIMUM_VERSION) {
          throw new IntegrationItemError("conflict");
        }
        const nextGeneration = existingCollection
          ? semanticSetChanged
            ? existingCollection.generation + 1
            : existingCollection.generation
          : 1;
        let collection: IntegrationItemCollection;
        if (!existingCollection) {
          const [created] = await scoped
            .insert(integrationItemCollections)
            .values({
              ownerId,
              connectionId,
              providerSubjectId: expectedProviderSubjectId,
              provider: AZURE_DEVOPS_PROVIDER,
              providerInstance: scope.providerInstanceId,
              scopeResourceId: retainedScope.scope.resourceId,
              scopeResourceType: scope.resourceType,
              itemKind,
              confirmedGrantRevision: expectedGrantRevision,
              scopeObservationVersion: retainedScope.observationVersions.scope,
              parentObservationVersion: retainedScope.observationVersions.parent,
              rootObservationVersion: retainedScope.observationVersions.root,
              setDigest,
              generation: nextGeneration,
              lastConfirmedAt: confirmedAt,
              createdAt: confirmedAt,
              updatedAt: confirmedAt
            })
            .returning();
          if (!created) throw new IntegrationItemError("conflict");
          collection = created;
        } else {
          const [updated] = await scoped
            .update(integrationItemCollections)
            .set({
              confirmedGrantRevision: expectedGrantRevision,
              scopeObservationVersion: retainedScope.observationVersions.scope,
              parentObservationVersion: retainedScope.observationVersions.parent,
              rootObservationVersion: retainedScope.observationVersions.root,
              setDigest,
              generation: nextGeneration,
              lastConfirmedAt: confirmedAt,
              updatedAt:
                existingCollection.updatedAt > confirmedAt
                  ? existingCollection.updatedAt
                  : confirmedAt
            })
            .where(
              and(
                eq(integrationItemCollections.ownerId, ownerId),
                eq(integrationItemCollections.id, existingCollection.id),
                eq(integrationItemCollections.generation, existingCollection.generation)
              )
            )
            .returning();
          if (!updated) throw new IntegrationItemError("conflict");
          collection = updated;
        }

        let createdItems = 0;
        let createdObservations = 0;
        let updatedObservations = 0;
        let staledObservations = 0;
        const retainedItemResourceIds = new Set<string>();

        for (const item of items) {
          const canonical = await findOrCreateItemResource(scoped, ownerId, item, confirmedAt);
          if (canonical.created) createdItems += 1;
          retainedItemResourceIds.add(canonical.resource.id);
          const [existing] = await scoped
            .select()
            .from(integrationItemObservations)
            .where(
              and(
                eq(integrationItemObservations.ownerId, ownerId),
                eq(integrationItemObservations.connectionId, connectionId),
                eq(integrationItemObservations.provider, AZURE_DEVOPS_PROVIDER),
                eq(integrationItemObservations.itemResourceId, canonical.resource.id)
              )
            )
            .for("update")
            .limit(1);
          const retentionExpiresAt = new Date(confirmedAt.getTime() + RETENTION_MILLISECONDS);
          if (!existing) {
            const [created] = await scoped
              .insert(integrationItemObservations)
              .values({
                ownerId,
                collectionId: collection.id,
                connectionId,
                provider: AZURE_DEVOPS_PROVIDER,
                providerInstance: item.identity.providerInstanceId,
                itemResourceId: canonical.resource.id,
                itemKind,
                sourceNumber: item.sourceNumber,
                title: item.title,
                providerTypeLabel: item.providerTypeLabel,
                providerStateLabel: item.providerState.label,
                providerStateCategory: item.providerState.category,
                lifecycleState: item.lifecycleState,
                relationship: item.relationship,
                externalUrl: item.externalUrl,
                revision: item.revision,
                projectionDigest: item.projectionDigest,
                providerCreatedAt: item.providerCreatedAt,
                providerUpdatedAt: item.providerUpdatedAt,
                providerClosedAt: item.providerClosedAt,
                lastConfirmedAt: confirmedAt,
                retentionExpiresAt,
                stale: false,
                availableForCapture: item.availableForCapture,
                collectionGeneration: nextGeneration,
                createdAt: confirmedAt,
                updatedAt: confirmedAt
              })
              .returning({ id: integrationItemObservations.id });
            if (!created) throw new IntegrationItemError("conflict");
            createdObservations += 1;
            continue;
          }
          if (existing.lastConfirmedAt > confirmedAt) {
            throw new IntegrationItemError("conflict");
          }
          assertRevisionDoesNotRegress(existing, item);
          const semanticChanged = semanticObservationChanged(existing, collection.id, item);
          if (sameInstant(existing.lastConfirmedAt, confirmedAt) && semanticChanged) {
            throw new IntegrationItemError("conflict");
          }
          const confirmationAdvanced = !sameInstant(existing.lastConfirmedAt, confirmedAt);
          const generationChanged = existing.collectionGeneration !== nextGeneration;
          if (semanticChanged || confirmationAdvanced || generationChanged) {
            const [updated] = await scoped
              .update(integrationItemObservations)
              .set({
                collectionId: collection.id,
                sourceNumber: item.sourceNumber,
                title: item.title,
                providerTypeLabel: item.providerTypeLabel,
                providerStateLabel: item.providerState.label,
                providerStateCategory: item.providerState.category,
                lifecycleState: item.lifecycleState,
                relationship: item.relationship,
                externalUrl: item.externalUrl,
                revision: item.revision,
                projectionDigest: item.projectionDigest,
                providerCreatedAt: item.providerCreatedAt,
                providerUpdatedAt: item.providerUpdatedAt,
                providerClosedAt: item.providerClosedAt,
                lastConfirmedAt: confirmedAt,
                retentionExpiresAt,
                stale: false,
                availableForCapture: item.availableForCapture,
                collectionGeneration: nextGeneration,
                version: semanticChanged
                  ? sql`${integrationItemObservations.version} + 1`
                  : existing.version,
                updatedAt: existing.updatedAt > confirmedAt ? existing.updatedAt : confirmedAt
              })
              .where(
                and(
                  eq(integrationItemObservations.ownerId, ownerId),
                  eq(integrationItemObservations.id, existing.id),
                  eq(integrationItemObservations.version, existing.version)
                )
              )
              .returning({ id: integrationItemObservations.id });
            if (!updated) throw new IntegrationItemError("conflict");
            updatedObservations += 1;
          }
        }

        const existingCollectionItems = await scoped
          .select()
          .from(integrationItemObservations)
          .where(
            and(
              eq(integrationItemObservations.ownerId, ownerId),
              eq(integrationItemObservations.collectionId, collection.id),
              eq(integrationItemObservations.provider, AZURE_DEVOPS_PROVIDER)
            )
          )
          .orderBy(asc(integrationItemObservations.itemResourceId))
          .for("update");
        for (const omitted of existingCollectionItems) {
          if (retainedItemResourceIds.has(omitted.itemResourceId) || omitted.stale) continue;
          const [updated] = await scoped
            .update(integrationItemObservations)
            .set({
              stale: true,
              availableForCapture: false,
              collectionGeneration: nextGeneration,
              version: sql`${integrationItemObservations.version} + 1`,
              updatedAt: omitted.updatedAt > confirmedAt ? omitted.updatedAt : confirmedAt
            })
            .where(
              and(
                eq(integrationItemObservations.ownerId, ownerId),
                eq(integrationItemObservations.id, omitted.id),
                eq(integrationItemObservations.version, omitted.version)
              )
            )
            .returning({ id: integrationItemObservations.id });
          if (!updated) throw new IntegrationItemError("conflict");
          staledObservations += 1;
        }

        return {
          outcome: semanticSetChanged ? ("applied" as const) : ("unchanged" as const),
          collection,
          items: await readItems(scoped, ownerId, connectionId),
          createdItems,
          createdObservations,
          updatedObservations,
          staledObservations
        };
      });
    }
  };
}

export type IntegrationItemRepository = ReturnType<typeof createIntegrationItemRepository>;
