import { PLANNER_BACKGROUND_SYNC_TAG } from "../lib/background-sync-config";

const CACHE_PREFIX = "uredan-offline";
const TRANSITIONAL_CACHE_PREFIX = "nunc-offline";
const CACHE_GENERATION = "v4";
const BUILD_CACHE_PREFIX = `${CACHE_PREFIX}-${CACHE_GENERATION}-`;
// The page registers `/sw.js?build=<id>`, so every deploy installs a new worker
// and a build-specific cache even when this script is byte-identical.
const BUILD_ID = (() => {
  const candidate = new URL(self.location.href).searchParams.get("build");
  return candidate && /^[A-Za-z0-9._-]{1,80}$/.test(candidate) ? candidate : "unversioned";
})();
const CACHE_NAME = `${BUILD_CACHE_PREFIX}${BUILD_ID}`;
const OFFLINE_URL = "/offline";
const OFFLINE_PLANNER_URL = "/offline/planner";
const OFFLINE_TASKS_URL = "/offline/tasks";
const OFFLINE_DOCUMENTS = [OFFLINE_URL, OFFLINE_PLANNER_URL, OFFLINE_TASKS_URL];
// A connection that reports online but carries no traffic must not hang a launch.
const NAVIGATION_TIMEOUT_MS = 4_000;
// After a slow response finally arrives, the next navigation to that path waits
// for the network instead of timing out again, so a retry can reach the live page.
const NAVIGATION_RECOVERY_GRACE_MS = 2 * 60_000;
const NAVIGATION_RECOVERED_MESSAGE = "uredan:navigation-recovered";
const NAVIGATION_STATUS_MESSAGE = "uredan:navigation-status";
// A shell served while the browser is online asks the worker to retry its page in
// the background, so a late failure does not leave it offline until a manual reload.
const NAVIGATION_PROBE_MESSAGE = "uredan:navigation-probe";
const NAVIGATION_PROBE_TIMEOUT_MS = 10_000;
// Fallback record of the last build that finished activating, used only when this
// worker restarted between install and activate and lost its install-time value.
const WORKER_STATE_DATABASE = "uredan-service-worker";
const WORKER_STATE_STORE = "state";
const ACTIVE_BUILD_KEY = "activeBuild";
const PUSH_DEDUPE_DATABASE = "uredan-push-dedupe";
const PUSH_DEDUPE_STORE = "deliveries";
const PUSH_DEDUPE_LIMIT = 100;
const PUSH_DEDUPE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const recoveredNavigations = new Map();
// The build that clients ran when this worker installed. With skipWaiting(), a
// controller switches before its activate handler finishes, and a newer worker can
// terminate it before it records anything, so this is read from the registration.
// `undefined` means unknown (the worker restarted after install).
let previousActiveBuild;

