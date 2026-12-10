import { IDBFactory } from "fake-indexeddb";
import { afterEach } from "vitest";

import {
  createPlannerReplica,
  describe,
  expect,
  IDBKeyRange,
  it,
  jsonResponse,
  options,
  response,
  seededPlannerTask,
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import {
  installTabCoordination,
  networkSessionVerification,
  resetTabCoordination,
  TestLockManager
} from "./planner-replica-tab-test-support";
import type { PlannerTask } from "./planner";
import type { PlannerReplica, PlannerReplicaSyncOptions } from "./planner-replica";
import {
  PLANNER_SYNC_ACTIVE_INTERVAL_MS,
  PLANNER_SYNC_IDLE_AFTER_MS,
  PLANNER_SYNC_IDLE_INTERVAL_MS,
  PLANNER_SYNC_INPUT_SHARE_MS,
  PLANNER_SYNC_INTERVAL_MS,
  PLANNER_SYNC_REMOTE_ACTIVITY_MS,
  PlannerSyncCadence,
  plannerSyncIntervalMs,
  pullAppliedRemoteChange,
  remoteChangeCandidates,
  startPlannerSyncSchedule,
  uploadedRevisions,
  type PlannerSyncCadenceMessage,
  type PlannerSyncReason,
  type PlannerSyncScheduleEnvironment
} from "./planner-replica/sync-cadence";

afterEach(() => {
  vi.useRealTimers();
  resetTabCoordination();
});

/** A manual monotonic clock shared by every tab of one test. */
function manualClock(start = 1_000_000) {
  const clock = { now: start };
  return { clock, now: () => clock.now };
}

/** A window and document whose events and timers the test drives by hand. */
function scheduleEnvironment(visibility: DocumentVisibilityState = "visible") {
  const target = new EventTarget();
  const page = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState };
  page.visibilityState = visibility;
  let nextId = 1;
  const timers = new Map<number, { callback: () => void; delay: number }>();
  const environment = {
    window: {
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      setTimeout: ((callback: () => void, delay: number) => {
        const id = nextId++;
        timers.set(id, { callback, delay });
        return id;
      }) as Window["setTimeout"],
      clearTimeout: ((id: number) => {
        timers.delete(id);
      }) as Window["clearTimeout"]
    },
    document: page
  } as unknown as PlannerSyncScheduleEnvironment;
  return {
    environment,
    page,
    dispatch: (type: string) => target.dispatchEvent(new Event(type)),
    /** The single armed tick's delay; the schedule never keeps two. */
    armedDelay: () => {
      expect(timers.size).toBeLessThanOrEqual(1);
      return [...timers.values()][0]?.delay ?? null;
    },
    /** Fires the armed tick, as the browser would after its delay. */
    fire: () => {
      const [id, timer] = [...timers.entries()][0] ?? [];
      if (id === undefined || !timer) throw new Error("No tick is armed.");
      timers.delete(id);
      timer.callback();
    },
    timerCount: () => timers.size
  };
}

