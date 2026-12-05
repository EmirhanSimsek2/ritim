// Ritim Service Worker (§7.1) — bağımlılıksız, build sonunda Vite eklentisiyle doldurulur.
// Uygulama kabuğu: önbellekten, arka planda yenile (stale-while-revalidate).
// /api/* asla önbelleğe alınmaz. Zorla skipWaiting() yapılmaz (kullanıcı "Yenile" dediğinde geçer).

const CACHE_PREFIX = 'ritim-shell-';
const CACHE_NAME = '__RITIM_SW_CACHE__';
const PRECACHE_ASSETS = /*__RITIM_SW_ASSETS__*/ [];
const APP_SHELL_URL = '/index.html';

function isApiPath(pathname) {
  return pathname === '/api' || pathname.startsWith('/api/');
}

function isCacheableStaticResponse(response, cacheKey) {
  if (!response || response.status !== 200 || response.type !== 'basic') {
    return false;
  }
  const contentType = (response.headers && response.headers.get('content-type')) || '';
  // Eski hash'li JS/CSS için SPA fallback HTML (200 text/html) dönerse statik anahtara yazma.
  if (cacheKey !== APP_SHELL_URL && contentType.toLowerCase().includes('text/html')) {
    return false;
  }
  return true;
}

async function staleWhileRevalidate(cacheKey, networkRequest, event) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(cacheKey);

  const networkPromise = fetch(networkRequest)
    .then((response) => {
      if (isCacheableStaticResponse(response, cacheKey)) {
        return cache.put(cacheKey, response.clone()).then(() => response);
      }
      return response;
    })
    .catch(() => undefined);

  if (cached) {
    event.waitUntil(networkPromise);
    return cached;
  }

  const fresh = await networkPromise;
  if (fresh) return fresh;

  return new Response('Çevrimdışı', {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

self.addEventListener('install', (event) => {
  // Zorla skipWaiting() yok: açık düzenleme kaybolmasın, kullanıcı bildirimi onaylayınca geçer.
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        PRECACHE_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })),
        ),
      ),
    ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      ),
    ),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isApiPath(url.pathname)) return;
  if (url.pathname === '/sw.js') return;

  if (request.mode === 'navigate') {
    event.respondWith(
      staleWhileRevalidate(APP_SHELL_URL, new Request(APP_SHELL_URL), event),
    );
    return;
  }

  // Sorgu dizeli ikon/varlıklar (?v=obsidian-1 vb.) pathname anahtarıyla eşleşir.
  const cacheKey = url.pathname;
  event.respondWith(staleWhileRevalidate(cacheKey, request, event));
});
