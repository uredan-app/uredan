/**
 * Opt-in replica cost benchmark (LF-29, LF-30). It runs against fake-indexeddb, so absolute
 * times are slower than a browser's IndexedDB; compare runs of this file with each other only.
 *
 *   UREDAN_REPLICA_BENCH=1 pnpm --filter @uredan/app exec vitest run \
 *     src/lib/planner-replica-perf.bench.test.ts
 *
 * Set UREDAN_REPLICA_BENCH_OUT to a file path to also write the numbers as JSON.
 */
import { writeFileSync } from "node:fs";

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
  positionKeyFromLegacySortKey,
  response,
  task,
  vi,
  type PlannerSyncRequest,
  type SyncTask
} from "./planner-replica-test-support";
import {
  installTabCoordination,
  networkSessionVerification,
  resetTabCoordination,
  TestLockManager
} from "./planner-replica-tab-test-support";
import type { PlannerReplica, PlannerReplicaSnapshot } from "./planner-replica";

const enabled = process.env.UREDAN_REPLICA_BENCH === "1";
const TOTAL_TASKS = 5_000;
const COMPLETED_TASKS = 3_000;
const SAMPLES = 15;
const TODAY = "2026-07-28";

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function taskId(index: number): string {
  return `00000000-0000-4000-9000-${String(index).padStart(12, "0")}`;
}

/** 2,000 active tasks over 28 days, Braindump, backlogs, and Lists; 3,000 completed history. */
export function syntheticTasks(): SyncTask[] {
  const tasks: SyncTask[] = [];
  const groupCounts = new Map<string, number>();
  const nextPosition = (group: string) => {
    const next = (groupCounts.get(group) ?? 0) + 1;
    groupCounts.set(group, next);
    return positionKeyFromLegacySortKey(next * 1024);
  };
  for (let index = 0; index < TOTAL_TASKS; index += 1) {
    const completed = index < COMPLETED_TASKS;
    let plannedDate: string | null = null;
    let backlogWeekStart: string | null = null;
    if (completed) plannedDate = addDays(TODAY, -1 - (index % 120));
    else if (index % 10 < 6) plannedDate = addDays(TODAY, index % 28);
    else if (index % 10 === 6) backlogWeekStart = "2026-07-27";
    const group = plannedDate ?? backlogWeekStart ?? "braindump";
    tasks.push(
      task({
        id: taskId(index),
        title: `Task ${index}`,
        plannedDate,
        backlogWeekStart,
        positionKey: nextPosition(group),
        completedAt: completed ? `${plannedDate}T18:00:00.000Z` : null,
        listId: index % 7 === 0 ? `00000000-0000-4000-b000-00000000000${index % 5}` : null,
        labels:
          index % 3 === 0 ? [{ id: "00000000-0000-4000-b000-000000000100", name: "Focus" }] : [],
        version: 1,
        revision: String(index + 1),
        createdAt: "2026-05-01T08:00:00.000Z"
      })
    );
  }
  return tasks;
}

type Stats = { median: number; p95: number; mean: number };

function stats(values: number[]): Stats {
  const sorted = [...values].sort((left, right) => left - right);
  const at = (fraction: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))]!;
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    median: round(at(0.5)),
    p95: round(at(0.95)),
    mean: round(values.reduce((total, value) => total + value, 0) / values.length)
  };
}

/** How many task objects (and their group lists) a snapshot change replaced. */
function identityChurn(previous: PlannerReplicaSnapshot, next: PlannerReplicaSnapshot) {
  const before = new Map(previous.tasks.map((item) => [item.id, item]));
  let changedTasks = 0;
  for (const item of next.tasks) if (before.get(item.id) !== item) changedTasks += 1;
  return changedTasks;
}

const results: Record<string, unknown> = {};

afterEach(() => {
  resetTabCoordination();
});

