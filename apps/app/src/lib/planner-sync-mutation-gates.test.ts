import { describe, expect, it } from "vitest";

import {
  BASELINE_SYNC_MUTATION_GATE,
  BASELINE_SYNC_MUTATION_KINDS,
  entitySyncMutationGate,
  openSyncMutationKinds,
  SWITCHED_SYNC_MUTATION_GATE,
  switchedSyncMutationGate,
  switchedSyncMutationKinds,
  SYNC_ENTITY_KINDS,
  SYNC_ENTITY_MUTATION_KINDS,
  SYNC_MUTATION_GATES,
  SYNC_MUTATION_KINDS,
  syncMutationKindAlwaysOpen,
  syncMutationAddressKey,
  syncMutationKindOpen,
  syncMutationKindQueueable,
  syncMutationKindSwitchedOff,
  syncMutationRecordKeys,
  type SyncMutationGates
} from "./planner-sync-protocol";
import {
  advertisedSyncMutationKinds,
  enabledSyncMutationKinds,
  SYNC_MUTATION_KINDS_VARIABLE
} from "./planner-sync-server/mutation-gates";

/**
 * Mutation-kind gates (ADR 0055, "Feature advertisement" and "Rollback"). The registry's own
 * kinds are all revision 2 today, so each gate type is exercised with a test registry.
 */

/** `SYNC_MUTATION_KINDS` on main before gates existed: the advertisement must not change. */
const MAIN_ADVERTISED_KINDS = [
  "create",
  "patch",
  "set-completion",
  "correct-completed-timeline",
  "place",
  "assign-list",
  "set-labels",
  "delete"
];

const testGates: SyncMutationGates = {
  patch: BASELINE_SYNC_MUTATION_GATE,
  "set-status": SWITCHED_SYNC_MUTATION_GATE,
  "list-create": entitySyncMutationGate("list"),
  "split-duration": switchedSyncMutationGate({
    recordKeys: (raw) => [typeof raw.newTaskId === "string" ? `task:${raw.newTaskId}` : null]
  })
};
const off = { mutationKinds: [], entityKinds: [] };

/** Every registered kind in registry order: the task kinds, then the entity kinds (ADR 0055). */
const REGISTERED_KINDS = [...SYNC_MUTATION_KINDS, ...SYNC_ENTITY_MUTATION_KINDS];

describe("the revision-2 baseline", () => {
  it("is frozen and gated as baseline, in registry order", () => {
    expect(BASELINE_SYNC_MUTATION_KINDS).toEqual(MAIN_ADVERTISED_KINDS);
    expect(Object.isFrozen(BASELINE_SYNC_MUTATION_KINDS)).toBe(true);
    expect(Object.keys(SYNC_MUTATION_GATES)).toEqual(REGISTERED_KINDS);
    expect(
      REGISTERED_KINDS.filter((kind) => syncMutationKindAlwaysOpen(kind, SYNC_MUTATION_GATES))
    ).toEqual([...BASELINE_SYNC_MUTATION_KINDS]);
  });

  it("advertises the baseline with nothing on, and each later kind only under its own gate", () => {
    const switchable = switchedSyncMutationKinds(SYNC_MUTATION_GATES);
    const allEntities = [...SYNC_ENTITY_KINDS];
    expect(
      advertisedSyncMutationKinds({ mutationKinds: enabledSyncMutationKinds({}), entityKinds: [] })
    ).toEqual(MAIN_ADVERTISED_KINDS);
    // Reads alone never turn on a write kind.
    expect(
      advertisedSyncMutationKinds({
        mutationKinds: enabledSyncMutationKinds({ [SYNC_MUTATION_KINDS_VARIABLE]: "" }),
        entityKinds: allEntities
      })
    ).toEqual(MAIN_ADVERTISED_KINDS);
    // Everything listed: every registered kind, in registry order.
    expect(
      advertisedSyncMutationKinds({
        mutationKinds: enabledSyncMutationKinds({
          [SYNC_MUTATION_KINDS_VARIABLE]: switchable.join(",")
        }),
        entityKinds: allEntities
      })
    ).toEqual(REGISTERED_KINDS);
    // Each later kind alone, with its entity kind on when its gate names one.
    for (const kind of switchable) {
      const gate = (SYNC_MUTATION_GATES as SyncMutationGates)[kind]!;
      const entityKinds = gate.type === "entity" ? [gate.entityKind] : [];
      expect(advertisedSyncMutationKinds({ mutationKinds: [kind], entityKinds })).toEqual(
        REGISTERED_KINDS.filter((item) => item === kind || MAIN_ADVERTISED_KINDS.includes(item))
      );
    }
    for (const kind of BASELINE_SYNC_MUTATION_KINDS) {
      expect(syncMutationKindSwitchedOff(kind, off, SYNC_MUTATION_GATES)).toBe(false);
    }
  });

  it("lists the same switchable kinds as the environment contract", async () => {
    const contractPath = new URL(
      "../../../../scripts/check-environment-contract.mjs",
      import.meta.url
    ).href;
    const contract = (await import(/* @vite-ignore */ contractPath)) as {
      SYNC_MUTATION_SWITCH_KINDS: readonly string[];
    };
    expect([...contract.SYNC_MUTATION_SWITCH_KINDS]).toEqual(
      switchedSyncMutationKinds(SYNC_MUTATION_GATES)
    );
  });
});

