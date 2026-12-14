import { z } from "zod";

import { attachmentMutationSchemas, attachmentRecordKeys } from "./attachments";
import { captureMutationSchemas } from "./capture";
import { checklistMutationSchemas, checklistRecordKeys } from "./checklists";
import {
  labelEntityMutations,
  listEntityMutations,
  savedViewEntityMutations
} from "./entity-kinds";
import type { SyncEntityKind, SyncEntityMutationKind } from "./entity-sync";
import { fieldMutationSchemas, normalizeLegacyTimelinePatch } from "./fields";
import {
  BASELINE_SYNC_MUTATION_GATE,
  entitySyncMutationGate,
  SWITCHED_SYNC_MUTATION_GATE,
  switchedSyncMutationGate,
  type SyncMutationGate,
  type SyncMutationGates,
  type SyncMutationRecordKeys
} from "./gates";
import { labelMutationSchemas } from "./labels";
import { listLabelMutationSchemas } from "./list-labels";
import { organizationMutationSchemas } from "./organization";
import {
  organizationOrderMutationSchemas,
  organizationOrderRecordKeys
} from "./organization-order";
import { placementMutationSchemas } from "./placement";
import { statusMutationSchemas } from "./status";
import { restoreMutationSchemas, trashMutationSchemas } from "./trash";

/**
 * The one registry of sync mutation schemas. Each family module owns its
 * kinds; adding a family means adding its schemas here, its kinds to
 * `SYNC_MUTATION_KINDS`, and its handlers to the server registry.
 */
export const SYNC_MUTATION_SCHEMA_FAMILIES = {
  capture: captureMutationSchemas,
  fields: fieldMutationSchemas,
  placement: placementMutationSchemas,
  organization: organizationMutationSchemas,
  labels: labelMutationSchemas,
  trash: trashMutationSchemas,
  status: statusMutationSchemas,
  listLabels: listLabelMutationSchemas,
  checklists: checklistMutationSchemas,
  attachments: attachmentMutationSchemas,
  restore: restoreMutationSchemas,
  organizationOrder: organizationOrderMutationSchemas
} as const;

export const strictSyncMutationSchema = z.discriminatedUnion("kind", [
  ...captureMutationSchemas,
  ...fieldMutationSchemas,
  ...placementMutationSchemas,
  ...organizationMutationSchemas,
  ...labelMutationSchemas,
  ...trashMutationSchemas,
  ...statusMutationSchemas,
  ...listLabelMutationSchemas,
  ...checklistMutationSchemas,
  ...attachmentMutationSchemas,
  ...restoreMutationSchemas,
  ...organizationOrderMutationSchemas
]);

export const syncMutationSchema = z.preprocess(
  normalizeLegacyTimelinePatch,
  strictSyncMutationSchema
);

/** The mutation kinds this build can apply; anything else is settled as invalid. */
export const SYNC_MUTATION_KINDS = [
  "create",
  "patch",
  "set-completion",
  "correct-completed-timeline",
  "place",
  "assign-list",
  "set-labels",
  "delete",
  "set-status",
  "set-list-labels",
  "checklist-add",
  "checklist-reorder",
  "checklist-remove",
  "checklist-restore",
  "split-duration",
  "group-as-checklist",
  "add-attachment",
  "remove-attachment",
  "restore",
  "set-organization-order"
] as const satisfies readonly z.infer<typeof strictSyncMutationSchema>["kind"][];

/**
 * The revision-2 kinds, frozen. Every build has always uploaded them, so they stay advertised,
 * applied, and queued whatever the switches say. A kind added later never joins this list; it
 * declares its gate below instead.
 */
export const BASELINE_SYNC_MUTATION_KINDS = Object.freeze([
  "create",
  "patch",
  "set-completion",
  "correct-completed-timeline",
  "place",
  "assign-list",
  "set-labels",
  "delete"
] as const);

const CHECKLIST_SYNC_MUTATION_GATE = switchedSyncMutationGate({
  recordKeys: checklistRecordKeys
});

const ATTACHMENT_SYNC_MUTATION_GATE = switchedSyncMutationGate({
  recordKeys: attachmentRecordKeys
});

/**
 * One registered entity-addressed mutation kind (ADR 0055): the entity kind whose switch gates
 * it and, for a kind that writes more than the entity it addresses, the other records it writes.
 * Its schema, which extends `entityMutationBase` with a literal `kind` and `entityKind`, is
 * registered under the same family in `./entity-schemas`, which the Background Sync worker
 * never imports.
 *
 * `recordKeys` is fixed once a kind is registered: the server holds, and a client skips, the
 * records it names while the kind's gate is closed, so a later build that named other records
 * would order queued changes differently from the build that queued them. A kind that needs
 * other records is a new kind.
 */
export type SyncEntityMutationRegistration = {
  readonly kind: SyncEntityMutationKind;
  readonly entityKind: SyncEntityKind;
  readonly recordKeys?: SyncMutationRecordKeys;
};

