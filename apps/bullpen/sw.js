// Service worker: lets the installed app open with no connection.
// App files: network first when online (so updates arrive), cached copy when offline.
// Supabase library + fonts: cached after the first visit.
// Supabase API calls (sign-in, uploads) are never cached.
const VERSION = 'bullpen-v24';
const SHELL = [
  '/', '/index.html', '/styles.css', '/config.js', '/manifest.webmanifest',
  '/js/app.js', '/js/sync.js', '/js/store.js', '/js/importer.js', '/js/brand.js', '/js/install.js', '/player.html', '/js/player.js',
  '/modules/bullpen/charting.js', '/modules/bullpen/geometry.js', '/modules/bullpen/export.js', '/modules/bullpen/pdf.js',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.6/dist/umd/supabase.js',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(SHELL.map(u => c.add(new Request(u, { cache: 'reload' })).catch(err => console.warn('precache', u, err))))));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

const isStatic = url => url.origin === self.location.origin || url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';

self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url); if (!isStatic(url)) return;
  const sameOrigin = url.origin === self.location.origin;
  if (sameOrigin) {
    // network first, fall back to cache (and to the app page for navigations)
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(url.pathname === '/' || req.mode === 'navigate' ? '/' : req, copy)); }
      return res;
    }).catch(async () => (await caches.match(req, { ignoreSearch: req.mode === 'navigate' })) || (req.mode === 'navigate' ? caches.match('/') : Response.error())));
  } else {
    // libraries and fonts: cache first
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    })));
  }
});
