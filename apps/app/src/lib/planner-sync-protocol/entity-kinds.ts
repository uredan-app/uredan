import type { SyncEntityMutationRegistration } from "./registry";

/**
 * The registered entity mutation kinds (ADR 0055), without their schemas. The registry derives
 * each kind's gate from these, and the Background Sync worker imports the registry; it uploads
 * queued changes as stored and never parses one, so the schemas (`./entities`, parsed through
 * `./entity-schemas`) stay out of its bundle.
 */

/**
 * The List family, in registry order (Track B step B1). Each writes only the List it addresses:
 * a move's renumbered siblings are the server's, and every replica receives them as changes.
 */
export const listEntityMutations = [
  { kind: "list-create", entityKind: "list" },
  { kind: "list-update", entityKind: "list" },
  { kind: "list-move", entityKind: "list" },
  { kind: "list-set-archived", entityKind: "list" }
] as const satisfies readonly SyncEntityMutationRegistration[];
