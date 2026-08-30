import { and, asc, eq, getTableColumns, gt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  integrationConnectionDiscoveryClaims,
  integrationConnections,
  integrationProviderSubjects,
  integrationResourceDiscoveryOmissions,
  integrationResourceObservations,
  integrationSourceResources,
  type IntegrationResourceDiscoveryOmission,
  type IntegrationResourceObservation,
  type IntegrationSourceResource
} from "../schema";

export const INTEGRATION_RESOURCE_LIMIT_PER_CONNECTION = 500;

const AZURE_DEVOPS_PROVIDER = "azure_devops" as const;
const azureGuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase());
const resourceTypeSchema = z.enum(["organization", "project", "repository"]);
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);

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

const resourceLabelSchema = z
  .string()
  .trim()
  .min(1)
  .max(220)
  .refine((value) => !containsUnsafeDisplayCodePoint(value))
  .refine((value) => !/[<>]/.test(value));

export type AzureDevOpsSelectableResourceType = z.output<typeof resourceTypeSchema>;

export type AzureDevOpsSelectableResourceIdentity = Readonly<{
  provider: typeof AZURE_DEVOPS_PROVIDER;
  providerInstanceId: string;
  resourceType: AzureDevOpsSelectableResourceType;
  immutableResourceId: string;
  sourceIdentityDigest: string;
}>;

export type AzureDevOpsResourceObservationInput = Readonly<{
  identity: AzureDevOpsSelectableResourceIdentity;
  parentIdentity: AzureDevOpsSelectableResourceIdentity | null;
  label: string;
  providerAvailable: boolean;
  statusReason?: "permission_required" | "provider_unavailable" | null;
}>;

export type AzureDevOpsResourceOmissionScope = Readonly<{
  parentIdentity: AzureDevOpsSelectableResourceIdentity;
  omittedResourceType: "repository";
  statusReason: "permission_required" | "provider_unavailable";
}>;

export type ConfirmIntegrationResourcesInput = Readonly<{
  expectedProviderSubjectId: string;
  expectedGrantRevision: number;
  expectedDiscoveryClaimToken: string;
  resources: readonly AzureDevOpsResourceObservationInput[];
  omissionScopes?: readonly AzureDevOpsResourceOmissionScope[];
  confirmedAt: Date;
}>;

export type IntegrationResourceObservationProjection = IntegrationResourceObservation &
  Readonly<{
    provider: string;
    providerInstance: string;
    resourceType: string;
    immutableResourceId: string;
    sourceIdentityDigest: string;
    lifecycleState: IntegrationSourceResource["lifecycleState"];
    lifecycleVersion: number;
    tombstonedAt: Date | null;
    tombstoneReason: IntegrationSourceResource["tombstoneReason"];
  }>;

export type IntegrationResourceDiscoveryOmissionProjection = IntegrationResourceDiscoveryOmission;

export type IntegrationResourceErrorCode =
  | "conflict"
  | "connection_not_found"
  | "connection_unavailable"
  | "identity_digest_collision"
  | "identity_mismatch"
  | "parent_not_selected"
  | "resource_limit"
  | "resource_not_found"
  | "resource_tombstoned"
  | "resource_unavailable";

export class IntegrationResourceError extends Error {
  constructor(readonly code: IntegrationResourceErrorCode) {
    super("Integration resource operation failed.");
    this.name = "IntegrationResourceError";
  }
}

const resourceIdentitySchema = z
  .object({
    provider: z.literal(AZURE_DEVOPS_PROVIDER),
    providerInstanceId: azureGuidSchema,
    resourceType: resourceTypeSchema,
    immutableResourceId: azureGuidSchema,
    sourceIdentityDigest: digestSchema
  })
  .strict();

const resourceObservationSchema = z
  .object({
    identity: resourceIdentitySchema,
    parentIdentity: resourceIdentitySchema.nullable(),
    label: resourceLabelSchema,
    providerAvailable: z.boolean(),
    statusReason: z.enum(["permission_required", "provider_unavailable"]).nullable().optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (value.providerAvailable && value.statusReason) {
      context.addIssue({
        code: "custom",
        message: "An available resource cannot have an unavailable status reason.",
        path: ["statusReason"]
      });
    }
  });

const resourceOmissionScopeSchema = z
  .object({
    parentIdentity: resourceIdentitySchema,
    omittedResourceType: z.literal("repository"),
    statusReason: z.enum(["permission_required", "provider_unavailable"])
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.parentIdentity.resourceType !== "organization" &&
      value.parentIdentity.resourceType !== "project"
    ) {
      context.addIssue({
        code: "custom",
        message: "Repository omission scopes must name an organization or project parent.",
        path: ["parentIdentity", "resourceType"]
      });
    }
  });

type ParsedResourceIdentity = z.output<typeof resourceIdentitySchema>;
type ParsedResourceObservation = z.output<typeof resourceObservationSchema>;

function identityKey(identity: ParsedResourceIdentity): string {
  return JSON.stringify([
    identity.provider,
    identity.providerInstanceId,
    identity.resourceType,
    identity.immutableResourceId
  ]);
}

