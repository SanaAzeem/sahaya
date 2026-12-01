// Sahaya service worker: keeps the app and the sound model on the phone,
// so it still opens and listens if the venue Wi-Fi is bad.
const V = 'sahaya-v3';
const PRE = ['/', '/app.js', '/alert.js', '/tf.min.js', '/yamnet_class_map.csv',
             '/manifest.json', '/icon-192.png', '/icon-512.png',
             '/fonts/chakra-petch-latin-500-normal.woff2', '/fonts/chakra-petch-latin-700-normal.woff2',
             '/fonts/jetbrains-mono-latin-400-normal.woff2', '/fonts/jetbrains-mono-latin-500-normal.woff2'];
const API = /^\/(alert|location|stop|events|test-alert|health)/;
const HEAVY = /^\/(model\/|fonts\/|tf\.min\.js|yamnet_class_map\.csv)/;

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(V).then((c) => Promise.all(PRE.map((p) => c.add(p).catch(() => {})))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function cacheFirst(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) (await caches.open(V)).put(req, res.clone());
  return res;
}

async function networkFirst(req) {
  try {
    const res = await fetch(req);
    if (res.ok) (await caches.open(V)).put(req, res.clone());
    return res;
  } catch (e) {
    const hit = await caches.match(req);
    if (hit) return hit;
    throw e;
  }
}

self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || API.test(u.pathname)) return;
  e.respondWith(HEAVY.test(u.pathname) ? cacheFirst(r) : networkFirst(r));
});
