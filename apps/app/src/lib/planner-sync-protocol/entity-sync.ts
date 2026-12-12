import { z } from "zod";

import {
  degradable,
  instantSchema,
  objectSchema,
  PLANNER_SYNC_SCHEMA_VERSION,
  revisionSchema,
  SYNC_ENTITY_KIND_PATTERN,
  type SchemaMode
} from "./primitives";
import { syncStatusColorTokenSchema, syncTaskSchemaFor } from "./task";

/**
 * Entity kinds of the multi-entity replica (ADR 0055, Release B). The server
 * serves a kind's changes and snapshots only to a revision-3 client that lists
 * it in `x-uredan-sync-entities`, and only while the kind is switched on.
 */
export const SYNC_ENTITY_KINDS = [
  "list",
  "label",
  "saved-view",
  "planner-preferences",
  "trashed-task",
  "attachment",
  "status-catalog"
] as const;
export type SyncEntityKind = (typeof SYNC_ENTITY_KINDS)[number];

/** The `entityId` of a singleton entity, such as the owner's planner preferences. */
export const SYNC_SINGLETON_ENTITY_ID = "00000000-0000-0000-0000-000000000000";

export function isSyncEntityKind(value: unknown): value is SyncEntityKind {
  return typeof value === "string" && (SYNC_ENTITY_KINDS as readonly string[]).includes(value);
}

/** Icon and colour tokens are presentation; a newer token degrades in a tolerant parse. */
const presentationTokenSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);

function presentationToken(mode: SchemaMode, label: string) {
  return degradable(mode, presentationTokenSchema.nullable(), null, label);
}

const sortKeySchema = z.number().finite();

function syncListEntitySchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    id: z.uuid(),
    name: z.string().min(1).max(100),
    icon: presentationToken(mode, "entity.list.icon"),
    colorToken: presentationToken(mode, "entity.list.colorToken"),
    parentListId: z.uuid().nullable(),
    sortKey: sortKeySchema,
    archivedAt: instantSchema.nullable(),
    hasCustomIcon: z.boolean(),
    version: z.number().int().nonnegative(),
    createdAt: instantSchema,
    updatedAt: instantSchema
  });
}

function syncLabelEntitySchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    id: z.uuid(),
    /** A List-scoped label's List; null for a global label. Fixed at creation. */
    listId: z.uuid().nullable(),
    name: z.string().min(1).max(100),
    normalizedName: z.string().min(1).max(200),
    icon: presentationToken(mode, "entity.label.icon"),
    colorToken: degradable(mode, presentationTokenSchema, "stone", "entity.label.colorToken"),
    sortKey: sortKeySchema.nullable(),
    archivedAt: instantSchema.nullable(),
    hasCustomIcon: z.boolean(),
    version: z.number().int().nonnegative(),
    createdAt: instantSchema,
    updatedAt: instantSchema
  });
}

function syncSavedViewEntitySchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    id: z.uuid(),
    name: z.string().min(1).max(100),
    /** Replaced whole and validated by the server; the replica stores it as sent. */
    definition: z.record(z.string(), z.unknown()),
    sortKey: sortKeySchema,
    archivedAt: instantSchema.nullable(),
    version: z.number().int().nonnegative(),
    createdAt: instantSchema,
    updatedAt: instantSchema
  });
}

/** Read only (decision D4): null means the owner never set the value. */
function syncPlannerPreferencesEntitySchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    dailyCapacityMinutes: z.number().int().min(0).max(1_440).nullable(),
    workingHoursStartMinutes: z.number().int().min(0).max(1_440).nullable(),
    workingHoursEndMinutes: z.number().int().min(0).max(1_440).nullable(),
    planningIncrementMinutes: z.number().int().min(1).max(1_440).nullable()
  });
}

/** Read only (decision D5): the task's last synchronized shape and when it entered Trash. */
function syncTrashedTaskEntitySchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    task: syncTaskSchemaFor(mode),
    trashedAt: instantSchema
  });
}

/**
 * Read only (ADR 0056): an uploaded attachment's descriptor. The storage pathname stays on the
 * server. A file still waiting on this device is not an entity row: its queued `attachment-add`
 * record carries its descriptor until the add is acknowledged.
 */
function syncAttachmentEntitySchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    id: z.uuid(),
    taskId: z.uuid(),
    filename: z.string().min(1).max(240),
    contentType: z.string().min(1).max(200),
    sizeBytes: z
      .number()
      .int()
      .min(1)
      .max(25 * 1024 * 1024),
    createdAt: instantSchema
  });
}

