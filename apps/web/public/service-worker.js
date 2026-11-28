/* Musica-Lab service worker. Caches ONLY the app shell (same-origin static build files).
 * It never touches user projects/MIDI: those live in IndexedDB or user-chosen files, and are never fetched.
 * The build id and precache list below are stamped in at build time by vite.config.ts. */
const CACHE = 'musica-lab-shell-__BUILD_ID__';
const PRECACHE = __PRECACHE__;
// The built-in instrument bank (about 38 MB) is fetched once, on first use, into its own cache. Unlike the shell cache it is NOT replaced
// by every release; change the name only when the bank file itself changes.
const SOUNDS = 'musica-lab-sounds-musescore-general-0.2.0';

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('musica-lab-shell-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // never intercept cross-origin or non-GET
  if (req.mode === 'navigate') {
    // Pages: network first so online users always get the newest build; fall back to the cached shell when offline.
    event.respondWith(
      fetch(req).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(new URL('./index.html', self.registration.scope).href, copy)); }
        return res;
      }).catch(() => caches.match(new URL('./index.html', self.registration.scope).href, { ignoreVary: true }).then(hit => hit || Response.error())),
    );
    return;
  }
  if (url.pathname.includes('/soundfonts/')) {
    event.respondWith(caches.open(SOUNDS).then(async cache => {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && res.status === 200) cache.put(req, res.clone());
      return res;
    }));
    return;
  }
  // Hashed build assets and icons: cache first.
  event.respondWith(
    caches.match(req, { ignoreSearch: true, ignoreVary: true }).then(hit => hit || fetch(req).catch(() => Response.error())),
  );
});
