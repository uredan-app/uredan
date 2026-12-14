import { describe, expect, it } from "vitest";

import {
  nameCollision,
  rebasedOwnRename,
  renameRefusal,
  renamedCreate,
  renamedCreateOrderKey,
  repointedLabelReferences,
  takenNameCreate,
  type NameCollisionEntity,
  type TakenNameCreate
} from "./entity-name-collision";

const created = "c0000000-0000-4000-8000-000000000001";
const existing = "c0000000-0000-4000-8000-000000000002";
const other = "c0000000-0000-4000-8000-000000000003";
const work = "a0000000-0000-4000-8000-000000000001";
const home = "a0000000-0000-4000-8000-000000000002";

function entity(overrides: Partial<NameCollisionEntity> = {}): NameCollisionEntity {
  return {
    id: existing,
    name: "Calls",
    normalizedName: "calls",
    archived: false,
    revision: "3",
    listId: null,
    ...overrides
  };
}

const globalLabel: TakenNameCreate = {
  kind: "label-create",
  entityId: created,
  name: "calls ",
  listId: null
};

describe("the name collision of a refused create (B3b)", () => {
  it("reads only label and saved-view creates", () => {
    expect(
      takenNameCreate({
        kind: "label-create",
        entityId: created,
        label: { listId: work, name: "Calls" }
      })
    ).toEqual({ kind: "label-create", entityId: created, name: "Calls", listId: work });
    expect(
      takenNameCreate({ kind: "saved-view-create", entityId: created, view: { name: "Focus" } })
    ).toEqual({ kind: "saved-view-create", entityId: created, name: "Focus" });
    expect(takenNameCreate({ kind: "list-create", entityId: created, list: { name: "A" } })).toBe(
      null
    );
    expect(takenNameCreate({ kind: "label-update", entityId: created })).toBe(null);
  });

  it("is usable for an active label on the server in the same scope, by the server's name rule", () => {
    expect(
      nameCollision(globalLabel, [entity({ name: "CALLS", normalizedName: "calls" })])
    ).toEqual({ kind: "usable", existing: expect.objectContaining({ id: existing }) });
    expect(nameCollision({ ...globalLabel, listId: work }, [entity({ listId: work })])?.kind).toBe(
      "usable"
    );
  });

  it("is archived, queued, or in another scope where only Rename can keep the create", () => {
    expect(nameCollision(globalLabel, [entity({ archived: true })])?.kind).toBe("archived");
    expect(nameCollision(globalLabel, [entity({ revision: null })])?.kind).toBe("queued");
    expect(nameCollision(globalLabel, [entity({ listId: work })])?.kind).toBe("other-scope");
    expect(nameCollision({ ...globalLabel, listId: work }, [entity()])?.kind).toBe("other-scope");
    expect(nameCollision({ ...globalLabel, listId: work }, [entity({ listId: home })])?.kind).toBe(
      "other-scope"
    );
  });

  it("is null when only the create's own identity has the name, or nothing does", () => {
    expect(nameCollision(globalLabel, [entity({ id: created })])).toBeNull();
    expect(nameCollision(globalLabel, [entity({ normalizedName: "errands" })])).toBeNull();
    expect(nameCollision(globalLabel, [])).toBeNull();
  });

  it("refuses a Rename the server would refuse, in its words", () => {
    const catalog = [entity(), entity({ id: other, name: "Errands", normalizedName: "errands" })];
    expect(renameRefusal(globalLabel, "  ", catalog)).toBe(
      "A label name must have 1 to 100 characters."
    );
    expect(renameRefusal(globalLabel, "x".repeat(101), catalog)).toBe(
      "A label name must have 1 to 100 characters."
    );
    expect(renameRefusal(globalLabel, " errands", catalog)).toBe(
      "A label with that name already exists."
    );
    // An archived label or one in another List has its name too.
    expect(
      renameRefusal(globalLabel, "Errands", [
        entity({ id: other, archived: true, listId: work, normalizedName: "errands" })
      ])
    ).toBe("A label with that name already exists.");
    expect(
      renameRefusal(
        { kind: "saved-view-create", entityId: created, name: "Focus" },
        "calls",
        catalog
      )
    ).toBe("A saved view with that name already exists.");
    expect(renameRefusal(globalLabel, "Clients", catalog)).toBeNull();
  });

  it("renames the create, and rebases only a queued rename of it that expected the refused name", () => {
    const create = {
      kind: "label-create",
      entityId: created,
      label: { listId: null, name: "Calls", icon: null, colorToken: "teal" }
    };
    expect(renamedCreate(create, " Clients ")).toEqual({
      ...create,
      label: { ...create.label, name: "Clients" }
    });
    expect(
      renamedCreate(
        { kind: "saved-view-create", view: { name: "Focus", definition: {}, sortKey: 1 } },
        "Deep"
      )
    ).toEqual({ kind: "saved-view-create", view: { name: "Deep", definition: {}, sortKey: 1 } });

    const refused = { ...globalLabel, name: "Calls" };
    const rename = {
      kind: "label-update",
      entityId: created,
      values: { name: "Phone" },
      expected: { name: "Calls" }
    };
    expect(rebasedOwnRename(rename, refused, "Clients")).toEqual({
      ...rename,
      expected: { name: "Clients" }
    });
    // A later rename expected the earlier one's name; a color change expects no name.
    expect(rebasedOwnRename({ ...rename, expected: { name: "Phone" } }, refused, "Clients")).toBe(
      null
    );
    expect(
      rebasedOwnRename(
        { ...rename, values: { colorToken: "rose" }, expected: { colorToken: "teal" } },
        refused,
        "Clients"
      )
    ).toBe(null);
    expect(rebasedOwnRename({ ...rename, entityId: other }, refused, "Clients")).toBe(null);
  });
});

