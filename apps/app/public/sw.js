const CACHE_PREFIX = "uredan-offline";
const LEGACY_CACHE_PREFIX = "nunc-offline";
const CACHE_NAME = "uredan-offline-v3";
const OFFLINE_URL = "/offline";
const OFFLINE_PLANNER_URL = "/offline/planner";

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
                key.startsWith(LEGACY_CACHE_PREFIX)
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
