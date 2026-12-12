// Etkileşimli bileşen testleri için happy-dom penceresi + React kökü. Effect'ler ve olaylar gerçekten çalışır;
// renderToStaticMarkup ile ulaşılamayan durumları (diyalog açma, effect sonucu) davranış olarak sınamak içindir.
import { act, createElement } from 'react';
import { Window } from 'happy-dom';

const DOM_GLOBALS = [
  'HTMLElement', 'HTMLInputElement', 'HTMLButtonElement', 'HTMLFormElement', 'Element', 'Node', 'Event',
  'KeyboardEvent', 'MouseEvent', 'FocusEvent', 'MutationObserver',
];

export async function mountInDom(Component, props = {}, { storage = new Map(), systemDark = false } = {}) {
  const win = new Window({ url: 'http://localhost/' });
  const saved = new Map();
  const setGlobal = (key, value) => {
    if (!saved.has(key)) saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  for (const key of DOM_GLOBALS) if (win[key] !== undefined) setGlobal(key, win[key]);
  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('getComputedStyle', win.getComputedStyle.bind(win));
  setGlobal('matchMedia', () => ({ matches: systemDark, addEventListener() {}, removeEventListener() {} }));
  setGlobal('requestAnimationFrame', win.requestAnimationFrame.bind(win));
  setGlobal('cancelAnimationFrame', win.cancelAnimationFrame.bind(win));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setGlobal('localStorage', {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  });

  const { createRoot } = await import('react-dom/client');
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(Component, props)));

  return {
    win,
    host,
    storage,
    act,
    click: (el) => act(async () => { el.dispatchEvent(new win.MouseEvent('click', { bubbles: true })); }),
    key: (el, key, init = {}) =>
      act(async () => { el.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, ...init })); }),
    async cleanup() {
      await act(async () => root.unmount());
      for (const [key, desc] of saved) {
        if (desc) Object.defineProperty(globalThis, key, desc);
        else delete globalThis[key];
      }
      await win.happyDOM.close();
    },
  };
}
