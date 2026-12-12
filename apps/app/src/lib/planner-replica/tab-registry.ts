import { createPlannerPageReplica, type PlannerPageReplicaOptions } from "./page-replica";
import type { PlannerReplica } from "./replica";
import { DEFAULT_REPLICA_DATABASE_NAME, type PlannerReplicaBootstrap } from "./storage";

/**
 * How long an unused tab replica stays open. Planner and Tasks are separate routes, so a
 * client-side navigation unmounts one before the other mounts; the grace period lets the next
 * route reuse the open replica, its loaded projection, and its sync leadership.
 */
export const PLANNER_TAB_REPLICA_RELEASE_GRACE_MS = 15_000;

export type PlannerTabReplicaOptions = Omit<PlannerPageReplicaOptions, "online"> & {
  /** A cached offline shell: the replica never syncs, leads, or forwards. */
  forceOffline?: boolean;
};

type Entry = {
  replica: PlannerReplica;
  retainers: number;
  releaseTimer: ReturnType<typeof setTimeout> | null;
  adoptedBootstrap: string | null;
};

function bootstrapKey(bootstrap: PlannerReplicaBootstrap | undefined): string | null {
  return bootstrap ? JSON.stringify(bootstrap) : null;
}

/**
 * One replica per tab (LF-30). Planner, its Quick Add, route Quick Add, and Tasks used to open
 * their own replicas, each with a Dexie connection, BroadcastChannel, session check, and sync
 * loop. Every surface of a tab now shares the replica for its owner, session, mode, and
 * connectivity, so one projection is loaded and one tab-level sync path runs.
 */
export class PlannerTabReplicaRegistry {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly graceMs = PLANNER_TAB_REPLICA_RELEASE_GRACE_MS,
    private readonly create: (options: PlannerPageReplicaOptions) => PlannerReplica = (options) =>
      createPlannerPageReplica(options)
  ) {}

  /** Identifies the replica a set of options shares. */
  key(options: PlannerTabReplicaOptions): string {
    return JSON.stringify([
      options.databaseName ?? DEFAULT_REPLICA_DATABASE_NAME,
      options.ownerId,
      options.mode,
      options.syncScopeToken ?? null,
      options.forceOffline === true
    ]);
  }

  /**
   * Returns the tab's replica for these options, creating it on first use. Safe to call during
   * render: an instance nobody retains closes after the grace period.
   */
  get(
    options: PlannerTabReplicaOptions,
    create: (options: PlannerPageReplicaOptions) => PlannerReplica = this.create
  ): PlannerReplica {
    const key = this.key(options);
    const existing = this.entries.get(key);
    if (existing && !existing.replica.isClosed && !existing.replica.isPurged) {
      return existing.replica;
    }
    if (existing) this.drop(key, existing);
    const { forceOffline, ...replicaOptions } = options;
    const replica = create({
      ...replicaOptions,
      ...(forceOffline ? { online: () => false, syncLeadership: false } : {})
    });
    const entry: Entry = {
      replica,
      retainers: 0,
      releaseTimer: null,
      adoptedBootstrap: bootstrapKey(options.bootstrap)
    };
    this.entries.set(key, entry);
    this.scheduleRelease(key, entry);
    return replica;
  }

  /**
   * Keeps a replica open while a mounted surface uses it, and records what that surface adds:
   * Planner's bootstrap for the offline shells and its sync diagnostics tracker. Returns the
   * release.
   */
  retain(replica: PlannerReplica, options?: Partial<PlannerTabReplicaOptions>): () => void {
    const found = [...this.entries].find(([, entry]) => entry.replica === replica);
    if (!found) return () => undefined;
    const [key, entry] = found;
    entry.retainers += 1;
    if (entry.releaseTimer) clearTimeout(entry.releaseTimer);
    entry.releaseTimer = null;
    const nextBootstrap = bootstrapKey(options?.bootstrap);
    if (options?.bootstrap && nextBootstrap !== entry.adoptedBootstrap) {
      entry.adoptedBootstrap = nextBootstrap;
      void replica.adoptBootstrap(options.bootstrap).catch(() => undefined);
    }
    if (options?.syncActivity) replica.setSyncActivity(options.syncActivity);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry.retainers -= 1;
      if (entry.retainers <= 0 && this.entries.get(key) === entry) this.scheduleRelease(key, entry);
    };
  }

  /** Closes every replica, for example in tests. */
  closeAll() {
    for (const [key, entry] of [...this.entries]) this.drop(key, entry);
  }

  private scheduleRelease(key: string, entry: Entry) {
    if (entry.releaseTimer) clearTimeout(entry.releaseTimer);
    entry.releaseTimer = setTimeout(() => {
      entry.releaseTimer = null;
      if (entry.retainers <= 0 && this.entries.get(key) === entry) this.drop(key, entry);
    }, this.graceMs);
    (entry.releaseTimer as unknown as { unref?: () => void }).unref?.();
  }

  private drop(key: string, entry: Entry) {
    if (entry.releaseTimer) clearTimeout(entry.releaseTimer);
    entry.releaseTimer = null;
    if (this.entries.get(key) === entry) this.entries.delete(key);
    if (!entry.replica.isClosed) entry.replica.close();
  }
}

/** The registry of this browser tab. */
export const plannerTabReplicas = new PlannerTabReplicaRegistry();
