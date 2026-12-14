import { z } from "zod";

import {
  degradable,
  instantSchema,
  objectSchema,
  PLANNER_SYNC_SCHEMA_VERSION,
  revisionSchema,
  setDegradationSink,
  SYNC_ENTITY_KIND_PATTERN,
  type SchemaMode
} from "./planner-sync-protocol/primitives";
import {
  SYNC_ENTITY_KINDS,
  syncEntityChangeSchemaFor,
  syncEntitySnapshotPageSchemaFor,
  type SyncEntityMutation
} from "./planner-sync-protocol/entity-sync";
import { syncMutationSchema } from "./planner-sync-protocol/registry";
import { type syncTaskSchema, syncTaskSchemaFor } from "./planner-sync-protocol/task";

/**
 * The public sync wire contract. Mutation schemas live in per-family modules
 * under `planner-sync-protocol/` behind one registry; this entrypoint keeps
 * every name it exported before, so importers do not change.
 */
export {
  PLANNER_SYNC_SCHEMA_VERSION,
  SYNC_ENTITY_KIND_PATTERN
} from "./planner-sync-protocol/primitives";
export {
  BASELINE_SYNC_MUTATION_KINDS,
  SYNC_ENTITY_MUTATION_KINDS,
  SYNC_MUTATION_GATES,
  SYNC_MUTATION_KINDS,
  syncMutationSchema
} from "./planner-sync-protocol/registry";
// The entity mutation schemas are parsed only on the server and in pages: importing them here
// would put them in the Background Sync worker, which imports this entrypoint. Import
// `syncEntityMutationSchema` from `./planner-sync-protocol/entity-schemas` instead.
export {
  BASELINE_SYNC_MUTATION_GATE,
  entityRecordKey,
  entitySyncMutationGate,
  openSyncMutationKinds,
  SWITCHED_SYNC_MUTATION_GATE,
  switchedSyncMutationGate,
  switchedSyncMutationKinds,
  syncMutationAddressKey,
  syncMutationKindAlwaysOpen,
  syncMutationKindOpen,
  syncMutationKindQueueable,
  syncMutationKindsQueueable,
  syncMutationKindSwitchedOff,
  syncMutationRecordKeys,
  taskRecordKey,
  type SyncMutationGate,
  type SyncMutationGates,
  type SyncMutationGateSwitches,
  type SyncMutationRecordKeys
} from "./planner-sync-protocol/gates";
export { syncTaskPlacementSchema, syncTaskSchema } from "./planner-sync-protocol/task";
export {
  entityMutationBase,
  isSyncEntityKind,
  isSyncEntityMutation,
  syncEntityMutationKey,
  syncEntityMutationShapeSchema,
  type SyncEntityMutation,
  SYNC_ENTITY_KINDS,
  SYNC_SINGLETON_ENTITY_ID,
  syncEntityChangeSchema,
  syncEntityMutationReceiptIdentitySchema,
  syncEntitySnapshotPageSchema,
  type SyncEntityChange,
  type SyncEntityKind,
  type SyncEntityPayloads,
  type SyncEntitySnapshotPage
} from "./planner-sync-protocol/entity-sync";
export {
  formatSyncEntitySnapshotItem,
  formatSyncFeaturesHeader,
  parseSyncEntityKindsHeader,
  parseSyncEntitySnapshotHeader,
  parseSyncFeaturesHeader,
  PLANNER_SYNC_ENTITIES_HEADER,
  PLANNER_SYNC_ENTITY_SNAPSHOT_HEADER,
  PLANNER_SYNC_FEATURES_HEADER,
  PLANNER_SYNC_FEATURES_VERSION,
  type SyncEntitySnapshotPosition,
  type SyncEntitySnapshotRequest,
  type SyncFeatures
} from "./planner-sync-protocol/entity-headers";

