import { describe, expect, it, vi } from "vitest";

import {
  createConfirmedImportRollbackIdempotencyKey,
  resolveImportRollbackIdempotencyKey
} from "./task-import-rollback-key";

describe("import rollback idempotency keys", () => {
  it("keeps the probe key stable and advances to one distinct confirmed key", () => {
    const createKey = vi.fn(() => "confirmed-key");

    const probe = resolveImportRollbackIdempotencyKey({
      confirmEditedTasks: false,
      rollbackAttemptKey: null,
      probeKey: "probe-key",
      confirmedKey: null
    });
    const confirmedKey = createConfirmedImportRollbackIdempotencyKey("probe-key", createKey);
    const confirmed = resolveImportRollbackIdempotencyKey({
      confirmEditedTasks: true,
      rollbackAttemptKey: null,
      probeKey: "probe-key",
      confirmedKey
    });
    const confirmedRetry = resolveImportRollbackIdempotencyKey({
      confirmEditedTasks: true,
      rollbackAttemptKey: null,
      probeKey: "probe-key",
      confirmedKey: confirmed.confirmedKey
    });

    expect(probe).toEqual({ idempotencyKey: "probe-key", confirmedKey: null });
    expect(confirmed).toEqual({
      idempotencyKey: "confirmed-key",
      confirmedKey: "confirmed-key"
    });
    expect(confirmedRetry).toEqual(confirmed);
    expect(createKey).toHaveBeenCalledTimes(1);
  });

  it("rejects a confirmed key that collides with the probe payload", () => {
    expect(() =>
      createConfirmedImportRollbackIdempotencyKey("probe-key", () => "probe-key")
    ).toThrow("requires a distinct idempotency key");
  });

  it("requires confirmation to be prepared by the needs-confirmation response", () => {
    expect(() =>
      resolveImportRollbackIdempotencyKey({
        confirmEditedTasks: true,
        rollbackAttemptKey: null,
        probeKey: "probe-key",
        confirmedKey: null
      })
    ).toThrow("requires its prepared idempotency key");
  });

  it("reuses the persisted rollback-attempt key after an authoritative attempt begins", () => {
    expect(
      resolveImportRollbackIdempotencyKey({
        confirmEditedTasks: true,
        rollbackAttemptKey: "persisted-key",
        probeKey: "probe-key",
        confirmedKey: "client-key"
      })
    ).toEqual({
      idempotencyKey: "persisted-key",
      confirmedKey: "client-key"
    });
  });
});
