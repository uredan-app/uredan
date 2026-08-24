import { z } from "zod";

export const integrationSourceRelationshipModes = ["created_from", "attached"] as const;

export type IntegrationSourceRelationshipMode = (typeof integrationSourceRelationshipModes)[number];

export const integrationSourceLinkDetachedReasons = ["owner_unlinked", "relinked"] as const;

export type IntegrationSourceLinkDetachedReason =
  (typeof integrationSourceLinkDetachedReasons)[number];

export const integrationSourceLinkDetachReasons = ["owner_unlinked"] as const;

export type IntegrationSourceLinkDetachReason = (typeof integrationSourceLinkDetachReasons)[number];

export const integrationSourceResourceTombstoneReasons = [
  "provider_deleted",
  "provider_transferred",
  "permission_lost"
] as const;

export type IntegrationSourceResourceTombstoneReason =
  (typeof integrationSourceResourceTombstoneReasons)[number];

export interface IntegrationSourceIdentity {
  readonly provider: string;
  readonly providerInstanceId: string;
  readonly resourceType: string;
  readonly immutableResourceId: string;
}

export interface IntegrationSourceLink {
  readonly linkId: string;
  readonly taskId: string;
  readonly identity: IntegrationSourceIdentity;
  readonly state: "active" | "detached";
  readonly relationshipMode: IntegrationSourceRelationshipMode;
  readonly directionPolicyVersion: string;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly detachedAt: string | null;
  readonly detachedReason: IntegrationSourceLinkDetachedReason | null;
}

export interface IntegrationSourceResourceLifecycle {
  readonly identity: IntegrationSourceIdentity;
  readonly state: "available" | "tombstoned";
  readonly version: number;
  readonly updatedAt: string;
  readonly tombstonedAt: string | null;
  readonly tombstoneReason: IntegrationSourceResourceTombstoneReason | null;
}

/**
 * A persistence-owned snapshot for exactly one trusted owner scope. Owner and
 * principal identifiers deliberately do not belong to this contract.
 */
export interface IntegrationSourceLinkLifecycleSnapshot {
  readonly version: number;
  readonly resources: readonly IntegrationSourceResourceLifecycle[];
  readonly links: readonly IntegrationSourceLink[];
}

interface IntegrationSourceLifecycleChangeBase {
  readonly expectedSnapshotVersion: number;
  readonly changedAt: string;
}

export type IntegrationSourceLinkLifecycleChange =
  | (IntegrationSourceLifecycleChangeBase & {
      readonly kind: "attach";
      readonly linkId: string;
      readonly taskId: string;
      readonly identity: IntegrationSourceIdentity;
      readonly expectedResourceVersion: number;
      readonly relationshipMode: IntegrationSourceRelationshipMode;
      readonly directionPolicyVersion: string;
    })
  | (IntegrationSourceLifecycleChangeBase & {
      readonly kind: "detach";
      readonly linkId: string;
      readonly expectedLinkVersion: number;
      readonly detachedReason: IntegrationSourceLinkDetachReason;
    })
  | (IntegrationSourceLifecycleChangeBase & {
      readonly kind: "relink";
      readonly sourceLinkId: string;
      readonly expectedSourceLinkVersion: number;
      readonly expectedResourceVersion: number;
      readonly newLinkId: string;
      readonly targetTaskId: string;
      readonly relationshipMode: IntegrationSourceRelationshipMode;
      readonly directionPolicyVersion: string;
    })
  | (IntegrationSourceLifecycleChangeBase & {
      readonly kind: "tombstone";
      readonly identity: IntegrationSourceIdentity;
      readonly expectedResourceVersion: number;
      readonly tombstoneReason: IntegrationSourceResourceTombstoneReason;
    })
  | (IntegrationSourceLifecycleChangeBase & {
      readonly kind: "restore";
      readonly identity: IntegrationSourceIdentity;
      readonly expectedResourceVersion: number;
    });

export const integrationSourceLinkLifecycleReasonCodes = [
  "snapshot_version_conflict",
  "resource_not_found",
  "resource_version_conflict",
  "resource_tombstoned",
  "link_not_found",
  "link_version_conflict",
  "identity_already_linked",
  "link_id_conflict",
  "link_provenance_conflict",
  "change_time_conflict"
] as const;