function sameIdentity(left: ParsedResourceIdentity, right: ParsedResourceIdentity): boolean {
  return identityKey(left) === identityKey(right);
}

function normalizeResources(
  resources: readonly AzureDevOpsResourceObservationInput[]
): ParsedResourceObservation[] {
  if (resources.length > INTEGRATION_RESOURCE_LIMIT_PER_CONNECTION) {
    throw new IntegrationResourceError("resource_limit");
  }
  const result = z.array(resourceObservationSchema).safeParse(resources);
  if (!result.success) throw new IntegrationResourceError("identity_mismatch");
  const parsed = result.data;
  const byIdentity = new Map<string, ParsedResourceObservation>();
  const identityByDigest = new Map<string, ParsedResourceIdentity>();

  for (const resource of parsed) {
    const key = identityKey(resource.identity);
    if (byIdentity.has(key)) throw new IntegrationResourceError("identity_mismatch");
    const retainedIdentity = identityByDigest.get(resource.identity.sourceIdentityDigest);
    if (retainedIdentity && !sameIdentity(retainedIdentity, resource.identity)) {
      throw new IntegrationResourceError("identity_digest_collision");
    }
    byIdentity.set(key, resource);
    identityByDigest.set(resource.identity.sourceIdentityDigest, resource.identity);
  }

  for (const resource of parsed) {
    const { identity, parentIdentity } = resource;
    if (identity.resourceType === "organization") {
      if (parentIdentity !== null || identity.providerInstanceId !== identity.immutableResourceId) {
        throw new IntegrationResourceError("identity_mismatch");
      }
      continue;
    }
    const retainedParent = parentIdentity ? byIdentity.get(identityKey(parentIdentity)) : undefined;
    if (
      !parentIdentity ||
      !retainedParent ||
      retainedParent.identity.sourceIdentityDigest !== parentIdentity.sourceIdentityDigest
    ) {
      throw new IntegrationResourceError("identity_mismatch");
    }
    if (
      parentIdentity.provider !== identity.provider ||
      parentIdentity.providerInstanceId !== identity.providerInstanceId ||
      (identity.resourceType === "project" &&
        (parentIdentity.resourceType !== "organization" ||
          parentIdentity.immutableResourceId !== identity.providerInstanceId)) ||
      (identity.resourceType === "repository" && parentIdentity.resourceType !== "project")
    ) {
      throw new IntegrationResourceError("identity_mismatch");
    }
  }

  const rank: Record<AzureDevOpsSelectableResourceType, number> = {
    organization: 0,
    project: 1,
    repository: 2
  };
  return [...parsed].sort(
    (left, right) =>
      rank[left.identity.resourceType] - rank[right.identity.resourceType] ||
      identityKey(left.identity).localeCompare(identityKey(right.identity))
  );
}