describe("Use existing's re-pointing (B3b)", () => {
  const target = { id: existing, name: "Calls" };

  it("points task labels and List labels at the existing label, once, with its name", () => {
    expect(
      repointedLabelReferences(
        {
          kind: "set-labels",
          labels: [
            { id: other, name: "Errands" },
            { id: created, name: "calls" }
          ],
          previousLabelIds: [other]
        },
        created,
        target
      )
    ).toEqual({
      kind: "set-labels",
      labels: [
        { id: other, name: "Errands" },
        { id: existing, name: "Calls" }
      ],
      previousLabelIds: [other]
    });
    // A task that already has the existing label keeps it once, in both the change and its base.
    expect(
      repointedLabelReferences(
        {
          kind: "set-list-labels",
          listId: work,
          labels: [
            { id: existing, name: "Calls" },
            { id: created, name: "calls" }
          ],
          previousLabelIds: [created, existing]
        },
        created,
        target
      )
    ).toMatchObject({ labels: [{ id: existing, name: "Calls" }], previousLabelIds: [existing] });
  });

  it("points a saved view's label filters at it, in a create and in both sides of an update", () => {
    const definition = {
      filters: [
        { field: "label", ids: [created, existing] },
        { field: "list", ids: [created] },
        { field: "status", values: ["open"] }
      ]
    };
    const repointed = {
      filters: [
        { field: "label", ids: [existing] },
        { field: "list", ids: [created] },
        { field: "status", values: ["open"] }
      ]
    };
    expect(
      repointedLabelReferences(
        { kind: "saved-view-create", view: { name: "Focus", definition, sortKey: 1 } },
        created,
        target
      )
    ).toEqual({
      kind: "saved-view-create",
      view: { name: "Focus", definition: repointed, sortKey: 1 }
    });
    expect(
      repointedLabelReferences(
        {
          kind: "saved-view-update",
          values: { definition: { filters: [] } },
          expected: { definition }
        },
        created,
        target
      )
    ).toEqual({
      kind: "saved-view-update",
      values: { definition: { filters: [] } },
      expected: { definition: repointed }
    });
  });

  it("points a split copy's labels at it, once, and keeps the rest of the split", () => {
    const split = {
      kind: "split-duration",
      taskId: other,
      createdTaskId: home,
      created: {
        title: "Call the plumber",
        listId: null,
        labels: [
          { id: existing, name: "Calls" },
          { id: created, name: "calls" },
          { id: other, name: "Errands" }
        ]
      },
      affectedTaskIds: [home]
    };
    expect(repointedLabelReferences(split, created, target)).toEqual({
      ...split,
      created: {
        ...split.created,
        labels: [
          { id: existing, name: "Calls" },
          { id: other, name: "Errands" }
        ]
      }
    });
    expect(
      repointedLabelReferences(
        { ...split, created: { ...split.created, labels: [{ id: other, name: "Errands" }] } },
        created,
        target
      )
    ).toBeNull();
  });

  it("leaves every change that does not name the label", () => {
    expect(
      repointedLabelReferences(
        { kind: "set-labels", labels: [{ id: other, name: "Errands" }], previousLabelIds: [] },
        created,
        target
      )
    ).toBeNull();
    expect(
      repointedLabelReferences(
        {
          kind: "saved-view-update",
          values: { name: "Deep" },
          expected: { name: "Focus" }
        },
        created,
        target
      )
    ).toBeNull();
    expect(repointedLabelReferences({ kind: "patch", title: created }, created, target)).toBeNull();
    expect(
      repointedLabelReferences({ kind: "assign-list", listId: created }, created, target)
    ).toBeNull();
  });
});

describe("Rename's queue position (B3b)", () => {
  const key = (sequence: number) => String(sequence).padStart(30, "0");

  it("is the last free position before the first waiting change", () => {
    expect(renamedCreateOrderKey(key(12), new Set([key(12), key(14)]), key(20))).toBe(key(11));
    // Queued and set-aside records keep their positions.
    expect(renamedCreateOrderKey(key(12), new Set([key(11), key(10), key(12)]), key(20))).toBe(
      key(9)
    );
  });

  it("orders before the waiting changes however long the key, and appends when nothing waits", () => {
    expect(renamedCreateOrderKey(key(100), new Set([key(100)]), key(120)) < key(100)).toBe(true);
    expect(renamedCreateOrderKey(null, new Set([key(1)]), key(7))).toBe(key(7));
  });

  it("refuses when no position is free before the first waiting change", () => {
    expect(() => renamedCreateOrderKey(key(2), new Set([key(1), key(2)]), key(3))).toThrow(
      "No queue position is free"
    );
  });
});