describe.runIf(enabled)("planner replica cost with 5,000 tasks", () => {
  const seed = syntheticTasks();

  async function openReplica(
    databaseName: string,
    factory: IDBFactory,
    {
      syncLeadership,
      ...overrides
    }: Parameters<typeof options>[1] & { syncLeadership?: boolean } = {}
  ) {
    const replica = createPlannerReplica({
      ...options(databaseName, {
        indexedDB: factory,
        IDBKeyRange,
        initialTasks: seed,
        cursor: String(TOTAL_TASKS),
        // Like the network, so the first activation's quarantine message arrives during it.
        sessionVerificationFetch: networkSessionVerification("owner-one"),
        ...overrides
      }),
      ...(syncLeadership === undefined ? {} : { syncLeadership })
    });
    return replica;
  }

  /** Marks the seeded replica as fully synced so later pulls are ordinary forward pulls. */
  async function completeBootstrap(replica: PlannerReplica, fetcher: ReturnType<typeof vi.fn>) {
    fetcher.mockImplementationOnce(async () =>
      jsonResponse(response({ cursor: String(TOTAL_TASKS) }))
    );
    await replica.sync();
  }

  it("measures cold open, local commands, rebase, and peer refresh", async () => {
    installTabCoordination(new TestLockManager());
    const factory = new IDBFactory();
    const databaseName = `replica-bench-${crypto.randomUUID()}`;
    // Like a server, every acknowledgement carries a revision above any the replica has seen.
    let revision = 100_000;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      return jsonResponse(
        response({
          cursor: String(TOTAL_TASKS),
          results: body.mutations.map((mutation) => ({
            mutationId: mutation.mutationId,
            status: "applied" as const,
            revision: String((revision += 1))
          }))
        })
      );
    });
    const replica = await openReplica(databaseName, factory, { fetch: fetcher as typeof fetch });
    let started = performance.now();
    await replica.initialize();
    const coldOpenMs = performance.now() - started;
    await completeBootstrap(replica, fetcher);

    let emissions = 0;
    const unsubscribe = replica.subscribe(() => {
      emissions += 1;
    });

    const todayTasks = seed.filter(
      (item) => item.plannedDate === addDays(TODAY, 2) && item.completedAt === null
    );
    expect(todayTasks.length).toBeGreaterThan(SAMPLES);

    const commandTimes: Record<string, number[]> = {
      patch: [],
      setCompletion: [],
      create: [],
      place: []
    };
    const churn: Record<string, number[]> = { patch: [], setCompletion: [], create: [], place: [] };
    const emissionsPerCommand: Record<string, number[]> = {
      patch: [],
      setCompletion: [],
      create: [],
      place: []
    };
    const measure = async (name: string, action: () => Promise<unknown>) => {
      const before = replica.getSnapshot();
      const beforeEmissions = emissions;
      const commandStarted = performance.now();
      await action();
      commandTimes[name]!.push(performance.now() - commandStarted);
      emissionsPerCommand[name]!.push(emissions - beforeEmissions);
      churn[name]!.push(identityChurn(before, replica.getSnapshot()));
    };
    for (let sample = 0; sample < SAMPLES; sample += 1) {
      const target = todayTasks[sample]!;
      await measure("patch", () => replica.patch(target.id, { title: `Renamed ${sample}` }));
      await measure("setCompletion", () => replica.setCompletion(target.id, true));
      await measure("create", () =>
        replica.create({
          id: `00000000-0000-4000-a000-${String(sample).padStart(12, "0")}`,
          title: `Created ${sample}`,
          plannedDate: addDays(TODAY, 2),
          backlogWeekStart: null
        })
      );
      await measure("place", () =>
        replica.place(todayTasks[SAMPLES + sample]!.id, {
          plannedDate: addDays(TODAY, 2),
          backlogWeekStart: null,
          index: 0
        })
      );
    }

    // Upload the queued commands, then acknowledge a single command.
    await replica.sync();
    const ackTimes: number[] = [];
    for (let sample = 0; sample < SAMPLES; sample += 1) {
      await replica.patch(todayTasks[sample]!.id, { title: `Ack ${sample}` });
      started = performance.now();
      await replica.sync();
      ackTimes.push(performance.now() - started);
    }

    // A forward pull of 100 changed tasks.
    const pullTimes: number[] = [];
    for (let sample = 0; sample < 5; sample += 1) {
      const changes = seed.slice(COMPLETED_TASKS, COMPLETED_TASKS + 100).map((item, index) => ({
        kind: "upsert" as const,
        revision: String(TOTAL_TASKS + 100 + sample),
        task: {
          ...item,
          title: `Pulled ${sample}-${index}`,
          version: 2 + sample,
          revision: String(TOTAL_TASKS + 100 + sample)
        }
      }));
      fetcher.mockImplementationOnce(async () =>
        jsonResponse(response({ cursor: String(TOTAL_TASKS + 100 + sample), changes }))
      );
      started = performance.now();
      await replica.sync();
      pullTimes.push(performance.now() - started);
    }

    // One revision continued over three pages of 100.
    const continuationTimes: number[] = [];
    for (let sample = 0; sample < 3; sample += 1) {
      const revision = String(TOTAL_TASKS + 200 + sample);
      const pages = [0, 1, 2].map((page) =>
        seed
          .slice(COMPLETED_TASKS + page * 100, COMPLETED_TASKS + (page + 1) * 100)
          .map((item) => ({
            kind: "upsert" as const,
            revision,
            task: { ...item, title: `Group ${sample}`, version: 10 + sample, revision }
          }))
      );
      const previousCursor = String(TOTAL_TASKS + 104);
      fetcher
        .mockImplementationOnce(async () =>
          jsonResponse(
            response({
              cursor: previousCursor,
              changes: pages[0],
              hasMore: true,
              continuation: { revision, afterTaskId: pages[0]!.at(-1)!.task.id }
            })
          )
        )
        .mockImplementationOnce(async () =>
          jsonResponse(
            response({
              cursor: previousCursor,
              changes: pages[1],
              hasMore: true,
              continuation: { revision, afterTaskId: pages[1]!.at(-1)!.task.id }
            })
          )
        )
        .mockImplementationOnce(async () =>
          jsonResponse(response({ cursor: revision, changes: pages[2] }))
        );
      started = performance.now();
      await replica.sync();
      continuationTimes.push(performance.now() - started);
    }

    // Another tab sees a change.
    const peer = await openReplica(databaseName, factory, { fetch: fetcher as typeof fetch });
    await peer.initialize();
    const peerTimes: number[] = [];
    for (let sample = 0; sample < SAMPLES; sample += 1) {
      const title = `Peer ${sample}`;
      const seen = new Promise<void>((resolve) => {
        const stop = peer.subscribe(() => {
          if (peer.getSnapshot().tasks.some((item) => item.title === title)) {
            stop();
            resolve();
          }
        });
      });
      started = performance.now();
      await replica.patch(todayTasks[sample]!.id, { title });
      await seen;
      peerTimes.push(performance.now() - started);
    }
    // A create right after another tab wrote reads every row once (the projection may be behind).
    const createAfterPeerTimes: number[] = [];
    for (let sample = 0; sample < SAMPLES; sample += 1) {
      await peer.patch(todayTasks[sample]!.id, { title: `Peer write ${sample}` });
      started = performance.now();
      await replica.create({
        id: `00000000-0000-4000-c000-${String(sample).padStart(12, "0")}`,
        title: `After peer ${sample}`,
        plannedDate: addDays(TODAY, 3),
        backlogWeekStart: null
      });
      createAfterPeerTimes.push(performance.now() - started);
    }
    // Once another tab's change message has arrived, the projection is current again (builds
    // after LF-29), so a create reads no other row.
    const createAfterPeerSeenTimes: number[] = [];
    for (let sample = 0; sample < SAMPLES; sample += 1) {
      const title = `Peer seen ${sample}`;
      const seen = new Promise<void>((resolve) => {
        const stop = replica.subscribe(() => {
          if (replica.getSnapshot().tasks.some((item) => item.title === title)) {
            stop();
            resolve();
          }
        });
      });
      await peer.patch(todayTasks[sample]!.id, { title });
      await seen;
      // Without a leader here, both tabs sync after the edit; let those syncs and their change
      // messages land first.
      await vi.waitFor(() => {
        for (const tab of [peer, replica]) {
          expect(tab.getSnapshot()).toMatchObject({ phase: "idle", pendingCount: 0 });
        }
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      started = performance.now();
      await replica.create({
        id: `00000000-0000-4000-d000-${String(sample).padStart(12, "0")}`,
        title: `After seen peer ${sample}`,
        plannedDate: addDays(TODAY, 4),
        backlogWeekStart: null
      });
      createAfterPeerSeenTimes.push(performance.now() - started);
    }
    unsubscribe();
    peer.close();
    replica.close();

    Object.assign(results, {
      fakeIndexedDb: true,
      tasks: TOTAL_TASKS,
      completed: COMPLETED_TASKS,
      coldOpenMs: Math.round(coldOpenMs),
      localCommandMs: Object.fromEntries(
        Object.entries(commandTimes).map(([name, values]) => [name, stats(values)])
      ),
      snapshotEmissionsPerCommand: Object.fromEntries(
        Object.entries(emissionsPerCommand).map(([name, values]) => [name, stats(values).median])
      ),
      replacedTaskObjectsPerCommand: Object.fromEntries(
        Object.entries(churn).map(([name, values]) => [name, stats(values).median])
      ),
      syncAcknowledgeOneMs: stats(ackTimes),
      syncPull100Ms: stats(pullTimes),
      syncContinuation3x100Ms: stats(continuationTimes),
      peerTabSeesChangeMs: stats(peerTimes),
      createAfterAnotherTabWroteMs: stats(createAfterPeerTimes),
      createAfterAnotherTabsChangeArrivedMs: stats(createAfterPeerSeenTimes)
    });
  }, 600_000);

  it("counts sync requests per edit with three open tabs", async () => {
    const lockManager = installTabCoordination(new TestLockManager());
    const factory = new IDBFactory();
    const databaseName = `replica-bench-tabs-${crypto.randomUUID()}`;
    let requests = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requests += 1;
      const body = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      return jsonResponse(
        response({
          cursor: String(TOTAL_TASKS),
          results: body.mutations.map((mutation) => ({
            mutationId: mutation.mutationId,
            status: "applied" as const,
            revision: String(TOTAL_TASKS + 1)
          }))
        })
      );
    });
    // Ignored by builds before LF-30, which sync from every tab.
    const tabOptions = { fetch: fetcher as typeof fetch, syncLeadership: true };
    const tabs = [
      await openReplica(databaseName, factory, tabOptions),
      await openReplica(databaseName, factory, tabOptions),
      await openReplica(databaseName, factory, tabOptions)
    ];
    for (const tab of tabs) await tab.initialize();
    await completeBootstrap(tabs[0]!, fetcher);
    await waitForQuiet(lockManager);
    const edits = 10;
    requests = 0;
    for (let edit = 0; edit < edits; edit += 1) {
      const writer = tabs[edit % tabs.length]!;
      await writer.patch(seed[COMPLETED_TASKS + edit]!.id, { title: `Edit ${edit}` });
      // Planner and Tasks ask for a sync after every local command.
      await writer.sync();
      await waitForQuiet(lockManager);
    }
    for (const tab of tabs) tab.close();
    results.syncRequestsPerEditWithThreeTabs = requests / edits;
  }, 600_000);

  it("reports", () => {
    console.log(JSON.stringify(results, null, 2));
    if (process.env.UREDAN_REPLICA_BENCH_OUT) {
      writeFileSync(process.env.UREDAN_REPLICA_BENCH_OUT, JSON.stringify(results, null, 2));
    }
  });
});

/** Lets peer refreshes and any follow-up syncs finish. */
async function waitForQuiet(_lockManager: TestLockManager) {
  for (let round = 0; round < 40; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
