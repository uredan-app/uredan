import { describe, expect, it } from "vitest";

import {
  BASELINE_SYNC_MUTATION_GATE,
  BASELINE_SYNC_MUTATION_KINDS,
  entitySyncMutationGate,
  openSyncMutationKinds,
  SWITCHED_SYNC_MUTATION_GATE,
  switchedSyncMutationKinds,
  SYNC_ENTITY_KINDS,
  SYNC_MUTATION_GATES,
  SYNC_MUTATION_KINDS,
  syncMutationKindAlwaysOpen,
  syncMutationKindOpen,
  syncMutationKindSwitchedOff,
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
  "list-create": entitySyncMutationGate("list")
};
const off = { mutationKinds: [], entityKinds: [] };

describe("the revision-2 baseline", () => {
  it("is frozen and gated as baseline, in registry order", () => {
    expect(BASELINE_SYNC_MUTATION_KINDS).toEqual(MAIN_ADVERTISED_KINDS);
    expect(Object.isFrozen(BASELINE_SYNC_MUTATION_KINDS)).toBe(true);
    expect(Object.keys(SYNC_MUTATION_GATES)).toEqual([...SYNC_MUTATION_KINDS]);
    expect(
      SYNC_MUTATION_KINDS.filter((kind) => syncMutationKindAlwaysOpen(kind, SYNC_MUTATION_GATES))
    ).toEqual([...BASELINE_SYNC_MUTATION_KINDS]);
  });

  it("advertises exactly main's kinds whatever is switched on", () => {
    expect(
      advertisedSyncMutationKinds({
        mutationKinds: enabledSyncMutationKinds({}),
        entityKinds: []
      })
    ).toEqual(MAIN_ADVERTISED_KINDS);
    expect(
      advertisedSyncMutationKinds({
        mutationKinds: enabledSyncMutationKinds({ [SYNC_MUTATION_KINDS_VARIABLE]: "" }),
        entityKinds: [...SYNC_ENTITY_KINDS]
      })
    ).toEqual(MAIN_ADVERTISED_KINDS);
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

  it("opens an entity-gated kind only while its entity kind is switched on", () => {
    expect(syncMutationKindOpen("list-create", off, testGates)).toBe(false);
    expect(
      syncMutationKindOpen(
        "list-create",
        { mutationKinds: ["list-create"], entityKinds: ["label"] },
        testGates
      )
    ).toBe(false);
    const on = { mutationKinds: [], entityKinds: ["list"] };
    expect(syncMutationKindOpen("list-create", on, testGates)).toBe(true);
    expect(syncMutationKindSwitchedOff("list-create", off, testGates)).toBe(true);
    expect(syncMutationKindSwitchedOff("list-create", on, testGates)).toBe(false);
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
  it("reads only listed mutation-switch kinds from the environment", () => {
    expect(enabledSyncMutationKinds({}, testGates)).toEqual([]);
    expect(
      enabledSyncMutationKinds(
        { [SYNC_MUTATION_KINDS_VARIABLE]: " set-status,patch,list-create,unknown,set-status " },
        testGates
      )
    ).toEqual(["set-status"]);
  });

  it("advertises a later kind when it is turned on and drops it when it is turned off", () => {
    expect(openSyncMutationKinds(off, testGates)).toEqual(["patch"]);
    const switchedOn = {
      mutationKinds: enabledSyncMutationKinds(
        { [SYNC_MUTATION_KINDS_VARIABLE]: "set-status" },
        testGates
      ),
      entityKinds: ["list" as const]
    };
    expect(advertisedSyncMutationKinds(switchedOn, testGates)).toEqual([
      "patch",
      "set-status",
      "list-create"
    ]);
    expect(
      advertisedSyncMutationKinds({ mutationKinds: [], entityKinds: ["list"] }, testGates)
    ).toEqual(["patch", "list-create"]);
    expect(
      advertisedSyncMutationKinds({ mutationKinds: ["set-status"], entityKinds: [] }, testGates)
    ).toEqual(["patch", "set-status"]);
  });
});
