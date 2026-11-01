const CACHE_VERSION = "small-apps-v19";
const APP_SHELL = [
  "/",
  "/index.html",
  "/brush-timer/",
  "/brush-timer/index.html",
  "/brush-timer/barlow-semi-condensed-400.woff2",
  "/brush-timer/barlow-semi-condensed-500.woff2",
  "/brush-timer/barlow-semi-condensed-600.woff2",
  "/brush-timer/barlow-semi-condensed-700.woff2",
  "/meal-prep-cook/",
  "/meal-prep-cook/index.html",
  "/meal-prep/",
  "/meal-prep/index.html",
  "/qr-code/",
  "/qr-code/index.html",
  "/qr-code/qrcode.min.js",
  "/manifest.webmanifest",
  "/assets/app-icon.svg",
  "/assets/meal-prep-cook-favicon.svg",
  "/assets/apple-touch-icon.png",
  "/assets/icon-192.png",
  "/assets/icon-maskable-192.png",
  "/assets/icon-512.png",
  "/assets/icon-maskable-512.png",
  "/assets/shortcut-meal-prep-cook.png",
  "/assets/shortcut-meal-prep.png"
];

// "/" plus each folder in the app shell, e.g. "/qr-code/".
const CACHEABLE_PREFIXES = [...new Set(APP_SHELL.map((path) => path === "/" ? "/" : path.replace(/[^/]*$/, "")))];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key !== CACHE_VERSION)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") {
    return;
  }

  // Only the app shell is cached; everything else (sessions, unknown paths) goes to the network.
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !CACHEABLE_PREFIXES.some((prefix) => prefix === "/" ? url.pathname === "/" : url.pathname.startsWith(prefix))) {
    return;
  }

  event.respondWith(
    caches.match(event.request)
      .then((cached) => cached || fetch(event.request)
        .then((response) => {
          if (!response || response.status !== 200 || response.type !== "basic") {
            return response;
          }

          // Never keep responses the server marks as uncacheable (they depend on the session).
          if (/no-store/i.test(response.headers.get("cache-control") || "")) {
            return response;
          }

          const responseClone = response.clone();
          caches.open(CACHE_VERSION)
            .then((cache) => cache.put(event.request, responseClone));
          return response;
        })
        .catch(() => {
          if (event.request.mode === "navigate") {
            return caches.match("/");
          }

          return new Response("", { status: 408, statusText: "Offline" });
        }))
  );
});
