// Smoke düzeneği: her *.smoke.mjs dosyası ayrı bir Node sürecinde tek bir durumu mount eder.
// Bir sürece birden fazla durum koyma: uygulama modülü süreç başına yalnızca bir kez çalışabilir.
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { Window } from 'happy-dom';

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
  const win = new Window({ url, width: 1280, height: 900 });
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
        console.error = originalError;
        globalThis.fetch = originalFetch;
        await win.happyDOM.close();
      },
    };
  } catch (error) {
    console.error = originalError;
    globalThis.fetch = originalFetch;
    await win.happyDOM.close();
    throw error;
  }
}
