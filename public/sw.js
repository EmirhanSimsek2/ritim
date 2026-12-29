// Ritim Service Worker (§7.1) — bağımlılıksız, build sonunda Vite eklentisiyle doldurulur.
// Uygulama kabuğu: önbellekten, arka planda yenile (stale-while-revalidate).
// /api/* asla önbelleğe alınmaz. Zorla skipWaiting() yapılmaz (kullanıcı "Yenile" dediğinde geçer).

const CACHE_PREFIX = 'ritim-shell-';
const CACHE_NAME = '__RITIM_SW_CACHE__';
const PRECACHE_ASSETS = /*__RITIM_SW_ASSETS__*/ [];
// Cloudflare Pages /index.html adresini /'e 308 ile yönlendirdiği için kabuk doğrudan '/' ile alınır.
const APP_SHELL_URL = '/';
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

function isApiPath(pathname) {
  return (
    pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname === '/mcp' ||
    pathname.startsWith('/mcp/') ||
    pathname === '/oauth' ||
    pathname.startsWith('/oauth/') ||
    pathname.startsWith('/.well-known/')
  );
}

function normalizePrecacheUrl(url) {
  return url === '/index.html' ? APP_SHELL_URL : url;
}

function isCacheableStaticResponse(response, cacheKey, allowRedirected = false) {
  if (!response || response.status !== 200 || response.type !== 'basic') {
    return false;
  }
  if (response.redirected && !allowRedirected) {
    return false;
  }
  const contentType = (response.headers && response.headers.get('content-type')) || '';
  // Eski hash'li JS/CSS için SPA fallback HTML (200 text/html) dönerse statik anahtara yazma.
  if (cacheKey !== APP_SHELL_URL && contentType.toLowerCase().includes('text/html')) {
    return false;
  }
  return true;
}

async function cleanRedirectedResponse(response) {
  if (!response || !response.redirected || response.status < 200 || response.status > 599) {
    return response;
  }
  const headers = new Headers(response.headers);
  // fetch() gövdeyi çözülmüş (decompressed) döndürdüğü için eski kodlama/uzunluk başlıklarını temizle.
  headers.delete('content-encoding');
  headers.delete('content-length');
  const body = NULL_BODY_STATUSES.has(response.status)
    ? null
    : typeof response.blob === 'function'
      ? await response.blob()
      : await response.text();
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function precacheAsset(cache, cacheKey) {
  const response = await fetch(new Request(cacheKey, { cache: 'reload' }));
  if (!isCacheableStaticResponse(response, cacheKey, true)) {
    throw new Error(`HTTP ${response ? response.status : 'network'}`);
  }
  const clean = await cleanRedirectedResponse(response);
  await cache.put(cacheKey, clean);
}

async function serveAppShell() {
  // Sürümlü önbellekteki kabuk ("/") ağdaki yeni index.html ile ezilmez: aksi hâlde eski SW yeni JS hash'lerini
  // önbellekte bulamayıp çevrimdışı beyaz ekrana düşer. Güncelleme yeni sw.js + yeni CACHE_NAME ile geçer.
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(APP_SHELL_URL);
  if (cached) {
    return cached.redirected ? cleanRedirectedResponse(cached) : cached;
  }
  try {
    const response = await fetch(new Request(APP_SHELL_URL));
    const cacheable = isCacheableStaticResponse(response, APP_SHELL_URL, true);
    const clean = response && response.redirected ? await cleanRedirectedResponse(response) : response;
    if (cacheable) {
      await cache.put(APP_SHELL_URL, clean.clone()).catch(() => {});
    }
    if (clean) return clean;
  } catch {
    // Çevrimdışı
  }
  return new Response('Çevrimdışı', {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

async function staleWhileRevalidate(cacheKey, networkRequest, event) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(cacheKey);

  const networkPromise = fetch(networkRequest)
    .then(async (response) => {
      const isShell = cacheKey === APP_SHELL_URL;
      const cacheable = isCacheableStaticResponse(response, cacheKey, isShell);
      const clean = isShell && response && response.redirected
        ? await cleanRedirectedResponse(response)
        : response;
      if (cacheable) {
        await cache.put(cacheKey, clean.clone()).catch(() => {});
      }
      return clean;
    })
    .catch(() => undefined);

  if (cached) {
    event.waitUntil(networkPromise);
    return cached.redirected ? cleanRedirectedResponse(cached) : cached;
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
  const precacheUrls = Array.from(new Set(PRECACHE_ASSETS.map(normalizePrecacheUrl)));
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(precacheUrls.map((url) => precacheAsset(cache, url))),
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
    event.respondWith(serveAppShell());
    return;
  }

  // Sorgu dizeli ikon/varlıklar (?v=obsidian-1 vb.) pathname anahtarıyla eşleşir.
  const cacheKey = url.pathname;
  event.respondWith(staleWhileRevalidate(cacheKey, request, event));
});

// v3 Faz 5: PWA Web Push bildirimleri (okuma hatırlatması ve yaklaşan sınav uyarısı).
// Bildirim yalnızca uygulama içi bir yola götürür: "//kotu.site" gibi protokol-göreli adresler dışarı açılmaz.
function safeNotificationPath(raw) {
  return typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\')
    ? raw
    : '/';
}

self.addEventListener('push', (event) => {
  if (!self.registration || typeof self.registration.showNotification !== 'function') return;
  let data = { title: 'Ritim', body: '', url: '/', tag: 'ritim-notify' };
  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        data = {
          title: typeof parsed.title === 'string' && parsed.title ? parsed.title : 'Ritim',
          body: typeof parsed.body === 'string' ? parsed.body : '',
          url: safeNotificationPath(parsed.url),
          tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : 'ritim-notify',
        };
      }
    }
  } catch {
    const text = event.data ? String(event.data.text()) : '';
    if (text) data.body = text;
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      icon: '/icon-192.png?v=ritim-4',
      badge: '/icon-192.png?v=ritim-4',
      data: { url: data.url },
    }),
  );
});

