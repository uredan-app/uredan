import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";
import { gzipSync } from "node:zlib";

import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  backgroundSyncEnabled,
  buildServiceWorker,
  watchServiceWorker
} from "../../scripts/build-service-worker.mjs";
import {
  PLANNER_BACKGROUND_SYNC_ENABLED,
  PLANNER_BACKGROUND_SYNC_TAG
} from "./background-sync-config";
import {
  bootstrap,
  createPlannerReplica,
  jsonResponse,
  options,
  response,
  task
} from "./planner-replica-test-support";
import {
  installTabCoordination,
  resetTabCoordination,
  TestLockManager
} from "./planner-replica-tab-test-support";
import {
  ACTIVE_REPLICA_META_KEY,
  DEFAULT_REPLICA_DATABASE_NAME,
  ReplicaDatabase,
  syncLockName,
  TASK_PROJECTION_VERSION
} from "./planner-replica/storage";
import { syncLeaderLockName, syncLeaderSessionKey } from "./planner-replica/sync-leader";

/**
 * Runs the real worker, bundled exactly as the production build bundles it into
 * `public/sw.js`, in an isolated context with fake Cache Storage, fetch, clients,
 * IndexedDB, and timers, so its install, activation, and navigation decisions can
 * be tested without a browser.
 */
const ORIGIN = "http://localhost:3000";
const BUILD = "test-build";
const CACHE_NAME = `uredan-offline-v4-${BUILD}`;
const workerSource = (await buildServiceWorker({ write: false })).outputFiles[0]!.text;
/** The same worker with the Background Sync switch on, as a rollout would build it. */
const backgroundSyncWorkerSource = (
  await buildServiceWorker({
    write: false,
    define: { "globalThis.__UREDAN_BACKGROUND_SYNC_ENABLED__": "true" }
  })
).outputFiles[0]!.text;

type Deferred<T> = { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void };

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function absolute(input: RequestInfo | URL | { url: string }): string {
  if (typeof input === "string") return new URL(input, ORIGIN).href;
  if (input instanceof URL) return input.href;
  return input.url;
}

class FakeCache {
  readonly entries = new Map<string, Response>();
  beforeMatch: (() => Promise<void>) | null = null;

  async match(request: RequestInfo | URL) {
    if (this.beforeMatch) await this.beforeMatch();
    return this.entries.get(absolute(request))?.clone();
  }

  async put(request: RequestInfo | URL, response: Response) {
    this.entries.set(absolute(request), response);
  }
}

class FakeCacheStorage {
  readonly caches = new Map<string, FakeCache>();

  async open(name: string) {
    let cache = this.caches.get(name);
    if (!cache) {
      cache = new FakeCache();
      this.caches.set(name, cache);
    }
    return cache;
  }

  async has(name: string) {
    return this.caches.has(name);
  }

  async delete(name: string) {
    return this.caches.delete(name);
  }

  async keys() {
    return [...this.caches.keys()];
  }

  async match(request: RequestInfo | URL) {
    for (const cache of this.caches.values()) {
      const response = await cache.match(request);
      if (response) return response;
    }
    return undefined;
  }
}

class WorkerRequest extends Request {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === "string" ? new URL(input, ORIGIN).href : input, init);
  }
}

type WorkerHarness = ReturnType<typeof loadWorker>;

