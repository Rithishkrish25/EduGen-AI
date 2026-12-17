/*
 * EduGen AI service worker — offline shell only.
 *
 * Rules (do not weaken):
 * - NEVER cache API or auth responses. Only same-origin GET requests for
 *   pages/static assets are handled; everything else goes to the network.
 * - Navigations are network-first (fresh HTML online), cache is only an
 *   offline fallback for the landing/login shell.
 * - /_next/static/* assets are content-hashed by Next.js, so cache-first
 *   is safe there.
 * - Bump VERSION to invalidate old caches. The new worker waits instead
 *   of force-activating (no surprise mid-session swap); it activates on
 *   next visit, or immediately if the page posts { type: "SKIP_WAITING" }.
 */
const VERSION = "v1";
const SHELL_CACHE = `edugen-shell-${VERSION}`;
const STATIC_CACHE = `edugen-static-${VERSION}`;
const KNOWN_CACHES = [SHELL_CACHE, STATIC_CACHE];

const SHELL_URLS = [
  "/",
  "/login",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/maskable-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      // Cache entries individually so one failure can't abort install.
      Promise.allSettled(SHELL_URLS.map((url) => cache.add(url)))
    )
  );
  // No skipWaiting() here on purpose — see header note.
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("edugen-") && !KNOWN_CACHES.includes(key))
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

function isCacheableStatic(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.webmanifest" ||
    url.pathname === "/favicon.ico"
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Cross-origin (backend API, CDNs) and same-origin API/auth endpoints:
  // always network, never cached, never intercepted.
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/auth/")
  ) {
    return;
  }

  // Page navigations: network-first, offline shell fallback.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request);
        } catch {
          const cache = await caches.open(SHELL_CACHE);
          return (
            (await cache.match(url.pathname)) ||
            (await cache.match("/login")) ||
            (await cache.match("/")) ||
            Response.error()
          );
        }
      })()
    );
    return;
  }

  // Hashed build assets + icons: cache-first, populate on miss.
  if (isCacheableStatic(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      })()
    );
    return;
  }

  // Anything else same-origin: network only (no caching of data).
});
