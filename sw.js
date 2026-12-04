// Offline support: the app shell is cached on first visit, so the app opens
// without a connection. Soil-grid tiles are cached as they are used.
// Climate and iSDAsoil answers are cached by the app itself (localStorage).

const VERSION = 'v4';
const SHELL = `shell-${VERSION}`;
const TILES = 'soilgrid-v1';
const SHELL_FILES = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'js/crops.js',
  'js/scoring.js',
  'js/recommendations.js',
  'js/data.js',
  'js/soilgrid.js',
  'js/regional.js',
  'js/extended.js',
  'js/photos.js',
  'js/photo-sources.js',
  'data/crops-common.json',
  'data/soilgrid/index.json',
  'manifest.webmanifest',
  'icon.svg',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== TILES).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;

  // Soil grid tiles never change: cache-first.
  if (url.origin === location.origin && url.pathname.includes('/data/soilgrid/') && url.pathname.endsWith('.bin')) {
    e.respondWith(caches.open(TILES).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }));
    return;
  }

  // App shell: network first (so updates arrive), fall back to cache offline.
  const isShell = (url.origin === location.origin && !url.pathname.startsWith('/api/')) || url.hostname === 'unpkg.com';
  if (isShell) {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          if (res.ok) caches.open(SHELL).then((c) => c.put(e.request, res.clone()));
          return res;
        })
        .catch(() => caches.match(e.request).then((hit) => hit || caches.match('index.html'))),
    );
  }
});
