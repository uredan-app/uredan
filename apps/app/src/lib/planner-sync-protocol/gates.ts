import type { SyncEntityKind } from "./entity-sync";

/**
 * Every record a raw mutation writes, as `task:<id>` or `<entityKind>:<id>` keys, computed from
 * the raw input because the gate decides before the mutation is parsed. A kind that writes more
 * than the record it addresses, such as a split that also creates a task, declares one with its
 * gate. It must not throw, and it reads untrusted input: return only the keys it can find.
 */
export type SyncMutationRecordKeys = (rawMutation: Readonly<Record<string, unknown>>) => unknown[];

/**
 * How a registered mutation kind is switched on (ADR 0055, "Feature advertisement" and
 * "Rollback"). Every kind in the registry declares one gate:
 *
 * - `baseline`: a revision-2 kind. Every build has always uploaded it, so it is always
 *   advertised, applied, and queued.
 * - `mutation-switch`: on while `UREDAN_SYNC_MUTATION_KINDS` lists it, such as Track C's
 *   `set-status`.
 * - `entity`: on while its entity kind is listed in `UREDAN_SYNC_ENTITY_KINDS` **and** the kind
 *   itself is listed in `UREDAN_SYNC_MUTATION_KINDS`, such as Track B's `list-create` with
 *   `list`. Reads turn on first; each write kind's turn-on is its own change.
 *
 * A kind whose gate is closed is not advertised, so no client queues it. One a client queued
 * while it was open is held on the server, with no receipt and no conflict, until the gate opens
 * again; a revision-3 client is told so with a `deferred` result.
 */
export type SyncMutationGate =
  | { readonly type: "baseline" }
  | { readonly type: "mutation-switch"; readonly recordKeys?: SyncMutationRecordKeys }
  | {
      readonly type: "entity";
      readonly entityKind: SyncEntityKind;
      readonly recordKeys?: SyncMutationRecordKeys;
    };

export type SyncMutationGates = Readonly<Record<string, SyncMutationGate>>;

/**
 * What is switched on. On the server: its environment. On a client: the server's
 * `x-uredan-sync-features` advertisement, which the server derived from the same gates.
 */
export type SyncMutationGateSwitches = {
  readonly mutationKinds: readonly string[];
  readonly entityKinds: readonly string[];
};

export const BASELINE_SYNC_MUTATION_GATE = Object.freeze({ type: "baseline" } as const);
export const SWITCHED_SYNC_MUTATION_GATE = Object.freeze({ type: "mutation-switch" } as const);

/** A `mutation-switch` gate for a kind that writes more records than it addresses. */
export function switchedSyncMutationGate(options: { recordKeys: SyncMutationRecordKeys }) {
  return Object.freeze({ type: "mutation-switch", recordKeys: options.recordKeys } as const);
}

export function entitySyncMutationGate<Kind extends SyncEntityKind>(
  entityKind: Kind,
  options: { recordKeys?: SyncMutationRecordKeys } = {}
) {
  return Object.freeze(
    options.recordKeys
      ? ({ type: "entity", entityKind, recordKeys: options.recordKeys } as const)
      : ({ type: "entity", entityKind } as const)
  );
}

const NOTHING_SWITCHED_ON: SyncMutationGateSwitches = Object.freeze({
  mutationKinds: [],
  entityKinds: []
});

function gateOf(kind: string, gates: SyncMutationGates): SyncMutationGate | undefined {
  return Object.hasOwn(gates, kind) ? gates[kind] : undefined;
}

/**
 * The one gate decision. The server's advertisement, the server's deferral, and the client's
 * command routing all call it. A kind this build has not registered is never open.
 */
export function syncMutationKindOpen(
  kind: string,
  switches: SyncMutationGateSwitches,
  gates: SyncMutationGates
): boolean {
  const gate = gateOf(kind, gates);
  if (gate === undefined) return false;
  switch (gate.type) {
    case "baseline":
      return true;
    case "mutation-switch":
      return switches.mutationKinds.includes(kind);
    case "entity":
      return (
        switches.entityKinds.includes(gate.entityKind) && switches.mutationKinds.includes(kind)
      );
  }
}