function loadWorker(
  options: {
    fetch?: (request: { url: string } | string, init?: RequestInit) => Promise<Response>;
    indexedDB?: IDBFactory;
    activeBuild?: string | null;
    source?: string;
    locks?: TestLockManager;
  } = {}
) {
  const handlers = new Map<string, (event: unknown) => void>();
  const cacheStorage = new FakeCacheStorage();
  const client = { id: "client-1", url: `${ORIGIN}/planner`, postMessage: vi.fn() };
  const self = {
    location: new URL(`${ORIGIN}/sw.js?build=${BUILD}`),
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      handlers.set(type, handler);
    },
    skipWaiting: vi.fn(async () => undefined),
    registration: {
      active: options.activeBuild
        ? { scriptURL: `${ORIGIN}/sw.js?build=${options.activeBuild}` }
        : null,
      showNotification: vi.fn(async () => undefined)
    },
    navigator: { locks: options.locks ?? new TestLockManager(), onLine: true },
    fetch: (request: { url: string } | string, init?: RequestInit) => fetcher(request, init),
    clients: {
      claim: vi.fn(async () => undefined),
      get: vi.fn(async (id: string) => (id === client.id ? client : undefined)),
      matchAll: vi.fn(async () => [client])
    }
  };
  const fetcher = vi.fn(
    options.fetch ?? (async () => new Response("<html></html>", { status: 200 }))
  );
  const context = createContext({
    self,
    caches: cacheStorage,
    fetch: (request: { url: string } | string, init?: RequestInit) => fetcher(request, init),
    indexedDB: options.indexedDB ?? new IDBFactory(),
    IDBKeyRange,
    navigator: self.navigator,
    crypto: globalThis.crypto,
    TextEncoder,
    TextDecoder,
    performance,
    queueMicrotask,
    structuredClone,
    CustomEvent,
    Event,
    EventTarget,
    DOMException,
    Request: WorkerRequest,
    Response,
    URL,
    setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    AbortController,
    console
  });
  runInContext(options.source ?? workerSource, context);

  function dispatchLifecycle(type: "install" | "activate") {
    const waits: Promise<unknown>[] = [];
    handlers.get(type)!({ waitUntil: (promise: Promise<unknown>) => waits.push(promise) });
    return Promise.all(waits);
  }

  function navigate(path: string) {
    let response: Promise<Response> | null = null;
    const waits: Promise<unknown>[] = [];
    handlers.get("fetch")!({
      request: { method: "GET", url: `${ORIGIN}${path}`, mode: "navigate" },
      resultingClientId: client.id,
      clientId: "",
      respondWith: (value: Promise<Response>) => {
        response = Promise.resolve(value);
      },
      waitUntil: (promise: Promise<unknown>) => waits.push(promise)
    });
    let settled = false;
    const tracked = response!.then((value) => {
      settled = true;
      return value;
    });
    return { response: tracked, settled: () => settled, waits: () => Promise.all(waits) };
  }

  function message(data: unknown) {
    const waits: Promise<unknown>[] = [];
    handlers.get("message")!({
      data,
      source: client,
      waitUntil: (promise: Promise<unknown>) => waits.push(promise)
    });
    return Promise.all(waits);
  }

  /** Dispatches any fetch event; reports whether the worker answered it. */
  function request(url: string, init: { method?: string; mode?: string } = {}) {
    let answered = false;
    const waits: Promise<unknown>[] = [];
    handlers.get("fetch")!({
      request: {
        method: init.method ?? "GET",
        url: new URL(url, ORIGIN).href,
        mode: init.mode ?? "cors"
      },
      clientId: client.id,
      resultingClientId: "",
      respondWith: () => {
        answered = true;
      },
      waitUntil: (promise: Promise<unknown>) => waits.push(promise)
    });
    return { answered, waits: () => Promise.all(waits) };
  }

  /** Fires a Background Sync tag; `wait` settles as the browser would see the event settle. */
  function sync(tag: string) {
    const waits: Promise<unknown>[] = [];
    handlers.get("sync")?.({
      tag,
      lastChance: false,
      waitUntil: (promise: Promise<unknown>) => waits.push(promise)
    });
    return { handled: waits.length > 0, wait: Promise.all(waits) };
  }

  return {
    cacheStorage,
    client,
    dispatchLifecycle,
    fetcher,
    handlers,
    message,
    navigate,
    request,
    self,
    sync
  };
}

async function seedShell(worker: WorkerHarness) {
  const cache = await worker.cacheStorage.open(CACHE_NAME);
  await cache.put("/offline", new Response("generic offline"));
  await cache.put("/offline/planner", new Response("planner shell"));
  await cache.put("/offline/tasks", new Response("tasks shell"));
  return cache;
}