export const PLANNER_SYNC_BATCH_LIMIT = 25;
export const PLANNER_SYNC_CHANGE_LIMIT = 100;
export const PLANNER_SYNC_MAX_REQUEST_BYTES = 384 * 1024;

/**
 * Additive protocol revision inside schema version 1. Revision 1 is every
 * browser that predates this header: it parses responses strictly and treats
 * any non-2xx answer as fatal. Revision 2 parses responses tolerantly, settles
 * per-mutation validation results, and understands typed recovery codes. Revision 3
 * (ADR 0055, Release C) negotiates entity kinds in headers, applies entity changes and
 * snapshots, and follows the feature advertisement.
 */
export const PLANNER_SYNC_CLIENT_REVISION = 3;
/**
 * The first client revision that can receive entity changes and continuations
 * that page inside a revision group's entity rows (ADR 0055). A server sends
 * `afterEntity` only to clients at or above it, because the continuation
 * schema is strict in every earlier browser.
 */
export const PLANNER_SYNC_ENTITY_CLIENT_REVISION = 3;
/**
 * The newest client revision this server understands; only a client above it is
 * treated as newer. The server announces `PLANNER_SYNC_CLIENT_REVISION`, the
 * revision this build's browser sends, in `x-uredan-sync-server`, so the two stay
 * separate constants: a server may accept a revision before its browser sends it.
 */
export const PLANNER_SYNC_SERVER_ACCEPTED_REVISION = 3;
/** The oldest client revision this server still serves. Raise only with a reload path. */
export const PLANNER_SYNC_MINIMUM_CLIENT_REVISION = 1;
export const PLANNER_SYNC_CLIENT_REVISION_HEADER = "x-uredan-sync-client";
export const PLANNER_SYNC_SERVER_REVISION_HEADER = "x-uredan-sync-server";
/**
 * Opaque identity of the change at the replica's cursor revision. A restored
 * database can reuse revision numbers; a different identity at the same
 * revision means the cursor belongs to another history and must reset.
 */
export const PLANNER_SYNC_CURSOR_ANCHOR_HEADER = "x-uredan-sync-cursor-anchor";
const CURSOR_ANCHOR_PATTERN = /^[a-f0-9]{32}$/;

export function parsePlannerSyncCursorAnchor(value: string | null | undefined): string | null {
  const anchor = value?.trim().toLowerCase() ?? "";
  return CURSOR_ANCHOR_PATTERN.test(anchor) ? anchor : null;
}
/** Typed, recoverable sync error codes carried in a non-2xx JSON body. */
export const PLANNER_SYNC_ERROR_CODES = {
  cursorReset: "cursor-reset",
  clientUpdateRequired: "client-update-required"
} as const;

const PROTOCOL_REVISION_PATTERN = /^[1-9]\d{0,5}$/;

/** A missing or malformed header identifies a legacy revision-1 browser. */
export function parsePlannerSyncProtocolRevision(value: string | null | undefined): number {
  return value && PROTOCOL_REVISION_PATTERN.test(value.trim()) ? Number(value.trim()) : 1;
}

/** Optional error detail; never a receipt or proof that earlier changes rolled back. */
export const plannerSyncFailureSchema = z
  .object({ phase: z.literal("mutation"), mutationId: z.uuid() })
  .strict();

/** Tolerant error envelope: newer servers may add fields and codes. */
export const plannerSyncErrorBodySchema = z.object({
  error: z.string().max(500).optional().catch(undefined),
  code: z.string().max(64).optional().catch(undefined),
  failure: z.unknown().optional()
});

/**
 * `afterTaskId` of a continuation positioned inside a group's entity rows.
 * Those rows follow all of the group's task rows, so the task position is
 * complete and the server ignores it.
 */
export const SYNC_CONTINUATION_ENTITY_TASK_ID = "00000000-0000-0000-0000-000000000000";

