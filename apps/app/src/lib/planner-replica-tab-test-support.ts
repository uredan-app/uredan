import { vi } from "vitest";

/**
 * BroadcastChannel for tests that open several replicas ("tabs") in one process. Messages reach
 * every other open instance with the same name, never the sender. Like a browser channel, each
 * message is delivered in a later task, so a receiver can act on stale state in between; set
 * `TestBroadcastChannel.synchronous` to deliver in the sender's call instead.
 */
export class TestBroadcastChannel {
  static synchronous = false;
  static readonly instances: TestBroadcastChannel[] = [];
  private static readonly channels = new Map<string, Set<TestBroadcastChannel>>();

  readonly listeners = new Set<(event: MessageEvent<unknown>) => void>();
  closed = false;

  constructor(readonly name: string) {
    TestBroadcastChannel.instances.push(this);
    const peers = TestBroadcastChannel.channels.get(name) ?? new Set();
    peers.add(this);
    TestBroadcastChannel.channels.set(name, peers);
  }

  postMessage(message: unknown) {
    if (this.closed) throw new Error("The BroadcastChannel is closed.");
    // Structured clone, as a real channel does, so a receiver never shares an object with
    // the sender.
    const data = structuredClone(message);
    const peers = [...(TestBroadcastChannel.channels.get(this.name) ?? [])].filter(
      (peer) => peer !== this
    );
    const deliver = () => {
      for (const peer of peers) {
        if (peer.closed) continue;
        for (const listener of peer.listeners) listener({ data } as MessageEvent<unknown>);
      }
    };
    if (TestBroadcastChannel.synchronous) deliver();
    else setTimeout(deliver, 0);
  }

  addEventListener(type: string, listener: (event: MessageEvent<unknown>) => void) {
    if (type === "message") this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: (event: MessageEvent<unknown>) => void) {
    if (type === "message") this.listeners.delete(listener);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.listeners.clear();
    const peers = TestBroadcastChannel.channels.get(this.name);
    peers?.delete(this);
    if (peers?.size === 0) TestBroadcastChannel.channels.delete(this.name);
  }

  static reset() {
    TestBroadcastChannel.synchronous = false;
    for (const instance of TestBroadcastChannel.instances) instance.close();
    TestBroadcastChannel.instances.length = 0;
    TestBroadcastChannel.channels.clear();
  }
}

type LockRequest = {
  name: string;
  callback: (lock: { name: string } | null) => unknown;
  resolve(value: unknown): void;
  reject(error: unknown): void;
  signal?: AbortSignal;
};

/**
 * A FIFO exclusive Web Lock manager with `ifAvailable` and `signal`, enough for the sync lock
 * and leader election. A held lock is released when its callback's promise settles.
 */
export class TestLockManager {
  readonly granted: string[] = [];
  private readonly held = new Set<string>();
  private readonly queues = new Map<string, LockRequest[]>();

  request<T>(
    name: string,
    optionsOrCallback:
      | { ifAvailable?: boolean; signal?: AbortSignal; mode?: "exclusive" }
      | ((lock: { name: string } | null) => T | PromiseLike<T>),
    maybeCallback?: (lock: { name: string } | null) => T | PromiseLike<T>
  ): Promise<T> {
    const options = typeof optionsOrCallback === "function" ? {} : optionsOrCallback;
    const callback = (
      typeof optionsOrCallback === "function" ? optionsOrCallback : maybeCallback
    ) as LockRequest["callback"];
    if (options.signal?.aborted) {
      return Promise.reject(new DOMException("The request was aborted.", "AbortError"));
    }
    if (options.ifAvailable && (this.held.has(name) || (this.queues.get(name)?.length ?? 0) > 0)) {
      return Promise.resolve().then(() => callback(null) as T);
    }
    return new Promise<T>((resolve, reject) => {
      const request: LockRequest = {
        name,
        callback,
        resolve: resolve as (value: unknown) => void,
        reject,
        signal: options.signal
      };
      options.signal?.addEventListener("abort", () => {
        const queue = this.queues.get(name) ?? [];
        const index = queue.indexOf(request);
        if (index < 0) return;
        queue.splice(index, 1);
        reject(new DOMException("The request was aborted.", "AbortError"));
      });
      const queue = this.queues.get(name) ?? [];
      queue.push(request);
      this.queues.set(name, queue);
      this.pump(name);
    });
  }

  isHeld(name: string): boolean {
    return this.held.has(name);
  }

  waiting(name: string): number {
    return this.queues.get(name)?.length ?? 0;
  }

  private pump(name: string) {
    if (this.held.has(name)) return;
    const queue = this.queues.get(name);
    const next = queue?.shift();
    if (!next) return;
    this.held.add(name);
    this.granted.push(name);
    void Promise.resolve()
      .then(() => next.callback({ name }))
      .then(next.resolve, next.reject)
      .finally(() => {
        this.held.delete(name);
        this.pump(name);
      });
  }
}

/** Installs the deterministic channel and lock manager as browser globals for one test. */
export function installTabCoordination(lockManager = new TestLockManager()) {
  vi.stubGlobal("window", {
    BroadcastChannel: TestBroadcastChannel,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  });
  vi.stubGlobal("BroadcastChannel", TestBroadcastChannel);
  vi.stubGlobal("navigator", { locks: lockManager as unknown as LockManager, onLine: true });
  return lockManager;
}

export function resetTabCoordination() {
  TestBroadcastChannel.reset();
  vi.unstubAllGlobals();
}

/**
 * A session-verification response that, like the network, arrives in a later task. A browser
 * delivers the first activation's quarantine message during that request, before the replica is
 * initialized; an instant mock would let the message arrive afterwards instead.
 */
export function networkSessionVerification(ownerId: string): typeof fetch {
  return vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return new Response(JSON.stringify({ ownerId }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  }) as typeof fetch;
}
