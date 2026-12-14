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

/**
 * The label family, global and List-scoped, in registry order (Track B step B2). Each writes only
 * the label it addresses: a move's renumbered siblings and the tasks a field change bumps are the
 * server's, and every replica receives them as changes. A List-scoped create references its List,
 * which the replica's dependency rule holds it behind.
 */
export const labelEntityMutations = [
  { kind: "label-create", entityKind: "label" },
  { kind: "label-update", entityKind: "label" },
  { kind: "label-move", entityKind: "label" },
  { kind: "label-set-archived", entityKind: "label" }
] as const satisfies readonly SyncEntityMutationRegistration[];

/**
 * The saved-view family, in registry order (Track B step B3). Each writes only the view it
 * addresses: a move's renumbered siblings are the server's, and every replica receives them as
 * changes. A create or a definition update references the Lists and labels its filters name,
 * which the replica's dependency rule holds it behind.
 */
export const savedViewEntityMutations = [
  { kind: "saved-view-create", entityKind: "saved-view" },
  { kind: "saved-view-update", entityKind: "saved-view" },
  { kind: "saved-view-move", entityKind: "saved-view" },
  { kind: "saved-view-set-archived", entityKind: "saved-view" }
] as const satisfies readonly SyncEntityMutationRegistration[];
