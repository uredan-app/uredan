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
const PUSH_DEDUPE_DATABASE = "uredan-push-dedupe";
const PUSH_DEDUPE_STORE = "deliveries";
const PUSH_DEDUPE_LIMIT = 100;
const PUSH_DEDUPE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const recoveredNavigations = new Map();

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
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(OFFLINE_DOCUMENTS.map((pathname) => cacheOfflineDocument(cache, pathname)));
}

// Keep this build's cache plus the most recently created previous build, so a tab
// still running the previous build can load assets it precached. CacheStorage
// lists caches in creation order.
async function pruneOfflineCaches() {
  const keys = await caches.keys();
  const previousBuild = keys
    .filter((key) => key.startsWith(BUILD_CACHE_PREFIX) && key !== CACHE_NAME)
    .at(-1);
  await Promise.all(
    keys
      .filter(
        (key) =>
          (key.startsWith(CACHE_PREFIX) || key.startsWith(TRANSITIONAL_CACHE_PREFIX)) &&
          key !== CACHE_NAME &&
          key !== previousBuild
      )
      .map((key) => caches.delete(key))
  );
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

function offlineShellFor(pathname) {
  if (pathname === "/planner" || pathname.startsWith("/planner/")) return OFFLINE_PLANNER_URL;
  if (pathname === "/tasks" || pathname.startsWith("/tasks/")) return OFFLINE_TASKS_URL;
  return null;
}

function navigationRecovered(pathname) {
  const until = recoveredNavigations.get(pathname);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  recoveredNavigations.delete(pathname);
  return false;
}

async function notifyNavigationRecovered(event, pathname) {
  recoveredNavigations.set(pathname, Date.now() + NAVIGATION_RECOVERY_GRACE_MS);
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

async function respondToShellNavigation(networkResponse, shellUrl, pathname, navigation) {
  const fallback = async () =>
    (await cachedDocument(shellUrl)) ??
    (await cachedDocument(OFFLINE_URL)) ??
    unavailableResponse();
  if (navigationRecovered(pathname)) return networkResponse.catch(fallback);

  let timeoutId;
  const timeout = new Promise((resolve) => {
    timeoutId = setTimeout(() => resolve({ timedOut: true }), NAVIGATION_TIMEOUT_MS);
  });
  const outcome = await Promise.race([
    networkResponse.then(
      (response) => ({ response }),
      () => ({ failed: true })
    ),
    timeout
  ]);
  clearTimeout(timeoutId);

  if (outcome.response) return outcome.response;
  if (outcome.failed) return fallback();

  const shell = await cachedDocument(shellUrl);
  // Without a cached shell there is nothing better to show than the network.
  if (!shell) return networkResponse.catch(fallback);
  navigation.servedShellAfterTimeout = true;
  return shell;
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
  // A failed precache rejects installation, so the previous worker keeps serving.
  event.waitUntil(precacheOfflineShell().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(pruneOfflineCaches().then(() => self.clients.claim()));
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== NAVIGATION_STATUS_MESSAGE || typeof data.path !== "string") return;
  if (!event.source || !navigationRecovered(data.path)) return;
  event.source.postMessage({ type: NAVIGATION_RECOVERED_MESSAGE, path: data.path });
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
  const shellUrl = offlineShellFor(requestUrl.pathname);
  if (!shellUrl) {
    event.respondWith(
      networkResponse.catch(
        async () => (await cachedDocument(OFFLINE_URL)) ?? unavailableResponse()
      )
    );
    return;
  }

  const navigation = { servedShellAfterTimeout: false };
  event.respondWith(
    respondToShellNavigation(networkResponse, shellUrl, requestUrl.pathname, navigation)
  );
  event.waitUntil(
    networkResponse
      .then((response) =>
        navigation.servedShellAfterTimeout && (response.ok || response.type === "opaqueredirect")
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