describe("the gate decision", () => {
  it("keeps a baseline kind open with nothing switched on", () => {
    expect(syncMutationKindOpen("patch", off, testGates)).toBe(true);
    expect(syncMutationKindAlwaysOpen("patch", testGates)).toBe(true);
    expect(syncMutationKindSwitchedOff("patch", off, testGates)).toBe(false);
  });

  it("opens a mutation-switch kind only while it is listed", () => {
    expect(syncMutationKindOpen("set-status", off, testGates)).toBe(false);
    expect(syncMutationKindSwitchedOff("set-status", off, testGates)).toBe(true);
    const on = { mutationKinds: ["set-status"], entityKinds: [] };
    expect(syncMutationKindOpen("set-status", on, testGates)).toBe(true);
    expect(syncMutationKindSwitchedOff("set-status", on, testGates)).toBe(false);
    expect(syncMutationKindAlwaysOpen("set-status", testGates)).toBe(false);
    // Its entity switches do not open it.
    expect(
      syncMutationKindOpen("set-status", { mutationKinds: [], entityKinds: ["list"] }, testGates)
    ).toBe(false);
  });

  it("opens an entity-gated kind only while its entity kind and the kind itself are on", () => {
    expect(syncMutationKindOpen("list-create", off, testGates)).toBe(false);
    expect(
      syncMutationKindOpen(
        "list-create",
        { mutationKinds: ["list-create"], entityKinds: ["label"] },
        testGates
      )
    ).toBe(false);
    // Turning `list` reads on does not turn its writes on.
    const readsOnly = { mutationKinds: [], entityKinds: ["list"] };
    expect(syncMutationKindOpen("list-create", readsOnly, testGates)).toBe(false);
    expect(syncMutationKindSwitchedOff("list-create", readsOnly, testGates)).toBe(true);
    const both = { mutationKinds: ["list-create"], entityKinds: ["list"] };
    expect(syncMutationKindOpen("list-create", both, testGates)).toBe(true);
    expect(syncMutationKindSwitchedOff("list-create", off, testGates)).toBe(true);
    expect(syncMutationKindSwitchedOff("list-create", both, testGates)).toBe(false);
  });

  it("lets a client queue a later kind only under an advertisement that opens it", () => {
    expect(syncMutationKindQueueable("patch", null, testGates)).toBe(true);
    expect(syncMutationKindQueueable("set-status", null, testGates)).toBe(false);
    expect(
      syncMutationKindQueueable(
        "set-status",
        { mutationKinds: ["set-status"], entityKinds: [] },
        testGates
      )
    ).toBe(true);
    expect(
      syncMutationKindQueueable(
        "list-create",
        { mutationKinds: ["list-create"], entityKinds: [] },
        testGates
      )
    ).toBe(false);
    expect(
      syncMutationKindQueueable(
        "list-create",
        { mutationKinds: ["list-create"], entityKinds: ["list"] },
        testGates
      )
    ).toBe(true);
    expect(
      syncMutationKindQueueable(
        "restore",
        { mutationKinds: ["restore"], entityKinds: [] },
        testGates
      )
    ).toBe(false);
  });

  it("never opens a kind this build has not registered, and leaves it to the parser", () => {
    const all = { mutationKinds: ["restore"], entityKinds: [...SYNC_ENTITY_KINDS] };
    expect(syncMutationKindOpen("restore", all, testGates)).toBe(false);
    expect(syncMutationKindOpen("toString", all, testGates)).toBe(false);
    // Unknown kinds keep their existing rule: unsettled from a newer client, else invalid.
    expect(syncMutationKindSwitchedOff("restore", off, testGates)).toBe(false);
    expect(syncMutationKindSwitchedOff(undefined, off, testGates)).toBe(false);
  });
});

