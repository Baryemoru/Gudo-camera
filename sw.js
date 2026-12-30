// Offline shell cache so the app opens like an installed app.
const CACHE = 'gudo-v2';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'compose.js', 'manifest.json', 'icon.svg', 'vendor/tf.min.js', 'vendor/coco-ssd.min.js', 'vendor/model/model.json'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))));
self.addEventListener('fetch', e => {
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(res => {
    if (e.request.method === 'GET' && res.ok && new URL(e.request.url).origin === location.origin) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  })));
});