/** A registered kind that is open whatever is switched on: a revision-2 kind. */
export function syncMutationKindAlwaysOpen(kind: string, gates: SyncMutationGates): boolean {
  return syncMutationKindOpen(kind, NOTHING_SWITCHED_ON, gates);
}

/** A registered kind whose gate is closed under these switches. */
export function syncMutationKindSwitchedOff(
  kind: unknown,
  switches: SyncMutationGateSwitches,
  gates: SyncMutationGates
): boolean {
  return (
    typeof kind === "string" &&
    gateOf(kind, gates) !== undefined &&
    !syncMutationKindOpen(kind, switches, gates)
  );
}

/**
 * Whether a client may queue a kind under the server's last advertisement: a revision-2 kind
 * always; a later kind only while the server advertises it and that advertisement opens its
 * gate. Command routing and the replica's outbox both decide with this.
 */
export function syncMutationKindQueueable(
  kind: string,
  advertisement: SyncMutationGateSwitches | null | undefined,
  gates: SyncMutationGates
): boolean {
  if (syncMutationKindAlwaysOpen(kind, gates)) return true;
  return (
    advertisement !== null &&
    advertisement !== undefined &&
    advertisement.mutationKinds.includes(kind) &&
    syncMutationKindOpen(kind, advertisement, gates)
  );
}

/**
 * Whether a client may queue every kind of a family that turns on as one, such as the four
 * checklist item kinds, whose panel reads its items and children from one source: the replica
 * while it saves them, else the server. While any kind of the family is not queueable, every
 * command of the family keeps its online path, so a subset of the family changes nothing.
 */
export function syncMutationKindsQueueable(
  kinds: readonly string[],
  advertisement: SyncMutationGateSwitches | null | undefined,
  gates: SyncMutationGates
): boolean {
  return kinds.every((kind) => syncMutationKindQueueable(kind, advertisement, gates));
}

/** The open kinds, in registry order: what the server advertises. */
export function openSyncMutationKinds(
  switches: SyncMutationGateSwitches,
  gates: SyncMutationGates
): string[] {
  return Object.keys(gates).filter((kind) => syncMutationKindOpen(kind, switches, gates));
}

/** The kinds `UREDAN_SYNC_MUTATION_KINDS` may list: every kind that is not revision 2. */
export function switchedSyncMutationKinds(gates: SyncMutationGates): string[] {
  return Object.keys(gates).filter((kind) => {
    const type = gateOf(kind, gates)?.type;
    return type !== undefined && type !== "baseline";
  });
}

/** The record key of a task (ADR 0055, "Ordering and dependencies"). */
export function taskRecordKey(taskId: string): string {
  return `task:${taskId}`;
}

/** The record key of an entity (ADR 0055, "Ordering and dependencies"). */
export function entityRecordKey(entityKind: string, entityId: string): string {
  return `${entityKind}:${entityId}`;
}

/**
 * The record a raw mutation addresses: `entityKind:entityId` for an entity-addressed mutation
 * (ADR 0055), `task:<id>` for a task mutation, or null for input that names neither.
 */
export function syncMutationAddressKey(rawMutation: Readonly<Record<string, unknown>>) {
  if (typeof rawMutation.entityKind === "string" && typeof rawMutation.entityId === "string") {
    return entityRecordKey(rawMutation.entityKind, rawMutation.entityId);
  }
  return typeof rawMutation.taskId === "string" ? taskRecordKey(rawMutation.taskId) : null;
}

/**
 * Every record a raw mutation writes: the one it addresses, plus those its kind's gate declares.
 * The server holds all of them while it holds the mutation, and the client skips later changes
 * of any of them in the same sync, so no record overtakes a held change that writes it.
 */