function buildFromScriptUrl(scriptUrl) {
  if (typeof scriptUrl !== "string") return null;
  try {
    const candidate = new URL(scriptUrl).searchParams.get("build");
    return candidate && /^[A-Za-z0-9._-]{1,80}$/.test(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

function immutableAssetUrls(html) {
  const urls = new Set();
  const attributePattern = /(?:src|href)=["']([^"']+)["']/g;
  for (const match of html.matchAll(attributePattern)) {
    const candidate = new URL(match[1], self.location.origin);
    if (
      candidate.origin === self.location.origin &&
      candidate.pathname.startsWith("/_next/static/")
    ) {
      urls.add(candidate.href);
    }
  }
  return [...urls];
}

async function cacheOfflineDocument(cache, pathname) {
  const request = new Request(pathname, { cache: "reload", credentials: "omit" });
  const response = await fetch(request);
  if (!response.ok) throw new Error(`Unable to cache ${pathname}.`);

  const assets = immutableAssetUrls(await response.clone().text());
  await Promise.all(
    assets.map(async (url) => {
      const assetResponse = await fetch(new Request(url, { cache: "reload" }));
      if (!assetResponse.ok) throw new Error(`Unable to cache ${url}.`);
      await cache.put(url, assetResponse);
    })
  );
  await cache.put(request, response);
}

async function precacheOfflineShell() {
  const cacheExisted = await caches.has(CACHE_NAME);
  try {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(OFFLINE_DOCUMENTS.map((pathname) => cacheOfflineDocument(cache, pathname)));
  } catch (error) {
    // A failed install keeps the previous worker serving. Drop the partial cache this
    // install created; a cache that already existed belongs to a working worker.
    if (!cacheExisted) await caches.delete(CACHE_NAME).catch(() => undefined);
    throw error;
  }
}

function openWorkerStateDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(WORKER_STATE_DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(WORKER_STATE_STORE, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function workerStateTransaction(mode, operate) {
  const database = await openWorkerStateDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(WORKER_STATE_STORE, mode);
      const request = operate(transaction.objectStore(WORKER_STATE_STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function readActiveBuild() {
  try {
    const record = await workerStateTransaction("readonly", (store) => store.get(ACTIVE_BUILD_KEY));
    return record && typeof record.value === "string" ? record.value : null;
  } catch {
    return null;
  }
}

async function recordActiveBuild() {
  try {
    await workerStateTransaction("readwrite", (store) =>
      store.put({ key: ACTIVE_BUILD_KEY, value: BUILD_ID })
    );
  } catch {
    // Without the record, the next activation keeps only its own cache.
  }
}

// Keep this build's cache plus the previously active build's cache (the build that
// clients ran when this worker installed), so a tab still running that build can
// load assets it precached. Every other offline cache, including partial caches
// from failed installs and builds that never activated, is deleted.
async function pruneOfflineCaches(previousBuild) {
  const previousCache =
    previousBuild && previousBuild !== BUILD_ID ? `${BUILD_CACHE_PREFIX}${previousBuild}` : null;
  const keys = await caches.keys();
  await Promise.all(
    keys
      .filter(
        (key) =>
          (key.startsWith(CACHE_PREFIX) || key.startsWith(TRANSITIONAL_CACHE_PREFIX)) &&
          key !== CACHE_NAME &&
          key !== previousCache
      )
      .map((key) => caches.delete(key))
  );
}

async function activateBuild() {
  const previousBuild =
    previousActiveBuild === undefined ? await readActiveBuild() : previousActiveBuild;
  await pruneOfflineCaches(previousBuild);
  await recordActiveBuild();
}

async function cachedDocument(pathname) {
  const cache = await caches.open(CACHE_NAME);
  return cache.match(pathname);
}

function unavailableResponse() {
  return new Response("Uredan is offline. Reconnect and try again.", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" }
  });
}

// Both shells stay fully offline even when the browser is online, so either may
// replace a stalled navigation after the timeout. The Tasks shell renders a view,
// so only view routes time out: a reminder or import page served from it would
// lose its context while the server may still answer.
function offlineShellFor(pathname) {
  if (pathname === "/planner" || pathname.startsWith("/planner/")) {
    return { url: OFFLINE_PLANNER_URL, timeout: true };
  }
  if (pathname === "/tasks" || pathname.startsWith("/tasks/")) {
    return { url: OFFLINE_TASKS_URL, timeout: isTasksViewPath(pathname) };
  }
  return null;
}

function isTasksViewPath(pathname) {
  const segments = pathname.split("/").filter(Boolean);
  return segments.length === 1 || (segments.length === 2 && segments[1] !== "import");
}

function navigationRecovered(pathname) {
  const until = recoveredNavigations.get(pathname);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  recoveredNavigations.delete(pathname);
  return false;
}

function recordNavigationRecovered(pathname) {
  recoveredNavigations.set(pathname, Date.now() + NAVIGATION_RECOVERY_GRACE_MS);
}

function isLiveDocumentResponse(response) {
  return response.ok || response.type === "opaqueredirect";
}

async function notifyNavigationRecovered(event, pathname) {
  recordNavigationRecovered(pathname);
  const message = { type: NAVIGATION_RECOVERED_MESSAGE, path: pathname };
  const clientId = event.resultingClientId || event.clientId;
  const client = clientId ? await self.clients.get(clientId) : undefined;
  if (client) {
    client.postMessage(message);
    return;
  }
  const windowClients = await self.clients.matchAll({ type: "window" });
  for (const windowClient of windowClients) {
    if (new URL(windowClient.url).pathname === pathname) windowClient.postMessage(message);
  }
}

/**
 * Fetches a shell path once, bounded, without serving it. A live answer starts the
 * same recovery as a late navigation response: the next load waits for the network.
 */
async function probeNavigation(pathname, client) {
  if (!navigationRecovered(pathname)) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), NAVIGATION_PROBE_TIMEOUT_MS);
    try {
      const response = await fetch(new URL(pathname, self.location.origin).href, {
        cache: "no-store",
        credentials: "same-origin",
        redirect: "manual",
        signal: controller.signal
      });
      await response.body?.cancel().catch(() => undefined);
      if (!isLiveDocumentResponse(response)) return;
      recordNavigationRecovered(pathname);
    } catch {
      // Still unreachable: the shell asks again after its next delay.
      return;
    } finally {
      clearTimeout(timeoutId);
    }
  }
  client.postMessage({ type: NAVIGATION_RECOVERED_MESSAGE, path: pathname });
}

async function respondToShellNavigation(networkResponse, shell, pathname, navigation) {
  const fallback = async () =>
    (await cachedDocument(shell.url)) ??
    (await cachedDocument(OFFLINE_URL)) ??
    unavailableResponse();
  if (!shell.timeout || navigationRecovered(pathname)) return networkResponse.catch(fallback);

  let settled = null;
  const networkOutcome = networkResponse.then(
    (response) => (settled = { response }),
    () => (settled = { failed: true })
  );
  let timeoutId;
  const timeout = new Promise((resolve) => {
    timeoutId = setTimeout(() => resolve({ timedOut: true }), NAVIGATION_TIMEOUT_MS);
  });
  const outcome = await Promise.race([networkOutcome, timeout]);
  clearTimeout(timeoutId);

  if (outcome.response) return outcome.response;
  if (outcome.failed) return fallback();

  const cachedShell = await cachedDocument(shell.url);
  // The response may have arrived during the cache lookup. Serving the shell then
  // would leave the user offline with no recovery message, so prefer it.
  if (settled?.response) return settled.response;
  // Without a cached shell there is nothing better to show than the network.
  if (!cachedShell) return networkResponse.catch(fallback);
  // Set synchronously with the decision, so a response that arrives from now on
  // always sees the flag and sends the recovery message.
  if (!settled) navigation.servedShellAfterTimeout = true;
  return cachedShell;
}

function openPushDedupeDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(PUSH_DEDUPE_DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(PUSH_DEDUPE_STORE, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function claimPushDelivery(deliveryKey) {
  const database = await openPushDedupeDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(PUSH_DEDUPE_STORE, "readwrite");
    const store = transaction.objectStore(PUSH_DEDUPE_STORE);
    const getRequest = store.get(deliveryKey);
    let claimed = false;
    getRequest.onsuccess = () => {
      if (getRequest.result) return;
      claimed = true;
      const now = Date.now();
      store.put({ key: deliveryKey, receivedAt: now });
      const allRequest = store.getAll();
      allRequest.onsuccess = () => {
        const records = allRequest.result.sort((left, right) => right.receivedAt - left.receivedAt);
        for (const record of records) {
          if (
            record.receivedAt < now - PUSH_DEDUPE_MAX_AGE_MS ||
            records.indexOf(record) >= PUSH_DEDUPE_LIMIT
          ) {
            store.delete(record.key);
          }
        }
      };
    };
    transaction.oncomplete = () => {
      database.close();
      resolve(claimed);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error);
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error);
    };
  });
}

async function releasePushDelivery(deliveryKey) {
  const database = await openPushDedupeDatabase();
  await new Promise((resolve, reject) => {
    const transaction = database.transaction(PUSH_DEDUPE_STORE, "readwrite");
    transaction.objectStore(PUSH_DEDUPE_STORE).delete(deliveryKey);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
}

self.addEventListener("install", (event) => {
  previousActiveBuild = buildFromScriptUrl(self.registration?.active?.scriptURL);
  // A failed precache rejects installation, so the previous worker keeps serving.
  event.waitUntil(precacheOfflineShell().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(activateBuild().then(() => self.clients.claim()));
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data.path !== "string" || !event.source) return;
  if (data.type === NAVIGATION_STATUS_MESSAGE) {
    if (navigationRecovered(data.path)) {
      event.source.postMessage({ type: NAVIGATION_RECOVERED_MESSAGE, path: data.path });
    }
    return;
  }
  // Only same-origin shell paths may be probed.
  if (
    data.type === NAVIGATION_PROBE_MESSAGE &&
    data.path.startsWith("/") &&
    !data.path.startsWith("//") &&
    offlineShellFor(data.path)
  ) {
    event.waitUntil(probeNavigation(data.path, event.source));
  }
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const requestUrl = new URL(event.request.url);
  if (
    requestUrl.origin === self.location.origin &&
    requestUrl.pathname.startsWith("/_next/static/")
  ) {
    event.respondWith(
      (async () => {
        // Content-hashed assets are immutable, so any retained build's copy is valid.
        const cachedResponse = await caches.match(event.request);
        if (cachedResponse) return cachedResponse;
        const networkResponse = await fetch(event.request);
        if (networkResponse.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(event.request, networkResponse.clone());
        }
        return networkResponse;
      })()
    );
    return;
  }

  if (event.request.mode !== "navigate") return;

  const networkResponse = fetch(event.request);
  const shell = offlineShellFor(requestUrl.pathname);
  if (!shell) {
    event.respondWith(
      networkResponse.catch(
        async () => (await cachedDocument(OFFLINE_URL)) ?? unavailableResponse()
      )
    );
    return;
  }

  const navigation = { servedShellAfterTimeout: false };
  event.respondWith(
    respondToShellNavigation(networkResponse, shell, requestUrl.pathname, navigation)
  );
  event.waitUntil(
    networkResponse
      .then((response) =>
        navigation.servedShellAfterTimeout && isLiveDocumentResponse(response)
          ? notifyNavigationRecovered(event, requestUrl.pathname)
          : undefined
      )
      .catch(() => undefined)
  );
});

self.addEventListener("push", (event) => {
  let payload = null;
  try {
    payload = event.data ? event.data.json() : null;
  } catch {
    payload = null;
  }
  const taskId =
    payload && typeof payload.taskId === "string" && /^[0-9a-f-]{36}$/i.test(payload.taskId)
      ? payload.taskId
      : null;
  const deliveryKey =
    payload && typeof payload.deliveryKey === "string"
      ? payload.deliveryKey.slice(0, 256)
      : "unknown";
  if (!taskId) return;

  event.waitUntil(
    claimPushDelivery(deliveryKey)
      .catch(() => true)
      .then(async (claimed) => {
        if (!claimed) return;
        try {
          await self.registration.showNotification("Uredan reminder", {
            body: "Open Uredan to review your reminder.",
            icon: "/icons/icon-192.png",
            badge: "/icons/icon-192.png",
            tag: `uredan-reminder-${deliveryKey}`,
            renotify: false,
            data: { path: `/tasks/reminder/${encodeURIComponent(taskId)}` }
          });
        } catch (error) {
          await releasePushDelivery(deliveryKey).catch(() => undefined);
          throw error;
        }
      })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const requestedPath = event.notification.data?.path;
  const path =
    typeof requestedPath === "string" && /^\/tasks\/reminder\/[0-9a-f-]{36}$/i.test(requestedPath)
      ? requestedPath
      : "/tasks/today";
  const target = new URL(path, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (windowClients) => {
        const existing = windowClients.find(
          (client) => new URL(client.url).origin === self.location.origin
        );
        if (existing) {
          await existing.navigate(target);
          return existing.focus();
        }
        return self.clients.openWindow(target);
      })
  );
});

// Background Sync for queued Planner changes (ADR 0057 B). The build inlines the rollout switch,
// `PLANNER_BACKGROUND_SYNC_ENABLED`, so while it is off none of this is in the script. The drain
// runs only when the tag fires (the bundled `import()` evaluates it then), uploads through the
// replica's own sync engine, and never shows a notification. A drain that has to stop for good
// resolves. A transient failure, a spent budget, or a tab that leads rejects, which asks the
// browser to fire the tag again later: a tab still open when the tag fires must not use it up.
// Without the define the property is undefined, so a worker built any other way stays off.
if (globalThis.__UREDAN_BACKGROUND_SYNC_ENABLED__ === true) {
  self.addEventListener("sync", (event) => {
    if (event.tag !== PLANNER_BACKGROUND_SYNC_TAG) return;
    event.waitUntil(
      import("../lib/planner-replica/background-drain")
        .then(({ drainPlannerOutbox }) =>
          drainPlannerOutbox({
            fetch: (input, init) => self.fetch(input, init),
            locks: self.navigator.locks ?? null
          })
        )
        .then((outcome) => {
          if (outcome === "retry" || outcome === "busy") {
            throw new Error("Queued Planner changes will sync later.");
          }
        })
    );
  });
}