/**
 * Read only (ADR 0032, 2026-11-08 amendment): the global catalog (`listId` null) or one List's.
 * `statuses` are the catalog's own definitions in order, in the shape a task's `status` has. An
 * inheriting List catalog (`inherited`) shows the global catalog's definitions, while its own
 * `enabled` and `assignByDefault` still apply; a List without a catalog inherits with both off.
 */
function syncStatusCatalogEntitySchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    id: z.uuid(),
    listId: z.uuid().nullable(),
    inherited: z.boolean(),
    enabled: z.boolean(),
    assignByDefault: z.boolean(),
    version: z.number().int().nonnegative(),
    statuses: z
      .array(
        objectSchema(mode, {
          id: z.uuid(),
          name: z.string().trim().min(1).max(100),
          colorToken: degradable(
            mode,
            syncStatusColorTokenSchema,
            "stone",
            "entity.status-catalog.colorToken"
          ),
          category: z.enum(["not_started", "in_progress", "complete"]),
          isDefault: z.boolean(),
          position: z.number().int().min(0).max(19)
        })
      )
      .max(20),
    createdAt: instantSchema,
    updatedAt: instantSchema
  });
}

const ENTITY_SCHEMA_FACTORIES = {
  list: syncListEntitySchemaFor,
  label: syncLabelEntitySchemaFor,
  "saved-view": syncSavedViewEntitySchemaFor,
  "planner-preferences": syncPlannerPreferencesEntitySchemaFor,
  "trashed-task": syncTrashedTaskEntitySchemaFor,
  attachment: syncAttachmentEntitySchemaFor,
  "status-catalog": syncStatusCatalogEntitySchemaFor
} satisfies Record<SyncEntityKind, (mode: SchemaMode) => z.ZodType>;

export type SyncEntityPayloads = {
  [Kind in SyncEntityKind]: z.output<ReturnType<(typeof ENTITY_SCHEMA_FACTORIES)[Kind]>>;
};

function entityUpsertSchemaFor<Kind extends SyncEntityKind>(mode: SchemaMode, kind: Kind) {
  return objectSchema(mode, {
    kind: z.literal("entity-upsert"),
    revision: revisionSchema,
    entityKind: z.literal(kind),
    entityId: z.uuid(),
    entity: ENTITY_SCHEMA_FACTORIES[kind](mode) as ReturnType<
      (typeof ENTITY_SCHEMA_FACTORIES)[Kind]
    >
  });
}

/**
 * Entity changes of one pull page. An unknown entity kind or change kind is
 * structural in a tolerant parse: a client applies only what it listed.
 *
 * Both levels discriminate before any entity schema runs. A plain union would
 * try each kind's schema in turn, and the presentation fallbacks of the kinds
 * it tried first would record degradations on another kind's entity, which
 * the replica reports as an available update.
 */
export function syncEntityChangeSchemaFor(mode: SchemaMode) {
  return z.discriminatedUnion("kind", [
    z.discriminatedUnion("entityKind", [
      entityUpsertSchemaFor(mode, "list"),
      entityUpsertSchemaFor(mode, "label"),
      entityUpsertSchemaFor(mode, "saved-view"),
      entityUpsertSchemaFor(mode, "planner-preferences"),
      entityUpsertSchemaFor(mode, "trashed-task"),
      entityUpsertSchemaFor(mode, "attachment"),
      entityUpsertSchemaFor(mode, "status-catalog")
    ]),
    objectSchema(mode, {
      kind: z.literal("entity-delete"),
      revision: revisionSchema,
      entityKind: z.enum(SYNC_ENTITY_KINDS),
      entityId: z.uuid()
    })
  ]);
}

export const syncEntityChangeSchema = syncEntityChangeSchemaFor("strict");
export type SyncEntityChange = z.infer<typeof syncEntityChangeSchema>;

/**
 * One page of an entity snapshot (ADR 0055, "Entity snapshots"). `revision`
 * is the snapshot revision: the owner head when the kind's first page was
 * read, which becomes the kind's floor once every page is applied. Each entry
 * carries the revision of its entity's latest recorded change ("0" when the
 * entity predates the entity log), so staging never replaces a newer row the
 * replica applied from a pull meanwhile. `next` is the item to send back in
 * `x-uredan-sync-entity-snapshot`, or null when the kind is complete. A page
 * whose `revision` differs from the staged one restarted the snapshot.
 */
