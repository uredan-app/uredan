import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TaskIntegrationSourceDetachError,
  type TaskIntegrationSourceDetachV2Intent,
  type TaskIntegrationSourceDetachV2Result
} from "./task-integration-source-detach-client";
import {
  createTaskSourceUnlinkCoordinator,
  type TaskSourceUnlinkNotice
} from "./task-source-unlink-coordinator";

const uuid = (n: number) => `${n.toString(16).padStart(8, "0")}-1111-4111-8111-111111111111`;
const owner = uuid(1),
  otherOwner = uuid(2),
  taskId = uuid(3),
  linkId = uuid(4);
const intent: TaskIntegrationSourceDetachV2Intent = {
  taskId,
  linkId,
  expectedLinkVersion: 2,
  idempotencyKey: uuid(5)
};
const result: TaskIntegrationSourceDetachV2Result = { taskId, linkId, detached: true };
const pending = () => {
  let resolve!: (result: TaskIntegrationSourceDetachV2Result) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<TaskIntegrationSourceDetachV2Result>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
function setup() {
  const dispatch = vi.fn(async (_intent: TaskIntegrationSourceDetachV2Intent) => result);
  const notices: TaskSourceUnlinkNotice[] = [];
  const online = vi.fn(() => true);
  const coordinator = createTaskSourceUnlinkCoordinator({
    dispatch,
    online,
    notify: (notice) => notices.push(notice)
  });
  coordinator.activateOwner(owner);
  const listener = vi.fn();
  const unsubscribe = coordinator.subscribe(owner, taskId, listener);
  const undo = () => {
    const notice = notices.find((notice) => notice.kind === "undo");
    if (!notice || notice.kind !== "undo") throw new Error("Undo notice missing");
    return notice.undo;
  };
  const operation = () => coordinator.getSnapshot(owner, taskId)[0];
  return { coordinator, dispatch, online, notices, listener, unsubscribe, undo, operation };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("local source unlink lifetime and Undo", () => {
  it("queues one copied immutable intent without dispatch before the Undo window expires", async () => {
    const s = setup();
    const original = { ...intent };
    expect(s.coordinator.start(owner, original)).toBe("queued");
    original.idempotencyKey = uuid(99);
    expect(s.operation()).toMatchObject({ phase: "queued", intent });
    expect(Object.isFrozen(s.operation())).toBe(true);
    expect(Object.isFrozen(s.operation()!.intent)).toBe(true);
    await vi.advanceTimersByTimeAsync(5_499);
    expect(s.dispatch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(s.dispatch).toHaveBeenCalledExactlyOnceWith(intent);
    expect(s.operation()?.phase).toBe("confirmed");
    expect(s.listener).toHaveBeenCalledWith("confirmed", linkId);
    expect(s.undo()()).toBe(false);
  });

  it("Undo cancels the original timer and removes only the source overlay", async () => {
    const s = setup();
    s.coordinator.start(owner, intent);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(s.undo()()).toBe(true);
    expect(s.undo()()).toBe(false);
    expect(s.coordinator.getSnapshot(owner, taskId)).toEqual([]);
    expect(s.listener).toHaveBeenCalledWith("undone", linkId);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.dispatch).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps queued Undo effective after the inspector or old host unsubscribes", async () => {
    const s = setup();
    s.coordinator.start(owner, intent);
    const undo = s.undo();
    s.unsubscribe();
    expect(s.coordinator.getSnapshot(owner, taskId)[0]?.phase).toBe("queued");
    const newHost = vi.fn();
    s.coordinator.subscribe(owner, taskId, newHost);
    s.coordinator.activateOwner(owner);
    expect(undo()).toBe(true);
    expect(newHost).toHaveBeenCalledWith("undone", linkId);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(s.dispatch).not.toHaveBeenCalled();
  });

  it("honors confirmed queued work after closing details and drops settled state without a stale reader", async () => {
    const s = setup();
    s.coordinator.start(owner, intent);
    s.unsubscribe();
    await vi.advanceTimersByTimeAsync(5_500);
    expect(s.dispatch).toHaveBeenCalledOnce();
    expect(s.coordinator.getSnapshot(owner, taskId)).toEqual([]);
    expect(
      s.notices.some((notice) => notice.kind === "rejected" || notice.kind === "unknown")
    ).toBe(false);
  });

  it("a same-owner reopened reader retains the confirmed overlay until an authoritative absence read", async () => {
    const s = setup();
    s.coordinator.start(owner, intent);
    await vi.advanceTimersByTimeAsync(5_500);
    s.coordinator.acknowledgeRead(owner, taskId, [linkId]);
    expect(s.operation()?.phase).toBe("confirmed");
    s.coordinator.acknowledgeRead(owner, taskId, []);
    expect(s.coordinator.getSnapshot(owner, taskId)).toEqual([]);
    expect(s.dispatch).toHaveBeenCalledOnce();
  });

  it("rejects duplicate starts and settles independent link intents separately", async () => {
    const s = setup();
    const second = { ...intent, linkId: uuid(6), idempotencyKey: uuid(7) };
    s.dispatch.mockImplementation(async (request) => ({
      taskId: request.taskId,
      linkId: request.linkId,
      detached: true
    }));
    s.coordinator.start(owner, intent);
    expect(s.coordinator.start(owner, { ...intent, idempotencyKey: uuid(9) })).toBe("existing");
    expect(s.coordinator.start(owner, second)).toBe("queued");
    s.undo()();
    await vi.advanceTimersByTimeAsync(5_500);
    expect(s.dispatch).toHaveBeenCalledExactlyOnceWith(second);
    expect(s.coordinator.getSnapshot(owner, taskId)).toMatchObject([
      { intent: second, phase: "confirmed" }
    ]);
  });

  it("cancels undispatched work after an observed owner change and rejects old-owner commands", async () => {
    const s = setup();
    s.coordinator.start(owner, intent);
    s.coordinator.activateOwner(otherOwner);
    expect(s.coordinator.getSnapshot(owner, taskId)).toEqual([]);
    expect(s.coordinator.getSnapshot(otherOwner, taskId)).toEqual([]);
    expect(s.coordinator.start(owner, intent)).toBe("inactive");
    expect(s.undo()()).toBe(false);
    await vi.advanceTimersByTimeAsync(5_500);
    expect(s.dispatch).not.toHaveBeenCalled();
  });

  it("forgets prior-owner presentation while a dispatched response remains server-authoritative", async () => {
    const s = setup(),
      request = pending();
    s.dispatch.mockReturnValue(request.promise);
    s.coordinator.start(owner, intent);
    await vi.advanceTimersByTimeAsync(5_500);
    s.coordinator.activateOwner(otherOwner);
    const before = s.notices.length;
    request.resolve(result);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.notices).toHaveLength(before);
    expect(s.coordinator.getSnapshot(owner, taskId)).toEqual([]);
    expect(s.coordinator.getSnapshot(otherOwner, taskId)).toEqual([]);
    expect(s.dispatch).toHaveBeenCalledOnce();
  });

  it("cancels queued work with explanatory feedback when the device is known offline before dispatch", async () => {
    const s = setup();
    s.coordinator.start(owner, intent);
    s.online.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(5_500);
    expect(s.dispatch).not.toHaveBeenCalled();
    expect(s.operation()).toBeUndefined();
    expect(s.notices.at(-1)?.kind).toBe("offline_cancel");
    expect(s.listener).toHaveBeenCalledWith("canceled", linkId);
  });

  it("keeps stable snapshot references between actual changes and isolates task/owner scopes", () => {
    const s = setup();
    const empty = s.coordinator.getSnapshot(owner, taskId);
    expect(empty).toBe(s.coordinator.getSnapshot(owner, taskId));
    s.coordinator.start(owner, intent);
    const queued = s.coordinator.getSnapshot(owner, taskId);
    expect(queued).toBe(s.coordinator.getSnapshot(owner, taskId));
    expect(queued).not.toBe(empty);
    expect(s.coordinator.getSnapshot(owner, uuid(99))).toEqual([]);
    expect(s.coordinator.getSnapshot(otherOwner, taskId)).toEqual([]);
    s.undo()();
    expect(s.coordinator.getSnapshot(owner, taskId)).toBe(empty);
  });

  it("notifies the current host once after commit while details are closed, without repeating on receipt reconciliation", async () => {
    const s = setup();
    const host = vi.fn();
    const stop = s.coordinator.subscribeOwner(owner, host);
    s.coordinator.start(owner, intent);
    await vi.advanceTimersByTimeAsync(5_500);
    s.coordinator.acknowledgeRead(owner, taskId, []);
    expect(host.mock.calls.filter(([value]) => value.event === "confirmed")).toEqual([
      [{ event: "confirmed", taskId, linkId }]
    ]);
    s.coordinator.start(owner, { ...intent, idempotencyKey: uuid(99) });
    s.unsubscribe();
    await vi.advanceTimersByTimeAsync(5_500);
    expect(host.mock.calls.filter(([value]) => value.event === "confirmed")).toHaveLength(2);
    expect(s.operation()).toBeUndefined();
    stop();
  });

  it("keeps bounded failure recovery visible to the current host after closing details", async () => {
    const s = setup();
    s.dispatch.mockRejectedValue(new TaskIntegrationSourceDetachError("unknown"));
    const host = vi.fn();
    s.coordinator.subscribeOwner(owner, host);
    s.coordinator.start(owner, intent);
    s.unsubscribe();
    await vi.advanceTimersByTimeAsync(5_500);
    expect(s.operation()?.phase).toBe("unknown");
    expect(s.notices.at(-1)?.kind).toBe("unknown");
    expect(host.mock.calls.some(([value]) => value.event === "confirmed")).toBe(false);
  });
});

describe("local source unlink unknown-result recovery", () => {
  it.each([400, 401, 403, 404, 409, 429])(
    "restores source presentation on an initial known rejection (%s)",
    async (status) => {
      const s = setup();
      s.dispatch.mockRejectedValue(new TaskIntegrationSourceDetachError("rejected", status));
      s.coordinator.start(owner, intent);
      await vi.advanceTimersByTimeAsync(5_500);
      expect(s.operation()).toMatchObject({
        phase: "rejected",
        hadUnknownResult: false,
        error: { status }
      });
      expect(s.dispatch).toHaveBeenCalledOnce();
      expect(s.undo()()).toBe(false);
      expect(s.notices.at(-1)?.kind).toBe("rejected");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(s.dispatch).toHaveBeenCalledOnce();
    }
  );

  it("keeps an unknown result and replays only the exact original intent on explicit retry", async () => {
    const s = setup();
    s.dispatch
      .mockRejectedValueOnce(new TaskIntegrationSourceDetachError("unknown"))
      .mockResolvedValueOnce(result);
    s.coordinator.start(owner, intent);
    await vi.advanceTimersByTimeAsync(5_500);
    expect(s.operation()?.phase).toBe("unknown");
    s.coordinator.acknowledgeRead(owner, taskId, [linkId]);
    expect(s.operation()?.phase).toBe("unknown");
    expect(s.coordinator.start(owner, { ...intent, idempotencyKey: uuid(99) })).toBe("existing");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.dispatch).toHaveBeenCalledOnce();
    await s.coordinator.retry(owner, taskId, linkId);
    expect(s.dispatch.mock.calls[1]![0]).toBe(s.dispatch.mock.calls[0]![0]);
    expect(s.operation()).toMatchObject({ phase: "confirmed", hadUnknownResult: true });
    expect(s.undo()()).toBe(false);
  });

  it("a rejected replay does not incorrectly settle an earlier unknown result", async () => {
    const s = setup();
    s.dispatch
      .mockRejectedValueOnce(new TaskIntegrationSourceDetachError("unknown"))
      .mockRejectedValueOnce(new TaskIntegrationSourceDetachError("rejected", 403));
    s.coordinator.start(owner, intent);
    await vi.advanceTimersByTimeAsync(5_500);
    await s.coordinator.retry(owner, taskId, linkId);
    expect(s.operation()).toMatchObject({
      phase: "unknown",
      hadUnknownResult: true,
      error: { status: 403 }
    });
    expect(s.operation()?.error?.message).toContain("could not be confirmed");
    expect(s.dispatch).toHaveBeenCalledTimes(2);
  });

  it("single-flights concurrent retry activations, including a reentrant presentation subscriber", async () => {
    const s = setup(),
      request = pending();
    s.dispatch
      .mockRejectedValueOnce(new TaskIntegrationSourceDetachError("unknown"))
      .mockReturnValueOnce(request.promise);
    s.coordinator.start(owner, intent);
    await vi.advanceTimersByTimeAsync(5_500);
    s.coordinator.subscribe(owner, taskId, () => {
      if (s.operation()?.phase === "committing") void s.coordinator.retry(owner, taskId, linkId);
    });
    const first = s.coordinator.retry(owner, taskId, linkId);
    const second = s.coordinator.retry(owner, taskId, linkId);
    expect(second).toBe(first);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.dispatch).toHaveBeenCalledTimes(2);
    request.resolve(result);
    await first;
    expect(s.operation()?.phase).toBe("confirmed");
  });

  it("does not dispatch an explicit unknown-result retry while offline", async () => {
    const s = setup();
    s.dispatch.mockRejectedValue(new TaskIntegrationSourceDetachError("unknown"));
    s.coordinator.start(owner, intent);
    await vi.advanceTimersByTimeAsync(5_500);
    s.online.mockReturnValue(false);
    await s.coordinator.retry(owner, taskId, linkId);
    expect(s.operation()?.phase).toBe("unknown");
    expect(s.dispatch).toHaveBeenCalledOnce();
  });

  it("authoritative absence settles unknown local removal without replay or touching a newer link", async () => {
    const s = setup();
    s.dispatch.mockRejectedValue(new TaskIntegrationSourceDetachError("unknown"));
    s.coordinator.start(owner, intent);
    await vi.advanceTimersByTimeAsync(5_500);
    s.coordinator.acknowledgeRead(owner, taskId, [uuid(99)]);
    expect(s.operation()).toBeUndefined();
    expect(s.listener).toHaveBeenCalledWith("confirmed", linkId);
    await s.coordinator.retry(owner, taskId, linkId);
    expect(s.dispatch).toHaveBeenCalledOnce();
  });

  it("an absence read cancels queued work removed elsewhere and contains late dispatched responses", async () => {
    const s = setup();
    s.coordinator.start(owner, intent);
    s.coordinator.acknowledgeRead(owner, taskId, []);
    await vi.advanceTimersByTimeAsync(5_500);
    expect(s.dispatch).not.toHaveBeenCalled();
    const request = pending();
    s.dispatch.mockReturnValue(request.promise);
    s.coordinator.start(owner, { ...intent, idempotencyKey: uuid(99) });
    await vi.advanceTimersByTimeAsync(5_500);
    s.coordinator.acknowledgeRead(owner, taskId, []);
    const before = s.notices.length;
    request.reject(new Error("private payload"));
    await vi.advanceTimersByTimeAsync(1);
    expect(s.notices).toHaveLength(before);
    expect(s.operation()).toBeUndefined();
  });

  it.each([
    { ...result, taskId: uuid(99) },
    { ...result, linkId: uuid(99) },
    { ...result, detached: false },
    { ...result, token: "private" }
  ])("cannot settle with an invalid dispatch acknowledgement (%#)", async (value) => {
    const s = setup();
    s.dispatch.mockResolvedValue(value as TaskIntegrationSourceDetachV2Result);
    s.coordinator.start(owner, intent);
    await vi.advanceTimersByTimeAsync(5_500);
    expect(s.operation()?.phase).toBe("unknown");
    expect(s.operation()?.error?.message).not.toContain("private");
  });

  it("retains uncertainty across host unmount but drops known rejection and confirmed projection state", async () => {
    const s = setup();
    s.dispatch
      .mockRejectedValueOnce(new TaskIntegrationSourceDetachError("unknown"))
      .mockRejectedValueOnce(new TaskIntegrationSourceDetachError("rejected", 409));
    s.coordinator.start(owner, intent);
    await vi.advanceTimersByTimeAsync(5_500);
    s.unsubscribe();
    expect(s.operation()?.phase).toBe("unknown");
    const next = s.coordinator.subscribe(owner, taskId, vi.fn());
    await s.coordinator.retry(owner, taskId, linkId);
    next();
    expect(s.operation()?.phase).toBe("unknown");
    s.coordinator.acknowledgeRead(owner, taskId, []);
    s.coordinator.start(owner, { ...intent, idempotencyKey: uuid(99) });
    await vi.advanceTimersByTimeAsync(5_500);
    expect(s.operation()).toBeUndefined();
  });

  it("bounds active unresolved intents and never sends unvalidated or inactive-owner work", () => {
    const s = setup();
    for (let i = 0; i < 100; i++)
      expect(s.coordinator.start(owner, { ...intent, linkId: uuid(i + 100) })).toBe("queued");
    expect(s.coordinator.start(owner, { ...intent, linkId: uuid(300) })).toBe("limit");
    expect(() => s.coordinator.start(owner, { ...intent, expectedLinkVersion: 0 })).toThrow(
      TaskIntegrationSourceDetachError
    );
    s.coordinator.activateOwner(null);
    expect(s.coordinator.start(owner, intent)).toBe("inactive");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("presentation failures cannot strand state or repeat an acknowledged mutation", async () => {
    const dispatch = vi.fn(async () => result);
    const c = createTaskSourceUnlinkCoordinator({
      dispatch,
      notify() {
        throw new Error("presentation unavailable");
      }
    });
    c.activateOwner(owner);
    c.subscribe(owner, taskId, () => {
      throw new Error("reader disposed");
    });
    expect(c.start(owner, intent)).toBe("queued");
    await vi.advanceTimersByTimeAsync(5_500);
    expect(c.getSnapshot(owner, taskId)[0]?.phase).toBe("confirmed");
    await c.retry(owner, taskId, linkId);
    expect(dispatch).toHaveBeenCalledOnce();
  });
});
