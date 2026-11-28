import { REPLICA_CHANNEL_PREFIX } from "./storage";
import type { PlannerSyncReason } from "./sync-cadence";

/** How long a follower waits for the leader to acknowledge a request before syncing itself. */
export const SYNC_LEADER_ACK_TIMEOUT_MS = 1_500;
/**
 * After an unacknowledged request, a follower syncs by itself for this long instead of paying the
 * acknowledgement wait again, until the leader is heard from.
 */
export const SYNC_LEADER_UNRESPONSIVE_MS = 30_000;

/** Aggregate counts of a sync the leader ran, for the follower's sync details. */
export type SyncLeaderCounts = { label: string; value: number }[];

export type SyncLeaderOutcome =
  | { status: "synced" | "offline" | "local" | "unavailable" }
  | { status: "deferred"; retryInMs: number }
  | { status: "failed"; message: string };

export type SyncLeaderRequest = {
  explicit: boolean;
  userGesture: boolean;
  reason: PlannerSyncReason;
};

type LeaderMessage =
  | { kind: "sync-leader"; requestSync: false; session: string; tabId: string }
  | {
      kind: "sync-request";
      requestSync: false;
      session: string;
      tabId: string;
      requestId: string;
      request: SyncLeaderRequest;
    }
  | { kind: "sync-ack"; requestSync: false; session: string; tabId: string; requestId: string }
  | {
      kind: "sync-result";
      requestSync: false;
      session: string;
      tabId: string;
      requestId: string;
      outcome: SyncLeaderOutcome;
    }
  | {
      kind: "sync-state";
      requestSync: false;
      session: string;
      tabId: string;
      syncing: boolean;
      /** On a finished sync: how it ended and its aggregate counts. */
      result?: SyncLeaderSyncResult;
    };

/** How a leader's sync ended, for every tab's sync details. Counts only, never content. */
export type SyncLeaderSyncResult = { succeeded: boolean; counts: SyncLeaderCounts };

export type SyncLeadershipHost = {
  /** The browser's lock manager, or null where Web Locks are unavailable. */
  locks: LockManager | null;
  /** Owner-scoped coordination name, such as the replica's database and owner. */
  coordinationKey: string;
  /** The owner-and-session binding; leadership is per owner and session. */
  sessionBinding: string;
  post(message: LeaderMessage): void;
  /** Runs one sync in this tab, which is the leader. */
  runSync(request: SyncLeaderRequest): Promise<SyncLeaderOutcome>;
  /** Called when this tab gains or loses leadership. */
  leadershipChanged(leader: boolean): void;
  /** Called when the leader starts or finishes a sync. */
  remoteSyncChanged(syncing: boolean, result?: SyncLeaderSyncResult): void;
};

type PendingForward = {
  requestId: string;
  request: SyncLeaderRequest;
  acknowledgedBy: string | null;
  resolve(outcome: SyncLeaderOutcome | null): void;
  ackTimer: ReturnType<typeof setTimeout> | null;
};

function isLeaderMessage(value: unknown): value is LeaderMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as Partial<LeaderMessage>;
  return (
    typeof message.kind === "string" &&
    message.kind.startsWith("sync-") &&
    typeof message.session === "string" &&
    typeof message.tabId === "string"
  );
}

/** Lock name for the sync leader of one owner and session. */
export function syncLeaderLockName(coordinationKey: string, session: string): string {
  return `${REPLICA_CHANNEL_PREFIX}-sync-leader:${coordinationKey}:${session}`;
}

/**
 * A short, non-reversible identifier for an owner-and-session binding. Lock names and channel
 * messages carry this, never the binding itself.
 */
