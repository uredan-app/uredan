import { describe, expect, it } from "vitest";

import {
  labelRetryLabels,
  parseLabelEdit,
  planLabelRetry,
  type LabelEdit,
  type LabelRetryLabel,
  type LabelRetryList
} from "./label-retry";
import { PLANNER_SYNC_SCHEMA_VERSION } from "./primitives";

/**
 * The label Retry plan (ADR 0055, Track B step B2) that Review and the replica's rebuilder both
 * run: the owner's same intent over the label as this device shows it now, or why it cannot be.
 */

const [deep, errands, home, archivedLabel] = [1, 2, 3, 4].map(
  (suffix) => `b0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string, string, string];
const work = "a0000000-0000-4000-8000-000000000001";

function label(id: string, values: Partial<LabelRetryLabel> = {}): LabelRetryLabel {
  return {
    id,
    listId: null,
    name: "Deep work",
    normalizedName: "deep work",
    icon: null,
    colorToken: "teal",
    sortKey: null,
    archived: false,
    revision: "6",
    ...values
  };
}

function labels(...values: LabelRetryLabel[]): Map<string, LabelRetryLabel> {
  return new Map(values.map((value) => [value.id, value]));
}

const base = {
  schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
  mutationId: "c0000000-0000-4000-8000-000000000001",
  clientId: "d0000000-0000-4000-8000-000000000001",
  clientSequence: "4",
  entityKind: "label",
  entityId: deep,
  baseRevision: "3"
} as const;

function edit(values: Record<string, unknown>): LabelEdit {
  const parsed = parseLabelEdit({ ...base, ...values });
  expect(parsed).not.toBeNull();
  return parsed!;
}

const rename = edit({
  kind: "label-update",
  values: { name: "Focus", colorToken: "rose" },
  expected: { name: "Deep work", colorToken: "teal" }
});

describe("parseLabelEdit", () => {
  it("reads label updates, moves, and archives, and nothing else", () => {
    expect(rename.kind).toBe("label-update");
    expect(
      edit({
        kind: "label-move",
        afterId: null,
        beforeId: errands,
        sortKey: 0,
        previousSortKey: null
      }).kind
    ).toBe("label-move");
    expect(edit({ kind: "label-set-archived", archived: true, previousArchived: false }).kind).toBe(
      "label-set-archived"
    );
    expect(
      parseLabelEdit({
        ...base,
        baseRevision: null,
        kind: "label-create",
        label: { listId: null, name: "Focus", icon: null, colorToken: "teal" }
      })
    ).toBeNull();
    expect(parseLabelEdit({ ...base, entityKind: "list", kind: "list-update" })).toBeNull();
    expect(parseLabelEdit({ ...base, kind: "label-update", values: {}, expected: {} })).toBeNull();
    expect(parseLabelEdit(null)).toBeNull();
  });
});

describe("labelRetryLabels", () => {
  it("reads each projected label with its revision", () => {
    const entity = {
      id: deep,
      listId: work,
      name: "Deep work",
      normalizedName: "deep work",
      icon: "brain",
      colorToken: "teal",
      sortKey: 2048,
      archivedAt: "2026-12-01T09:00:00.000Z",
      hasCustomIcon: false,
      version: 2,
      createdAt: "2026-12-01T09:00:00.000Z",
      updatedAt: "2026-12-01T09:00:00.000Z"
    };
    expect(labelRetryLabels([{ id: deep, entity, revision: null }]).get(deep)).toEqual({
      id: deep,
      listId: work,
      name: "Deep work",
      normalizedName: "deep work",
      icon: "brain",
      colorToken: "teal",
      sortKey: 2048,
      archived: true,
      revision: null
    });
  });
});

describe("planLabelRetry", () => {
  it("queues the same values again, expecting the label's current ones", () => {
    const plan = planLabelRetry(rename, labels(label(deep, { name: "Studio" })), null);
    expect(plan).toEqual({
      kind: "queue",
      mutation: {
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        entityKind: "label",
        entityId: deep,
        baseRevision: "6",
        kind: "label-update",
        values: { name: "Focus", colorToken: "rose" },
        expected: { name: "Studio", colorToken: "teal" }
      }
    });
  });

  it("clears an update the label already shows", () => {
    const shown = label(deep, { name: "Focus", normalizedName: "focus", colorToken: "rose" });
    expect(planLabelRetry(rename, labels(shown), null)).toEqual({ kind: "unchanged" });
  });

  it("refuses a rename to a name another label has, in any scope or archived", () => {
    for (const other of [
      label(errands, { name: "focus", normalizedName: "focus", listId: work }),
      label(errands, { name: "FOCUS", normalizedName: "focus", archived: true })
    ]) {
      expect(planLabelRetry(rename, labels(label(deep), other), null)).toEqual({
        kind: "refused",
        reason: "name-taken"
      });
    }
    // The label's own name, in another case, is not taken.
    const recase = edit({
      kind: "label-update",
      values: { name: "DEEP WORK" },
      expected: { name: "Deep work" }
    });
    expect(planLabelRetry(recase, labels(label(deep)), null).kind).toBe("queue");
  });

  it("queues the same move between the same neighbours, keyed as the server keys it", () => {
    const move = edit({
      kind: "label-move",
      afterId: errands,
      beforeId: home,
      sortKey: 1536,
      previousSortKey: 4096
    });
    const keyed = planLabelRetry(
      move,
      labels(
        label(errands, { name: "Errands", normalizedName: "errands", sortKey: 1024 }),
        label(home, { name: "Home", normalizedName: "home", sortKey: 2048 }),
        label(deep, { sortKey: 8192 })
      ),
      null
    );
    expect(keyed).toEqual({
      kind: "queue",
      mutation: expect.objectContaining({
        kind: "label-move",
        baseRevision: "6",
        afterId: errands,
        beforeId: home,
        sortKey: 1536,
        previousSortKey: 8192
      })
    });

    // A scope without keys is renumbered: the label takes its new position's key.
    const unkeyed = planLabelRetry(
      move,
      labels(
        label(errands, { name: "Errands", normalizedName: "errands" }),
        label(home, { name: "Home", normalizedName: "home" }),
        label(deep, { name: "Zen", normalizedName: "zen" })
      ),
      null
    );
    expect(unkeyed).toMatchObject({
      kind: "queue",
      mutation: { sortKey: 2048, previousSortKey: null }
    });
  });

  it("orders a move only among its own scope's active labels", () => {
    const move = edit({
      kind: "label-move",
      afterId: null,
      beforeId: errands,
      sortKey: 0,
      previousSortKey: null
    });
    const plan = planLabelRetry(
      move,
      labels(
        label(deep, { listId: work, sortKey: 2048 }),
        label(errands, { listId: work, name: "Errands", normalizedName: "errands", sortKey: 1024 }),
        label(home, { name: "Home", normalizedName: "home", sortKey: 100 }),
        label(archivedLabel, { listId: work, normalizedName: "a", sortKey: 10, archived: true })
      ),
      new Map<string, LabelRetryList>([[work, { archived: false }]])
    );
    expect(plan).toMatchObject({ kind: "queue", mutation: { sortKey: 0 } });
  });

  it("clears a move to where the label already is, and moves an archived label", () => {
    const move = edit({
      kind: "label-move",
      afterId: errands,
      beforeId: null,
      sortKey: 2048,
      previousSortKey: 1024
    });
    const errandsLabel = label(errands, {
      name: "Errands",
      normalizedName: "errands",
      sortKey: 1024
    });
    expect(
      planLabelRetry(move, labels(errandsLabel, label(deep, { sortKey: 2048 })), null)
    ).toEqual({ kind: "unchanged" });
    expect(
      planLabelRetry(
        move,
        labels(errandsLabel, label(deep, { sortKey: 2048, archived: true })),
        null
      )
    ).toMatchObject({ kind: "queue", mutation: { sortKey: 2048 } });
  });

  it("queues the same archive again, and clears one the label already shows", () => {
    const archive = edit({ kind: "label-set-archived", archived: true, previousArchived: false });
    expect(planLabelRetry(archive, labels(label(deep)), null)).toEqual({
      kind: "queue",
      mutation: expect.objectContaining({
        kind: "label-set-archived",
        baseRevision: "6",
        archived: true,
        previousArchived: false
      })
    });
    expect(planLabelRetry(archive, labels(label(deep, { archived: true })), null)).toEqual({
      kind: "unchanged"
    });
  });

  it("refuses a removed or unsynced label", () => {
    expect(planLabelRetry(rename, labels(), null)).toEqual({ kind: "refused", reason: "removed" });
    expect(planLabelRetry(rename, labels(label(deep, { revision: null })), null)).toEqual({
      kind: "refused",
      reason: "not-synced"
    });
  });

  it("refuses any change to a List-scoped label whose List is archived or gone", () => {
    const inWork = labels(label(deep, { listId: work }));
    expect(planLabelRetry(rename, inWork, new Map([[work, { archived: true }]]))).toEqual({
      kind: "refused",
      reason: "list-archived"
    });
    expect(planLabelRetry(rename, inWork, new Map())).toEqual({
      kind: "refused",
      reason: "list-missing"
    });
    // Without the Lists this device shows, the server checks the List.
    expect(planLabelRetry(rename, inWork, null).kind).toBe("queue");
    // A global label never reads them.
    expect(planLabelRetry(rename, labels(label(deep)), new Map()).kind).toBe("queue");
  });
});