const syncContinuationSchema = z
  .object({
    revision: revisionSchema,
    afterTaskId: z.uuid(),
    /**
     * Revision 3 and later: the last entity row served from this revision
     * group. Only clients at `PLANNER_SYNC_ENTITY_CLIENT_REVISION` or above
     * receive it; servers accept it from any request, so a rollback to a
     * release that serves no entities still continues the group.
     */
    afterEntity: z
      .object({
        kind: z.string().regex(SYNC_ENTITY_KIND_PATTERN),
        id: z.uuid()
      })
      .strict()
      .optional()
  })
  .strict();

export const plannerSyncRequestSchema = z
  .object({
    schemaVersion: z.literal(PLANNER_SYNC_SCHEMA_VERSION),
    scopeToken: z.string().regex(/^[a-f0-9]{64}$/),
    cursor: revisionSchema.nullable(),
    continuation: syncContinuationSchema.nullable(),
    mutations: z.array(syncMutationSchema).max(PLANNER_SYNC_BATCH_LIMIT)
  })
  .strict()
  .refine(
    ({ continuation, mutations }) => continuation === null || mutations.length === 0,
    "A continued pull cannot upload mutations."
  );

/**
 * The server validates the request envelope strictly but each mutation on its
 * own, so one invalid or newer mutation cannot block the valid ones beside it.
 * Every item must still carry a mutation ID so its result can be addressed.
 */
export const plannerSyncRequestEnvelopeSchema = z
  .object({
    schemaVersion: z.literal(PLANNER_SYNC_SCHEMA_VERSION),
    scopeToken: z.string().regex(/^[a-f0-9]{64}$/),
    cursor: revisionSchema.nullable(),
    continuation: syncContinuationSchema.nullable(),
    mutations: z.array(z.looseObject({ mutationId: z.uuid() })).max(PLANNER_SYNC_BATCH_LIMIT)
  })
  .strict()
  .refine(
    ({ continuation, mutations }) => continuation === null || mutations.length === 0,
    "A continued pull cannot upload mutations."
  );

/** Fields that let the server store a receipt for a mutation it cannot apply. */
export const syncMutationReceiptIdentitySchema = z.object({
  mutationId: z.uuid(),
  clientId: z.uuid(),
  clientSequence: revisionSchema,
  taskId: z.uuid()
});

function syncChangeSchemaFor(mode: SchemaMode) {
  return z.discriminatedUnion("kind", [
    objectSchema(mode, {
      kind: z.literal("upsert"),
      revision: revisionSchema,
      task: syncTaskSchemaFor(mode)
    }),
    objectSchema(mode, {
      kind: z.literal("delete"),
      revision: revisionSchema,
      taskId: z.uuid()
    })
  ]);
}

export const syncChangeSchema = syncChangeSchemaFor("strict");

function syncMutationResultSchemaFor(mode: SchemaMode) {
  return z.discriminatedUnion("status", [
    objectSchema(mode, {
      mutationId: z.uuid(),
      status: z.enum(["applied", "duplicate"]),
      revision: revisionSchema.nullable()
    }),
    objectSchema(mode, {
      mutationId: z.uuid(),
      status: z.literal("conflict"),
      // An unknown conflict reason still settles as a reviewable conflict.
      reason: degradable(
        mode,
        z.enum(["changed-field", "deleted", "already-exists"]),
        "changed-field",
        "result.conflict.reason"
      ),
      fields: z.array(z.string().min(1).max(50)).max(10),
      serverTask: syncTaskSchemaFor(mode).nullable()
    }),
    objectSchema(mode, {
      mutationId: z.uuid(),
      status: z.literal("rejected"),
      // An unknown rejection is still permanent; describe it generically.
      reason: degradable(
        mode,
        z.enum(["read-only", "not-found", "invalid"]),
        "invalid",
        "result.rejected.reason"
      )
    })
  ]);
}

export const syncMutationResultSchema = syncMutationResultSchemaFor("strict");