describe("adaptive sync cadence (ADR 0057 A.3)", () => {
  it("chooses 15, 30, or 60 seconds from remote activity and input", () => {
    const nowMs = 10 * PLANNER_SYNC_IDLE_AFTER_MS;
    const steady = { nowMs, lastRemoteChangeAtMs: -Infinity, lastInputAtMs: nowMs - 1_000 };
    expect(plannerSyncIntervalMs(steady)).toBe(PLANNER_SYNC_INTERVAL_MS);
    expect(PLANNER_SYNC_INTERVAL_MS).toBe(30_000);

    expect(
      plannerSyncIntervalMs({
        ...steady,
        lastRemoteChangeAtMs: nowMs - PLANNER_SYNC_REMOTE_ACTIVITY_MS + 1
      })
    ).toBe(15_000);
    expect(
      plannerSyncIntervalMs({
        ...steady,
        lastRemoteChangeAtMs: nowMs - PLANNER_SYNC_REMOTE_ACTIVITY_MS
      })
    ).toBe(30_000);

    const idle = { ...steady, lastInputAtMs: nowMs - PLANNER_SYNC_IDLE_AFTER_MS };
    expect(plannerSyncIntervalMs(idle)).toBe(60_000);
    expect(plannerSyncIntervalMs({ ...idle, lastInputAtMs: idle.lastInputAtMs + 1 })).toBe(30_000);
    // Something editing elsewhere keeps the short interval even when nobody types here.
    expect(plannerSyncIntervalMs({ ...idle, lastRemoteChangeAtMs: nowMs - 1_000 })).toBe(15_000);
  });

  it("never idles while work is queued for the server", () => {
    const nowMs = 10 * PLANNER_SYNC_IDLE_AFTER_MS;
    const idle = {
      nowMs,
      lastRemoteChangeAtMs: -Infinity,
      lastInputAtMs: nowMs - PLANNER_SYNC_IDLE_AFTER_MS
    };
    expect(plannerSyncIntervalMs({ ...idle, pendingWork: true })).toBe(PLANNER_SYNC_INTERVAL_MS);
    expect(
      plannerSyncIntervalMs({ ...idle, pendingWork: true, lastRemoteChangeAtMs: nowMs - 1_000 })
    ).toBe(PLANNER_SYNC_ACTIVE_INTERVAL_MS);

    const { clock, now } = manualClock();
    let queued = false;
    const cadence = new PlannerSyncCadence({ now, pendingWork: () => queued });
    clock.now += PLANNER_SYNC_IDLE_AFTER_MS;
    expect(cadence.intervalMs()).toBe(PLANNER_SYNC_IDLE_INTERVAL_MS);
    queued = true;
    expect(cadence.intervalMs()).toBe(PLANNER_SYNC_INTERVAL_MS);
  });

  it("restores the fixed 30 seconds when adaptive cadence is rolled back", () => {
    const nowMs = 10 * PLANNER_SYNC_IDLE_AFTER_MS;
    expect(
      plannerSyncIntervalMs({
        nowMs,
        lastRemoteChangeAtMs: nowMs,
        lastInputAtMs: nowMs,
        adaptive: false
      })
    ).toBe(PLANNER_SYNC_INTERVAL_MS);
    expect(
      plannerSyncIntervalMs({
        nowMs,
        lastRemoteChangeAtMs: -Infinity,
        lastInputAtMs: 0,
        adaptive: false
      })
    ).toBe(PLANNER_SYNC_INTERVAL_MS);
  });

  it("tells remote edits apart from this device's own uploads and from snapshots", () => {
    const own = new Set(
      uploadedRevisions([
        { status: "applied", revision: "5" },
        { status: "duplicate", revision: "4" },
        { status: "applied", revision: null },
        { status: "conflict" },
        { status: "rejected" }
      ])
    );
    expect([...own]).toEqual(["5", "4"]);
    const upsert = (revision: string, id: string, version: number) => ({
      kind: "upsert" as const,
      revision,
      task: { id, version }
    });
    const listChange = { kind: "entity-upsert", revision: "7" };
    const changes = [upsert("5", "a", 2), upsert("6", "b", 3), listChange];
    // Only task changes this sync did not upload are candidates; a snapshot page has none.
    expect(remoteChangeCandidates("3", changes, own)).toEqual([upsert("6", "b", 3)]);
    expect(remoteChangeCandidates("3", [upsert("4", "a", 1), listChange], own)).toEqual([]);
    expect(remoteChangeCandidates(null, changes, own)).toEqual([]);
    expect(remoteChangeCandidates("0", changes, own)).toEqual([]);

    const candidates = [upsert("6", "b", 3)];
    // Newer than the server row held here, or a task this replica never had: remote.
    expect(pullAppliedRemoteChange(candidates, new Map([["b", 2]]))).toBe(true);
    expect(pullAppliedRemoteChange(candidates, new Map())).toBe(true);
    expect(pullAppliedRemoteChange(candidates, new Map([["b", null]]))).toBe(true);
    // An online command already stored that version: its echo is this device's own edit.
    expect(pullAppliedRemoteChange(candidates, new Map([["b", 3]]))).toBe(false);
    const deleted = [{ kind: "delete" as const, revision: "8", taskId: "c" }];
    expect(pullAppliedRemoteChange(deleted, new Map([["c", 4]]))).toBe(true);
    expect(pullAppliedRemoteChange(deleted, new Map())).toBe(false);
    expect(pullAppliedRemoteChange([], new Map())).toBe(false);
  });

  it("shares input at most every 30 seconds and applies other tabs' events by arrival", () => {
    const { clock, now } = manualClock();
    const posted: PlannerSyncCadenceMessage[] = [];
    const cadence = new PlannerSyncCadence({ now, post: (message) => posted.push(message) });
    expect(cadence.intervalMs()).toBe(PLANNER_SYNC_INTERVAL_MS);

    cadence.noteInput();
    clock.now += PLANNER_SYNC_INPUT_SHARE_MS - 1;
    cadence.noteInput();
    expect(posted).toEqual([{ kind: "sync-cadence", requestSync: false, event: "input" }]);
    clock.now += 1;
    cadence.noteInput();
    expect(posted).toHaveLength(2);

    clock.now += PLANNER_SYNC_IDLE_AFTER_MS;
    expect(cadence.intervalMs()).toBe(PLANNER_SYNC_IDLE_INTERVAL_MS);
    expect(cadence.receive({ kind: "sync-cadence", requestSync: false, event: "input" })).toBe(
      true
    );
    expect(cadence.intervalMs()).toBe(PLANNER_SYNC_INTERVAL_MS);
    expect(
      cadence.receive({ kind: "sync-cadence", requestSync: false, event: "remote-change" })
    ).toBe(true);
    expect(cadence.intervalMs()).toBe(PLANNER_SYNC_ACTIVE_INTERVAL_MS);
    clock.now += PLANNER_SYNC_REMOTE_ACTIVITY_MS;
    expect(cadence.intervalMs()).toBe(PLANNER_SYNC_INTERVAL_MS);

    // Leader messages and malformed cadence events are not the cadence's.
    expect(cadence.receive({ kind: "sync-leader", requestSync: false })).toBe(false);
    expect(cadence.receive({ kind: "sync-cadence", event: "tasks" })).toBe(false);
    expect(cadence.receive(null)).toBe(false);
  });

  it("never fails a caller when the channel is already closed", () => {
    const { now } = manualClock();
    const cadence = new PlannerSyncCadence({
      now,
      post: () => {
        throw new DOMException("The channel is closed.", "InvalidStateError");
      }
    });
    expect(() => cadence.noteInput()).not.toThrow();
    expect(() => cadence.noteRemoteChange()).not.toThrow();
    expect(cadence.intervalMs()).toBe(PLANNER_SYNC_ACTIVE_INTERVAL_MS);
  });

  it("tells subscribers only when the interval becomes shorter", () => {
    const { clock, now } = manualClock();
    const cadence = new PlannerSyncCadence({ now });
    const changed = vi.fn();
    cadence.subscribe(changed);

    cadence.noteInput();
    expect(changed).not.toHaveBeenCalled();
    clock.now += PLANNER_SYNC_IDLE_AFTER_MS;
    cadence.noteInput();
    expect(changed).toHaveBeenCalledTimes(1);
    cadence.noteRemoteChange();
    expect(changed).toHaveBeenCalledTimes(2);
    cadence.noteRemoteChange();
    expect(changed).toHaveBeenCalledTimes(2);
  });
});