export type IntegrationSourceLinkLifecycleReasonCode =
  (typeof integrationSourceLinkLifecycleReasonCodes)[number];

export const integrationSourceLinkLifecycleErrorCodes = [
  "invalid_snapshot",
  "invalid_change",
  "invalid_task_id",
  "version_overflow",
  "candidate_invalid"
] as const;

export type IntegrationSourceLinkLifecycleErrorCode =
  (typeof integrationSourceLinkLifecycleErrorCodes)[number];

export class IntegrationSourceLinkLifecycleError extends Error {
  readonly code: IntegrationSourceLinkLifecycleErrorCode;

  constructor(code: IntegrationSourceLinkLifecycleErrorCode) {
    super("Integration source-link lifecycle planning failed.");
    this.name = "IntegrationSourceLinkLifecycleError";
    this.code = code;
  }
}

export type IntegrationSourceLinkLifecycleMutation =
  | {
      readonly kind: "create";
      readonly link: IntegrationSourceLink;
    }
  | {
      readonly kind: "update";
      readonly expectedVersion: number;
      readonly link: IntegrationSourceLink;
    };

export interface IntegrationSourceResourceLifecycleMutation {
  readonly kind: "update";
  readonly expectedVersion: number;
  readonly resource: IntegrationSourceResourceLifecycle;
}

interface IntegrationSourceLinkLifecyclePlanBase {
  readonly changeKind: IntegrationSourceLinkLifecycleChange["kind"];
  readonly basedOnSnapshotVersion: number;
}

export type IntegrationSourceLinkLifecyclePlan =
  | (IntegrationSourceLinkLifecyclePlanBase & {
      readonly outcome: "changed";
      readonly candidateSnapshot: IntegrationSourceLinkLifecycleSnapshot;
      readonly linkMutations: readonly IntegrationSourceLinkLifecycleMutation[];
      readonly resourceMutations: readonly IntegrationSourceResourceLifecycleMutation[];
    })
  | (IntegrationSourceLinkLifecyclePlanBase & {
      readonly outcome: "unchanged";
      readonly candidateSnapshot: null;
      readonly linkMutations: readonly [];
      readonly resourceMutations: readonly [];
    })
  | (IntegrationSourceLinkLifecyclePlanBase & {
      readonly outcome: "blocked";
      readonly reasonCode: IntegrationSourceLinkLifecycleReasonCode;
      readonly candidateSnapshot: null;
      readonly linkMutations: readonly [];
      readonly resourceMutations: readonly [];
    });

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === "object") {
    for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

const postgresIntegerMaximum = 2_147_483_647;
const positiveVersionSchema = z.number().int().positive().max(postgresIntegerMaximum);
const internalIdSchema = z.uuid();
const providerSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const resourceTypeSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const boundedExactValueSchema = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (value) =>
      value === value.trim() &&
      Array.from(value).every((character) => {
        const codePoint = character.codePointAt(0) ?? 0;
        return codePoint >= 32 && codePoint !== 127;
      })
  );
const policyVersionSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/);
const instantSchema = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());

const identitySchema = z
  .object({
    provider: providerSchema,
    providerInstanceId: boundedExactValueSchema,
    resourceType: resourceTypeSchema,
    immutableResourceId: boundedExactValueSchema
  })
  .strict();

const sourceLinkSchema = z
  .object({
    linkId: internalIdSchema,
    taskId: internalIdSchema,
    identity: identitySchema,
    state: z.enum(["active", "detached"]),
    relationshipMode: z.enum(integrationSourceRelationshipModes),
    directionPolicyVersion: policyVersionSchema,
    version: positiveVersionSchema,
    createdAt: instantSchema,
    updatedAt: instantSchema,
    detachedAt: instantSchema.nullable(),
    detachedReason: z.enum(integrationSourceLinkDetachedReasons).nullable()
  })
  .strict();

