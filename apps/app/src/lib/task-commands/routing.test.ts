import { describe, expect, it } from "vitest";

import {
  commandRoute,
  syncQueuedRecordKeys,
  TaskCommandNeedsConnectionError,
  taskCommandRoute,
  type TaskCommandRouteState
} from ".";
import {
  BASELINE_SYNC_MUTATION_GATE,
  BASELINE_SYNC_MUTATION_KINDS,
  entitySyncMutationGate,
  SWITCHED_SYNC_MUTATION_GATE,
  switchedSyncMutationGate,
  SYNC_MUTATION_KINDS,
  taskRecordKey,
  type SyncFeatures,
  type SyncMutationGates
} from "../planner-sync-protocol";

/** Later kinds as Tracks B to E register them, each with its declared gate. */
const gates: SyncMutationGates = {
  patch: BASELINE_SYNC_MUTATION_GATE,
  "list-create": entitySyncMutationGate("list"),
  "list-update": entitySyncMutationGate("list"),
  restore: SWITCHED_SYNC_MUTATION_GATE,
  "set-organization-order": SWITCHED_SYNC_MUTATION_GATE,
  "split-duration": switchedSyncMutationGate({
    recordKeys: (raw) => (typeof raw.newTaskId === "string" ? [`task:${raw.newTaskId}`] : [])
  })
};
const taskA = "00000000-0000-4000-8000-00000000000a";
const taskB = "00000000-0000-4000-8000-00000000000b";

function state(
  features: SyncFeatures | null,
  online: boolean,
  queuedRecordKeys: ReadonlySet<string> = new Set()
): TaskCommandRouteState {
  return { features, online, queuedRecordKeys };
}

describe("task command routing", () => {
  it("always queues the kinds every server accepts", () => {
    for (const kind of BASELINE_SYNC_MUTATION_KINDS) {
      expect(taskCommandRoute(kind, state(null, false), [taskRecordKey(taskA)])).toBe("outbox");
    }
    // Later kinds (Track C's and Track D's) are gated by the mutation switch: queued only while
    // advertised.
    const later = SYNC_MUTATION_KINDS.filter(
      (kind) => !(BASELINE_SYNC_MUTATION_KINDS as readonly string[]).includes(kind)
    );
    expect(later).toEqual([
      "set-status",
      "set-list-labels",
      "checklist-add",
      "checklist-reorder",
      "checklist-remove",
      "checklist-restore",
      "split-duration",
      "group-as-checklist",
      "add-attachment",
      "remove-attachment"
    ]);
    for (const kind of later) {
      const records = [taskRecordKey(taskA)];
      expect(taskCommandRoute(kind, state(null, true), records)).toBe("online");
      expect(taskCommandRoute(kind, state(null, false), records)).toBe("needs-connection");
      const on = { entityKinds: [], mutationKinds: [kind] };
      expect(taskCommandRoute(kind, state(on, false), records)).toBe("outbox");
    }
  });

  it("routes each checklist kind on its own switch", () => {
    const features = { entityKinds: [], mutationKinds: ["checklist-add"] };
    const records = [taskRecordKey(taskA)];
    expect(taskCommandRoute("checklist-add", state(features, false), records)).toBe("outbox");
    expect(taskCommandRoute("split-duration", state(features, true), records)).toBe("online");
    expect(taskCommandRoute("group-as-checklist", state(features, false), records)).toBe(
      "needs-connection"
    );
  });

  it("queues an entity-gated kind only while both its entity kind and itself are advertised", () => {
    const both = { entityKinds: ["list"], mutationKinds: ["list-create"] };
    expect(taskCommandRoute("list-create", state(both, false), [], gates)).toBe("outbox");
    expect(taskCommandRoute("list-update", state(both, true), [], gates)).toBe("online");
    expect(taskCommandRoute("list-update", state(both, false), [], gates)).toBe("needs-connection");
    // Reads on alone never open a write kind.
    const readsOnly = { entityKinds: ["list"], mutationKinds: [] };
    expect(taskCommandRoute("list-create", state(readsOnly, false), [], gates)).toBe(
      "needs-connection"
    );
    const writeOnly = { entityKinds: [], mutationKinds: ["list-create"] };
    expect(taskCommandRoute("list-create", state(writeOnly, true), [], gates)).toBe("online");
    // After a rollback the advertisement is gone: back to the online path.
    expect(taskCommandRoute("list-create", state(null, true), [], gates)).toBe("online");
  });

  it("queues a mutation-switch kind only while it is advertised", () => {
    const on = { entityKinds: [], mutationKinds: ["restore"] };
    const off = { entityKinds: [], mutationKinds: [] };
    const records = [taskRecordKey(taskA)];
    expect(taskCommandRoute("restore", state(on, false), records, gates)).toBe("outbox");
    expect(taskCommandRoute("restore", state(off, false), records, gates)).toBe("needs-connection");
    expect(taskCommandRoute("restore", state(off, true), records, gates)).toBe("online");
  });

  it("never queues a kind this build has not registered, even if a server advertises it", () => {
    const features = { entityKinds: ["list"], mutationKinds: ["add-attachment"] };
    expect(taskCommandRoute("add-attachment", state(features, false), [], gates)).toBe(
      "needs-connection"
    );
  });

  it("keeps a closed kind behind queued changes of a record it touches", () => {
    const off = { entityKinds: [], mutationKinds: [] };
    const queued = new Set([taskRecordKey(taskA)]);
    // Online, the command would otherwise overtake the queued change of task A.
    expect(
      taskCommandRoute("restore", state(off, true, queued), [taskRecordKey(taskA)], gates)
    ).toBe("needs-connection");
    // Another record's queue does not hold it.
    expect(
      taskCommandRoute("restore", state(off, true, queued), [taskRecordKey(taskB)], gates)
    ).toBe("online");
    // An open kind joins the queue behind them, in order.
    const on = { entityKinds: [], mutationKinds: ["restore"] };
    expect(
      taskCommandRoute("restore", state(on, true, queued), [taskRecordKey(taskA)], gates)
    ).toBe("outbox");
  });

  it("derives queued records from every record a queued change writes", () => {
    const keys = syncQueuedRecordKeys(
      [
        { mutation: { kind: "patch", taskId: taskA } },
        { mutation: { kind: "split-duration", taskId: taskA, newTaskId: taskB } },
        { mutation: { kind: "list-update", entityKind: "list", entityId: "l1", taskId: "ignored" } }
      ],
      gates
    );
    expect([...keys].sort()).toEqual(
      [taskRecordKey(taskA), taskRecordKey(taskB), "list:l1"].sort()
    );
  });

  it("reads the advertisement and the queue from the replica snapshot", () => {
    const snapshot = {
      syncFeatures: { entityKinds: [], mutationKinds: ["restore"] },
      queuedChanges: [{ mutation: { kind: "patch", taskId: taskA } }]
    };
    const context = {
      online: true,
      replica: { getSnapshot: () => snapshot }
    } as unknown as Parameters<typeof commandRoute>[0];
    expect(commandRoute(context, "restore", [taskRecordKey(taskA)], gates)).toBe("outbox");
    expect(commandRoute(context, "set-organization-order", [taskRecordKey(taskA)], gates)).toBe(
      "needs-connection"
    );
    expect(commandRoute(context, "set-organization-order", [taskRecordKey(taskB)], gates)).toBe(
      "online"
    );
    expect(commandRoute(context, "patch", [taskRecordKey(taskA)])).toBe("outbox");
    expect(new TaskCommandNeedsConnectionError("restore").message).toBe(
      "This change needs a connection."
    );
  });
});