export type SyncEntityMutationFamilies = Readonly<
  Record<string, readonly SyncEntityMutationRegistration[]>
>;

/** What the entity mutation families derive: the kinds and their gates. */
export function entityMutationRegistry(families: SyncEntityMutationFamilies) {
  const registrations = Object.values(families).flat();
  return {
    kinds: Object.freeze(registrations.map(({ kind }) => kind)) as readonly string[],
    gates: Object.fromEntries(
      registrations.map(({ kind, entityKind, recordKeys }) => [
        kind,
        entitySyncMutationGate(entityKind, recordKeys ? { recordKeys } : {})
      ])
    ) as SyncMutationGates
  };
}

/**
 * The registry of entity-addressed mutation kinds (ADR 0055), by family, like the task families
 * above. Track B registers the catalog family. Every registered kind gets an `entity` gate in
 * `SYNC_MUTATION_GATES`, open only while its entity kind and the kind itself are switched on, so
 * one gate decides its advertisement, its deferral on the server (parsed or not), and its
 * command route. Each family's schemas are registered under the same name in
 * `./entity-schemas`, which parses them for the server and pages; the Background Sync worker
 * imports these kinds and gates without the schemas.
 */
export const SYNC_ENTITY_MUTATION_FAMILIES: SyncEntityMutationFamilies = {
  // Track B step B1 (ADR 0055): Lists.
  lists: listEntityMutations,
  // Track B step B2 (ADR 0055): global and List-scoped labels.
  labels: labelEntityMutations,
  // Track B step B3 (ADR 0055): saved views.
  savedViews: savedViewEntityMutations
};

const entityMutations = entityMutationRegistry(SYNC_ENTITY_MUTATION_FAMILIES);

/** The entity mutation kinds this build can apply, in registry order. */
export const SYNC_ENTITY_MUTATION_KINDS: readonly string[] = entityMutations.kinds;

const TASK_SYNC_MUTATION_GATES = {
  create: BASELINE_SYNC_MUTATION_GATE,
  patch: BASELINE_SYNC_MUTATION_GATE,
  "set-completion": BASELINE_SYNC_MUTATION_GATE,
  "correct-completed-timeline": BASELINE_SYNC_MUTATION_GATE,
  place: BASELINE_SYNC_MUTATION_GATE,
  "assign-list": BASELINE_SYNC_MUTATION_GATE,
  "set-labels": BASELINE_SYNC_MUTATION_GATE,
  delete: BASELINE_SYNC_MUTATION_GATE,
  // Track C (ADRs 0032 and 0026, 2026-11-08 amendments).
  "set-status": SWITCHED_SYNC_MUTATION_GATE,
  "set-list-labels": SWITCHED_SYNC_MUTATION_GATE,
  // Track D (ADR 0034 amendment): each checklist kind is switched on on its own, and holds every
  // task it writes (`affectedTaskIds`) as well as the one it addresses.
  "checklist-add": CHECKLIST_SYNC_MUTATION_GATE,
  "checklist-reorder": CHECKLIST_SYNC_MUTATION_GATE,
  "checklist-remove": CHECKLIST_SYNC_MUTATION_GATE,
  "checklist-restore": CHECKLIST_SYNC_MUTATION_GATE,
  "split-duration": CHECKLIST_SYNC_MUTATION_GATE,
  "group-as-checklist": CHECKLIST_SYNC_MUTATION_GATE,
  // Track E (ADR 0056, "Upload queue"): each switched on on its own, and each holds its
  // attachment as well as the task it addresses.
  "add-attachment": ATTACHMENT_SYNC_MUTATION_GATE,
  "remove-attachment": ATTACHMENT_SYNC_MUTATION_GATE,
  // Track B step B4 (ADR 0055, "Task restore"): a task kind, open only while `trashed-task` is
  // switched on too, because a client queues it from the task's stored `trashed-task` row.
  restore: entitySyncMutationGate("trashed-task"),
  // Track B step B5 (ADR 0055, "Ordering keys"): a task kind behind its own switch. It also holds
  // the tasks its Planner mirror moves on the device.
  "set-organization-order": switchedSyncMutationGate({ recordKeys: organizationOrderRecordKeys })
} satisfies Record<(typeof SYNC_MUTATION_KINDS)[number], SyncMutationGate>;

/**
 * Each registered kind's gate (ADR 0055, "Feature advertisement"), in registry order: the task
 * kinds, then the entity kinds. A task kind added after revision 2 declares
 * `SWITCHED_SYNC_MUTATION_GATE` here; an entity kind gets `entitySyncMutationGate(entityKind)`
 * from its registration.
 */
export const SYNC_MUTATION_GATES: SyncMutationGates = Object.freeze({
  ...TASK_SYNC_MUTATION_GATES,
  ...entityMutations.gates
});
