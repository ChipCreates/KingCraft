/* KingCraft service worker — sovereign offline.
   Cache-first for same-origin GETs; the app shell, JS/WASM bundles,
   fonts, and icons are cached on first load and served offline after.
   Bump CACHE_VERSION when the shell contract changes. */
const CACHE_VERSION = 'kingcraft-v3';
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './fonts/fonts.css',
  './sql-wasm.wasm',
  './pwa-192x192.png',
  './pwa-512x512.png',
  './favicon.ico',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // never proxy third parties

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached || (request.mode === 'navigate' ? caches.match('./index.html') : Response.error()));
      // Stale-while-revalidate: instant offline, fresh when online.
      return cached || network;
    })
  );
});
