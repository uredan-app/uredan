import { describe, expect, it } from "vitest";

import { commandRoute, TaskCommandNeedsConnectionError, taskCommandRoute } from ".";
import {
  BASELINE_SYNC_MUTATION_GATE,
  BASELINE_SYNC_MUTATION_KINDS,
  entitySyncMutationGate,
  SWITCHED_SYNC_MUTATION_GATE,
  SYNC_MUTATION_KINDS,
  type SyncMutationGates
} from "../planner-sync-protocol";

/** Later kinds as Tracks B to E register them, each with its declared gate. */
const gates: SyncMutationGates = {
  patch: BASELINE_SYNC_MUTATION_GATE,
  "list-create": entitySyncMutationGate("list"),
  "list-update": entitySyncMutationGate("list"),
  restore: SWITCHED_SYNC_MUTATION_GATE,
  "set-organization-order": SWITCHED_SYNC_MUTATION_GATE
};

describe("task command routing", () => {
  it("always queues the kinds every server accepts", () => {
    for (const kind of BASELINE_SYNC_MUTATION_KINDS) {
      expect(taskCommandRoute(kind, { features: null, online: false })).toBe("outbox");
    }
    // A later kind (Track D's checklist kinds) takes the online path until it is advertised.
    for (const kind of SYNC_MUTATION_KINDS) {
      expect(taskCommandRoute(kind, { features: null, online: true })).toBe(
        (BASELINE_SYNC_MUTATION_KINDS as readonly string[]).includes(kind) ? "outbox" : "online"
      );
    }
  });

  it("routes each checklist kind on its own switch", () => {
    const features = { entityKinds: [], mutationKinds: ["checklist-add"] };
    expect(taskCommandRoute("checklist-add", { features, online: false })).toBe("outbox");
    expect(taskCommandRoute("split-duration", { features, online: true })).toBe("online");
    expect(taskCommandRoute("group-as-checklist", { features, online: false })).toBe(
      "needs-connection"
    );
  });

  it("queues a newer kind only while the server advertises it", () => {
    const features = { entityKinds: ["list"], mutationKinds: ["list-create"] };
    expect(taskCommandRoute("list-create", { features, online: false }, gates)).toBe("outbox");
    expect(taskCommandRoute("list-update", { features, online: true }, gates)).toBe("online");
    expect(taskCommandRoute("list-update", { features, online: false }, gates)).toBe(
      "needs-connection"
    );
    // After a rollback the advertisement is gone: back to the online path.
    expect(taskCommandRoute("list-create", { features: null, online: true }, gates)).toBe("online");
  });

  it("queues a mutation-switch kind only while it is advertised", () => {
    const on = { entityKinds: [], mutationKinds: ["restore"] };
    const off = { entityKinds: [], mutationKinds: [] };
    expect(taskCommandRoute("restore", { features: on, online: false }, gates)).toBe("outbox");
    expect(taskCommandRoute("restore", { features: off, online: false }, gates)).toBe(
      "needs-connection"
    );
    expect(taskCommandRoute("restore", { features: off, online: true }, gates)).toBe("online");
  });

  it("queues an entity-gated kind only while its entity kind is advertised too", () => {
    const withoutEntity = { entityKinds: [], mutationKinds: ["list-create"] };
    expect(taskCommandRoute("list-create", { features: withoutEntity, online: true }, gates)).toBe(
      "online"
    );
    const withEntityOnly = { entityKinds: ["list"], mutationKinds: [] };
    expect(
      taskCommandRoute("list-create", { features: withEntityOnly, online: false }, gates)
    ).toBe("needs-connection");
  });

  it("never queues a kind this build has not registered, even if a server advertises it", () => {
    const features = { entityKinds: ["list"], mutationKinds: ["attachment-add"] };
    expect(taskCommandRoute("attachment-add", { features, online: false }, gates)).toBe(
      "needs-connection"
    );
  });

  it("reads the advertisement from the replica snapshot", () => {
    const context = {
      online: false,
      replica: {
        getSnapshot: () => ({ syncFeatures: { entityKinds: [], mutationKinds: ["restore"] } })
      }
    } as unknown as Parameters<typeof commandRoute>[0];
    expect(commandRoute(context, "restore", gates)).toBe("outbox");
    expect(commandRoute(context, "set-organization-order", gates)).toBe("needs-connection");
    expect(commandRoute(context, "patch")).toBe("outbox");
    expect(new TaskCommandNeedsConnectionError("restore").message).toBe(
      "This change needs a connection."
    );
  });
});