describe("visible sync schedule", () => {
  function scheduled(visibility: DocumentVisibilityState = "visible") {
    const { clock, now } = manualClock();
    const cadence = new PlannerSyncCadence({ now });
    const harness = scheduleEnvironment(visibility);
    const requests: PlannerSyncReason[] = [];
    const stop = startPlannerSyncSchedule(
      (reason) => requests.push(reason),
      harness.environment,
      cadence
    );
    return { clock, cadence, requests, stop, ...harness };
  }

  it("ticks every 30 seconds while visible and asks for nothing while hidden", () => {
    const schedule = scheduled();
    expect(schedule.armedDelay()).toBe(30_000);
    schedule.clock.now += 30_000;
    schedule.fire();
    expect(schedule.requests).toEqual(["interval"]);
    expect(schedule.armedDelay()).toBe(30_000);

    schedule.page.visibilityState = "hidden";
    schedule.clock.now += 30_000;
    schedule.fire();
    expect(schedule.requests).toEqual(["interval"]);
    schedule.stop();
    expect(schedule.timerCount()).toBe(0);
  });

  it("brings the next tick forward to 15 seconds when changes arrive from elsewhere", () => {
    const schedule = scheduled();
    schedule.clock.now += 10_000;
    schedule.cadence.noteRemoteChange();
    // Re-armed from the last tick: due 15 seconds after it, so 5 seconds from now.
    expect(schedule.armedDelay()).toBe(5_000);
    schedule.clock.now += 5_000;
    schedule.fire();
    expect(schedule.armedDelay()).toBe(15_000);

    // Another change during the burst keeps the armed tick.
    schedule.clock.now += 3_000;
    schedule.cadence.noteRemoteChange();
    expect(schedule.armedDelay()).toBe(15_000);
    schedule.stop();

    // A change that arrives when the last tick is already 15 seconds old ticks at once.
    const late = scheduled();
    late.clock.now += 20_000;
    late.cadence.noteRemoteChange();
    expect(late.armedDelay()).toBe(0);
    late.stop();
  });

  it("slows to 60 seconds after ten idle minutes and returns to 30 on input", () => {
    const schedule = scheduled();
    // Ticks keep running while nobody touches the tab.
    for (let elapsed = 0; elapsed < PLANNER_SYNC_IDLE_AFTER_MS; elapsed += 30_000) {
      schedule.clock.now += 30_000;
      schedule.fire();
    }
    expect(schedule.armedDelay()).toBe(60_000);

    schedule.clock.now += 40_000;
    schedule.dispatch("pointermove");
    // 30 seconds after the last tick has already passed.
    expect(schedule.armedDelay()).toBe(0);
    schedule.fire();
    expect(schedule.armedDelay()).toBe(30_000);
    schedule.stop();
  });

  it("counts keyboard, touch, wheel, focus, and a return to the tab as input", () => {
    for (const event of ["keydown", "touchstart", "wheel", "pointerdown", "focus"]) {
      const schedule = scheduled();
      schedule.clock.now += PLANNER_SYNC_IDLE_AFTER_MS;
      expect(schedule.cadence.intervalMs()).toBe(PLANNER_SYNC_IDLE_INTERVAL_MS);
      schedule.dispatch(event);
      expect(schedule.cadence.intervalMs()).toBe(PLANNER_SYNC_INTERVAL_MS);
      schedule.stop();
    }

    const schedule = scheduled("hidden");
    schedule.clock.now += PLANNER_SYNC_IDLE_AFTER_MS;
    schedule.page.visibilityState = "visible";
    schedule.page.dispatchEvent(new Event("visibilitychange"));
    expect(schedule.cadence.intervalMs()).toBe(PLANNER_SYNC_INTERVAL_MS);
    expect(schedule.requests).toEqual(["trigger"]);
    schedule.stop();
  });

  it("syncs at once on focus, visibility, online, and offline, and stops cleanly", () => {
    const schedule = scheduled();
    schedule.dispatch("focus");
    schedule.dispatch("online");
    schedule.dispatch("offline");
    schedule.page.dispatchEvent(new Event("visibilitychange"));
    expect(schedule.requests).toEqual(["trigger", "trigger", "trigger", "trigger"]);

    schedule.stop();
    schedule.dispatch("focus");
    schedule.cadence.noteRemoteChange();
    expect(schedule.requests).toHaveLength(4);
    expect(schedule.timerCount()).toBe(0);
  });

  it("keeps the fixed 30 seconds without a cadence", () => {
    const harness = scheduleEnvironment();
    const requests: PlannerSyncReason[] = [];
    const stop = startPlannerSyncSchedule((reason) => requests.push(reason), harness.environment);
    // Paced by the page's own clock, so the delay is the interval less the time arming took.
    expect(harness.armedDelay()).toBeCloseTo(PLANNER_SYNC_INTERVAL_MS, -2);
    harness.fire();
    expect(requests).toEqual(["interval"]);
    expect(harness.armedDelay()).toBeCloseTo(PLANNER_SYNC_INTERVAL_MS, -2);
    stop();
  });
});

