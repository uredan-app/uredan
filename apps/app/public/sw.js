const CACHE_PREFIX = "uredan-offline";
const TRANSITIONAL_CACHE_PREFIX = "nunc-offline";
const CACHE_NAME = "uredan-offline-v3";
const OFFLINE_URL = "/offline";
const OFFLINE_PLANNER_URL = "/offline/planner";
const PUSH_DEDUPE_DATABASE = "uredan-push-dedupe";
const PUSH_DEDUPE_STORE = "deliveries";
const PUSH_DEDUPE_LIMIT = 100;
const PUSH_DEDUPE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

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

async function refreshOfflineShell() {
  const cache = await caches.open(CACHE_NAME);
  await Promise.all([
    cacheOfflineDocument(cache, OFFLINE_URL),
    cacheOfflineDocument(cache, OFFLINE_PLANNER_URL)
  ]);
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
  event.waitUntil(refreshOfflineShell().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) ||
                key.startsWith(TRANSITIONAL_CACHE_PREFIX)
            )
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const requestUrl = new URL(event.request.url);
  if (
    requestUrl.origin === self.location.origin &&
    requestUrl.pathname.startsWith("/_next/static/")
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cachedResponse = await cache.match(event.request);
        if (cachedResponse) return cachedResponse;
        const networkResponse = await fetch(event.request);
        if (networkResponse.ok) await cache.put(event.request, networkResponse.clone());
        return networkResponse;
      })
    );
    return;
  }

  if (event.request.mode !== "navigate") return;

  const networkResponse = fetch(event.request);
  event.respondWith(
    networkResponse.catch(async () => {
      const fallbackUrl =
        requestUrl.pathname === "/planner" || requestUrl.pathname.startsWith("/planner/")
          ? OFFLINE_PLANNER_URL
          : OFFLINE_URL;
      const cache = await caches.open(CACHE_NAME);
      const cachedResponse = await cache.match(fallbackUrl);
      return (
        cachedResponse ??
        new Response("Uredan is offline. Reconnect and try again.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        })
      );
    })
  );

  if (requestUrl.pathname === "/planner" || requestUrl.pathname.startsWith("/planner/")) {
    event.waitUntil(
      networkResponse
        .then((response) => (response.ok ? refreshOfflineShell() : undefined))
        .catch(() => undefined)
    );
  }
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
