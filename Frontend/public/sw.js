/**
 * Gihanga Updates — service worker (Module 7B).
 *
 * Caching policy (safety-first):
 *  - NEVER caches /api/**, /backend/**, socket.io, or any request that carries
 *    an Authorization header or ?token= query: no private user data, auth
 *    tokens, messages, or payment records ever reach a public cache.
 *  - Precache: the offline fallback page + brand icons.
 *  - Static build assets (hashed /assets/*) + fonts: cache-first with a
 *    background refresh (stale-while-revalidate).
 *  - Uploaded media (/uploads/*): stale-while-revalidate so recently viewed
 *    public media stays usable offline.
 *  - Navigations: network first, falling back to the cached shell, then to
 *    the offline page. Offline actions never fake success — the app itself
 *    surfaces connectivity errors for POSTs (this worker never intercepts
 *    non-GET requests).
 */

const VERSION = "gihanga-v1";
const STATIC_CACHE = `${VERSION}-static`;
const MEDIA_CACHE = `${VERSION}-media`;
const PRECACHE_URLS = ["/offline.html", "/favicon.ico", "/icon-192.png", "/icon-512.png", "/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => !key.startsWith(VERSION)).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

/** Requests that must NEVER be cached (authenticated or dynamic). */
function isSensitive(request) {
  const url = new URL(request.url);
  if (request.headers.has("authorization")) return true;
  if (/\b(token|access_token|staffToken|api_key|apikey|secret)=/i.test(url.search)) return true;
  if (url.pathname.startsWith("/api/")) return true;
  if (url.pathname.startsWith("/backend/")) return true;
  if (url.pathname.startsWith("/socket.io")) return true;
  return false;
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/assets/") ||
    url.pathname === "/manifest.webmanifest" ||
    /\.(css|js|mjs|woff2?|png|svg|ico)$/.test(url.pathname)
  );
}

function isMedia(url) {
  return url.pathname.startsWith("/uploads/");
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response && response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => undefined);
  if (cached) return cached;
  const fresh = await network;
  return fresh && fresh.ok ? fresh : Response.error();
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return; // never touch mutations — apps handle offline errors honestly

  if (isSensitive(request)) return; // let the network handle it (or fail visibly offline)

  const url = new URL(request.url);
  if (url.origin !== self.location.origin && !isStaticAsset(url)) return; // third-party (fonts CDN) still cacheable below? keep same-origin only for simplicity
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Refresh the app shell copy when online.
          const copy = response.clone();
          caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          const offline = await caches.match("/offline.html");
          return offline || new Response("You are offline.", { status: 503, headers: { "Content-Type": "text/plain" } });
        }),
    );
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(staleWhileRevalidate(request, STATIC_CACHE));
    return;
  }

  if (isMedia(url)) {
    event.respondWith(staleWhileRevalidate(request, MEDIA_CACHE));
    return;
  }
});

// Module 7F — Web Push handlers. Delivery is only configured when the backend
// has VAPID keys; the push handler formats the minimal payload sent by
// backend/src/lib/push.ts ({ kind, text, url }) — no private content.
self.addEventListener("push", (event) => {
  let payload = { kind: "system", text: "You have a new notification on Gihanga Updates." };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch {
    // keep the generic payload for non-JSON pushes
  }
  const title = "Gihanga Updates";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: String(payload.text || "").slice(0, 180),
      icon: "/icon-192.png",
      badge: "/icon-64.png",
      tag: `gihanga-${payload.kind}`,
      data: { url: payload.url || "/notifications" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "/notifications";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        try {
          const url = new URL(client.url);
          if (url.pathname === target && "focus" in client) return client.focus();
        } catch {
          // ignore malformed client URLs
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
      return undefined;
    }),
  );
});