export async function syncLeaderSessionKey(sessionBinding: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return "session";
  const digest = await subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`uredan-planner-sync-leader:${sessionBinding}`)
  );
  return [...new Uint8Array(digest).slice(0, 12)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * One sync leader per owner and session across the browser's tabs (LF-30, ADR 0057 B1).
 *
 * Every tab queues for an exclusive Web Lock and holds it while open, so exactly one tab leads
 * and the next one in line takes over as soon as the leader closes, reloads, or stops. Only the
 * leader polls, uploads, and pulls. Other tabs forward their sync requests over the replica's
 * BroadcastChannel and wait for the leader's outcome; the leader's committed changes reach them
 * as ordinary `changed` messages. A follower whose request is not acknowledged in time syncs by
 * itself under the shared sync lock, so a missing leader never strands queued work.
 */
export class PlannerReplicaSyncLeadership {
  readonly tabId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
  private session: string | null = null;
  private leader = false;
  private stopped = false;
  /** A frozen page (Page Lifecycle) gives up its place until it resumes. */
  private suspended = false;
  private knownLeader: string | null = null;
  private lockRequest: { controller: AbortController; release: (() => void) | null } | null = null;
  private readonly pending = new Map<string, PendingForward>();
  private started: Promise<void> | null = null;
  private unresponsiveUntil = Number.NEGATIVE_INFINITY;
  /** Whether this tab, as leader, last told followers it was syncing. */
  private reportedSyncing = false;
  private readonly lifecycle: Pick<EventTarget, "addEventListener" | "removeEventListener"> | null =
    typeof document !== "undefined" ? document : null;

  constructor(private readonly host: SyncLeadershipHost) {
    this.lifecycle?.addEventListener("freeze", this.handleFreeze);
    this.lifecycle?.addEventListener("resume", this.handleResume);
  }

  /** True while this tab is the leader. */
  get isLeader(): boolean {
    return this.leader;
  }

  /** Whether requests should go to another tab. */
  get isFollower(): boolean {
    return (
      !this.leader &&
      !this.stopped &&
      !this.suspended &&
      this.host.locks !== null &&
      this.session !== null &&
      Date.now() >= this.unresponsiveUntil
    );
  }

  /** Starts queueing for leadership. Resolves once the session key is known. */
  start(): Promise<void> {
    this.started ??= (async () => {
      const session = await syncLeaderSessionKey(this.host.sessionBinding);
      if (this.stopped) return;
      this.session = session;
      this.requestLeadership();
    })();
    return this.started;
  }

  private requestLeadership() {
    const locks = this.host.locks;
    if (!locks || !this.session || this.stopped || this.suspended || this.lockRequest) return;
    const request: { controller: AbortController; release: (() => void) | null } = {
      controller: new AbortController(),
      release: null
    };
    this.lockRequest = request;
    void locks
      .request(
        syncLeaderLockName(this.host.coordinationKey, this.session),
        { signal: request.controller.signal },
        async () => {
          if (this.stopped || this.suspended || this.lockRequest !== request) return;
          this.leader = true;
          this.knownLeader = this.tabId;
          this.unresponsiveUntil = Number.NEGATIVE_INFINITY;
          this.announce();
          this.host.leadershipChanged(true);
          // Requests sent to the previous leader may never be answered: run them here.
          for (const forward of [...this.pending.values()]) this.finish(forward, null);
          await new Promise<void>((release) => {
            request.release = release;
          });
        }
      )
      .catch(() => undefined)
      .finally(() => {
        if (this.lockRequest === request) this.lockRequest = null;
        if (!this.leader || this.lockRequest) return;
        this.leader = false;
        this.host.leadershipChanged(false);
      });
  }

  private releaseLeadership() {
    const request = this.lockRequest;
    if (!request) return;
    // Followers show the leader's sync; never leave them showing one this tab will not finish.
    if (this.leader && this.reportedSyncing) this.reportSyncing(false);
    this.lockRequest = null;
    request.controller.abort();
    request.release?.();
    if (this.leader) {
      this.leader = false;
      this.host.leadershipChanged(false);
    }
  }

  /** A frozen leader would hold the lock while answering nothing; let the next tab lead. */
  private readonly handleFreeze = () => {
    this.suspended = true;
    this.releaseLeadership();
  };

  private readonly handleResume = () => {
    if (!this.suspended) return;
    this.suspended = false;
    this.requestLeadership();
  };

  /** Gives up leadership (or the place in line) for good. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.lifecycle?.removeEventListener("freeze", this.handleFreeze);
    this.lifecycle?.removeEventListener("resume", this.handleResume);
    this.releaseLeadership();
    for (const forward of [...this.pending.values()]) this.finish(forward, null);
  }

  private announce() {
    if (!this.session) return;
    this.host.post({
      kind: "sync-leader",
      requestSync: false,
      session: this.session,
      tabId: this.tabId
    });
  }

  /** The leader reports its sync activity so followers can show it. */
  reportSyncing(syncing: boolean, result?: SyncLeaderSyncResult) {
    if (!this.leader || !this.session) return;
    this.reportedSyncing = syncing;
    this.host.post({
      kind: "sync-state",
      requestSync: false,
      session: this.session,
      tabId: this.tabId,
      syncing,
      ...(result ? { result } : {})
    });
  }

  /**
   * Asks the leader to sync. Resolves with its outcome, or `null` when this tab must sync by
   * itself: it is the leader, Web Locks are unavailable, or no leader acknowledged in time.
   */
  async forward(request: SyncLeaderRequest): Promise<SyncLeaderOutcome | null> {
    await this.start();
    if (!this.isFollower) return null;
    return await new Promise<SyncLeaderOutcome | null>((resolve) => {
      const forward: PendingForward = {
        requestId: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
        request,
        acknowledgedBy: null,
        resolve,
        ackTimer: null
      };
      this.pending.set(forward.requestId, forward);
      this.send(forward);
    });
  }

  private send(forward: PendingForward) {
    if (!this.session) {
      this.finish(forward, null);
      return;
    }
    forward.acknowledgedBy = null;
    if (forward.ackTimer) clearTimeout(forward.ackTimer);
    forward.ackTimer = setTimeout(() => {
      if (forward.acknowledgedBy !== null) return;
      // The leader may be frozen or gone; stop waiting on it until it is heard from, and stop
      // showing a sync it may never finish.
      this.unresponsiveUntil = Date.now() + SYNC_LEADER_UNRESPONSIVE_MS;
      this.host.remoteSyncChanged(false);
      this.finish(forward, null);
    }, SYNC_LEADER_ACK_TIMEOUT_MS);
    this.host.post({
      kind: "sync-request",
      requestSync: false,
      session: this.session,
      tabId: this.tabId,
      requestId: forward.requestId,
      request: forward.request
    });
  }

  private finish(forward: PendingForward, outcome: SyncLeaderOutcome | null) {
    if (!this.pending.delete(forward.requestId)) return;
    if (forward.ackTimer) clearTimeout(forward.ackTimer);
    forward.resolve(outcome);
  }

  /** Handles a coordination message from another tab. */
  receive(value: unknown) {
    if (!isLeaderMessage(value) || this.stopped || value.session !== this.session) return;
    if (value.tabId === this.tabId) return;
    if (value.kind !== "sync-request") this.unresponsiveUntil = Number.NEGATIVE_INFINITY;
    switch (value.kind) {
      case "sync-leader": {
        const changed = this.knownLeader !== value.tabId;
        this.knownLeader = value.tabId;
        // The previous leader is gone, and with it any sync it was showing; the new one reports
        // its own.
        if (changed) this.host.remoteSyncChanged(false);
        // A new leader never saw requests sent to the old one; send them again.
        if (changed) {
          for (const forward of this.pending.values()) {
            if (forward.acknowledgedBy !== value.tabId) this.send(forward);
          }
        }
        return;
      }
      case "sync-request": {
        if (!this.leader || !this.session) return;
        this.host.post({
          kind: "sync-ack",
          requestSync: false,
          session: this.session,
          tabId: this.tabId,
          requestId: value.requestId
        });
        const session = this.session;
        void this.host
          .runSync(value.request)
          .catch((error: unknown): SyncLeaderOutcome => ({
            status: "failed",
            message: error instanceof Error ? error.message : "Planner sync failed."
          }))
          .then((outcome) => {
            if (this.stopped) return;
            this.host.post({
              kind: "sync-result",
              requestSync: false,
              session,
              tabId: this.tabId,
              requestId: value.requestId,
              outcome
            });
          });
        return;
      }
      case "sync-ack": {
        const forward = this.pending.get(value.requestId);
        if (!forward) return;
        forward.acknowledgedBy = value.tabId;
        this.knownLeader = value.tabId;
        if (forward.ackTimer) clearTimeout(forward.ackTimer);
        forward.ackTimer = null;
        return;
      }
      case "sync-result": {
        const forward = this.pending.get(value.requestId);
        if (forward) this.finish(forward, value.outcome);
        return;
      }
      case "sync-state":
        this.knownLeader = value.tabId;
        this.host.remoteSyncChanged(value.syncing, value.result);
        return;
    }
  }
}