const resourceLifecycleSchema = z
  .object({
    identity: identitySchema,
    state: z.enum(["available", "tombstoned"]),
    version: positiveVersionSchema,
    updatedAt: instantSchema,
    tombstonedAt: instantSchema.nullable(),
    tombstoneReason: z.enum(integrationSourceResourceTombstoneReasons).nullable()
  })
  .strict();

const lifecycleSnapshotSchema = z
  .object({
    version: positiveVersionSchema,
    resources: z.array(resourceLifecycleSchema).max(10_000),
    links: z.array(sourceLinkSchema).max(10_000)
  })
  .strict();

const changeBase = {
  expectedSnapshotVersion: positiveVersionSchema,
  changedAt: instantSchema
};

const lifecycleChangeSchema = z.discriminatedUnion("kind", [
  z
    .object({
      ...changeBase,
      kind: z.literal("attach"),
      linkId: internalIdSchema,
      taskId: internalIdSchema,
      identity: identitySchema,
      expectedResourceVersion: positiveVersionSchema,
      relationshipMode: z.enum(integrationSourceRelationshipModes),
      directionPolicyVersion: policyVersionSchema
    })
    .strict(),
  z
    .object({
      ...changeBase,
      kind: z.literal("detach"),
      linkId: internalIdSchema,
      expectedLinkVersion: positiveVersionSchema,
      detachedReason: z.enum(integrationSourceLinkDetachReasons)
    })
    .strict(),
  z
    .object({
      ...changeBase,
      kind: z.literal("relink"),
      sourceLinkId: internalIdSchema,
      expectedSourceLinkVersion: positiveVersionSchema,
      expectedResourceVersion: positiveVersionSchema,
      newLinkId: internalIdSchema,
      targetTaskId: internalIdSchema,
      relationshipMode: z.enum(integrationSourceRelationshipModes),
      directionPolicyVersion: policyVersionSchema
    })
    .strict(),
  z
    .object({
      ...changeBase,
      kind: z.literal("tombstone"),
      identity: identitySchema,
      expectedResourceVersion: positiveVersionSchema,
      tombstoneReason: z.enum(integrationSourceResourceTombstoneReasons)
    })
    .strict(),
  z
    .object({
      ...changeBase,
      kind: z.literal("restore"),
      identity: identitySchema,
      expectedResourceVersion: positiveVersionSchema
    })
    .strict()
]);

function identityKey(identity: IntegrationSourceIdentity): string {
  return JSON.stringify([
    identity.provider,
    identity.providerInstanceId,
    identity.resourceType,
    identity.immutableResourceId
  ]);
}

function sameIdentity(left: IntegrationSourceIdentity, right: IntegrationSourceIdentity): boolean {
  return (
    left.provider === right.provider &&
    left.providerInstanceId === right.providerInstanceId &&
    left.resourceType === right.resourceType &&
    left.immutableResourceId === right.immutableResourceId
  );
}

