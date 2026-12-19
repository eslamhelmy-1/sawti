/* إسلام حلمي — استوديو التعليق الصوتي. Offline shell; API traffic is never cached. */
const CACHE = 'helmy-voice-v8';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './fonts.css',
  './core.js',
  './dsp.js',
  './vendor/lame.min.js',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png',
  './assets/instapay-qr.png',
  './fonts/plex-400-arabic.woff2',
  './fonts/plex-400-latin.woff2',
  './fonts/plex-600-arabic.woff2',
  './fonts/plex-600-latin.woff2',
  './fonts/plex-700-arabic.woff2',
  './fonts/plex-700-latin.woff2'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.endsWith('googleapis.com')) return;
  if (url.origin !== location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match('./index.html'));
    })
  );
});