async function writeActiveBuild(factory: IDBFactory, build: string) {
  await new Promise<void>((resolve, reject) => {
    const request = factory.open("uredan-service-worker", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("state", { keyPath: "key" });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction("state", "readwrite");
      transaction.objectStore("state").put({ key: "activeBuild", value: build });
      transaction.oncomplete = () => {
        database.close();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
    };
  });
}

async function readActiveBuild(factory: IDBFactory): Promise<string | null> {
  return await new Promise((resolve, reject) => {
    const request = factory.open("uredan-service-worker", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const read = database
        .transaction("state", "readonly")
        .objectStore("state")
        .get("activeBuild");
      read.onsuccess = () => {
        database.close();
        resolve((read.result as { value?: string } | undefined)?.value ?? null);
      };
      read.onerror = () => reject(read.error);
    };
  });
}

describe("service worker navigation fallback", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("serves the planner shell after the timeout and reports the late response", async () => {
    const network = deferred<Response>();
    const worker = loadWorker({ fetch: async () => network.promise });
    await seedShell(worker);

    const navigation = worker.navigate("/planner?start=2026-07-27");
    await vi.advanceTimersByTimeAsync(3_999);
    expect(navigation.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect((await navigation.response).text()).resolves.toBe("planner shell");

    network.resolve(new Response("live planner"));
    await navigation.waits();
    expect(worker.client.postMessage).toHaveBeenCalledWith({
      type: "uredan:navigation-recovered",
      path: "/planner"
    });
  });

  it("returns a response that arrives during the shell lookup instead of the shell", async () => {
    const network = deferred<Response>();
    const worker = loadWorker({ fetch: async () => network.promise });
    const cache = await seedShell(worker);
    const lookup = deferred<void>();
    cache.beforeMatch = () => lookup.promise;

    const navigation = worker.navigate("/planner");
    await vi.advanceTimersByTimeAsync(4_000);
    network.resolve(new Response("live planner"));
    await vi.advanceTimersByTimeAsync(0);
    lookup.resolve();

    await expect((await navigation.response).text()).resolves.toBe("live planner");
    await navigation.waits();
    expect(worker.client.postMessage).not.toHaveBeenCalled();
  });

  it("waits for the network after a recovery instead of timing out again", async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    const responses = [first.promise, second.promise];
    const worker = loadWorker({ fetch: async () => responses.shift()! });
    await seedShell(worker);

    const stalled = worker.navigate("/planner");
    await vi.advanceTimersByTimeAsync(4_000);
    await stalled.response;
    first.resolve(new Response("late planner"));
    await stalled.waits();

    const retry = worker.navigate("/planner");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(retry.settled()).toBe(false);
    second.resolve(new Response("live planner"));
    await expect((await retry.response).text()).resolves.toBe("live planner");
  });

  it("serves the Tasks shell after the timeout and reports the late response", async () => {
    const network = deferred<Response>();
    const worker = loadWorker({ fetch: async () => network.promise });
    await seedShell(worker);

    const navigation = worker.navigate("/tasks/list%3A00000000-0000-4000-8000-000000000001");
    await vi.advanceTimersByTimeAsync(3_999);
    expect(navigation.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect((await navigation.response).text()).resolves.toBe("tasks shell");

    network.resolve(new Response("live tasks"));
    await navigation.waits();
    expect(worker.client.postMessage).toHaveBeenCalledWith({
      type: "uredan:navigation-recovered",
      path: "/tasks/list%3A00000000-0000-4000-8000-000000000001"
    });
  });

  it("never times out reminder or import links, which the Tasks shell cannot show", async () => {
    for (const path of ["/tasks/reminder/00000000-0000-4000-8000-000000000001", "/tasks/import"]) {
      const network = deferred<Response>();
      const worker = loadWorker({ fetch: async () => network.promise });
      await seedShell(worker);

      const navigation = worker.navigate(path);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(navigation.settled()).toBe(false);
      network.reject(new TypeError("Failed to fetch"));
      await expect((await navigation.response).text()).resolves.toBe("tasks shell");
    }
  });

  it("probes a shell path in the background and reports a live answer", async () => {
    const responses = [new Response("Bad gateway", { status: 502 }), new Response("live tasks")];
    const worker = loadWorker({ fetch: async () => responses.shift()! });
    await seedShell(worker);
    const probe = { type: "uredan:navigation-probe", path: "/tasks/today" };

    await worker.message(probe);
    expect(worker.client.postMessage).not.toHaveBeenCalled();
    await worker.message(probe);
    expect(worker.fetcher.mock.lastCall?.[0]).toBe(`${ORIGIN}/tasks/today`);
    expect(worker.fetcher.mock.lastCall?.[1]).toMatchObject({
      cache: "no-store",
      redirect: "manual"
    });
    expect(worker.client.postMessage).toHaveBeenCalledWith({
      type: "uredan:navigation-recovered",
      path: "/tasks/today"
    });

    // The reload that follows waits for the network instead of timing out again.
    const network = deferred<Response>();
    worker.fetcher.mockImplementation(async () => network.promise);
    const reload = worker.navigate("/tasks/today");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reload.settled()).toBe(false);
    network.resolve(new Response("live tasks"));
    await expect((await reload.response).text()).resolves.toBe("live tasks");
  });

  it("keeps a probe bounded and quiet while the page is unreachable", async () => {
    const worker = loadWorker({
      // A stalled request that rejects only when the probe aborts it, as browsers do.
      fetch: (_request, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          );
        })
    });
    const probe = worker.message({ type: "uredan:navigation-probe", path: "/planner" });
    await vi.advanceTimersByTimeAsync(10_000);
    await probe;
    expect(worker.client.postMessage).not.toHaveBeenCalled();
  });

  it("probes only same-origin shell paths", async () => {
    const worker = loadWorker();
    for (const path of ["/settings/profile", "//example.com/tasks", "tasks/today"]) {
      await worker.message({ type: "uredan:navigation-probe", path });
    }
    expect(worker.fetcher).not.toHaveBeenCalled();
    expect(worker.client.postMessage).not.toHaveBeenCalled();
  });

  it("falls back to the Tasks shell at once when the network fails", async () => {
    const worker = loadWorker({
      fetch: async () => {
        throw new TypeError("Failed to fetch");
      }
    });
    await seedShell(worker);

    const navigation = worker.navigate("/tasks/today");
    await expect((await navigation.response).text()).resolves.toBe("tasks shell");
    await navigation.waits();
    expect(worker.client.postMessage).not.toHaveBeenCalled();
  });

  it("falls back to the generic page only on failure for other routes", async () => {
    const worker = loadWorker({
      fetch: async () => {
        throw new TypeError("Failed to fetch");
      }
    });
    await seedShell(worker);

    const navigation = worker.navigate("/settings/profile");
    await expect((await navigation.response).text()).resolves.toBe("generic offline");
  });
});