/**
 * A mutation the server holds because its kind's gate is closed there, or because an earlier
 * held change writes the same record (ADR 0055, "Rollback"). Only a revision-3 client receives
 * it. It is not a settlement: the change stays queued, without an error or backoff, and the
 * client uploads the records behind it in the same sync.
 */
function syncDeferredMutationResultSchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    mutationId: z.uuid(),
    status: z.literal("deferred"),
    reason: degradable(mode, z.enum(["gate-closed"]), "gate-closed", "result.deferred.reason")
  });
}

export const syncDeferredMutationResultSchema = syncDeferredMutationResultSchemaFor("strict");

const entitlementStateSchema = z.enum(["trialing", "active", "past_due", "expired", "read_only"]);

function plannerSyncResponseSchemaFor<State extends z.ZodType<string>>(
  mode: SchemaMode,
  entitlementState: State
) {
  return objectSchema(mode, {
    schemaVersion: z.literal(PLANNER_SYNC_SCHEMA_VERSION),
    results: z.array(syncMutationResultSchemaFor(mode)),
    changes: z.array(syncChangeSchemaFor(mode)).max(PLANNER_SYNC_CHANGE_LIMIT),
    cursor: revisionSchema,
    continuation: syncContinuationSchema.nullable(),
    hasMore: z.boolean(),
    serverNow: instantSchema,
    entitlement: objectSchema(mode, {
      state: entitlementState,
      canWrite: z.boolean(),
      writeEndsAt: instantSchema.nullable()
    })
  });
}

export const plannerSyncResponseSchema = plannerSyncResponseSchemaFor(
  "strict",
  entitlementStateSchema
);
// `canWrite` is the entitlement authority; an unknown state only relabels it.
const tolerantPlannerSyncResponseSchema = plannerSyncResponseSchemaFor(
  "tolerant",
  z.string().max(64)
);

/**
 * The response a revision-3 client receives (ADR 0055, Release B): entity
 * changes for the kinds it listed share `changes` with task changes, and an
 * `entitySnapshots` field carries the snapshot pages it asked for. Earlier
 * clients keep `plannerSyncResponseSchema`; the server never sends them either.
 */
function plannerSyncEntityResponseSchemaFor<State extends z.ZodType<string>>(
  mode: SchemaMode,
  entitlementState: State
) {
  return plannerSyncResponseSchemaFor(mode, entitlementState).extend({
    results: z.array(
      z.union([syncMutationResultSchemaFor(mode), syncDeferredMutationResultSchemaFor(mode)])
    ),
    changes: z
      .array(z.union([syncChangeSchemaFor(mode), syncEntityChangeSchemaFor(mode)]))
      .max(PLANNER_SYNC_CHANGE_LIMIT),
    entitySnapshots: z
      .array(syncEntitySnapshotPageSchemaFor(mode))
      .max(SYNC_ENTITY_KINDS.length)
      .optional()
  });
}

export const plannerSyncEntityResponseSchema = plannerSyncEntityResponseSchemaFor(
  "strict",
  entitlementStateSchema
);
const tolerantPlannerSyncEntityResponseSchema = plannerSyncEntityResponseSchemaFor(
  "tolerant",
  z.string().max(64)
);

export type PlannerSyncResponseParseResult =
  | {
      status: "compatible";
      response: PlannerSyncResponse;
      /** Presentation fields that fell back because this build does not know their value. */
      degraded: string[];
    }
  | {
      /** A structural value this build cannot apply, such as a new change kind. */
      status: "incompatible";
      issueCount: number;
    };

/**
 * Parses a sync response the way a deployed browser must: unknown object keys
 * are ignored, unknown presentation values fall back, and anything this build
 * cannot apply is reported as incompatible instead of throwing.
 */
export function parsePlannerSyncResponse(value: unknown): PlannerSyncResponseParseResult {
  return parseTolerantly<PlannerSyncResponse>(tolerantPlannerSyncResponseSchema, value);
}

