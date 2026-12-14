import { describe, expect, it } from "vitest";

import { SYNC_ENTITY_KINDS, SYNC_MUTATION_KINDS } from "../planner-sync-protocol";
import { strictSyncMutationSchema, SYNC_MUTATION_SCHEMA_FAMILIES } from "./registry";

function kindOf(schema: { shape: { kind: { value: string } } }): string {
  return schema.shape.kind.value;
}

describe("sync mutation schema registry", () => {
  it("lists every kind of the discriminated union, in registry order", () => {
    expect(strictSyncMutationSchema.options.map(kindOf)).toEqual([...SYNC_MUTATION_KINDS]);
  });

  it("gives each kind to exactly one family", () => {
    const families = Object.entries(SYNC_MUTATION_SCHEMA_FAMILIES).flatMap(([family, schemas]) =>
      schemas.map((schema) => [kindOf(schema), family] as const)
    );
    expect(families).toEqual([
      ["create", "capture"],
      ["patch", "fields"],
      ["set-completion", "fields"],
      ["correct-completed-timeline", "fields"],
      ["place", "placement"],
      ["assign-list", "organization"],
      ["set-labels", "labels"],
      ["delete", "trash"],
      ["set-status", "status"],
      ["set-list-labels", "listLabels"],
      ["checklist-add", "checklists"],
      ["checklist-reorder", "checklists"],
      ["checklist-remove", "checklists"],
      ["checklist-restore", "checklists"],
      ["split-duration", "checklists"],
      ["group-as-checklist", "checklists"],
      ["add-attachment", "attachments"],
      ["remove-attachment", "attachments"],
      ["restore", "restore"],
      ["set-organization-order", "organizationOrder"]
    ]);
  });
});

describe("the task and entity kind namespaces (ADR 0055)", () => {
  it("names no task kind with an entity kind's prefix", () => {
    // An entity mutation kind is `<entity kind>-<operation>`, which keeps it apart from every
    // task kind. A task kind with such a prefix would read as entity-addressed, and the gate
    // table, which merges both by kind, would let an entity kind of the same name replace it.
    const clashes = SYNC_MUTATION_KINDS.flatMap((kind) =>
      SYNC_ENTITY_KINDS.filter((entityKind) => kind.startsWith(`${entityKind}-`)).map(
        (entityKind) => `${kind} (${entityKind})`
      )
    );
    expect(clashes).toEqual([]);
  });
});
