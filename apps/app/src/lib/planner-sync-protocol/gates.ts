import type { SyncEntityKind } from "./entity-sync";

/**
 * How a registered mutation kind is switched on (ADR 0055, "Feature advertisement" and
 * "Rollback"). Every kind in the registry declares one gate:
 *
 * - `baseline`: a revision-2 kind. Every build has always uploaded it, so it is always
 *   advertised, applied, and queued.
 * - `mutation-switch`: on while `UREDAN_SYNC_MUTATION_KINDS` lists it, such as Track C's
 *   `set-status`.
 * - `entity`: on while its entity kind is listed in `UREDAN_SYNC_ENTITY_KINDS`, such as Track B's
 *   `list-create` with `list`.
 *
 * A kind whose gate is closed is not advertised, so no client queues it. One a client queued
 * while it was open is left unsettled on the server, with no receipt and no conflict, until the
 * gate opens again.
 */
export type SyncMutationGate =
  | { readonly type: "baseline" }
  | { readonly type: "mutation-switch" }
  | { readonly type: "entity"; readonly entityKind: SyncEntityKind };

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

export function entitySyncMutationGate<Kind extends SyncEntityKind>(entityKind: Kind) {
  return Object.freeze({ type: "entity", entityKind } as const);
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
      return switches.entityKinds.includes(gate.entityKind);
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

/** The open kinds, in registry order: what the server advertises. */
export function openSyncMutationKinds(
  switches: SyncMutationGateSwitches,
  gates: SyncMutationGates
): string[] {
  return Object.keys(gates).filter((kind) => syncMutationKindOpen(kind, switches, gates));
}

/** The kinds `UREDAN_SYNC_MUTATION_KINDS` may list. */
export function switchedSyncMutationKinds(gates: SyncMutationGates): string[] {
  return Object.keys(gates).filter((kind) => gateOf(kind, gates)?.type === "mutation-switch");
}