type Tab = { replica: PlannerReplica; fetch: ReturnType<typeof vi.fn> };

const remoteTask = task({ title: "Edited elsewhere", revision: "3", version: 1 });

/**
 * Acknowledges uploads at revision 2, and with `remote` also returns another device's change
 * at revision 3 on the first pull.
 */
function serverFetch({ remote = false } = {}) {
  let pulls = 0;
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    pulls += 1;
    const results = body.mutations.map(({ mutationId }) => ({
      mutationId,
      status: "applied" as const,
      revision: "2"
    }));
    const echoes = body.mutations.length
      ? [{ kind: "upsert" as const, revision: "2", task: task({ title: "Mine", revision: "2" }) }]
      : [];
    const changes =
      remote && pulls === 1
        ? [...echoes, { kind: "upsert" as const, revision: "3", task: remoteTask }]
        : echoes;
    return jsonResponse(
      response({
        cursor: remote ? "3" : body.mutations.length ? "2" : (body.cursor ?? "1"),
        results,
        changes
      })
    );
  });
}

function openReplica(
  fetcher: ReturnType<typeof vi.fn>,
  now: () => number,
  cursor: string | null = "1",
  extra: Partial<PlannerReplicaSyncOptions> = {}
) {
  return createPlannerReplica({
    ...options(`cadence-${crypto.randomUUID()}`, {
      initialTasks: [task()],
      cursor,
      fetch: fetcher as typeof fetch
    }),
    monotonicNow: now,
    ...extra
  });
}

