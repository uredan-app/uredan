import { describe, expect, it } from "vitest";

import { commandRoute, TaskCommandNeedsConnectionError, taskCommandRoute } from ".";
import { SYNC_MUTATION_KINDS } from "../planner-sync-protocol";

describe("task command routing", () => {
  it("always queues the kinds every server accepts", () => {
    for (const kind of SYNC_MUTATION_KINDS) {
      expect(taskCommandRoute(kind, { features: null, online: false })).toBe("outbox");
    }
  });

  it("queues a newer kind only while the server advertises it", () => {
    const features = { entityKinds: ["list"], mutationKinds: ["list-create"] };
    expect(taskCommandRoute("list-create", { features, online: false })).toBe("outbox");
    expect(taskCommandRoute("list-update", { features, online: true })).toBe("online");
    expect(taskCommandRoute("list-update", { features, online: false })).toBe("needs-connection");
    // After a rollback the advertisement is gone: back to the online path.
    expect(taskCommandRoute("list-create", { features: null, online: true })).toBe("online");
  });

  it("reads the advertisement from the replica snapshot", () => {
    const context = {
      online: false,
      replica: {
        getSnapshot: () => ({ syncFeatures: { entityKinds: [], mutationKinds: ["restore"] } })
      }
    } as unknown as Parameters<typeof commandRoute>[0];
    expect(commandRoute(context, "restore")).toBe("outbox");
    expect(commandRoute(context, "set-organization-order")).toBe("needs-connection");
    expect(new TaskCommandNeedsConnectionError("restore").message).toBe(
      "This change needs a connection."
    );
  });
});
