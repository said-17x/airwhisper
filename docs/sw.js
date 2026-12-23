// Keeps the page on this device, so that it opens without internet.
const CACHE = 'airwhisper-1';
const FILES = ['./', 'app.js', 'sound.js', 'repair.js', 'lock.js', 'microphone.js', 'style.css', 'icon.svg', 'manifest.webmanifest', 'vendor/qrcode.js', 'vendor/jsQR.js'];

self.addEventListener('install', (event) => event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (event) => event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((n) => n.startsWith('airwhisper-') && n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  const saved = () => caches.match(request, { ignoreSearch: true });
  // Newest version first, but never wait long: with a weak signal the saved copy is better.
  const fresh = fetch(request).then(async (r) => { if (r.ok) (await caches.open(CACHE)).put(request, r.clone()); return r; });
  fresh.catch(() => {});
  event.respondWith(Promise.race([fresh, new Promise((_, no) => setTimeout(no, 2500))]).catch(async () => (await saved()) || fresh));
});