export function syncMutationRecordKeys(
  rawMutation: Readonly<Record<string, unknown>>,
  gates: SyncMutationGates
): string[] {
  const keys = new Set<string>();
  const address = syncMutationAddressKey(rawMutation);
  if (address !== null) keys.add(address);
  const kind = rawMutation.kind;
  const gate = typeof kind === "string" ? gateOf(kind, gates) : undefined;
  if (gate && gate.type !== "baseline" && gate.recordKeys) {
    let declared: unknown[] = [];
    try {
      declared = gate.recordKeys(rawMutation);
    } catch {
      // Malformed input names no further records; the address still holds it in order.
    }
    for (const key of Array.isArray(declared) ? declared : []) {
      if (typeof key === "string" && key.length > 0) keys.add(key);
    }
  }
  return [...keys];
}

/*
 * ADR 0055, "Ordering and dependencies": which entities a mutation references besides the record
 * it addresses, and which mutations create an entity. The server holds a request's later
 * mutations behind a create it left unsettled or did not create, and the client holds queued
 * mutations behind a create that needs attention (`planner-replica/entity-dependencies`); both
 * read these, so they hold the same records. They live with the record keys above so the
 * Background Sync worker bundles no extra module for them.
 */

/** The fields the mapping reads, from a parsed mutation or a queued one. */
export type EntityReferenceMutation = {
  kind: unknown;
  entityKind?: unknown;
  listId?: unknown;
  labels?: unknown;
  label?: unknown;
  view?: unknown;
  values?: unknown;
};

/**
 * The records a mutation references besides the one it addresses: a task's List and labels,
 * a List-scoped label's List, and the Lists and labels a saved-view definition's filters name.
 */
export function referencedEntityKeys(mutation: EntityReferenceMutation): string[] {
  if (mutation.kind === "assign-list" && typeof mutation.listId === "string") {
    return [`list:${mutation.listId}`];
  }
  if (mutation.kind === "set-labels" && Array.isArray(mutation.labels)) {
    return mutation.labels.flatMap((label: unknown) =>
      typeof label === "object" &&
      label !== null &&
      typeof (label as { id?: unknown }).id === "string"
        ? [`label:${(label as { id: string }).id}`]
        : []
    );
  }
  if (mutation.kind === "set-list-labels") return listLabelReferences(mutation);
  if (mutation.kind === "label-create") return labelScopeReference(mutation);
  if (mutation.kind === "saved-view-create" || mutation.kind === "saved-view-update") {
    return definitionReferences(mutation);
  }
  return [];
}

/**
 * Track B: a saved-view create or definition update names the Lists and labels in its `list` and
 * `label` filters (`ids`). A rename carries no definition, so it references nothing.
 */
function definitionReferences(mutation: EntityReferenceMutation): string[] {
  const holder = (mutation.view ?? mutation.values) as { definition?: unknown } | undefined;
  const filters = (holder?.definition as { filters?: unknown } | undefined)?.filters;
  if (!Array.isArray(filters)) return [];
  return filters.flatMap((filter: unknown) => {
    const { field, ids } = (filter ?? {}) as { field?: unknown; ids?: unknown };
    if ((field !== "list" && field !== "label") || !Array.isArray(ids)) return [];
    return ids.filter((id): id is string => typeof id === "string").map((id) => `${field}:${id}`);
  });
}

/** Track B: a List-scoped label's create names its List. */
function labelScopeReference(mutation: EntityReferenceMutation): string[] {
  const label = mutation.label;
  if (typeof label !== "object" || label === null) return [];
  const listId = (label as { listId?: unknown }).listId;
  return typeof listId === "string" ? [`list:${listId}`] : [];
}

/** Track C: a List-label assignment names its List and that List's labels. */
function listLabelReferences(mutation: EntityReferenceMutation): string[] {
  const list = typeof mutation.listId === "string" ? [`list:${mutation.listId}`] : [];
  const labels = Array.isArray(mutation.labels)
    ? referencedEntityKeys({ kind: "set-labels", labels: mutation.labels })
    : [];
  return [...list, ...labels];
}

/**
 * An entity-addressed create: Track B's `list-create`, `label-create`, and `saved-view-create`.
 * A task `create` addresses a task, so it is not one.
 */
export function isEntityCreate(mutation: { kind: string; entityKind?: unknown }): boolean {
  return typeof mutation.entityKind === "string" && mutation.kind.endsWith("-create");
}