/** One pull that returns `pulled` at revision 2, then nothing. */
function echoFetch(pulled: ReturnType<typeof task>) {
  let pulls = 0;
  return vi.fn(async () => {
    pulls += 1;
    const changes = pulls === 1 ? [{ kind: "upsert" as const, revision: "2", task: pulled }] : [];
    return jsonResponse(response({ cursor: "2", changes }));
  });
}

describe("leader cadence", () => {
  it("polls every 15 seconds after a pull applies a change this device did not make", async () => {
    const { clock, now } = manualClock();
    const fetcher = serverFetch({ remote: true });
    const replica = openReplica(fetcher, now);
    await replica.initialize();
    await replica.sync();
    expect(replica.getSnapshot().tasks[0]).toMatchObject({ title: "Edited elsewhere" });

    clock.now += PLANNER_SYNC_ACTIVE_INTERVAL_MS * 0.8;
    await replica.attemptSync({ reason: "interval" });
    expect(fetcher).toHaveBeenCalledTimes(2);

    // Two minutes after the remote change, the steady interval applies again.
    clock.now += PLANNER_SYNC_REMOTE_ACTIVITY_MS;
    await replica.sync();
    clock.now += PLANNER_SYNC_ACTIVE_INTERVAL_MS;
    await replica.attemptSync({ reason: "interval" });
    expect(fetcher).toHaveBeenCalledTimes(3);
    clock.now += PLANNER_SYNC_INTERVAL_MS * 0.8 - PLANNER_SYNC_ACTIVE_INTERVAL_MS;
    await replica.attemptSync({ reason: "interval" });
    expect(fetcher).toHaveBeenCalledTimes(4);
    replica.close();
  });

  it("keeps 30 seconds when a pull only returns this device's own upload", async () => {
    const { clock, now } = manualClock();
    const fetcher = serverFetch();
    const replica = openReplica(fetcher, now);
    await replica.initialize();
    await replica.patch(task().id, { title: "Mine" });
    await replica.sync();
    const uploaded = JSON.parse(String(fetcher.mock.calls[0]![1]?.body)) as PlannerSyncRequest;
    expect(uploaded.mutations).toHaveLength(1);

    clock.now += PLANNER_SYNC_ACTIVE_INTERVAL_MS;
    await replica.attemptSync({ reason: "interval" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    replica.close();
  });

  it("keeps 30 seconds while a change waits to upload, even when nobody types", async () => {
    const { clock, now } = manualClock();
    const fetcher = serverFetch();
    const replica = openReplica(fetcher, now);
    await replica.initialize();
    clock.now += PLANNER_SYNC_IDLE_AFTER_MS;
    await replica.sync();
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Idle and nothing queued: a tick 30 seconds on is not due yet.
    clock.now += PLANNER_SYNC_INTERVAL_MS;
    await replica.attemptSync({ reason: "interval" });
    expect(fetcher).toHaveBeenCalledTimes(1);

    await replica.patch(task().id, { title: "Mine" });
    expect(replica.getSnapshot().pendingCount).toBe(1);
    await replica.attemptSync({ reason: "interval" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(replica.getSnapshot().pendingCount).toBe(0);
    replica.close();
  });

  it("keeps 30 seconds when a pull echoes this device's own online command", async () => {
    const { clock, now } = manualClock();
    // A split or restore goes through an online endpoint that returns the whole task; the server
    // records it at a new revision, and the next pull echoes it.
    const fetcher = echoFetch(task({ title: "Original", version: 1, revision: "2" }));
    const replica = openReplica(fetcher, now);
    await replica.initialize();
    await replica.applyCanonicalTasks([seededPlannerTask({ title: "Original", version: 1 })]);
    await replica.sync();

    clock.now += PLANNER_SYNC_ACTIVE_INTERVAL_MS;
    await replica.attemptSync({ reason: "interval" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    replica.close();
  });

  it.each<[string, Partial<PlannerTask>]>([
    [
      "reminder",
      {
        reminder: {
          localDate: "2026-07-28",
          localTime: "09:00",
          timezone: "Europe/Zagreb",
          status: "scheduled"
        }
      }
    ],
    ["recurrence", { recurrenceStatus: "active" }]
  ])("keeps 30 seconds when a pull echoes this device's own %s edit", async (_kind, values) => {
    const { clock, now } = manualClock();
    // The reminder and recurrence endpoints bump the task's version without returning the task;
    // the inspector passes the version they report with the changed values.
    const fetcher = echoFetch(task({ title: "Original", version: 1, revision: "2" }));
    const replica = openReplica(fetcher, now);
    await replica.initialize();
    await replica.applyCanonicalTaskValues(task().id, { ...values, version: 1 });
    await replica.sync();

    clock.now += PLANNER_SYNC_ACTIVE_INTERVAL_MS;
    await replica.attemptSync({ reason: "interval" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    replica.close();
  });

  it("still polls every 15 seconds when a newer version arrives after an online command", async () => {
    const { clock, now } = manualClock();
    const fetcher = echoFetch(task({ title: "Edited elsewhere", version: 2, revision: "2" }));
    const replica = openReplica(fetcher, now);
    await replica.initialize();
    await replica.applyCanonicalTasks([seededPlannerTask({ title: "Original", version: 1 })]);
    await replica.sync();
    expect(replica.getSnapshot().tasks[0]).toMatchObject({ title: "Edited elsewhere" });

    clock.now += PLANNER_SYNC_ACTIVE_INTERVAL_MS;
    await replica.attemptSync({ reason: "interval" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    replica.close();
  });

  it("keeps a fixed 30 seconds end to end when adaptive cadence is rolled back", async () => {
    const { clock, now } = manualClock();
    const fetcher = serverFetch({ remote: true });
    const replica = openReplica(fetcher, now, "1", { adaptiveSyncCadence: false });
    await replica.initialize();
    await replica.sync();
    expect(replica.getSnapshot().tasks[0]).toMatchObject({ title: "Edited elsewhere" });

    // A remote change does not bring the next tick forward...
    clock.now += PLANNER_SYNC_ACTIVE_INTERVAL_MS;
    await replica.attemptSync({ reason: "interval" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    clock.now += PLANNER_SYNC_INTERVAL_MS * 0.8 - PLANNER_SYNC_ACTIVE_INTERVAL_MS;
    await replica.attemptSync({ reason: "interval" });
    expect(fetcher).toHaveBeenCalledTimes(2);

    // ...and ten idle minutes do not slow it.
    clock.now += PLANNER_SYNC_IDLE_AFTER_MS;
    await replica.sync();
    clock.now += PLANNER_SYNC_INTERVAL_MS * 0.8;
    await replica.attemptSync({ reason: "interval" });
    expect(fetcher).toHaveBeenCalledTimes(4);
    replica.close();
  });

  it("does not treat the first snapshot as editing elsewhere", async () => {
    const { clock, now } = manualClock();
    const fetcher = vi.fn(async () =>
      jsonResponse(
        response({ cursor: "3", changes: [{ kind: "upsert", revision: "3", task: remoteTask }] })
      )
    );
    const replica = openReplica(fetcher, now, null);
    await replica.initialize();
    await replica.sync();
    expect(replica.getSnapshot().tasks).toEqual([
      expect.objectContaining({ title: "Edited elsewhere" })
    ]);

    clock.now += PLANNER_SYNC_ACTIVE_INTERVAL_MS;
    await replica.attemptSync({ reason: "interval" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    replica.close();
  });

  it("still waits for Retry-After during a burst", async () => {
    const { clock, now } = manualClock();
    let calls = 0;
    const fetcher = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse(
          response({ cursor: "3", changes: [{ kind: "upsert", revision: "3", task: remoteTask }] })
        );
      }
      return new Response(JSON.stringify({ error: "rate-limited" }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "60" }
      });
    });
    const replica = createPlannerReplica({
      ...options(`cadence-${crypto.randomUUID()}`, {
        initialTasks: [task()],
        cursor: "1",
        fetch: fetcher as typeof fetch,
        retryDelaysMs: [0]
      }),
      monotonicNow: now,
      scheduleWakeUp: () => () => undefined
    });
    await replica.initialize();
    await replica.sync();
    clock.now += PLANNER_SYNC_ACTIVE_INTERVAL_MS;
    await expect(replica.attemptSync({ reason: "interval" })).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);

    for (let tick = 0; tick < 3; tick += 1) {
      clock.now += PLANNER_SYNC_ACTIVE_INTERVAL_MS;
      const attempt = await replica.attemptSync({ reason: "interval" });
      expect(attempt.status).toBe("deferred");
    }
    expect(fetcher).toHaveBeenCalledTimes(2);
    replica.close();
  });
});

describe("cadence across tabs", () => {
  async function openTabs(count: number, now: () => number) {
    const databaseName = `cadence-tabs-${crypto.randomUUID()}`;
    const factory = new IDBFactory();
    const tabs: Tab[] = [];
    for (let index = 0; index < count; index += 1) {
      const fetcher = serverFetch();
      const replica = createPlannerReplica({
        ...options(databaseName, {
          indexedDB: factory,
          IDBKeyRange,
          initialTasks: [task()],
          cursor: "1",
          fetch: fetcher as typeof fetch,
          sessionVerificationFetch: networkSessionVerification("owner-one")
        }),
        syncLeadership: true,
        monotonicNow: now
      });
      await replica.initialize();
      tabs.push({ replica, fetch: fetcher });
    }
    await Promise.all(
      tabs.map(({ replica }) =>
        (
          replica as unknown as { leadership: { start(): Promise<void> } | null }
        ).leadership?.start()
      )
    );
    await vi.waitFor(() => {
      expect(tabs.filter(({ replica }) => replica.isSyncLeader)).toHaveLength(1);
    });
    return tabs;
  }

  const delivered = () => new Promise((resolve) => setTimeout(resolve, 5));

  it("paces a follower's ticks by the remote changes its leader applies", async () => {
    installTabCoordination(new TestLockManager());
    const { clock, now } = manualClock();
    const tabs = await openTabs(2, now);
    const leader = tabs.find(({ replica }) => replica.isSyncLeader)!;
    const follower = tabs.find(({ replica }) => !replica.isSyncLeader)!;
    leader.fetch.mockImplementation(serverFetch({ remote: true }));

    const harness = scheduleEnvironment();
    const stop = follower.replica.startSyncSchedule(harness.environment);
    expect(harness.armedDelay()).toBe(PLANNER_SYNC_INTERVAL_MS);

    clock.now += 1_000;
    await leader.replica.sync();
    await delivered();
    expect(harness.armedDelay()).toBe(PLANNER_SYNC_ACTIVE_INTERVAL_MS - 1_000);

    clock.now += PLANNER_SYNC_ACTIVE_INTERVAL_MS;
    harness.fire();
    await vi.waitFor(() => expect(leader.fetch).toHaveBeenCalledTimes(2));
    expect(follower.fetch).not.toHaveBeenCalled();
    stop();
    for (const tab of tabs) tab.replica.close();
  });

  it("keeps the leader at 30 seconds while the owner works in another tab", async () => {
    installTabCoordination(new TestLockManager());
    const { clock, now } = manualClock();
    const tabs = await openTabs(2, now);
    const leader = tabs.find(({ replica }) => replica.isSyncLeader)!;
    const follower = tabs.find(({ replica }) => !replica.isSyncLeader)!;

    // Ten quiet minutes in every tab: the leader is idle.
    clock.now += PLANNER_SYNC_IDLE_AFTER_MS;
    await leader.replica.sync();
    clock.now += PLANNER_SYNC_INTERVAL_MS;
    await leader.replica.attemptSync({ reason: "interval" });
    expect(leader.fetch).toHaveBeenCalledTimes(1);

    // Input in the follower reaches the leader, which is back at the steady interval.
    const harness = scheduleEnvironment();
    const stop = follower.replica.startSyncSchedule(harness.environment);
    harness.dispatch("pointerdown");
    await delivered();
    await leader.replica.attemptSync({ reason: "interval" });
    expect(leader.fetch).toHaveBeenCalledTimes(2);
    expect(follower.fetch).not.toHaveBeenCalled();
    stop();
    for (const tab of tabs) tab.replica.close();
  });
});