function hasRequestedProvenance(
  link: IntegrationSourceLink,
  relationshipMode: IntegrationSourceRelationshipMode,
  directionPolicyVersion: string
): boolean {
  return (
    link.relationshipMode === relationshipMode &&
    link.directionPolicyVersion === directionPolicyVersion
  );
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareIdentity(
  left: IntegrationSourceIdentity,
  right: IntegrationSourceIdentity
): number {
  return (
    compareText(left.provider, right.provider) ||
    compareText(left.providerInstanceId, right.providerInstanceId) ||
    compareText(left.resourceType, right.resourceType) ||
    compareText(left.immutableResourceId, right.immutableResourceId)
  );
}

function compareLinks(left: IntegrationSourceLink, right: IntegrationSourceLink): number {
  const relationshipOrder = (mode: IntegrationSourceRelationshipMode) =>
    mode === "created_from" ? 0 : 1;
  return (
    relationshipOrder(left.relationshipMode) - relationshipOrder(right.relationshipMode) ||
    compareText(left.createdAt, right.createdAt) ||
    compareText(left.linkId, right.linkId)
  );
}

function isLifecycleSnapshotValid(snapshot: IntegrationSourceLinkLifecycleSnapshot): boolean {
  const resourceKeys = new Set<string>();
  for (const resource of snapshot.resources) {
    const key = identityKey(resource.identity);
    if (resourceKeys.has(key)) return false;
    resourceKeys.add(key);
    if (
      (resource.state === "available" &&
        (resource.tombstonedAt !== null || resource.tombstoneReason !== null)) ||
      (resource.state === "tombstoned" &&
        (resource.tombstonedAt === null ||
          resource.tombstoneReason === null ||
          Date.parse(resource.tombstonedAt) > Date.parse(resource.updatedAt)))
    ) {
      return false;
    }
  }

  const linkIds = new Set<string>();
  const activeIdentityKeys = new Set<string>();
  for (const link of snapshot.links) {
    const key = identityKey(link.identity);
    if (linkIds.has(link.linkId) || !resourceKeys.has(key)) return false;
    linkIds.add(link.linkId);
    if (
      Date.parse(link.updatedAt) < Date.parse(link.createdAt) ||
      (link.state === "active" && (link.detachedAt !== null || link.detachedReason !== null)) ||
      (link.state === "detached" &&
        (link.detachedAt === null ||
          link.detachedReason === null ||
          Date.parse(link.detachedAt) < Date.parse(link.createdAt) ||
          Date.parse(link.detachedAt) > Date.parse(link.updatedAt)))
    ) {
      return false;
    }
    if (link.state === "active") {
      if (activeIdentityKeys.has(key)) return false;
      activeIdentityKeys.add(key);
    }
  }
  return true;
}

function parseSnapshot(
  value: unknown,
  errorCode: "invalid_snapshot" | "candidate_invalid"
): IntegrationSourceLinkLifecycleSnapshot {
  const parsed = lifecycleSnapshotSchema.safeParse(value);
  if (!parsed.success || !isLifecycleSnapshotValid(parsed.data)) {
    throw new IntegrationSourceLinkLifecycleError(errorCode);
  }
  return deepFreeze({
    version: parsed.data.version,
    resources: [...parsed.data.resources].sort((left, right) =>
      compareIdentity(left.identity, right.identity)
    ),
    links: [...parsed.data.links].sort(compareLinks)
  });
}

export function parseIntegrationSourceLinkLifecycleSnapshot(
  value: unknown
): IntegrationSourceLinkLifecycleSnapshot {
  return parseSnapshot(value, "invalid_snapshot");
}

function parseChange(value: unknown): IntegrationSourceLinkLifecycleChange {
  const parsed = lifecycleChangeSchema.safeParse(value);
  if (!parsed.success) throw new IntegrationSourceLinkLifecycleError("invalid_change");
  return parsed.data;
}

function nextVersion(version: number): number {
  if (version >= postgresIntegerMaximum) {
    throw new IntegrationSourceLinkLifecycleError("version_overflow");
  }
  return version + 1;
}

function blockedPlan(
  snapshot: IntegrationSourceLinkLifecycleSnapshot,
  change: IntegrationSourceLinkLifecycleChange,
  reasonCode: IntegrationSourceLinkLifecycleReasonCode
): IntegrationSourceLinkLifecyclePlan {
  return deepFreeze({
    outcome: "blocked",
    changeKind: change.kind,
    basedOnSnapshotVersion: snapshot.version,
    reasonCode,
    candidateSnapshot: null,
    linkMutations: [],
    resourceMutations: []
  });
}

function unchangedPlan(
  snapshot: IntegrationSourceLinkLifecycleSnapshot,
  change: IntegrationSourceLinkLifecycleChange
): IntegrationSourceLinkLifecyclePlan {
  return deepFreeze({
    outcome: "unchanged",
    changeKind: change.kind,
    basedOnSnapshotVersion: snapshot.version,
    candidateSnapshot: null,
    linkMutations: [],
    resourceMutations: []
  });
}

function changedPlan(
  snapshot: IntegrationSourceLinkLifecycleSnapshot,
  change: IntegrationSourceLinkLifecycleChange,
  candidateValue: IntegrationSourceLinkLifecycleSnapshot,
  linkMutations: readonly IntegrationSourceLinkLifecycleMutation[],
  resourceMutations: readonly IntegrationSourceResourceLifecycleMutation[]
): IntegrationSourceLinkLifecyclePlan {
  const candidateSnapshot = parseSnapshot(candidateValue, "candidate_invalid");
  return deepFreeze({
    outcome: "changed",
    changeKind: change.kind,
    basedOnSnapshotVersion: snapshot.version,
    candidateSnapshot,
    linkMutations,
    resourceMutations
  });
}

function findResource(
  snapshot: IntegrationSourceLinkLifecycleSnapshot,
  identity: IntegrationSourceIdentity
): IntegrationSourceResourceLifecycle | undefined {
  return snapshot.resources.find((resource) => sameIdentity(resource.identity, identity));
}

function planAttach(
  snapshot: IntegrationSourceLinkLifecycleSnapshot,
  change: Extract<IntegrationSourceLinkLifecycleChange, { kind: "attach" }>
): IntegrationSourceLinkLifecyclePlan {
  const resource = findResource(snapshot, change.identity);
  if (!resource) return blockedPlan(snapshot, change, "resource_not_found");
  if (resource.version !== change.expectedResourceVersion) {
    return blockedPlan(snapshot, change, "resource_version_conflict");
  }
  const reusedLink = snapshot.links.find((link) => link.linkId === change.linkId);
  if (reusedLink) {
    if (
      reusedLink.state === "active" &&
      reusedLink.taskId === change.taskId &&
      sameIdentity(reusedLink.identity, change.identity)
    ) {
      return hasRequestedProvenance(
        reusedLink,
        change.relationshipMode,
        change.directionPolicyVersion
      )
        ? unchangedPlan(snapshot, change)
        : blockedPlan(snapshot, change, "link_provenance_conflict");
    }
    return blockedPlan(snapshot, change, "link_id_conflict");
  }

  const activeLink = snapshot.links.find(
    (link) => link.state === "active" && sameIdentity(link.identity, change.identity)
  );
  if (activeLink) {
    if (activeLink.taskId !== change.taskId) {
      return blockedPlan(snapshot, change, "identity_already_linked");
    }
    return hasRequestedProvenance(
      activeLink,
      change.relationshipMode,
      change.directionPolicyVersion
    )
      ? unchangedPlan(snapshot, change)
      : blockedPlan(snapshot, change, "link_provenance_conflict");
  }
  if (resource.state === "tombstoned") {
    return blockedPlan(snapshot, change, "resource_tombstoned");
  }
  if (change.changedAt < resource.updatedAt) {
    return blockedPlan(snapshot, change, "change_time_conflict");
  }

  const link: IntegrationSourceLink = {
    linkId: change.linkId,
    taskId: change.taskId,
    identity: change.identity,
    state: "active",
    relationshipMode: change.relationshipMode,
    directionPolicyVersion: change.directionPolicyVersion,
    version: 1,
    createdAt: change.changedAt,
    updatedAt: change.changedAt,
    detachedAt: null,
    detachedReason: null
  };
  const candidateValue = {
    version: nextVersion(snapshot.version),
    resources: snapshot.resources,
    links: [...snapshot.links, link]
  };
  const candidate = parseSnapshot(candidateValue, "candidate_invalid");
  const createdLink = candidate.links.find((item) => item.linkId === link.linkId);
  if (!createdLink) throw new IntegrationSourceLinkLifecycleError("candidate_invalid");
  return changedPlan(snapshot, change, candidate, [{ kind: "create", link: createdLink }], []);
}

function planDetach(
  snapshot: IntegrationSourceLinkLifecycleSnapshot,
  change: Extract<IntegrationSourceLinkLifecycleChange, { kind: "detach" }>
): IntegrationSourceLinkLifecyclePlan {
  const link = snapshot.links.find((item) => item.linkId === change.linkId);
  if (!link) return blockedPlan(snapshot, change, "link_not_found");
  if (link.version !== change.expectedLinkVersion) {
    return blockedPlan(snapshot, change, "link_version_conflict");
  }
  if (link.state === "detached") return unchangedPlan(snapshot, change);
  if (change.changedAt < link.updatedAt) {
    return blockedPlan(snapshot, change, "change_time_conflict");
  }

  const detachedLink: IntegrationSourceLink = {
    ...link,
    state: "detached",
    version: nextVersion(link.version),
    updatedAt: change.changedAt,
    detachedAt: change.changedAt,
    detachedReason: change.detachedReason
  };
  const candidateValue = {
    version: nextVersion(snapshot.version),
    resources: snapshot.resources,
    links: snapshot.links.map((item) => (item.linkId === link.linkId ? detachedLink : item))
  };
  const candidate = parseSnapshot(candidateValue, "candidate_invalid");
  const nextLink = candidate.links.find((item) => item.linkId === link.linkId);
  if (!nextLink) throw new IntegrationSourceLinkLifecycleError("candidate_invalid");
  return changedPlan(
    snapshot,
    change,
    candidate,
    [{ kind: "update", expectedVersion: link.version, link: nextLink }],
    []
  );
}

function planRelink(
  snapshot: IntegrationSourceLinkLifecycleSnapshot,
  change: Extract<IntegrationSourceLinkLifecycleChange, { kind: "relink" }>
): IntegrationSourceLinkLifecyclePlan {
  const sourceLink = snapshot.links.find((link) => link.linkId === change.sourceLinkId);
  if (!sourceLink) return blockedPlan(snapshot, change, "link_not_found");
  if (sourceLink.version !== change.expectedSourceLinkVersion) {
    return blockedPlan(snapshot, change, "link_version_conflict");
  }
  const resource = findResource(snapshot, sourceLink.identity);
  if (!resource) return blockedPlan(snapshot, change, "resource_not_found");
  if (resource.version !== change.expectedResourceVersion) {
    return blockedPlan(snapshot, change, "resource_version_conflict");
  }

  const reusedNewLink = snapshot.links.find((link) => link.linkId === change.newLinkId);

  const activeLink = snapshot.links.find(
    (link) => link.state === "active" && sameIdentity(link.identity, sourceLink.identity)
  );
  if (reusedNewLink) {
    if (activeLink?.linkId === reusedNewLink.linkId && activeLink.taskId === change.targetTaskId) {
      return hasRequestedProvenance(
        activeLink,
        change.relationshipMode,
        change.directionPolicyVersion
      )
        ? unchangedPlan(snapshot, change)
        : blockedPlan(snapshot, change, "link_provenance_conflict");
    }
    return blockedPlan(snapshot, change, "link_id_conflict");
  }
  if (activeLink?.taskId === change.targetTaskId) {
    return hasRequestedProvenance(
      activeLink,
      change.relationshipMode,
      change.directionPolicyVersion
    )
      ? unchangedPlan(snapshot, change)
      : blockedPlan(snapshot, change, "link_provenance_conflict");
  }
  if (activeLink && activeLink.linkId !== sourceLink.linkId) {
    return blockedPlan(snapshot, change, "identity_already_linked");
  }
  if (resource.state === "tombstoned") {
    return blockedPlan(snapshot, change, "resource_tombstoned");
  }
  if (change.changedAt < sourceLink.updatedAt || change.changedAt < resource.updatedAt) {
    return blockedPlan(snapshot, change, "change_time_conflict");
  }

  const detachedSource =
    sourceLink.state === "active"
      ? ({
          ...sourceLink,
          state: "detached",
          version: nextVersion(sourceLink.version),
          updatedAt: change.changedAt,
          detachedAt: change.changedAt,
          detachedReason: "relinked"
        } satisfies IntegrationSourceLink)
      : sourceLink;
  const newLink: IntegrationSourceLink = {
    linkId: change.newLinkId,
    taskId: change.targetTaskId,
    identity: sourceLink.identity,
    state: "active",
    relationshipMode: change.relationshipMode,
    directionPolicyVersion: change.directionPolicyVersion,
    version: 1,
    createdAt: change.changedAt,
    updatedAt: change.changedAt,
    detachedAt: null,
    detachedReason: null
  };
  const candidateValue = {
    version: nextVersion(snapshot.version),
    resources: snapshot.resources,
    links: [
      ...snapshot.links.map((link) => (link.linkId === sourceLink.linkId ? detachedSource : link)),
      newLink
    ]
  };
  const candidate = parseSnapshot(candidateValue, "candidate_invalid");
  const candidateSource = candidate.links.find((link) => link.linkId === sourceLink.linkId);
  const candidateNew = candidate.links.find((link) => link.linkId === newLink.linkId);
  if (!candidateSource || !candidateNew) {
    throw new IntegrationSourceLinkLifecycleError("candidate_invalid");
  }
  const linkMutations: IntegrationSourceLinkLifecycleMutation[] = [];
  if (sourceLink.state === "active") {
    linkMutations.push({
      kind: "update",
      expectedVersion: sourceLink.version,
      link: candidateSource
    });
  }
  linkMutations.push({ kind: "create", link: candidateNew });
  return changedPlan(snapshot, change, candidate, linkMutations, []);
}

function planResourceLifecycle(
  snapshot: IntegrationSourceLinkLifecycleSnapshot,
  change: Extract<IntegrationSourceLinkLifecycleChange, { kind: "tombstone" | "restore" }>
): IntegrationSourceLinkLifecyclePlan {
  const resource = findResource(snapshot, change.identity);
  if (!resource) return blockedPlan(snapshot, change, "resource_not_found");
  if (resource.version !== change.expectedResourceVersion) {
    return blockedPlan(snapshot, change, "resource_version_conflict");
  }
  if (
    (change.kind === "tombstone" &&
      resource.state === "tombstoned" &&
      resource.tombstoneReason === change.tombstoneReason) ||
    (change.kind === "restore" && resource.state === "available")
  ) {
    return unchangedPlan(snapshot, change);
  }
  if (change.changedAt < resource.updatedAt) {
    return blockedPlan(snapshot, change, "change_time_conflict");
  }

  const nextResource: IntegrationSourceResourceLifecycle =
    change.kind === "tombstone"
      ? {
          ...resource,
          state: "tombstoned",
          version: nextVersion(resource.version),
          updatedAt: change.changedAt,
          tombstonedAt: resource.tombstonedAt ?? change.changedAt,
          tombstoneReason: change.tombstoneReason
        }
      : {
          ...resource,
          state: "available",
          version: nextVersion(resource.version),
          updatedAt: change.changedAt,
          tombstonedAt: null,
          tombstoneReason: null
        };
  const candidateValue = {
    version: nextVersion(snapshot.version),
    resources: snapshot.resources.map((item) =>
      sameIdentity(item.identity, resource.identity) ? nextResource : item
    ),
    links: snapshot.links
  };
  const candidate = parseSnapshot(candidateValue, "candidate_invalid");
  const candidateResource = findResource(candidate, resource.identity);
  if (!candidateResource) throw new IntegrationSourceLinkLifecycleError("candidate_invalid");
  return changedPlan(
    snapshot,
    change,
    candidate,
    [],
    [{ kind: "update", expectedVersion: resource.version, resource: candidateResource }]
  );
}

export function planIntegrationSourceLinkLifecycleChange(
  snapshotValue: IntegrationSourceLinkLifecycleSnapshot,
  changeValue: IntegrationSourceLinkLifecycleChange
): IntegrationSourceLinkLifecyclePlan {
  const snapshot = parseSnapshot(snapshotValue, "invalid_snapshot");
  const change = parseChange(changeValue);
  if (snapshot.version !== change.expectedSnapshotVersion) {
    return blockedPlan(snapshot, change, "snapshot_version_conflict");
  }

  switch (change.kind) {
    case "attach":
      return planAttach(snapshot, change);
    case "detach":
      return planDetach(snapshot, change);
    case "relink":
      return planRelink(snapshot, change);
    case "tombstone":
    case "restore":
      return planResourceLifecycle(snapshot, change);
  }
}

export function listActiveIntegrationSourceLinksForTask(
  snapshotValue: IntegrationSourceLinkLifecycleSnapshot,
  taskIdValue: string
): readonly IntegrationSourceLink[] {
  const snapshot = parseSnapshot(snapshotValue, "invalid_snapshot");
  const parsedTaskId = internalIdSchema.safeParse(taskIdValue);
  if (!parsedTaskId.success) {
    throw new IntegrationSourceLinkLifecycleError("invalid_task_id");
  }
  return deepFreeze(
    snapshot.links.filter((link) => link.state === "active" && link.taskId === parsedTaskId.data)
  );
}
