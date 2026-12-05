import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  SW_ASSETS_PLACEHOLDER,
  SW_CACHE_PLACEHOLDER,
  SW_CACHE_PREFIX,
  buildServiceWorkerSource,
  collectPrecacheAssets,
  computeBuildHash,
  serviceWorkerPlugin,
} from '../scripts/sw-plugin.mjs';
import {
  canRegisterServiceWorker,
  isLocalhost,
  registerServiceWorker,
} from '../src/lib/sw-register.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: SwUpdateBanner } = loadComponent(
  '../src/components/SwUpdateBanner.tsx',
  import.meta.url,
);

const TEMPLATE_PATH = fileURLToPath(new URL('../public/sw.js', import.meta.url));
const ORIGIN = 'https://ritim.example';

function writeFixtureFiles(rootDir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(rootDir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
}

function createTempDist(files) {
  const dir = mkdtempSync(join(tmpdir(), 'ritim-sw-test-'));
  writeFixtureFiles(dir, files);
  return dir;
}

function createSwSandbox(swCode, networkHandler) {
  const listeners = new Map();
  const cacheStore = new Map();
  let skipWaitingCalls = 0;

  class MockRequest {
    constructor(input, init = {}) {
      const rawUrl = typeof input === 'string' ? input : input.url;
      this.url = new URL(rawUrl, ORIGIN).href;
      this.method = (init.method ?? (typeof input === 'object' ? input.method : 'GET') ?? 'GET').toUpperCase();
      this.mode = init.mode ?? (typeof input === 'object' ? input.mode : 'cors') ?? 'cors';
      this.cache = init.cache ?? 'default';
    }
  }

  class MockResponse {
    constructor(body = '', init = {}) {
      this._body = String(body);
      this.status = init.status ?? 200;
      this.statusText = init.statusText ?? 'OK';
      this.ok = this.status >= 200 && this.status < 300;
      this.type = init.type ?? 'basic';
      this.headers = new Headers(init.headers ?? {});
    }
    async text() {
      return this._body;
    }
    clone() {
      return new MockResponse(this._body, {
        status: this.status,
        statusText: this.statusText,
        type: this.type,
        headers: this.headers,
      });
    }
  }

  function normalizeCacheKey(key) {
    const raw = typeof key === 'string' ? key : key.url;
    const u = new URL(raw, ORIGIN);
    return u.pathname;
  }

  function makeCache(name) {
    if (!cacheStore.has(name)) cacheStore.set(name, new Map());
    const map = cacheStore.get(name);
    return {
      async match(req) {
        const stored = map.get(normalizeCacheKey(req));
        return stored ? stored.clone() : undefined;
      },
      async put(req, res) {
        map.set(normalizeCacheKey(req), res.clone());
      },
      async add(req) {
        const request = req instanceof MockRequest ? req : new MockRequest(req);
        const res = await fetchFn(request);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        map.set(normalizeCacheKey(request), res.clone());
      },
    };
  }

  const caches = {
    async open(name) {
      return makeCache(name);
    },
    async keys() {
      return Array.from(cacheStore.keys());
    },
    async delete(name) {
      return cacheStore.delete(name);
    },
  };

  const fetchCalls = [];
  const fetchFn = async (input) => {
    const req = input instanceof MockRequest ? input : new MockRequest(input);
    fetchCalls.push(req);
    return networkHandler(req, MockResponse);
  };

  const selfObj = {
    location: new URL(ORIGIN),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    skipWaiting() {
      skipWaitingCalls += 1;
      return Promise.resolve();
    },
  };

  const context = vm.createContext({
    self: selfObj,
    caches,
    fetch: fetchFn,
    Request: MockRequest,
    Response: MockResponse,
    Headers,
    URL,
    Promise,
  });

  vm.runInContext(swCode, context, { filename: 'dist/sw.js' });

  async function dispatchLifecycle(type, extra = {}) {
    const waited = [];
    const event = {
      ...extra,
      waitUntil(p) {
        waited.push(Promise.resolve(p));
      },
    };
    for (const fn of listeners.get(type) ?? []) {
      fn(event);
    }
    await Promise.all(waited);
  }

  async function dispatchFetch(pathOrUrl, init = {}) {
    const request = new MockRequest(pathOrUrl, init);
    let responded = false;
    let responsePromise = null;
    const background = [];
    const event = {
      request,
      respondWith(p) {
        responded = true;
        responsePromise = Promise.resolve(p);
      },
      waitUntil(p) {
        background.push(Promise.resolve(p));
      },
    };
    for (const fn of listeners.get('fetch') ?? []) {
      fn(event);
    }
    const response = responded ? await responsePromise : null;
    await Promise.all(background);
    return { responded, response };
  }

  return {
    cacheStore,
    fetchCalls,
    get skipWaitingCalls() {
      return skipWaitingCalls;
    },
    MockResponse,
    dispatchLifecycle,
    dispatchFetch,
  };
}

test('serviceWorkerPlugin: closeBundle dist/ asset listesini ve içerik hash önbellek adını üretir', () => {
  const tmpRoot = createTempDist({
    'public/sw.js': readFileSync(TEMPLATE_PATH, 'utf8'),
    'dist/index.html': '<!doctype html><html><body>Ritim</body></html>',
    'dist/manifest.webmanifest': '{"name":"Ritim"}',
    'dist/theme.js': 'window.__theme=1;',
    'dist/favicon.svg': '<svg/>',
    'dist/icon-192.png': 'PNGDATA',
    'dist/assets/index-AAA111.js': 'console.log("app");',
    'dist/assets/index-BBB222.css': 'body{color:var(--ink)}',
    'dist/assets/notes-CCC333.js': 'export const notes=1;',
    'dist/assets/inter-DDD444.woff2': 'FONTBYTES',
    'dist/assets/index-AAA111.js.map': '{"version":3}',
    'dist/_headers': '/*\n  X-Frame-Options: DENY',
    'dist/_redirects': '/old /new 301',
    'dist/sw.js': readFileSync(TEMPLATE_PATH, 'utf8'),
    'dist/excalidraw-assets/fonts/Excalifont.woff2': 'BIGFONT',
  });

  try {
    const plugin = serviceWorkerPlugin();
    plugin.configResolved({
      command: 'build',
      root: tmpRoot,
      build: { outDir: 'dist', ssr: false },
    });
    plugin.closeBundle();

    const generated = readFileSync(join(tmpRoot, 'dist/sw.js'), 'utf8');
    assert.ok(!generated.includes(SW_CACHE_PLACEHOLDER), 'önbellek adı yer tutucusu değiştirilmiş olmalı');
    assert.ok(!generated.includes(SW_ASSETS_PLACEHOLDER), 'asset listesi yer tutucusu değiştirilmiş olmalı');

    const cacheMatch = generated.match(/const CACHE_NAME = '([^']+)'/);
    assert.ok(cacheMatch, 'CACHE_NAME üretilmiş olmalı');
    assert.match(cacheMatch[1], new RegExp(`^${SW_CACHE_PREFIX}[a-f0-9]{12}$`));

    const assetsMatch = generated.match(/const PRECACHE_ASSETS = (\[[\s\S]*?\]);/);
    assert.ok(assetsMatch, 'PRECACHE_ASSETS dizisi üretilmiş olmalı');
    const assets = JSON.parse(assetsMatch[1]);

    assert.deepEqual(assets, [
      '/assets/index-AAA111.js',
      '/assets/index-BBB222.css',
      '/assets/inter-DDD444.woff2',
      '/assets/notes-CCC333.js',
      '/favicon.svg',
      '/icon-192.png',
      '/index.html',
      '/manifest.webmanifest',
      '/theme.js',
    ]);

    // Hariç tutulanlar listede olmamalı.
    for (const forbidden of [
      '/sw.js',
      '/_headers',
      '/_redirects',
      '/assets/index-AAA111.js.map',
      '/excalidraw-assets/fonts/Excalifont.woff2',
    ]) {
      assert.ok(!assets.includes(forbidden), `${forbidden} precache listesinde olmamalı`);
    }
    assert.ok(!assets.some((item) => item.startsWith('/api')), '/api/* precache listesinde olmamalı');

    // Aynı içerikle deterministik, içerik değişince farklı hash üretir.
    const distDir = join(tmpRoot, 'dist');
    const templateSrc = readFileSync(TEMPLATE_PATH, 'utf8');
    const hash1 = computeBuildHash(distDir, assets, templateSrc);
    const hash2 = computeBuildHash(distDir, assets, templateSrc);
    assert.equal(hash1, hash2);

    writeFileSync(join(distDir, 'assets/index-AAA111.js'), 'console.log("app-v2");', 'utf8');
    const hash3 = computeBuildHash(distDir, assets, templateSrc);
    assert.notEqual(hash1, hash3, 'asset içeriği değişince önbellek hash\'i değişmeli');
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('serviceWorkerPlugin: SSR build (smoke testi) ve dev sunucusunda sw.js yazmaz', () => {
  const tmpRoot = createTempDist({
    'public/sw.js': readFileSync(TEMPLATE_PATH, 'utf8'),
    'out/index.html': '<html></html>',
  });

  try {
    const ssrPlugin = serviceWorkerPlugin();
    ssrPlugin.configResolved({
      command: 'build',
      root: tmpRoot,
      build: { outDir: 'out', ssr: true },
    });
    ssrPlugin.closeBundle();
    assert.throws(() => readFileSync(join(tmpRoot, 'out/sw.js'), 'utf8'));

    const servePlugin = serviceWorkerPlugin();
    servePlugin.configResolved({
      command: 'serve',
      root: tmpRoot,
      build: { outDir: 'out', ssr: false },
    });
    servePlugin.closeBundle();
    assert.throws(() => readFileSync(join(tmpRoot, 'out/sw.js'), 'utf8'));
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('collectPrecacheAssets ve buildServiceWorkerSource: gizli dosyaları dışlar, eksik yer tutucuda hata verir', () => {
  const tmpDir = createTempDist({
    'index.html': '<html></html>',
    '.hidden.js': 'secret',
    'api/fake.js': 'never',
    'assets/app$1.js': 'ok',
  });
  try {
    const assets = collectPrecacheAssets(tmpDir);
    assert.deepEqual(assets, ['/assets/app$1.js', '/index.html']);

    const template = readFileSync(TEMPLATE_PATH, 'utf8');
    const built = buildServiceWorkerSource(template, 'ritim-shell-0123456789ab', assets);
    assert.ok(built.includes('"/assets/app$1.js"'), '$ karakteri bozulmadan korunmalı');

    assert.throws(() => buildServiceWorkerSource('no placeholders', 'ritim-shell-1', assets));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('üretilen sw.js: /api/* asla önbelleğe alınmaz, uygulama kabuğu SWR çalışır, zorla skipWaiting yapılmaz', async () => {
  const template = readFileSync(TEMPLATE_PATH, 'utf8');
  const cacheName = 'ritim-shell-abcdef012345';
  const assets = ['/assets/index-1.js', '/icon-192.png', '/index.html'];
  const swCode = buildServiceWorkerSource(template, cacheName, assets);

  let jsVersion = 'v1';
  let offline = false;

  const sandbox = createSwSandbox(swCode, (req, MockResponse) => {
    if (offline) throw new Error('offline');
    const path = new URL(req.url).pathname;
    if (path === '/assets/index-1.js') {
      return new MockResponse(`console.log("${jsVersion}")`, {
        headers: { 'content-type': 'application/javascript' },
      });
    }
    if (path === '/index.html') {
      return new MockResponse('<html>shell</html>', {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    if (path === '/icon-192.png') {
      return new MockResponse('ICON', { headers: { 'content-type': 'image/png' } });
    }
    if (path === '/assets/missing-old.js') {
      // SPA fallback HTML: statik JS anahtarına önbelleklenmemeli!
      return new MockResponse('<html>spa-fallback</html>', {
        headers: { 'content-type': 'text/html' },
      });
    }
    return new MockResponse('not found', { status: 404 });
  });

  // 1. Install: asset'leri önbelleğe alır ama zorla skipWaiting çağırmaz.
  await sandbox.dispatchLifecycle('install');
  assert.equal(sandbox.skipWaitingCalls, 0, 'install aşamasında zorla skipWaiting çağrılmamalı');
  const shellCache = sandbox.cacheStore.get(cacheName);
  assert.ok(shellCache, 'önbellek açılmış olmalı');
  assert.deepEqual(Array.from(shellCache.keys()).sort(), assets);

  // 2. Activate: eski ritim-shell-* önbelleklerini temizler, güncel ve yabancı önbellekleri korur.
  sandbox.cacheStore.set('ritim-shell-000000000000', new Map());
  sandbox.cacheStore.set('other-cache', new Map());
  await sandbox.dispatchLifecycle('activate');
  assert.ok(!sandbox.cacheStore.has('ritim-shell-000000000000'));
  assert.ok(sandbox.cacheStore.has(cacheName));
  assert.ok(sandbox.cacheStore.has('other-cache'));

  // 3. /api/*, /api/media/:id, /sw.js ve dış origin isteklerine SW asla müdahale etmez ve önbelleğe almaz.
  for (const apiPath of ['/api/state', '/api/notes', '/api/media/abc12345', '/api/inventory', '/api']) {
    const res = await sandbox.dispatchFetch(apiPath);
    assert.equal(res.responded, false, `${apiPath} SW tarafından yakalanmamalı`);
    assert.ok(!shellCache.has(apiPath), `${apiPath} önbelleğe alınmamalı`);
  }
  const postRes = await sandbox.dispatchFetch('/index.html', { method: 'POST' });
  assert.equal(postRes.responded, false);
  const swSelfRes = await sandbox.dispatchFetch('/sw.js');
  assert.equal(swSelfRes.responded, false);
  const externalRes = await sandbox.dispatchFetch('https://api.groq.com/openai/v1/audio/transcriptions');
  assert.equal(externalRes.responded, false);

  // 4. Stale-while-revalidate: önce önbellekteki v1 döner, arka planda v2 ile yenilenir.
  jsVersion = 'v2';
  const firstJs = await sandbox.dispatchFetch('/assets/index-1.js');
  assert.equal(firstJs.responded, true);
  assert.equal(await firstJs.response.text(), 'console.log("v1")');
  const updatedJs = await sandbox.dispatchFetch('/assets/index-1.js');
  assert.equal(await updatedJs.response.text(), 'console.log("v2")');

  // 5. Sorgu parametreli ikon (?v=obsidian-1) çevrimdışıyken önbellekten gelir.
  offline = true;
  const iconRes = await sandbox.dispatchFetch('/icon-192.png?v=obsidian-1');
  assert.equal(iconRes.responded, true);
  assert.equal(await iconRes.response.text(), 'ICON');

  // 6. Navigasyon isteği çevrimdışıyken /index.html uygulama kabuğunu döner.
  const navRes = await sandbox.dispatchFetch('/?bolum=notlar', { mode: 'navigate' });
  assert.equal(navRes.responded, true);
  assert.equal(await navRes.response.text(), '<html>shell</html>');

  // 7. Eski JS chunk'ı için SPA fallback HTML (text/html) önbelleğe yazılmaz.
  offline = false;
  await sandbox.dispatchFetch('/assets/missing-old.js');
  assert.ok(!shellCache.has('/assets/missing-old.js'), 'HTML fallback JS anahtarına önbelleklenmemeli');

  // 8. SKIP_WAITING mesajı yalnızca açıkça gönderildiğinde skipWaiting() çağırır.
  await sandbox.dispatchLifecycle('message', { data: { type: 'OTHER' } });
  assert.equal(sandbox.skipWaitingCalls, 0);
  await sandbox.dispatchLifecycle('message', { data: { type: 'SKIP_WAITING' } });
  assert.equal(sandbox.skipWaitingCalls, 1);
});

test('canRegisterServiceWorker: yalnızca üretim derlemesinde ve https veya localhost iken izin verir', () => {
  const fakeSw = {
    register: async () => ({ addEventListener() {} }),
    addEventListener() {},
  };

  assert.equal(isLocalhost('localhost'), true);
  assert.equal(isLocalhost('127.0.0.1'), true);
  assert.equal(isLocalhost('example.com'), false);

  assert.equal(
    canRegisterServiceWorker({ isProd: true, protocol: 'https:', hostname: 'ritim.app', serviceWorker: fakeSw }),
    true,
  );
  assert.equal(
    canRegisterServiceWorker({ isProd: true, protocol: 'http:', hostname: 'localhost', serviceWorker: fakeSw }),
    true,
  );
  assert.equal(
    canRegisterServiceWorker({ isProd: true, protocol: 'http:', hostname: '127.0.0.1', serviceWorker: fakeSw }),
    true,
  );
  assert.equal(
    canRegisterServiceWorker({ isProd: true, protocol: 'http:', hostname: '192.168.1.20', serviceWorker: fakeSw }),
    false,
  );
  assert.equal(
    canRegisterServiceWorker({ isProd: false, protocol: 'https:', hostname: 'ritim.app', serviceWorker: fakeSw }),
    false,
  );
  assert.equal(
    canRegisterServiceWorker({ isProd: true, protocol: 'https:', hostname: 'ritim.app', serviceWorker: null }),
    false,
  );
});

test('registerServiceWorker: yeni sürüm beklerken bildirir, yalnızca kullanıcı onaylayınca SKIP_WAITING ve reload yapar', async () => {
  const swEvents = new Map();
  const regEvents = new Map();
  const workerEvents = new Map();
  const posted = [];
  let reloadCount = 0;

  const installingWorker = {
    state: 'installing',
    postMessage(msg) {
      posted.push(msg);
    },
    addEventListener(type, fn) {
      workerEvents.set(type, fn);
    },
  };

  const registration = {
    waiting: null,
    installing: null,
    addEventListener(type, fn) {
      regEvents.set(type, fn);
    },
  };

  const fakeSw = {
    controller: { postMessage() {} },
    async register(url) {
      assert.equal(url, '/sw.js');
      return registration;
    },
    addEventListener(type, fn) {
      swEvents.set(type, fn);
    },
  };

  let applyUpdate = null;
  const cleanup = registerServiceWorker({
    isProd: true,
    onUpdateReady(apply) {
      applyUpdate = apply;
    },
    env: {
      protocol: 'https:',
      hostname: 'ritim.app',
      serviceWorker: fakeSw,
      doc: null,
      reload: () => {
        reloadCount += 1;
      },
    },
  });

  await Promise.resolve();
  assert.equal(applyUpdate, null);

  // Kullanıcı onaylamadan başka sekmeden controllerchange gelse bile otomatik yenileme yapmaz.
  swEvents.get('controllerchange')?.();
  assert.equal(reloadCount, 0);

  // Yeni sürüm indirilip 'installed' durumuna geçince bildirim tetiklenir.
  registration.installing = installingWorker;
  regEvents.get('updatefound')?.();
  installingWorker.state = 'installed';
  workerEvents.get('statechange')?.();
  assert.equal(typeof applyUpdate, 'function');
  assert.equal(posted.length, 0, 'kullanıcı tıklamadan SKIP_WAITING gönderilmemeli');

  // Kullanıcı "Yenile" düğmesine basınca SKIP_WAITING gider, controllerchange sonrası sayfa yenilenir.
  applyUpdate();
  assert.deepEqual(posted, [{ type: 'SKIP_WAITING' }]);
  assert.equal(reloadCount, 0);

  swEvents.get('controllerchange')?.();
  assert.equal(reloadCount, 1);

  // İkinci controllerchange ikinci reload tetiklemez.
  swEvents.get('controllerchange')?.();
  assert.equal(reloadCount, 1);

  cleanup();
});

test('registerServiceWorker: ilk kurulumda (controller yokken) güncelleme bildirimi göstermez', async () => {
  let notified = false;
  const fakeSw = {
    controller: null,
    async register() {
      return {
        waiting: { postMessage() {} },
        addEventListener() {},
      };
    },
    addEventListener() {},
  };

  const cleanup = registerServiceWorker({
    isProd: true,
    onUpdateReady() {
      notified = true;
    },
    env: {
      protocol: 'https:',
      hostname: 'ritim.app',
      serviceWorker: fakeSw,
      doc: null,
    },
  });

  await Promise.resolve();
  assert.equal(notified, false);
  cleanup();
});

test('SwUpdateBanner: hazır değilken boş, güncelleme hazır olunca "Yeni sürüm hazır" ve düğmeleri render eder', () => {
  const hiddenHtml = renderToStaticMarkup(createElement(SwUpdateBanner, { initialReady: false }));
  assert.equal(hiddenHtml, '');

  const visibleHtml = renderToStaticMarkup(createElement(SwUpdateBanner, { initialReady: true }));
  assert.match(visibleHtml, /role="status"/);
  assert.match(visibleHtml, /Yeni sürüm hazır/);
  assert.match(visibleHtml, /Yenile/);
  assert.match(visibleHtml, /Sonra/);
});
