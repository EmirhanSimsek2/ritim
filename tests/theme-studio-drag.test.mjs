import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { act, createElement } from 'react';
import { Window } from 'happy-dom';
import { applyCustomThemeToRoot, computeCustomThemeVars, normalizeCustomTheme } from '../src/lib/custom-theme.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

// Ö9 (v3 incelemesi): kenardaki (x=0 / y=0) ışık noktası açılışta ortaya kaymamalı.
test('theme.js: x=0 / y=0 konumlu ortam ışığı TS ile aynı (ortaya kaymaz)', () => {
  const config = normalizeCustomTheme({
    enabled: true,
    ambientMode: 'mesh',
    stops: [{ id: 'a', color: '#10b981', x: 0, y: 0 }, { id: 'b', color: '#3b82f6', x: 100, y: 37 }],
  });
  const applied = {};
  runInNewContext(readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8'), {
    localStorage: { getItem: (k) => (k === 'ritim-custom-theme' ? JSON.stringify(config) : null) },
    matchMedia: () => ({ matches: true }),
    document: {
      documentElement: { dataset: {}, style: { setProperty(k, v) { applied[k] = v; } } },
      readyState: 'complete', querySelector: () => ({ setAttribute() {} }), addEventListener() {},
    },
    getComputedStyle: () => ({ getPropertyValue: () => '#000000' }),
  });
  assert.match(applied['--custom-ambient-bg'], / 0% 0%/);
  assert.equal(applied['--custom-ambient-bg'], computeCustomThemeVars(config)['--custom-ambient-bg']);
});

// Ö8: değişmeyen CSS değişkeni yeniden yazılmaz; zemin rengi biliniyorsa getComputedStyle çağrılmaz.
test('applyCustomThemeToRoot: yalnızca değişen değişkenleri yazar, özel zeminde stil hesabı zorlamaz', () => {
  const props = new Map();
  let writes = 0;
  const root = {
    dataset: {},
    style: {
      getPropertyValue: (k) => props.get(k) ?? '',
      setProperty: (k, v) => { writes++; props.set(k, v); },
      removeProperty: (k) => { writes++; props.delete(k); },
    },
  };
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'getComputedStyle');
  let computed = 0;
  globalThis.getComputedStyle = () => { computed++; return { getPropertyValue: () => '' }; };
  try {
    const config = normalizeCustomTheme({ enabled: true, bg: '#0b1014', paper: '#131b22' });
    applyCustomThemeToRoot(config, root);
    const first = writes;
    assert.ok(first > 5);
    applyCustomThemeToRoot(config, root);
    assert.equal(writes, first, 'aynı tema ikinci kez uygulanınca hiçbir şey yazılmaz');
    applyCustomThemeToRoot({ ...config, angle: (config.angle + 30) % 360 }, root);
    assert.ok(writes - first <= 2, `açı değişimi yalnızca ilgili değişkeni yazar (${writes - first})`);
    assert.equal(computed, 0);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'getComputedStyle', saved);
    else delete globalThis.getComputedStyle;
  }
});

test('ThemeStudio: ışık noktası sürüklenirken localStorage her harekette değil yalnızca bırakınca yazılır', async () => {
  const win = new Window({ url: 'http://localhost/' });
  const saved = new Map();
  const setGlobal = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  for (const key of ['HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'getComputedStyle'])
    setGlobal(key, typeof win[key] === 'function' && key === 'getComputedStyle' ? win[key].bind(win) : win[key]);
  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('requestAnimationFrame', win.requestAnimationFrame.bind(win));
  setGlobal('cancelAnimationFrame', win.cancelAnimationFrame.bind(win));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let setItemCalls = 0;
  const store = new Map();
  setGlobal('localStorage', {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => { setItemCalls++; store.set(k, v); },
    removeItem: (k) => store.delete(k),
  });

  const { createRoot } = await import('react-dom/client');
  const { default: ThemeStudio } = loadComponent('../src/components/ThemeStudio.tsx', import.meta.url);
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(ThemeStudio)));
    const pad = host.querySelector('[data-testid="studio-gradient-pad"]');
    pad.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100 });
    const fire = (type, x, y) => pad.dispatchEvent(new win.PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1 }));

    await act(async () => fire('pointerdown', 20, 20));
    const afterDown = setItemCalls;
    await act(async () => {
      for (let i = 0; i < 30; i++) fire('pointermove', 20 + i * 4, 30);
    });
    assert.equal(setItemCalls, afterDown, 'sürüklerken depoya yazılmaz');
    await act(async () => fire('pointerup', 140, 30));
    assert.equal(setItemCalls, afterDown + 1, 'bırakınca tek yazım');
    const stored = JSON.parse(store.get('ritim-custom-theme'));
    assert.equal(stored.stops[0].x, 68, 'kareye birleştirilmiş son hareket kaydedilir (136/200)');
  } finally {
    await act(async () => root.unmount());
    for (const [key, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
    await win.happyDOM.close();
  }
});