describe("advertisement and the environment switch", () => {
  it("reads only listed later kinds from the environment", () => {
    expect(enabledSyncMutationKinds({}, testGates)).toEqual([]);
    expect(switchedSyncMutationKinds(testGates)).toEqual([
      "set-status",
      "list-create",
      "split-duration"
    ]);
    expect(
      enabledSyncMutationKinds(
        { [SYNC_MUTATION_KINDS_VARIABLE]: " set-status,patch,list-create,unknown,set-status " },
        testGates
      )
    ).toEqual(["set-status", "list-create"]);
  });

  it("advertises a later kind when it is turned on and drops it when it is turned off", () => {
    expect(openSyncMutationKinds(off, testGates)).toEqual(["patch"]);
    const switchedOn = {
      mutationKinds: enabledSyncMutationKinds(
        { [SYNC_MUTATION_KINDS_VARIABLE]: "set-status,list-create" },
        testGates
      ),
      entityKinds: ["list" as const]
    };
    expect(advertisedSyncMutationKinds(switchedOn, testGates)).toEqual([
      "patch",
      "set-status",
      "list-create"
    ]);
    // `list` reads on, `list-create` not listed: reads turn on before writes.
    expect(
      advertisedSyncMutationKinds({ mutationKinds: [], entityKinds: ["list"] }, testGates)
    ).toEqual(["patch"]);
    expect(
      advertisedSyncMutationKinds({ mutationKinds: ["set-status"], entityKinds: [] }, testGates)
    ).toEqual(["patch", "set-status"]);
  });
});

describe("the records a mutation writes", () => {
  const taskA = "00000000-0000-4000-8000-00000000000a";
  const taskB = "00000000-0000-4000-8000-00000000000b";

  it("is the addressed record, plus the records its kind's gate declares", () => {
    expect(syncMutationAddressKey({ kind: "patch", taskId: taskA })).toBe(`task:${taskA}`);
    expect(
      syncMutationAddressKey({
        kind: "list-create",
        entityKind: "list",
        entityId: "l1",
        taskId: taskA
      })
    ).toBe("list:l1");
    expect(syncMutationAddressKey({ kind: "patch" })).toBeNull();
    expect(syncMutationRecordKeys({ kind: "patch", taskId: taskA }, testGates)).toEqual([
      `task:${taskA}`
    ]);
    expect(
      syncMutationRecordKeys({ kind: "split-duration", taskId: taskA, newTaskId: taskB }, testGates)
    ).toEqual([`task:${taskA}`, `task:${taskB}`]);
  });

  it("reads untrusted input without throwing or inventing keys", () => {
    // A malformed split names no second record; a non-string key is dropped.
    expect(syncMutationRecordKeys({ kind: "split-duration", taskId: taskA }, testGates)).toEqual([
      `task:${taskA}`
    ]);
    const throwing: SyncMutationGates = {
      boom: switchedSyncMutationGate({
        recordKeys: () => {
          throw new Error("malformed");
        }
      })
    };
    expect(syncMutationRecordKeys({ kind: "boom", taskId: taskA }, throwing)).toEqual([
      `task:${taskA}`
    ]);
    // Only a registered kind's gate is consulted.
    expect(
      syncMutationRecordKeys({ kind: "toString", taskId: taskA, newTaskId: taskB }, testGates)
    ).toEqual([`task:${taskA}`]);
  });
});