function normalizeOmissionScopes(
  scopes: readonly AzureDevOpsResourceOmissionScope[] = []
): AzureDevOpsResourceOmissionScope[] {
  const result = z.array(resourceOmissionScopeSchema).max(500).safeParse(scopes);
  if (!result.success) throw new IntegrationResourceError("identity_mismatch");
  const identities = result.data.map(({ parentIdentity }) => identityKey(parentIdentity));
  if (new Set(identities).size !== identities.length) {
    throw new IntegrationResourceError("identity_mismatch");
  }
  return result.data;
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

async function readDatabaseClock(database: Database): Promise<Date> {
  const [clock] = queryResultRows<{ value: Date }>(
    await database.execute(sql`select clock_timestamp() as value`)
  );
  if (!clock) throw new IntegrationResourceError("conflict");
  return z.coerce.date().parse(clock.value);
}

function expectedSourceIdentityDigest(
  ownerId: string,
  identity: ParsedResourceIdentity
): SQL<string> {
  return sql<string>`pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        '[' ||
        pg_catalog.to_json('uredan-source-identity-v1'::text)::text || ',' ||
        pg_catalog.to_json(${ownerId}::uuid::text)::text || ',' ||
        pg_catalog.to_json(${identity.provider}::text)::text || ',' ||
        pg_catalog.to_json(${identity.providerInstanceId}::text)::text || ',' ||
        pg_catalog.to_json(${identity.resourceType}::text)::text || ',' ||
        pg_catalog.to_json(${identity.immutableResourceId}::text)::text ||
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
  resources: readonly ParsedResourceObservation[]
): Promise<void> {
  const batchSize = 250;
  for (let offset = 0; offset < resources.length; offset += batchSize) {
    const checks = resources.slice(offset, offset + batchSize).map(
      ({ identity }) => sql`
      select ${expectedSourceIdentityDigest(ownerId, identity)} as expected_digest,
             ${identity.sourceIdentityDigest}::text as supplied_digest
    `
    );
    if (checks.length === 0) continue;
    const result = await database.execute(sql`
      select 1 as invalid
        from (${sql.join(checks, sql` union all `)}) integration_resource_identity_checks
       where expected_digest is distinct from supplied_digest
       limit 1
    `);
    if (queryResultRows<{ invalid: number }>(result).length > 0) {
      throw new IntegrationResourceError("identity_mismatch");
    }
  }
}

function projectionColumns() {
  return {
    ...getTableColumns(integrationResourceObservations),
    provider: integrationSourceResources.provider,
    providerInstance: integrationSourceResources.providerInstance,
    resourceType: integrationSourceResources.resourceType,
    immutableResourceId: integrationSourceResources.immutableResourceId,
    sourceIdentityDigest: integrationSourceResources.sourceIdentityDigest,
    lifecycleState: integrationSourceResources.lifecycleState,
    lifecycleVersion: integrationSourceResources.lifecycleVersion,
    tombstonedAt: integrationSourceResources.tombstonedAt,
    tombstoneReason: integrationSourceResources.tombstoneReason
  };
}

async function lockAzureConnection(
  database: Database,
  ownerId: string,
  connectionId: string,
  expectedProviderSubjectId: string,
  expectedGrantRevision: number | null,
  expectedDiscoveryClaimToken: string | null,
  requireUsable = false
): Promise<void> {
  const [connection] = await database
    .select({
      providerSubjectId: integrationConnections.providerSubjectId,
      grantRevision: integrationConnections.grantRevision,
      health: integrationConnections.health,
      state: integrationConnections.state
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
  if (!connection) throw new IntegrationResourceError("connection_not_found");
  const [discoveryClaim] = await database
    .select()
    .from(integrationConnectionDiscoveryClaims)
    .where(
      and(
        eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
        eq(integrationConnectionDiscoveryClaims.connectionId, connectionId)
      )
    )
    .for("update")
    .limit(1);
  const claimCheckedAt = await readDatabaseClock(database);
  const discoveryClaimActive = Boolean(
    discoveryClaim && discoveryClaim.claimExpiresAt > claimCheckedAt
  );
  if (
    connection.providerSubjectId !== expectedProviderSubjectId ||
    (expectedGrantRevision !== null && connection.grantRevision !== expectedGrantRevision) ||
    (expectedDiscoveryClaimToken !== null &&
      (!discoveryClaim ||
        discoveryClaim.claimToken !== expectedDiscoveryClaimToken ||
        !discoveryClaimActive))
  ) {
    throw new IntegrationResourceError("conflict");
  }
  if (
    requireUsable &&
    (connection.health !== "healthy" || connection.state !== null || discoveryClaimActive)
  ) {
    throw new IntegrationResourceError("connection_unavailable");
  }
}

async function findOrCreateResource(
  database: Database,
  ownerId: string,
  identity: ParsedResourceIdentity,
  now: Date
): Promise<{ resource: IntegrationSourceResource; created: boolean }> {
  const candidates = await database
    .select()
    .from(integrationSourceResources)
    .where(
      and(
        eq(integrationSourceResources.ownerId, ownerId),
        eq(integrationSourceResources.sourceIdentityDigest, identity.sourceIdentityDigest)
      )
    )
    .for("update")
    .limit(1);
  const existing = candidates[0];
  if (existing) {
    const sameRawIdentity =
      existing.provider === identity.provider &&
      existing.providerInstance === identity.providerInstanceId &&
      existing.resourceType === identity.resourceType &&
      existing.immutableResourceId === identity.immutableResourceId;
    if (!sameRawIdentity || existing.sourceIdentityDigest !== identity.sourceIdentityDigest) {
      throw new IntegrationResourceError("identity_digest_collision");
    }
    if (existing.lifecycleState !== "available") {
      throw new IntegrationResourceError("resource_tombstoned");
    }
    return { resource: existing, created: false };
  }

  const [created] = await database
    .insert(integrationSourceResources)
    .values({
      ownerId,
      provider: identity.provider,
      providerInstance: identity.providerInstanceId,
      resourceType: identity.resourceType,
      immutableResourceId: identity.immutableResourceId,
      sourceIdentityDigest: identity.sourceIdentityDigest,
      createdAt: now,
      updatedAt: now
    })
    .returning();
  if (!created) throw new IntegrationResourceError("conflict");
  return { resource: created, created: true };
}

function sameInstant(left: Date | null, right: Date | null): boolean {
  return left?.getTime() === right?.getTime();
}

async function readObservation(
  database: Database,
  ownerId: string,
  connectionId: string,
  resourceId: string
): Promise<IntegrationResourceObservationProjection | null> {
  const [observation] = await database
    .select(projectionColumns())
    .from(integrationResourceObservations)
    .innerJoin(
      integrationSourceResources,
      and(
        eq(integrationSourceResources.ownerId, integrationResourceObservations.ownerId),
        eq(integrationSourceResources.id, integrationResourceObservations.resourceId)
      )
    )
    .where(
      and(
        eq(integrationResourceObservations.ownerId, ownerId),
        eq(integrationResourceObservations.connectionId, connectionId),
        eq(integrationResourceObservations.resourceId, resourceId),
        eq(integrationResourceObservations.provider, AZURE_DEVOPS_PROVIDER),
        eq(integrationSourceResources.provider, AZURE_DEVOPS_PROVIDER)
      )
    )
    .limit(1);
  return (observation as IntegrationResourceObservationProjection | undefined) ?? null;
}

export function createIntegrationResourceRepository(database: Database = getDb()) {
  return {
    async listResources(
      ownerIdValue: string,
      connectionIdValue: string
    ): Promise<IntegrationResourceObservationProjection[]> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      return database
        .select(projectionColumns())
        .from(integrationResourceObservations)
        .innerJoin(
          integrationSourceResources,
          and(
            eq(integrationSourceResources.ownerId, integrationResourceObservations.ownerId),
            eq(integrationSourceResources.id, integrationResourceObservations.resourceId)
          )
        )
        .innerJoin(
          integrationConnections,
          and(
            eq(integrationConnections.ownerId, integrationResourceObservations.ownerId),
            eq(integrationConnections.id, integrationResourceObservations.connectionId),
            eq(
              integrationConnections.providerSubjectId,
              integrationResourceObservations.providerSubjectId
            )
          )
        )
        .innerJoin(
          integrationProviderSubjects,
          and(
            eq(integrationProviderSubjects.ownerId, integrationConnections.ownerId),
            eq(integrationProviderSubjects.id, integrationConnections.providerSubjectId)
          )
        )
        .where(
          and(
            eq(integrationResourceObservations.ownerId, ownerId),
            eq(integrationResourceObservations.connectionId, connectionId),
            eq(integrationResourceObservations.provider, AZURE_DEVOPS_PROVIDER),
            eq(integrationSourceResources.provider, AZURE_DEVOPS_PROVIDER),
            eq(integrationProviderSubjects.provider, AZURE_DEVOPS_PROVIDER)
          )
        )
        .orderBy(
          asc(integrationSourceResources.providerInstance),
          asc(integrationSourceResources.resourceType),
          asc(integrationResourceObservations.label),
          asc(integrationResourceObservations.resourceId)
        ) as Promise<IntegrationResourceObservationProjection[]>;
    },

    async listResourceOmissions(
      ownerIdValue: string,
      connectionIdValue: string
    ): Promise<IntegrationResourceDiscoveryOmissionProjection[]> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      return database
        .select(getTableColumns(integrationResourceDiscoveryOmissions))
        .from(integrationResourceDiscoveryOmissions)
        .innerJoin(
          integrationConnections,
          and(
            eq(integrationConnections.ownerId, integrationResourceDiscoveryOmissions.ownerId),
            eq(integrationConnections.id, integrationResourceDiscoveryOmissions.connectionId)
          )
        )
        .innerJoin(
          integrationProviderSubjects,
          and(
            eq(integrationProviderSubjects.ownerId, integrationConnections.ownerId),
            eq(integrationProviderSubjects.id, integrationConnections.providerSubjectId)
          )
        )
        .where(
          and(
            eq(integrationResourceDiscoveryOmissions.ownerId, ownerId),
            eq(integrationResourceDiscoveryOmissions.connectionId, connectionId),
            eq(integrationResourceDiscoveryOmissions.provider, AZURE_DEVOPS_PROVIDER),
            eq(integrationProviderSubjects.provider, AZURE_DEVOPS_PROVIDER)
          )
        )
        .orderBy(
          asc(integrationResourceDiscoveryOmissions.parentResourceId),
          asc(integrationResourceDiscoveryOmissions.omittedResourceType)
        ) as Promise<IntegrationResourceDiscoveryOmissionProjection[]>;
    },

    async confirmResources(
      ownerIdValue: string,
      connectionIdValue: string,
      input: ConfirmIntegrationResourcesInput
    ): Promise<{
      resources: IntegrationResourceObservationProjection[];
      createdResources: number;
      createdObservations: number;
      updatedObservations: number;
    }> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const expectedProviderSubjectId = z.uuid().parse(input.expectedProviderSubjectId);
      const expectedGrantRevision = z.number().int().min(1).parse(input.expectedGrantRevision);
      const expectedDiscoveryClaimToken = z.uuid().parse(input.expectedDiscoveryClaimToken);
      const confirmedAt = z.date().parse(input.confirmedAt);
      const resources = normalizeResources(input.resources);
      const omissionScopes = normalizeOmissionScopes(input.omissionScopes);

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
          expectedGrantRevision,
          expectedDiscoveryClaimToken
        );
        await validateIdentityDigests(scoped, ownerId, resources);

        const existingObservations = await scoped
          .select()
          .from(integrationResourceObservations)
          .where(
            and(
              eq(integrationResourceObservations.ownerId, ownerId),
              eq(integrationResourceObservations.connectionId, connectionId),
              eq(integrationResourceObservations.provider, AZURE_DEVOPS_PROVIDER)
            )
          )
          .for("update");
        let observationCount = existingObservations.length;
        let createdResources = 0;
        let createdObservations = 0;
        let updatedObservations = 0;
        const canonicalByIdentity = new Map<string, IntegrationSourceResource>();
        const observedResourceIds = new Set<string>();
        const retained: IntegrationResourceObservationProjection[] = [];

        for (const candidate of resources) {
          const canonical = await findOrCreateResource(
            scoped,
            ownerId,
            candidate.identity,
            confirmedAt
          );
          if (canonical.created) createdResources += 1;
          canonicalByIdentity.set(identityKey(candidate.identity), canonical.resource);
          observedResourceIds.add(canonical.resource.id);
          const parentResource = candidate.parentIdentity
            ? canonicalByIdentity.get(identityKey(candidate.parentIdentity))
            : null;
          if (candidate.parentIdentity && !parentResource) {
            throw new IntegrationResourceError("identity_mismatch");
          }

          const [existing] = await scoped
            .select()
            .from(integrationResourceObservations)
            .where(
              and(
                eq(integrationResourceObservations.ownerId, ownerId),
                eq(integrationResourceObservations.connectionId, connectionId),
                eq(integrationResourceObservations.provider, AZURE_DEVOPS_PROVIDER),
                eq(integrationResourceObservations.resourceId, canonical.resource.id)
              )
            )
            .for("update")
            .limit(1);
          const statusReason = candidate.providerAvailable
            ? null
            : (candidate.statusReason ?? "provider_unavailable");
          const health = candidate.providerAvailable
            ? "healthy"
            : statusReason === "permission_required"
              ? "reauthorization_required"
              : "degraded";
          const state = candidate.providerAvailable
            ? null
            : statusReason === "permission_required"
              ? ("permission_required" as const)
              : ("paused" as const);

          if (!existing) {
            if (observationCount >= INTEGRATION_RESOURCE_LIMIT_PER_CONNECTION) {
              throw new IntegrationResourceError("resource_limit");
            }
            const [created] = await scoped
              .insert(integrationResourceObservations)
              .values({
                ownerId,
                connectionId,
                providerSubjectId: expectedProviderSubjectId,
                provider: AZURE_DEVOPS_PROVIDER,
                resourceId: canonical.resource.id,
                parentResourceId: parentResource?.id ?? null,
                label: candidate.label,
                providerAvailable: candidate.providerAvailable,
                confirmedGrantRevision: expectedGrantRevision,
                health,
                state,
                statusReason,
                lastConfirmedAt: confirmedAt,
                createdAt: confirmedAt,
                updatedAt: confirmedAt
              })
              .returning({ id: integrationResourceObservations.id });
            if (!created) throw new IntegrationResourceError("conflict");
            observationCount += 1;
            createdObservations += 1;
          } else {
            if (existing.providerSubjectId !== expectedProviderSubjectId) {
              throw new IntegrationResourceError("conflict");
            }
            if (existing.lastConfirmedAt > confirmedAt) {
              throw new IntegrationResourceError("conflict");
            }
            const semanticChanged =
              existing.parentResourceId !== (parentResource?.id ?? null) ||
              existing.label !== candidate.label ||
              existing.providerAvailable !== candidate.providerAvailable ||
              existing.confirmedGrantRevision !== expectedGrantRevision ||
              existing.health !== health ||
              existing.state !== state ||
              existing.statusReason !== statusReason ||
              existing.consecutiveFailures !== 0 ||
              existing.retryNotBefore !== null;
            const confirmationAdvanced = !sameInstant(existing.lastConfirmedAt, confirmedAt);
            if (existing.lastConfirmedAt.getTime() === confirmedAt.getTime() && semanticChanged) {
              throw new IntegrationResourceError("conflict");
            }
            if (semanticChanged || confirmationAdvanced) {
              const [updated] = await scoped
                .update(integrationResourceObservations)
                .set({
                  parentResourceId: parentResource?.id ?? null,
                  label: candidate.label,
                  providerAvailable: candidate.providerAvailable,
                  confirmedGrantRevision: expectedGrantRevision,
                  health,
                  state,
                  statusReason,
                  consecutiveFailures: 0,
                  retryNotBefore: null,
                  version: semanticChanged
                    ? sql`${integrationResourceObservations.version} + 1`
                    : existing.version,
                  lastConfirmedAt: confirmedAt,
                  updatedAt: existing.updatedAt > confirmedAt ? existing.updatedAt : confirmedAt
                })
                .where(
                  and(
                    eq(integrationResourceObservations.ownerId, ownerId),
                    eq(integrationResourceObservations.id, existing.id),
                    eq(integrationResourceObservations.provider, AZURE_DEVOPS_PROVIDER),
                    eq(integrationResourceObservations.version, existing.version)
                  )
                )
                .returning({ id: integrationResourceObservations.id });
              if (!updated) throw new IntegrationResourceError("conflict");
              updatedObservations += 1;
            }
          }
          const projection = await readObservation(
            scoped,
            ownerId,
            connectionId,
            canonical.resource.id
          );
          if (!projection) throw new IntegrationResourceError("conflict");
          retained.push(projection);
        }

        const omissionReasonByParentResourceId = new Map<
          string,
          "permission_required" | "provider_unavailable"
        >();
        for (const scope of omissionScopes) {
          const parent = canonicalByIdentity.get(identityKey(scope.parentIdentity));
          if (
            !parent ||
            parent.sourceIdentityDigest !== scope.parentIdentity.sourceIdentityDigest
          ) {
            throw new IntegrationResourceError("identity_mismatch");
          }
          omissionReasonByParentResourceId.set(parent.id, scope.statusReason);
        }

        for (const omitted of existingObservations) {
          if (observedResourceIds.has(omitted.resourceId)) continue;
          if (omitted.lastConfirmedAt > confirmedAt) {
            throw new IntegrationResourceError("conflict");
          }
          const statusReason = omitted.parentResourceId
            ? (omissionReasonByParentResourceId.get(omitted.parentResourceId) ??
              "provider_unavailable")
            : "provider_unavailable";
          const health =
            statusReason === "permission_required" ? "reauthorization_required" : "degraded";
          const state = statusReason === "permission_required" ? "permission_required" : "paused";
          const semanticChanged =
            omitted.providerAvailable ||
            omitted.confirmedGrantRevision !== expectedGrantRevision ||
            omitted.health !== health ||
            omitted.state !== state ||
            omitted.statusReason !== statusReason ||
            omitted.consecutiveFailures !== 0 ||
            omitted.retryNotBefore !== null;
          const confirmationAdvanced = !sameInstant(omitted.lastConfirmedAt, confirmedAt);
          if (omitted.lastConfirmedAt.getTime() === confirmedAt.getTime() && semanticChanged) {
            throw new IntegrationResourceError("conflict");
          }
          if (semanticChanged || confirmationAdvanced) {
            const [updated] = await scoped
              .update(integrationResourceObservations)
              .set({
                providerAvailable: false,
                confirmedGrantRevision: expectedGrantRevision,
                health,
                state,
                statusReason,
                consecutiveFailures: 0,
                retryNotBefore: null,
                version: semanticChanged
                  ? sql`${integrationResourceObservations.version} + 1`
                  : omitted.version,
                lastConfirmedAt: confirmedAt,
                updatedAt: omitted.updatedAt > confirmedAt ? omitted.updatedAt : confirmedAt
              })
              .where(
                and(
                  eq(integrationResourceObservations.ownerId, ownerId),
                  eq(integrationResourceObservations.id, omitted.id),
                  eq(integrationResourceObservations.provider, AZURE_DEVOPS_PROVIDER),
                  eq(integrationResourceObservations.version, omitted.version)
                )
              )
              .returning({ id: integrationResourceObservations.id });
            if (!updated) throw new IntegrationResourceError("conflict");
            updatedObservations += 1;
          }
          const projection = await readObservation(
            scoped,
            ownerId,
            connectionId,
            omitted.resourceId
          );
          if (!projection) throw new IntegrationResourceError("conflict");
          retained.push(projection);
        }

        await scoped
          .delete(integrationResourceDiscoveryOmissions)
          .where(
            and(
              eq(integrationResourceDiscoveryOmissions.ownerId, ownerId),
              eq(integrationResourceDiscoveryOmissions.connectionId, connectionId),
              eq(integrationResourceDiscoveryOmissions.provider, AZURE_DEVOPS_PROVIDER)
            )
          );
        if (omissionScopes.length > 0) {
          const omissionRows = omissionScopes.map((scope) => {
            const parent = canonicalByIdentity.get(identityKey(scope.parentIdentity));
            if (
              !parent ||
              parent.sourceIdentityDigest !== scope.parentIdentity.sourceIdentityDigest
            ) {
              throw new IntegrationResourceError("identity_mismatch");
            }
            return {
              ownerId,
              connectionId,
              provider: AZURE_DEVOPS_PROVIDER,
              parentResourceId: parent.id,
              omittedResourceType: scope.omittedResourceType,
              confirmedGrantRevision: expectedGrantRevision,
              statusReason: scope.statusReason,
              lastConfirmedAt: confirmedAt,
              createdAt: confirmedAt,
              updatedAt: confirmedAt
            };
          });
          await scoped.insert(integrationResourceDiscoveryOmissions).values(omissionRows);
        }

        const [healthy] = await scoped
          .update(integrationConnections)
          .set({
            health: "healthy",
            state: null,
            statusReason: null,
            consecutiveFailures: 0,
            retryNotBefore: null,
            lastConfirmedAt: confirmedAt,
            updatedAt: confirmedAt
          })
          .where(
            and(
              eq(integrationConnections.ownerId, ownerId),
              eq(integrationConnections.id, connectionId),
              eq(integrationConnections.providerSubjectId, expectedProviderSubjectId),
              eq(integrationConnections.grantRevision, expectedGrantRevision)
            )
          )
          .returning({ id: integrationConnections.id });
        if (!healthy) throw new IntegrationResourceError("conflict");
        const [releasedClaim] = await scoped
          .delete(integrationConnectionDiscoveryClaims)
          .where(
            and(
              eq(integrationConnectionDiscoveryClaims.ownerId, ownerId),
              eq(integrationConnectionDiscoveryClaims.connectionId, connectionId),
              eq(integrationConnectionDiscoveryClaims.claimToken, expectedDiscoveryClaimToken),
              gt(integrationConnectionDiscoveryClaims.claimExpiresAt, sql`clock_timestamp()`)
            )
          )
          .returning({ connectionId: integrationConnectionDiscoveryClaims.connectionId });
        if (!releasedClaim) throw new IntegrationResourceError("conflict");

        return {
          resources: retained,
          createdResources,
          createdObservations,
          updatedObservations
        };
      });
    },

    async setResourceSelected(
      ownerIdValue: string,
      connectionIdValue: string,
      input: {
        resourceId: string;
        expectedVersion: number;
        selected: boolean;
        enabledDirections: readonly ("boards" | "repos")[];
        now?: Date;
      }
    ): Promise<IntegrationResourceObservationProjection> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const resourceId = z.uuid().parse(input.resourceId);
      const expectedVersion = z.number().int().min(1).parse(input.expectedVersion);
      const selected = z.boolean().parse(input.selected);
      const enabledDirections = z
        .array(z.enum(["boards", "repos"]))
        .max(2)
        .parse(input.enabledDirections);
      if (new Set(enabledDirections).size !== enabledDirections.length) {
        throw new RangeError("Azure DevOps resource directions must be unique.");
      }
      const enabledDirectionSet = new Set(enabledDirections);
      const now = z.date().parse(input.now ?? new Date());

      return database.transaction(async (transaction) => {
        const scoped = transaction as unknown as Database;
        await scoped.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 31))`
        );
        const observationWhere = and(
          eq(integrationResourceObservations.ownerId, ownerId),
          eq(integrationResourceObservations.connectionId, connectionId),
          eq(integrationResourceObservations.provider, AZURE_DEVOPS_PROVIDER),
          eq(integrationResourceObservations.resourceId, resourceId),
          eq(integrationSourceResources.provider, AZURE_DEVOPS_PROVIDER)
        );
        const [observationSnapshot] = await scoped
          .select({
            ...getTableColumns(integrationResourceObservations),
            lifecycleState: integrationSourceResources.lifecycleState,
            resourceType: integrationSourceResources.resourceType
          })
          .from(integrationResourceObservations)
          .innerJoin(
            integrationSourceResources,
            and(
              eq(integrationSourceResources.ownerId, integrationResourceObservations.ownerId),
              eq(integrationSourceResources.id, integrationResourceObservations.resourceId)
            )
          )
          .where(observationWhere)
          .limit(1);
        if (!observationSnapshot) throw new IntegrationResourceError("resource_not_found");
        await lockAzureConnection(
          scoped,
          ownerId,
          connectionId,
          observationSnapshot.providerSubjectId,
          selected ? observationSnapshot.confirmedGrantRevision : null,
          null,
          selected
        );
        const [observation] = await scoped
          .select({
            ...getTableColumns(integrationResourceObservations),
            lifecycleState: integrationSourceResources.lifecycleState,
            resourceType: integrationSourceResources.resourceType
          })
          .from(integrationResourceObservations)
          .innerJoin(
            integrationSourceResources,
            and(
              eq(integrationSourceResources.ownerId, integrationResourceObservations.ownerId),
              eq(integrationSourceResources.id, integrationResourceObservations.resourceId)
            )
          )
          .where(observationWhere)
          .for("update")
          .limit(1);
        if (!observation) throw new IntegrationResourceError("conflict");
        if (
          observation.providerSubjectId !== observationSnapshot.providerSubjectId ||
          observation.confirmedGrantRevision !== observationSnapshot.confirmedGrantRevision ||
          observation.version !== expectedVersion
        ) {
          throw new IntegrationResourceError("conflict");
        }
        if (now < observation.updatedAt) throw new IntegrationResourceError("conflict");
        if (selected && observation.lifecycleState !== "available") {
          throw new IntegrationResourceError("resource_tombstoned");
        }
        if (selected && !observation.providerAvailable) {
          throw new IntegrationResourceError("resource_unavailable");
        }
        if (selected) {
          const hierarchy = await scoped
            .select({
              resourceId: integrationResourceObservations.resourceId,
              parentResourceId: integrationResourceObservations.parentResourceId,
              resourceType: integrationSourceResources.resourceType,
              selected: integrationResourceObservations.selected,
              providerAvailable: integrationResourceObservations.providerAvailable,
              confirmedGrantRevision: integrationResourceObservations.confirmedGrantRevision,
              health: integrationResourceObservations.health,
              state: integrationResourceObservations.state,
              lifecycleState: integrationSourceResources.lifecycleState
            })
            .from(integrationResourceObservations)
            .innerJoin(
              integrationSourceResources,
              and(
                eq(integrationSourceResources.ownerId, integrationResourceObservations.ownerId),
                eq(integrationSourceResources.id, integrationResourceObservations.resourceId)
              )
            )
            .where(
              and(
                eq(integrationResourceObservations.ownerId, ownerId),
                eq(integrationResourceObservations.connectionId, connectionId),
                eq(integrationResourceObservations.provider, AZURE_DEVOPS_PROVIDER),
                eq(integrationSourceResources.provider, AZURE_DEVOPS_PROVIDER)
              )
            )
            .for("update");
          const omissionRows = await scoped
            .select({ parentResourceId: integrationResourceDiscoveryOmissions.parentResourceId })
            .from(integrationResourceDiscoveryOmissions)
            .where(
              and(
                eq(integrationResourceDiscoveryOmissions.ownerId, ownerId),
                eq(integrationResourceDiscoveryOmissions.connectionId, connectionId),
                eq(integrationResourceDiscoveryOmissions.provider, AZURE_DEVOPS_PROVIDER),
                eq(integrationResourceDiscoveryOmissions.omittedResourceType, "repository"),
                eq(
                  integrationResourceDiscoveryOmissions.confirmedGrantRevision,
                  observation.confirmedGrantRevision
                )
              )
            )
            .for("update");
          const hierarchyById = new Map(
            hierarchy.map((candidate) => [candidate.resourceId, candidate])
          );
          const omittedParentIds = new Set(omissionRows.map((row) => row.parentResourceId));
          const visited = new Set<string>();
          let current = hierarchyById.get(observation.resourceId);
          const chain: typeof hierarchy = [];
          let repositoriesOmitted = false;
          while (current) {
            if (visited.has(current.resourceId)) {
              throw new IntegrationResourceError("conflict");
            }
            visited.add(current.resourceId);
            chain.push(current);
            if (omittedParentIds.has(current.resourceId)) {
              repositoriesOmitted = true;
            }
            if (!current.parentResourceId) break;
            current = hierarchyById.get(current.parentResourceId);
            if (!current) throw new IntegrationResourceError("resource_unavailable");
          }
          for (const [index, candidate] of chain.entries()) {
            if (
              candidate.confirmedGrantRevision !== observation.confirmedGrantRevision ||
              !candidate.providerAvailable ||
              candidate.health !== "healthy" ||
              candidate.state !== null ||
              candidate.lifecycleState !== "available"
            ) {
              throw new IntegrationResourceError("resource_unavailable");
            }
            if (index > 0 && !candidate.selected) {
              throw new IntegrationResourceError("parent_not_selected");
            }
          }
          const boardsAvailable =
            enabledDirectionSet.has("boards") && observation.resourceType !== "repository";
          const reposAvailable = enabledDirectionSet.has("repos") && !repositoriesOmitted;
          const directionAvailable =
            observation.resourceType === "repository"
              ? reposAvailable
              : boardsAvailable || reposAvailable;
          if (!directionAvailable) {
            throw new IntegrationResourceError("resource_unavailable");
          }
        }
        if (observation.selected === selected) {
          const unchanged = await readObservation(scoped, ownerId, connectionId, resourceId);
          if (!unchanged) throw new IntegrationResourceError("conflict");
          return unchanged;
        }

        if (selected) {
          const [updated] = await scoped
            .update(integrationResourceObservations)
            .set({
              selected: true,
              version: sql`${integrationResourceObservations.version} + 1`,
              updatedAt: now
            })
            .where(
              and(
                eq(integrationResourceObservations.ownerId, ownerId),
                eq(integrationResourceObservations.id, observation.id),
                eq(integrationResourceObservations.provider, AZURE_DEVOPS_PROVIDER),
                eq(integrationResourceObservations.version, expectedVersion)
              )
            )
            .returning({ id: integrationResourceObservations.id });
          if (!updated) throw new IntegrationResourceError("conflict");
        } else {
          await scoped.execute(sql`
            with recursive descendants as (
              select observed.id, observed.resource_id
                from ${integrationResourceObservations} observed
               where observed.owner_id = ${ownerId}
                 and observed.connection_id = ${connectionId}
                 and observed.provider = ${AZURE_DEVOPS_PROVIDER}
                 and observed.resource_id = ${resourceId}
              union all
              select child.id, child.resource_id
                from ${integrationResourceObservations} child
                join descendants parent
                  on child.parent_resource_id = parent.resource_id
               where child.owner_id = ${ownerId}
                 and child.connection_id = ${connectionId}
                 and child.provider = ${AZURE_DEVOPS_PROVIDER}
            )
            update ${integrationResourceObservations} observed
               set selected = false,
                   version = observed.version + 1,
                   updated_at = greatest(observed.updated_at, ${now})
             where observed.id in (select id from descendants)
               and observed.provider = ${AZURE_DEVOPS_PROVIDER}
               and observed.selected = true
          `);
        }
        const updated = await readObservation(scoped, ownerId, connectionId, resourceId);
        if (!updated) throw new IntegrationResourceError("conflict");
        return updated;
      });
    }
  };
}

export type IntegrationResourceRepository = ReturnType<typeof createIntegrationResourceRepository>;
