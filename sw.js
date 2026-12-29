// Service worker: caches the application shell so the planner opens without a network
// connection. Data is never cached here. Supabase requests always go to the network,
// so no offline copy of your records is stored by this file.

const CACHE_NAME = 'daybloom-shell-v1';
const SHELL = [
  './',
  './index.html',
  './privacy.html',
  './terms.html',
  './css/styles.css',
  './js/main.js',
  './js/config.js',
  './js/ui.js',
  './js/auth.js',
  './js/data.js',
  './js/store.js',
  './js/lib/dates.js',
  './js/lib/logic.js',
  './js/views/today.js',
  './js/views/calendar.js',
  './js/views/history.js',
  './manifest.webmanifest',
  './assets/favicon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Only same-origin files are handled. Cross-origin requests (Supabase, fonts, CDN) pass through untouched.
  if (url.origin !== self.location.origin) return;

  // Network first keeps deployed updates visible. The cache is the fallback when offline.
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match('./index.html'))),
  );
});
