// Smoke düzeneği: her *.smoke.mjs dosyası ayrı bir Node sürecinde tek bir durumu mount eder.
// Bir sürece birden fazla durum koyma: uygulama modülü süreç başına yalnızca bir kez çalışabilir.
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Koşul sağlanana kadar 25 ms aralıkla yoklar. Bütçe duvar saati değil yoklama sayısıdır: yük altında
// sürecin saniyelerce donması (CPU/OS duraklaması) bütçeyi tüketip sahte zaman aşımı üretmez.
// Süre yalnızca başarısızlıkta beklenir; geçen testleri yavaşlatmaz.
export async function waitFor(check, message, timeoutMs = 5000) {
  for (let polls = Math.ceil(timeoutMs / 25); polls > 0; polls--) {
    if (check()) return;
    await sleep(25);
  }
  if (!check()) assert.fail(message);
}

// Bir eylemi (ör. Esc tuşu) koşul sağlanana kadar yineler. useEffect içinde bağlanan document dinleyicileri
// DOM güncellemesinden kısa süre sonra bağlanabilir; eylem idempotent olduğundan yinelemek güvenlidir.
export async function actUntil(action, check, message, timeoutMs = 5000) {
  for (let polls = Math.ceil(timeoutMs / 25); polls > 0; polls--) {
    if (polls % 4 === 0) action();
    await sleep(25);
    if (check()) return;
  }
  assert.fail(message);
}

// Smoke paketi react-dom/client'ı dışsal (aynı CJS örneği) içe aktarır. createRoot, uygulama yüklenmeden önce
// sarmalanır ki cleanup() kökü pencereyi kapatmadan önce kaldırabilsin. Aksi hâlde uygulamanın Node
// zamanlayıcıları ve tembel parçaları, happy-dom'un close() ile boşalttığı DOM'a commit etmeye çalışır:
// removeChild/insertBefore DOMException → ErrorBoundary döngüsü → yakalanmamış "Maximum update depth exceeded".
// react-dom, DOM yeteneklerini (canUseDOM vb.) yüklendiği anda yakalar: bu yüzden DOM globalleri kurulduktan
// sonra, uygulama içe aktarılmadan hemen önce yüklenir.
const mountedRoots = [];
export function trackReactRoots() {
  const reactDomClient = createRequire(import.meta.url)('react-dom/client');
  if (reactDomClient.createRoot.__smokeTracked) return;
  const originalCreateRoot = reactDomClient.createRoot;
  reactDomClient.createRoot = (...args) => {
    const root = originalCreateRoot(...args);
    mountedRoots.push(root);
    return root;
  };
  reactDomClient.createRoot.__smokeTracked = true;
}

// React kökünü (effect temizlikleri app zamanlayıcılarını da durdurur) kaldırır, sonra pencereyi kapatır.
export async function teardown(win) {
  for (const root of mountedRoots.splice(0)) root.unmount();
  await new Promise((r) => setTimeout(r, 0));
  await win.happyDOM.close();
}

// Her yeni sekme eklendiğinde bu listeye eklenir (§4.1).
export const TABS = [
  'Günüm',
  'Gün planı',
  'Odaklan',
  'Haftalık bakış',
  'Dersler & takvim',
  'Hedeflerim',
  'Notlar & Fikirler',
  'Envanter',
  'Projeler',
  'Hesap ve ayarlar',
];

export async function mountPreview(url, readySelector, options = {}) {
  const win = new Window({ url, width: options.width ?? 1280, height: 900 });
  if (options.width) {
    // happy-dom cannot match a comma-separated media query; the first part (max-width) of the phone query is enough.
    const matchMedia = win.matchMedia.bind(win);
    win.matchMedia = (query) => matchMedia(query.split(',')[0].trim());
  }
  const root = win.document.createElement('div');
  root.id = 'root';
  win.document.body.appendChild(root);
  // İsteğe bağlı: uygulama yüklenmeden önce pencereyi hazırla (ör. localStorage tercihi).
  options.beforeMount?.(win);

  const globals = {
    window: win,
    document: win.document,
    location: win.location,
    localStorage: win.localStorage,
    sessionStorage: win.sessionStorage,
    history: win.history,
    HTMLElement: win.HTMLElement,
    HTMLInputElement: win.HTMLInputElement,
    HTMLTextAreaElement: win.HTMLTextAreaElement,
    Element: win.Element,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    KeyboardEvent: win.KeyboardEvent,
    FormData: win.FormData,
    MutationObserver: win.MutationObserver,
    getComputedStyle: win.getComputedStyle.bind(win),
    matchMedia: win.matchMedia.bind(win),
    requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  };
  // ProseMirror/TipTap (§4.4) bu DOM sınıflarına küresel adlarıyla erişir; happy-dom'da olanlar eklenir.
  for (const name of ['DOMParser', 'Range', 'Text', 'DocumentFragment', 'Selection', 'ResizeObserver']) {
    if (win[name] !== undefined) globals[name] = win[name];
  }
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true });
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;

  const errors = [];
  const fetchCalls = [];
  const originalError = console.error;
  const originalFetch = globalThis.fetch;
  console.error = (...args) => {
    errors.push(args.map(String).join(' '));
  };
  globalThis.fetch = async (input, init) => {
    fetchCalls.push(String(input));
    if (typeof options.fetchImpl === 'function') {
      return options.fetchImpl(input, init);
    }
    throw new Error(`Önizleme modunda beklenmeyen ağ isteği: ${String(input)}`);
  };

  try {
    trackReactRoots();
    // Sorgusuz import: tembel parçaların içe aktardığı modülle aynı örnek olmalı (tek createRoot).
    const entryUrl = pathToFileURL(resolve('node_modules/.smoke/entry.js')).href;
    await import(entryUrl);
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !root.querySelector(readySelector)) {
      await new Promise((r) => setTimeout(r, 25));
    }
    await new Promise((r) => setTimeout(r, 100)); // effect'ler otursun
    return {
      win,
      root,
      errors,
      fetchCalls,
      async cleanup() {
        // Yakalama ve fetch taklidi, kök kaldırılıp pencere kapanana kadar yerinde kalır.
        const tracked = mountedRoots.length;
        await teardown(win);
        console.error = originalError;
        globalThis.fetch = originalFetch;
        if (tracked === 0) throw new Error('smoke harness: React kökü yakalanamadı (createRoot sarmalanmadı)');
      },
    };
  } catch (error) {
    await teardown(win);
    console.error = originalError;
    globalThis.fetch = originalFetch;
    throw error;
  }
}
