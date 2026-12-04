import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { Window } from 'happy-dom';

// Her yeni sekme eklendiğinde bu listeye eklenir (§4.1).
const TABS = ['Günüm', 'Gün planı', 'Odaklan', 'Alışkanlıklar', 'Haftalık bakış', 'Dersler & takvim', 'Hedeflerim', 'Hesap ve ayarlar'];

test('/onizleme gerçekten mount olur', async () => {
  const win = new Window({ url: 'http://localhost/onizleme', width: 1280, height: 900 });
  const root = win.document.createElement('div');
  root.id = 'root';
  win.document.body.appendChild(root);

  const globals = { window: win, document: win.document, location: win.location, localStorage: win.localStorage,
    sessionStorage: win.sessionStorage, history: win.history, HTMLElement: win.HTMLElement, Element: win.Element,
    Node: win.Node, Event: win.Event, CustomEvent: win.CustomEvent, FormData: win.FormData,
    MutationObserver: win.MutationObserver, getComputedStyle: win.getComputedStyle.bind(win),
    matchMedia: win.matchMedia.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win) };
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true });
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;

  const errors = [];
  const originalError = console.error;
  console.error = (...args) => { errors.push(args.map(String).join(' ')); };

  try {
    await import(pathToFileURL(resolve('node_modules/.smoke/entry.js')).href);
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !root.querySelector('.nav-item')) await new Promise((r) => setTimeout(r, 25));
    await new Promise((r) => setTimeout(r, 100)); // effect'ler otursun

    assert.ok(root.children.length > 0, 'kök boş: uygulama mount olmadı');
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary yedek ekranı göründü');
    const labels = [...root.querySelectorAll('.nav-item')].map((el) => el.getAttribute('aria-label'));
    for (const tab of TABS) assert.ok(labels.includes(tab), `sekme görünmüyor: ${tab}`);
    assert.deepEqual(errors, [], `konsola hata yazıldı:\n${errors.join('\n')}`);
  } finally {
    console.error = originalError;
    await win.happyDOM.close();
  }
});