export type PlannerSyncEntityResponseParseResult =
  | { status: "compatible"; response: PlannerSyncEntityResponse; degraded: string[] }
  | { status: "incompatible"; issueCount: number };

/** `parsePlannerSyncResponse` for a revision-3 client, which also applies entity changes. */
export function parsePlannerSyncEntityResponse(
  value: unknown
): PlannerSyncEntityResponseParseResult {
  return parseTolerantly<PlannerSyncEntityResponse>(tolerantPlannerSyncEntityResponseSchema, value);
}

/**
 * The tolerant parse both response revisions share. Each schema's output has
 * the `Response` shape once an unknown entitlement state is relabelled.
 */
function parseTolerantly<Response>(
  schema: z.ZodType,
  value: unknown
):
  | { status: "compatible"; response: Response; degraded: string[] }
  | { status: "incompatible"; issueCount: number } {
  const degraded: string[] = [];
  setDegradationSink(degraded);
  try {
    let parsed: ReturnType<typeof schema.safeParse>;
    try {
      parsed = schema.safeParse(value);
    } catch {
      // A refinement that throws is still an unreadable response, never a crash.
      return { status: "incompatible", issueCount: 1 };
    }
    if (!parsed.success) {
      return { status: "incompatible", issueCount: parsed.error.issues.length };
    }
    const data = parsed.data as { entitlement: { state: string; canWrite: boolean } };
    const entitlement = data.entitlement;
    const state = entitlementStateSchema.safeParse(entitlement.state);
    if (!state.success) degraded.push("entitlement.state");
    return {
      status: "compatible",
      response: {
        ...data,
        entitlement: {
          ...entitlement,
          state: state.success ? state.data : entitlement.canWrite ? "active" : "read_only"
        }
      } as Response,
      degraded: [...new Set(degraded)].sort()
    };
  } finally {
    setDegradationSink(null);
  }
}

export type SyncTask = z.infer<typeof syncTaskSchema>;
export type SyncMutation = z.infer<typeof syncMutationSchema>;
/** Any mutation the replica queues: task-addressed, or entity-addressed (ADR 0055). */
export type PlannerSyncMutation = SyncMutation | SyncEntityMutation;
/** The request the replica sends; its queue may hold entity mutations next to task ones. */
export type PlannerSyncRequest = Omit<z.infer<typeof plannerSyncRequestSchema>, "mutations"> & {
  mutations: PlannerSyncMutation[];
};
export type PlannerSyncRequestEnvelope = z.infer<typeof plannerSyncRequestEnvelopeSchema>;
export type SyncChange = z.infer<typeof syncChangeSchema>;
export type SyncMutationResult = z.infer<typeof syncMutationResultSchema>;
export type SyncDeferredMutationResult = z.infer<typeof syncDeferredMutationResultSchema>;
export type PlannerSyncResponse = z.infer<typeof plannerSyncResponseSchema>;
export type PlannerSyncEntityResponse = z.infer<typeof plannerSyncEntityResponseSchema>;
export type SyncContinuation = z.infer<typeof syncContinuationSchema>;
export type SyncRevision = z.infer<typeof revisionSchema>;
export type {
  listCreateMutationSchema,
  listMoveMutationSchema,
  listSetArchivedMutationSchema,
  listUpdateMutationSchema,
  ListMutation
} from "./planner-sync-protocol/entities";
export type {
  labelCreateMutationSchema,
  labelMoveMutationSchema,
  labelSetArchivedMutationSchema,
  labelUpdateMutationSchema,
  LabelMutation
} from "./planner-sync-protocol/entities";
export type {
  savedViewCreateMutationSchema,
  savedViewMoveMutationSchema,
  savedViewSetArchivedMutationSchema,
  savedViewUpdateMutationSchema,
  SavedViewMutation
} from "./planner-sync-protocol/entities";