function entitySnapshotPageSchemaFor<Kind extends SyncEntityKind>(mode: SchemaMode, kind: Kind) {
  return objectSchema(mode, {
    entityKind: z.literal(kind),
    revision: revisionSchema,
    entities: z.array(
      objectSchema(mode, {
        entityId: z.uuid(),
        revision: revisionSchema,
        entity: ENTITY_SCHEMA_FACTORIES[kind](mode) as ReturnType<
          (typeof ENTITY_SCHEMA_FACTORIES)[Kind]
        >
      })
    ),
    next: z.string().min(1).max(120).nullable()
  });
}

/** Discriminated by `entityKind`, for the reason `syncEntityChangeSchemaFor` gives. */
export function syncEntitySnapshotPageSchemaFor(mode: SchemaMode) {
  return z.discriminatedUnion("entityKind", [
    entitySnapshotPageSchemaFor(mode, "list"),
    entitySnapshotPageSchemaFor(mode, "label"),
    entitySnapshotPageSchemaFor(mode, "saved-view"),
    entitySnapshotPageSchemaFor(mode, "planner-preferences"),
    entitySnapshotPageSchemaFor(mode, "trashed-task"),
    entitySnapshotPageSchemaFor(mode, "attachment"),
    entitySnapshotPageSchemaFor(mode, "status-catalog")
  ]);
}

export const syncEntitySnapshotPageSchema = syncEntitySnapshotPageSchemaFor("strict");
export type SyncEntitySnapshotPage = z.infer<typeof syncEntitySnapshotPageSchema>;

/**
 * The fields every entity-addressed mutation carries (ADR 0055, "Protocol
 * evolution"): no `taskId`; a singleton entity uses the nil UUID. Track B
 * registers the first entity mutation kinds on this base.
 */
export const entityMutationBase = {
  schemaVersion: z.literal(PLANNER_SYNC_SCHEMA_VERSION),
  mutationId: z.uuid(),
  clientId: z.uuid(),
  clientSequence: revisionSchema,
  entityKind: z.string().regex(SYNC_ENTITY_KIND_PATTERN),
  entityId: z.uuid(),
  baseRevision: revisionSchema.nullable()
} as const;

/**
 * An entity mutation kind: its entity kind, a hyphen, and the operation, such as `list-create`
 * or `saved-view-set-archived` (ADR 0055, "Protocol evolution"). The prefix keeps every entity
 * kind apart from the task kinds, and the token fits the receipt pattern, so an older server
 * can still record it.
 */
export type SyncEntityMutationKind = `${SyncEntityKind}-${string}`;

const syncEntityMutationKindSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,39}$/)
  .refine((kind): kind is SyncEntityMutationKind =>
    SYNC_ENTITY_KINDS.some((entityKind) => kind.startsWith(`${entityKind}-`))
  );

/**
 * Any entity-addressed mutation as the sync plumbing sees it: the base and its kind. Each
 * registered kind's own schema validates the rest; the outbox, receipts, and rebase only need
 * the address.
 */
export const syncEntityMutationShapeSchema = z
  .object({
    ...entityMutationBase,
    entityKind: z.enum(SYNC_ENTITY_KINDS),
    kind: syncEntityMutationKindSchema
  })
  .refine(({ entityKind, kind }) => kind.startsWith(`${entityKind}-`), {
    message: "An entity mutation kind starts with its entity kind.",
    path: ["kind"]
  });
export type SyncEntityMutation = z.infer<typeof syncEntityMutationShapeSchema>;

/** True for a mutation addressed to an entity (ADR 0055) instead of a task. */
export function isSyncEntityMutation(mutation: object): mutation is SyncEntityMutation {
  const candidate = mutation as { entityKind?: unknown; entityId?: unknown; taskId?: unknown };
  return (
    typeof candidate.entityKind === "string" &&
    typeof candidate.entityId === "string" &&
    candidate.taskId === undefined
  );
}

/** The record an entity mutation addresses, in the outbox's `entityKey` form. */
export function syncEntityMutationKey(mutation: SyncEntityMutation): string {
  return `${mutation.entityKind}:${mutation.entityId}`;
}

/** Fields that let the server store a receipt for an entity mutation it cannot apply. */
export const syncEntityMutationReceiptIdentitySchema = z.object({
  mutationId: z.uuid(),
  clientId: z.uuid(),
  clientSequence: revisionSchema,
  entityKind: z.string().regex(SYNC_ENTITY_KIND_PATTERN),
  entityId: z.uuid()
});
