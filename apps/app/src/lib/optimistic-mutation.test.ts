import { describe, expect, it } from "vitest";

import { runOptimisticMutation } from "./optimistic-mutation";

describe("runOptimisticMutation", () => {
  it("applies the optimistic value before persistence settles, then reconciles authority", async () => {
    const events: string[] = [];
    let resolvePersistence!: (value: string) => void;
    const persistence = new Promise<string>((resolve) => {
      resolvePersistence = resolve;
    });

    const mutation = runOptimisticMutation({
      applyOptimistic: () => events.push("optimistic"),
      persist: () => persistence,
      applyAuthoritative: (value) => events.push(value),
      rollback: () => events.push("rollback")
    });

    expect(events).toEqual(["optimistic"]);
    resolvePersistence("authoritative");
    await expect(mutation).resolves.toBe("authoritative");
    expect(events).toEqual(["optimistic", "authoritative"]);
  });

  it("rolls back the optimistic value when persistence fails", async () => {
    const events: string[] = [];
    const failure = new Error("Persistence failed");

    const mutation = runOptimisticMutation({
      applyOptimistic: () => events.push("optimistic"),
      persist: () => Promise.reject(failure),
      applyAuthoritative: () => events.push("authoritative"),
      rollback: () => events.push("rollback")
    });

    expect(events).toEqual(["optimistic"]);
    await expect(mutation).rejects.toBe(failure);
    expect(events).toEqual(["optimistic", "rollback"]);
  });
});