describe("service worker bundle and privacy", () => {
  it("is a classic script with no module syntax or published source map", () => {
    expect(workerSource).not.toMatch(/^\s*(?:import|export)\s/m);
    expect(workerSource).not.toContain("sourceMappingURL");
    expect(workerSource).toContain("uredan-offline");
  });

  it("serves the production bytes under next dev", async () => {
    const directory = await mkdtemp(join(tmpdir(), "uredan-sw-"));
    const outfile = join(directory, "sw.js");
    const watcher = await watchServiceWorker({ outfile });
    try {
      expect(await readFile(outfile, "utf8")).toBe(workerSource);
    } finally {
      await watcher.dispose();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("never answers, caches, or reads authenticated API and data requests", async () => {
    const worker = loadWorker();
    const requests = [
      worker.request("/api/sync", { method: "POST" }),
      worker.request("/api/sync/session", { method: "POST" }),
      worker.request("/api/tasks?view=today"),
      worker.request("/api/push-subscriptions"),
      worker.request("/planner?_rsc=1a2b3"),
      worker.request("/tasks/today?_rsc=1a2b3"),
      worker.request("https://uier.io/toolbar.js")
    ];
    await Promise.all(requests.map(({ waits }) => waits()));

    expect(requests.map(({ answered }) => answered)).toEqual(requests.map(() => false));
    expect(worker.fetcher).not.toHaveBeenCalled();
    expect(worker.cacheStorage.caches.size).toBe(0);
  });

  it("never stores an authenticated page it serves from the network", async () => {
    const worker = loadWorker({
      fetch: async () => new Response("owner one's planner", { status: 200 })
    });
    await seedShell(worker);

    for (const path of ["/planner", "/tasks/today", "/settings/profile"]) {
      const navigation = worker.navigate(path);
      await expect((await navigation.response).text()).resolves.toBe("owner one's planner");
      await navigation.waits();
    }

    const cached = [...worker.cacheStorage.caches.values()].flatMap((cache) => [
      ...cache.entries.keys()
    ]);
    expect(cached.sort()).toEqual(
      ["/offline", "/offline/planner", "/offline/tasks"].map((path) => `${ORIGIN}${path}`)
    );
  });

  it("precaches offline documents without credentials", async () => {
    const worker = loadWorker();
    await worker.dispatchLifecycle("install");
    const documentRequests = worker.fetcher.mock.calls
      .map(([request]) => request)
      .filter(
        (request): request is Request =>
          typeof request !== "string" && !request.url.includes("/_next/static/")
      );
    expect(documentRequests.map(({ url }) => new URL(url).pathname).sort()).toEqual([
      "/offline",
      "/offline/planner",
      "/offline/tasks"
    ]);
    expect(documentRequests.every(({ credentials }) => credentials === "omit")).toBe(true);
  });
});

describe("service worker install and activation", () => {
  it("deletes the partial cache a failed install created", async () => {
    const worker = loadWorker({
      fetch: async (request) =>
        new Response("<html></html>", {
          status: (typeof request === "string" ? request : request.url).endsWith("/offline/tasks")
            ? 500
            : 200
        })
    });

    await expect(worker.dispatchLifecycle("install")).rejects.toThrow("/offline/tasks");
    expect(await worker.cacheStorage.has(CACHE_NAME)).toBe(false);
    expect(worker.self.skipWaiting).not.toHaveBeenCalled();
  });

  it("keeps an existing cache for this build when a reinstall fails", async () => {
    const worker = loadWorker({ fetch: async () => new Response("", { status: 503 }) });
    await seedShell(worker);

    await expect(worker.dispatchLifecycle("install")).rejects.toThrow();
    expect(await worker.cacheStorage.has(CACHE_NAME)).toBe(true);
  });

  it("precaches every offline document on install", async () => {
    const worker = loadWorker();
    await worker.dispatchLifecycle("install");
    const cache = await worker.cacheStorage.open(CACHE_NAME);
    expect([...cache.entries.keys()].map((url) => new URL(url).pathname).sort()).toEqual([
      "/offline",
      "/offline/planner",
      "/offline/tasks"
    ]);
    expect(worker.self.skipWaiting).toHaveBeenCalled();
  });

  it("keeps the build clients ran at install, not the newest cache or a lagging record", async () => {
    const factory = new IDBFactory();
    // The record lags: build-c took control, but a newer worker can terminate it
    // before its activate handler records itself.
    await writeActiveBuild(factory, "build-a");
    const worker = loadWorker({ indexedDB: factory, activeBuild: "build-c" });
    for (const name of [
      "uredan-offline-v4-build-a",
      "uredan-offline-v4-build-c",
      "uredan-offline-v4-build-d",
      "uredan-offline-v3",
      "nunc-offline-v2"
    ]) {
      await worker.cacheStorage.open(name);
    }

    await worker.dispatchLifecycle("install");
    await worker.dispatchLifecycle("activate");

    expect(await worker.cacheStorage.keys()).toEqual(["uredan-offline-v4-build-c", CACHE_NAME]);
    expect(await readActiveBuild(factory)).toBe(BUILD);
    expect(worker.self.clients.claim).toHaveBeenCalled();
  });

  it("falls back to the recorded active build after a restart between install and activate", async () => {
    const factory = new IDBFactory();
    await writeActiveBuild(factory, "build-a");
    // A fresh worker instance that never saw its install event.
    const worker = loadWorker({ indexedDB: factory, activeBuild: "build-ignored" });
    for (const name of ["uredan-offline-v4-build-a", "uredan-offline-v4-build-b", CACHE_NAME]) {
      await worker.cacheStorage.open(name);
    }

    await worker.dispatchLifecycle("activate");

    expect(await worker.cacheStorage.keys()).toEqual(["uredan-offline-v4-build-a", CACHE_NAME]);
    expect(await readActiveBuild(factory)).toBe(BUILD);
  });

  it("keeps only its own cache when no build was active at install", async () => {
    const factory = new IDBFactory();
    await writeActiveBuild(factory, "build-a");
    const worker = loadWorker({ indexedDB: factory, activeBuild: null });
    for (const name of ["uredan-offline-v3", "uredan-offline-v4-build-a"]) {
      await worker.cacheStorage.open(name);
    }

    await worker.dispatchLifecycle("install");
    await worker.dispatchLifecycle("activate");

    expect(await worker.cacheStorage.keys()).toEqual([CACHE_NAME]);
    expect(await readActiveBuild(factory)).toBe(BUILD);
  });
});

describe("Background Sync in the worker (ADR 0057 B)", () => {
  beforeEach(() => {
    installTabCoordination();
  });

  afterEach(() => {
    resetTabCoordination();
  });

  /** A closed tab that activated a live session and queued one change in `factory`. */
  async function queuedChange(factory: IDBFactory) {
    const tab = createPlannerReplica({
      ...options(DEFAULT_REPLICA_DATABASE_NAME, {
        indexedDB: factory,
        IDBKeyRange,
        bootstrap: bootstrap(),
        initialTasks: [task()],
        cursor: "10"
      }),
      syncLeadership: false
    });
    await tab.initialize();
    await tab.patch(task().id, { title: "Written offline" });
    tab.close();
    return new ReplicaDatabase(DEFAULT_REPLICA_DATABASE_NAME, factory, IDBKeyRange);
  }

  function server(session: () => Response | Promise<Response>) {
    return async (request: { url: string } | string, init?: RequestInit) => {
      const url = typeof request === "string" ? request : request.url;
      if (url === "/api/sync/session") return await session();
      const body = JSON.parse(String(init?.body)) as { mutations: { mutationId: string }[] };
      return jsonResponse(
        response({
          cursor: "11",
          results: body.mutations.map(({ mutationId }) => ({
            mutationId,
            status: "applied" as const,
            revision: "11"
          }))
        })
      );
    };
  }

  it("ships without a sync handler or the drain while the switch is off", async () => {
    expect(await backgroundSyncEnabled()).toBe(PLANNER_BACKGROUND_SYNC_ENABLED);
    expect(PLANNER_BACKGROUND_SYNC_ENABLED).toBe(false);
    const worker = loadWorker();
    expect(worker.handlers.has("sync")).toBe(false);
    expect(worker.sync(PLANNER_BACKGROUND_SYNC_TAG).handled).toBe(false);
    expect(workerSource).not.toContain("/api/sync");
    expect(workerSource.length).toBeLessThan(backgroundSyncWorkerSource.length / 10);
  });

  it("keeps the worker with the drain within its size budget", () => {
    // Dexie, zod, and the replica's sync engine. zod's locales are left out, since the worker
    // shows no validation messages. Measured on 2026-12-12 with Track B's List kinds (#827),
    // after Review's Retry rebuilders left the drain (#850), at 406,491 bytes minified and
    // 116,401 bytes gzipped.
    //
    // The drain reuses the replica's sync engine, so it bundles every sync kind's schemas and
    // folds by design, and planned kinds grow it. The budget catches unexpected growth, such as
    // zod's locales or a new dependency. When a change exceeds it, first keep entity folds the
    // drain does not need out of its bundle, and raise the budget only with a measured reason.
    expect(Buffer.byteLength(backgroundSyncWorkerSource)).toBeLessThan(400 * 1024);
    expect(gzipSync(backgroundSyncWorkerSource).length).toBeLessThan(115 * 1024);
    expect(backgroundSyncWorkerSource).not.toContain("Ungültige Eingabe");
  });

  it("uploads queued changes when the tag fires, and shows no notification", async () => {
    const factory = new IDBFactory();
    const storage = await queuedChange(factory);
    expect(await storage.outbox.count()).toBe(1);
    const worker = loadWorker({
      source: backgroundSyncWorkerSource,
      indexedDB: factory,
      fetch: server(() => jsonResponse({ ownerId: "owner-one" }))
    });

    expect(worker.sync("some-other-tag").handled).toBe(false);
    const fired = worker.sync(PLANNER_BACKGROUND_SYNC_TAG);
    expect(fired.handled).toBe(true);
    await expect(fired.wait).resolves.toBeDefined();
    expect(worker.fetcher.mock.calls.map(([request]) => request)).toEqual([
      "/api/sync/session",
      "/api/sync"
    ]);
    expect(await storage.outbox.count()).toBe(0);
    expect(worker.self.registration.showNotification).not.toHaveBeenCalled();
    storage.close();
  });

  it("asks the browser to retry while the server cannot be reached", async () => {
    const factory = new IDBFactory();
    const storage = await queuedChange(factory);
    const offline = loadWorker({
      source: backgroundSyncWorkerSource,
      indexedDB: factory,
      fetch: server(() => Promise.reject(new TypeError("Failed to fetch")))
    });
    await expect(offline.sync(PLANNER_BACKGROUND_SYNC_TAG).wait).rejects.toThrow(
      "Queued Planner changes will sync later."
    );

    // A rejected session will not change by retrying: the event resolves.
    const rejected = loadWorker({
      source: backgroundSyncWorkerSource,
      indexedDB: factory,
      fetch: server(() => new Response(null, { status: 401 }))
    });
    await expect(rejected.sync(PLANNER_BACKGROUND_SYNC_TAG).wait).resolves.toBeDefined();
    expect(await storage.outbox.count()).toBe(1);
    expect(offline.self.registration.showNotification).not.toHaveBeenCalled();
    storage.close();
  });

  it("keeps the fence, owner-switch, projection, and lock guards in the built worker", async () => {
    const coordinationKey = `${DEFAULT_REPLICA_DATABASE_NAME}:owner-one`;
    const leader = syncLeaderLockName(coordinationKey, await syncLeaderSessionKey("a".repeat(64)));
    // A stopped session resolves; an open tab rejects, so the tag fires again if it closes first.
    const guards: [
      string,
      (storage: ReplicaDatabase, locks: TestLockManager) => unknown,
      "resolves" | "rejects"
    ][] = [
      [
        "session-ending fence",
        (storage) => storage.meta.update("owner-one", { sessionEnding: true }),
        "resolves"
      ],
      [
        "switched session",
        (storage) =>
          storage.meta.update(ACTIVE_REPLICA_META_KEY, { activeSessionBinding: "b".repeat(64) }),
        "resolves"
      ],
      [
        "newer projection",
        (storage) =>
          storage.meta.update("owner-one", { taskProjectionVersion: TASK_PROJECTION_VERSION + 1 }),
        "resolves"
      ],
      [
        "leading tab",
        (_storage, locks) => locks.request(leader, () => new Promise(() => {})),
        "rejects"
      ],
      [
        "syncing tab",
        (_storage, locks) =>
          locks.request(syncLockName(coordinationKey), () => new Promise(() => {})),
        "rejects"
      ]
    ];
    for (const [guard, arrange, settles] of guards) {
      const factory = new IDBFactory();
      const storage = await queuedChange(factory);
      const locks = new TestLockManager();
      void arrange(storage, locks);
      const worker = loadWorker({
        source: backgroundSyncWorkerSource,
        indexedDB: factory,
        locks,
        fetch: server(() => jsonResponse({ ownerId: "owner-one" }))
      });
      const wait = worker.sync(PLANNER_BACKGROUND_SYNC_TAG).wait;
      if (settles === "resolves") await expect(wait, guard).resolves.toBeDefined();
      else await expect(wait, guard).rejects.toThrow("Queued Planner changes will sync later.");
      expect(worker.fetcher, guard).not.toHaveBeenCalled();
      expect(await storage.outbox.count(), guard).toBe(1);
      storage.close();
    }
  });

  // Review's Retry rebuilders never run in the worker: the drain builds its replica with
  // `retryConflict: null`. Pulling them back in would spend the size budget on code the drain
  // cannot reach.
  it("leaves Review's Retry rebuilders out of the worker with the drain", async () => {
    const { metafile } = await buildServiceWorker({
      write: false,
      metafile: true,
      define: { "globalThis.__UREDAN_BACKGROUND_SYNC_ENABLED__": "true" }
    });
    const modules = Object.keys(metafile!.inputs);
    expect(modules).toContain("src/lib/planner-replica/replica.ts");
    expect(modules).not.toContain("src/lib/planner-replica/conflict-retry.ts");
    expect(modules).not.toContain("src/lib/planner-replica/page-replica.ts");
  });

  // The drain uploads queued entity changes as stored and never parses one: it builds its replica
  // with `parseEntityMutation: null`, and gates the entity kinds from their registrations alone.
  // Pulling the schemas back in would spend the size budget on every entity family the catalog
  // adds (ADR 0055, Track B).
  it("leaves the entity mutation schemas out of the worker with the drain", async () => {
    const { metafile } = await buildServiceWorker({
      write: false,
      metafile: true,
      define: { "globalThis.__UREDAN_BACKGROUND_SYNC_ENABLED__": "true" }
    });
    const modules = Object.keys(metafile!.inputs);
    expect(modules).toContain("src/lib/planner-sync-protocol/registry.ts");
    expect(modules).toContain("src/lib/planner-sync-protocol/entity-kinds.ts");
    expect(modules).not.toContain("src/lib/planner-sync-protocol/entity-schemas.ts");
    expect(modules).not.toContain("src/lib/planner-sync-protocol/entities.ts");
    expect(modules).not.toContain("src/lib/planner-sync-protocol/list-retry.ts");
  });

  // The calendar range cache is a page replica's (`page-replica.ts`): the drain never caches or
  // reads calendar ranges, so the calendar event schemas and date helpers stay out.
  it("leaves the calendar range cache out of the worker with the drain", async () => {
    const { metafile } = await buildServiceWorker({
      write: false,
      metafile: true,
      define: { "globalThis.__UREDAN_BACKGROUND_SYNC_ENABLED__": "true" }
    });
    const modules = Object.keys(metafile!.inputs);
    expect(modules).toContain("src/lib/planner-replica/replica-base.ts");
    expect(modules).not.toContain("src/lib/calendar-events-client.ts");
    expect(modules).not.toContain("src/lib/planner-replica/page-replica.ts");
  });

  // Trash on this device is a page's (ADR 0055, Track B step B4): Undo's local cancel and the
  // Trash view's device read live in `page-replica.ts`, and the drain neither restores nor lists
  // Trash. Measured on 2026-12-13: moving the local cancel there took 1,539 bytes minified and 377
  // bytes gzipped off the worker.
  it("leaves Trash's local cancel and device reads out of the worker with the drain", async () => {
    const { metafile } = await buildServiceWorker({
      write: false,
      metafile: true,
      define: { "globalThis.__UREDAN_BACKGROUND_SYNC_ENABLED__": "true" }
    });
    const modules = Object.keys(metafile!.inputs);
    expect(modules).toContain("src/lib/planner-replica/task-operations.ts");
    expect(modules).not.toContain("src/lib/planner-replica/page-replica.ts");
    expect(modules).not.toContain("src/lib/task-commands/trash.ts");
    expect(modules).not.toContain("src/hooks/use-device-trash.ts");
    // Restore as new task (B4b2) is a conflict Retry, which only a page runs.
    expect(modules).not.toContain("src/lib/planner-sync-protocol/restore-retry.ts");
    expect(backgroundSyncWorkerSource).not.toContain("uredan:restore-as-new-task:");
    // The Trash view's read, and the read of a trashed task inside a write (`readTrashedTask`,
    // which the engine's write no longer carries as `getTrashed`), live in page-replica.ts. The
    // write keeps only a one-row read of the stored Trash row, `readStoredTrashedTask`.
    expect(backgroundSyncWorkerSource).not.toContain("cancelUnsentDelete");
    expect(backgroundSyncWorkerSource).not.toContain("readTrash");
    expect(backgroundSyncWorkerSource).not.toContain("getTrashed");
  });

  // A checklist item's Undo (ADR 0034, 2026-11-08 amendment; Track D) cancels a removal that never
  // left the device. The cancel is a page's (`page-replica.ts`), and the drain never undoes, so
  // only the checklist effects the drain replays ship. Measured on 2026-12-19: the worker is the
  // same size with the cancel (406,437 bytes minified, 116,529 gzipped).
  it("leaves the checklist Undo's local cancel out of the worker with the drain", async () => {
    const { metafile } = await buildServiceWorker({
      write: false,
      metafile: true,
      define: { "globalThis.__UREDAN_BACKGROUND_SYNC_ENABLED__": "true" }
    });
    const modules = Object.keys(metafile!.inputs);
    expect(modules).toContain("src/lib/planner-replica/checklist-effects.ts");
    expect(modules).not.toContain("src/lib/planner-replica/page-replica.ts");
    expect(modules).not.toContain("src/lib/task-commands/checklist.ts");
    expect(backgroundSyncWorkerSource).not.toContain("cancelUnsentChecklistRemove");
  });

  // Saved views (ADR 0055, Track B step B3): the drain folds queued saved-view changes into its
  // projection, so the folds ship in the worker, but their Retry plan, Review, the Tasks commands,
  // and the mutation schemas are a page's. Measured on 2026-12-14: the folds, kinds, and
  // definition references added 1,192 bytes minified and 312 bytes gzipped.
  it("keeps only the saved-view folds and kinds in the worker with the drain", async () => {
    const { metafile } = await buildServiceWorker({
      write: false,
      metafile: true,
      define: { "globalThis.__UREDAN_BACKGROUND_SYNC_ENABLED__": "true" }
    });
    const modules = Object.keys(metafile!.inputs);
    expect(modules).toContain("src/lib/planner-replica/saved-view-folds.ts");
    expect(modules).toContain("src/lib/planner-sync-protocol/entity-kinds.ts");
    expect(modules).not.toContain("src/lib/planner-sync-protocol/saved-view-retry.ts");
    expect(modules).not.toContain("src/lib/task-commands/saved-view-catalog.ts");
    expect(modules).not.toContain("src/hooks/use-projected-saved-views.ts");
    expect(modules).not.toContain("src/components/planner-sync-conflict-dialog.tsx");
    expect(modules).not.toContain("src/lib/planner-sync-protocol/entity-schemas.ts");
    expect(modules).not.toContain("src/lib/planner-sync-protocol/entities.ts");
    expect(backgroundSyncWorkerSource).not.toContain("Another saved view is already named");
  });

  // Use existing and Rename for a create refused for a taken name (ADR 0055, Track B step B3b)
  // are Review's, which only a page runs. Measured on 2026-12-14: the worker is the same size
  // with them (404,787 bytes minified, 116,094 gzipped).
  it("leaves Use existing and Rename out of the worker with the drain", async () => {
    const { metafile } = await buildServiceWorker({
      write: false,
      metafile: true,
      define: { "globalThis.__UREDAN_BACKGROUND_SYNC_ENABLED__": "true" }
    });
    const modules = Object.keys(metafile!.inputs);
    expect(modules).toContain("src/lib/planner-replica/entity-dependencies.ts");
    expect(modules).not.toContain("src/lib/planner-sync-protocol/entity-name-collision.ts");
    expect(modules).not.toContain("src/lib/task-commands/taken-name.ts");
    expect(modules).not.toContain("src/lib/planner-replica/page-replica.ts");
    expect(backgroundSyncWorkerSource).not.toContain("useExistingEntity");
    expect(backgroundSyncWorkerSource).not.toContain("renameRefusedCreate");
    expect(backgroundSyncWorkerSource).not.toContain("Set aside if you use");
    expect(backgroundSyncWorkerSource).not.toContain("is waiting to sync on this device");
  });

  // A move inside a List (ADR 0055, Track B step B5b): the drain replays a queued move over its
  // rows, so the effect ships in the worker, but the Tasks command and Review's wording are a
  // page's. Measured on 2026-12-14: the effect added 420 bytes minified and 147 bytes gzipped
  // (406,431 and 116,529, from 406,011 and 116,382).
  it("keeps only the List move's effect in the worker with the drain", async () => {
    const { metafile } = await buildServiceWorker({
      write: false,
      metafile: true,
      define: { "globalThis.__UREDAN_BACKGROUND_SYNC_ENABLED__": "true" }
    });
    const modules = Object.keys(metafile!.inputs);
    expect(modules).toContain("src/lib/planner-replica/organization-order-effects.ts");
    expect(modules).not.toContain("src/lib/task-commands/organization.ts");
    expect(modules).not.toContain("src/components/planner-sync-conflict-dialog.tsx");
    expect(backgroundSyncWorkerSource).not.toContain("before its new order synced");
  });

  it("keeps the Planner preference reads out of the worker (Track B, B6)", async () => {
    const { metafile } = await buildServiceWorker({
      write: false,
      metafile: true,
      define: { "globalThis.__UREDAN_BACKGROUND_SYNC_ENABLED__": "true" }
    });
    const modules = Object.keys(metafile!.inputs);
    // The stored row and its projection were already in the drain; the reads add nothing.
    expect(modules).toContain("src/lib/planner-replica/entity-projection.ts");
    expect(modules).not.toContain("src/lib/task-commands/planner-preferences.ts");
    expect(modules).not.toContain("src/hooks/use-projected-planner-preferences.ts");
    expect(modules).not.toContain("src/components/planner/use-planner-preferences.ts");
    expect(backgroundSyncWorkerSource).not.toContain("Planner preferences from the replica");
  });
});
