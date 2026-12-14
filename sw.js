// Offline cache: the app keeps working with no internet.
const CACHE = 'nirmaan-khata-v17';
const FILES = ['./', './index.html', './manifest.json', './icon.svg', './icon-192.png', './icon-512.png', './cloud.js', './theme.css', './icons.js', './statement.js', './gst.js', './printer.js', './fonts/mukta.css', './fonts/mukta-400-devanagari.woff2', './fonts/mukta-400-latin.woff2', './fonts/mukta-600-devanagari.woff2', './fonts/mukta-600-latin.woff2', './fonts/mukta-700-devanagari.woff2', './fonts/mukta-700-latin.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
// Network first (so updates show), cache when offline.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request, {cache: 'no-cache'}).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request))
  );
});