// The browser replaced or dropped the subscription: tell the server at once, or every later push is lost silently.
// When this fails (offline, signed out), the check at the next app start repairs it.
async function renewSubscription(event) {
  const manager = self.registration?.pushManager;
  if (!manager) return;
  const old = event.oldSubscription;
  let next = event.newSubscription || (await manager.getSubscription());
  if (!next) {
    let key = old?.options?.applicationServerKey;
    if (!key) {
      const res = await fetch('/api/push/config', { credentials: 'same-origin' });
      key = res.ok ? (await res.json()).publicKey : null;
    }
    if (!key) return;
    next = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  }
  const post = (path, body) =>
    fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const saved = await post('/api/push/subscribe', next.toJSON());
  if (saved.ok && old && old.endpoint !== next.endpoint) await post('/api/push/unsubscribe', { endpoint: old.endpoint });
}

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(renewSubscription(event).catch(() => {}));
});

// The small desktop focus window shows only the timer, so a notification must not replace it.
function isFocusWindow(url) {
  return url.pathname === '/odak' || (url.searchParams.get('bolum') === 'odak' && url.searchParams.get('pencere') === 'mini');
}

self.addEventListener('notificationclick', (event) => {
  event.notification?.close?.();
  const targetUrl = safeNotificationPath(event.notification?.data?.url);
  if (!self.clients || typeof self.clients.matchAll !== 'function') return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const target = new URL(targetUrl, self.location.origin);
      for (const client of list) {
        if (!('focus' in client)) continue;
        // Açık sekme bildirimin yoluna (ör. /?bolum=dersler) götürülür; eskiden yalnızca odaklanıyordu.
        let current = null;
        try {
          current = new URL(client.url);
        } catch {
          current = null;
        }
        if (current && isFocusWindow(current)) continue;
        const samePage = current && current.pathname + current.search === target.pathname + target.search;
        if (!samePage && typeof client.navigate === 'function') {
          return client
            .navigate(target.href)
            .then((navigated) => (navigated || client).focus())
            .catch(() => client.focus());
        }
        return client.focus();
      }
      if (typeof self.clients.openWindow === 'function') {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
