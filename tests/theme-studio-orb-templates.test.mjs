import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';
import {
  addUserTemplate,
  buildAmbientBackground,
  computeCustomThemeVars,
  CUSTOM_THEME_TEMPLATES_KEY,
  deleteUserTemplate,
  MAX_USER_TEMPLATES,
  modeUsesAngle,
  normalizeCustomTheme,
  normalizeUserTemplates,
  readUserTemplates,
  saveUserTemplate,
  STUDIO_PRESETS,
} from '../src/lib/custom-theme.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const alphas = (css) => [...css.matchAll(/ (\d+)%, transparent\)/g)].map((m) => Number(m[1]));

function withLocalStorage(store, fn) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  });
  try {
    return fn();
  } finally {
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
    else delete globalThis.localStorage;
  }
}

test('ışık başına yoğunluk: varsayılan 100 eski çıktıyla birebir aynı, 50 yarıya indirir, 0 kapatır', () => {
  const base = normalizeCustomTheme({
    enabled: true,
    ambientOpacity: 60,
    stops: [
      { id: 'a', color: '#06b6d4', x: 20, y: 30 },
      { id: 'b', color: '#eab308', x: 80, y: 70 },
    ],
  });
  assert.deepEqual(base.stops.map((s) => s.strength), [100, 100]);
  for (const mode of ['mesh', 'aurora', 'linear']) {
    const legacy = buildAmbientBackground({ ...base, ambientMode: mode, stops: base.stops.map(({ strength, ...s }) => s) });
    assert.equal(buildAmbientBackground({ ...base, ambientMode: mode }), legacy, `${mode}: strength 100 = eski çıktı`);

    const half = { ...base, ambientMode: mode, stops: [{ ...base.stops[0], strength: 50 }, base.stops[1]] };
    const full = alphas(legacy);
    const got = alphas(buildAmbientBackground(half));
    assert.equal(got[0], Math.round(full[0] / 2), `${mode}: 1. ışık yarıya iner`);
    assert.equal(got[1], full[1], `${mode}: 2. ışık değişmez`);

    const off = { ...base, ambientMode: mode, stops: [{ ...base.stops[0], strength: 0 }, base.stops[1]] };
    assert.equal(alphas(buildAmbientBackground(off))[0], 0, `${mode}: 0 ışığı kapatır`);
  }
});

test('normalizeCustomTheme: ışık yoğunluğu 0..100 aralığına sıkıştırılır, geçersizde 100', () => {
  const cfg = normalizeCustomTheme({
    stops: [
      { color: '#111111', strength: 150 },
      { color: '#222222', strength: -5 },
      { color: '#333333', strength: 'abc' },
    ],
  });
  assert.deepEqual(cfg.stops.map((s) => s.strength), [100, 0, 100]);
  assert.equal(normalizeCustomTheme({ stops: [{ color: '#444444', strength: null }] }).stops[0].strength, 100);
  assert.equal(normalizeCustomTheme({ stops: [{ color: '#444444', strength: 42.4 }] }).stops[0].strength, 42);
});

test('public/theme.js ışık başına yoğunluğu TS ile aynı hesaplar (açılışta aynı görünüm)', () => {
  const source = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8');
  for (const mode of ['mesh', 'aurora', 'linear']) {
    const config = normalizeCustomTheme({
      enabled: true,
      ambientMode: mode,
      ambientOpacity: 73,
      angle: 66,
      stops: [
        { id: 'a', color: '#06b6d4', x: 22, y: 30, strength: 35 },
        { id: 'b', color: '#eab308', x: 92, y: 86, strength: 100 },
        { id: 'c', color: '#94a3b8', x: 24, y: 82, strength: 0 },
      ],
    });
    const applied = {};
    runInNewContext(source, {
      localStorage: { getItem: (k) => (k === 'ritim-custom-theme' ? JSON.stringify(config) : null) },
      matchMedia: () => ({ matches: true }),
      document: {
        documentElement: { dataset: {}, style: { setProperty(k, v) { applied[k] = v; } } },
        readyState: 'complete',
        querySelector: () => ({ setAttribute() {} }),
        addEventListener() {},
      },
      getComputedStyle: () => ({ getPropertyValue: () => '#000000' }),
    });
    assert.equal(applied['--custom-ambient-bg'], computeCustomThemeVars(config)['--custom-ambient-bg'], mode);
  }
});

test('açı yalnızca Aurora ve Doğrusal modda kullanılır; Mesh çıktısı açıdan bağımsızdır', () => {
  assert.equal(modeUsesAngle('mesh'), false);
  assert.equal(modeUsesAngle('aurora'), true);
  assert.equal(modeUsesAngle('linear'), true);
  const base = { ...STUDIO_PRESETS[0].config };
  assert.equal(
    buildAmbientBackground({ ...base, ambientMode: 'mesh', angle: 10 }),
    buildAmbientBackground({ ...base, ambientMode: 'mesh', angle: 250 }),
  );
  assert.notEqual(
    buildAmbientBackground({ ...base, ambientMode: 'linear', angle: 10 }),
    buildAmbientBackground({ ...base, ambientMode: 'linear', angle: 250 }),
  );
});

test('ThemeStudio: kadran Mesh modunda da etkin (ışıkları döndürür), Doğrusal modda açı gösterir; ışık yoğunluğu ve şablon kaydı görünür', () => {
  const { default: ThemeStudio } = loadComponent('../src/components/ThemeStudio.tsx', import.meta.url);
  const store = new Map();
  store.set('ritim-custom-theme', JSON.stringify({ ...STUDIO_PRESETS[0].config, ambientMode: 'mesh' }));
  const meshHtml = withLocalStorage(store, () => renderToStaticMarkup(createElement(ThemeStudio)));
  assert.doesNotMatch(meshHtml, /aria-disabled="true"/, 'Mesh modunda kadran pasif olmamalı');
  assert.match(meshHtml, /aria-label="Işıkları döndür"/);
  assert.match(meshHtml, /data-testid="studio-angle-dial"[^>]*tabindex="0"|tabindex="0"[^>]*data-testid="studio-angle-dial"/i);
  assert.match(meshHtml, /data-testid="studio-orb-strength"/);
  assert.match(meshHtml, /data-testid="studio-template-save"/);

  store.set('ritim-custom-theme', JSON.stringify({ ...STUDIO_PRESETS[0].config, ambientMode: 'linear', angle: 66 }));
  const linearHtml = withLocalStorage(store, () => renderToStaticMarkup(createElement(ThemeStudio)));
  assert.match(linearHtml, /aria-label="Gradyan açısı"/);
  assert.match(linearHtml, /66°/);
});

test('şablonlar: ekleme, aynı adı güncelleme, sınır, boş ad ve bozuk kayıtların ayıklanması', () => {
  const cfg = normalizeCustomTheme({ ...STUDIO_PRESETS[1].config });
  let n = 0;
  const id = () => `t${++n}`;
  const first = addUserTemplate([], '  Gece   mavisi ', cfg, id);
  assert.ok(first.ok);
  assert.equal(first.templates[0].name, 'Gece mavisi');
  assert.equal(first.templates[0].config.enabled, true);
  assert.equal(first.replaced, false);

  const updated = addUserTemplate(first.templates, 'GECE MAVİSİ', { ...cfg, radius: 12 }, id);
  assert.ok(updated.ok && updated.replaced);
  assert.equal(updated.templates.length, 1);
  assert.equal(updated.templates[0].config.radius, 12);

  assert.deepEqual(addUserTemplate([], '   ', cfg, id), { ok: false, reason: 'empty_name' });
  let full = [];
  for (let i = 0; i < MAX_USER_TEMPLATES; i++) full = addUserTemplate(full, `Şablon ${i}`, cfg, id).templates;
  assert.equal(full.length, MAX_USER_TEMPLATES);
  assert.deepEqual(addUserTemplate(full, 'Bir tane daha', cfg, id), { ok: false, reason: 'limit' });

  const cleaned = normalizeUserTemplates([
    null,
    { id: 'x', name: '', config: cfg },
    { id: 'y', name: 'İyi', config: { stops: [{ color: 'kırmızı' }] } },
    { id: 'y', name: 'Kopya', config: cfg },
    'bozuk',
  ]);
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].name, 'İyi');
  assert.match(cleaned[0].config.stops[0].color, /^#[0-9a-f]{6}$/);
});

test('şablonlar: kaydet → oku → sil localStorage üzerinden çalışır', () => {
  const store = new Map();
  withLocalStorage(store, () => {
    const cfg = normalizeCustomTheme({ ...STUDIO_PRESETS[2].config });
    const saved = saveUserTemplate('Akşam', cfg);
    assert.ok(saved.ok);
    assert.ok(store.has(CUSTOM_THEME_TEMPLATES_KEY));
    const list = readUserTemplates();
    assert.equal(list.length, 1);
    assert.deepEqual(list[0].config.stops, cfg.stops);
    assert.deepEqual(deleteUserTemplate(list[0].id), []);
    assert.deepEqual(readUserTemplates(), []);
    store.set(CUSTOM_THEME_TEMPLATES_KEY, '{bozuk json');
    assert.deepEqual(readUserTemplates(), []);
  });
});

test('ThemeStudio: ayarları adla şablon kaydeder, tıklayınca geri yükler ve siler', async () => {
  const win = new Window({ url: 'http://localhost/' });
  const saved = new Map();
  const setGlobal = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  for (const key of ['HTMLElement', 'HTMLInputElement', 'HTMLFormElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'PointerEvent'])
    setGlobal(key, win[key]);
  setGlobal('getComputedStyle', win.getComputedStyle.bind(win));
  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('requestAnimationFrame', win.requestAnimationFrame.bind(win));
  setGlobal('cancelAnimationFrame', win.cancelAnimationFrame.bind(win));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const store = new Map();
  store.set('ritim-custom-theme', JSON.stringify({ ...STUDIO_PRESETS[3].config, radius: 30 }));
  setGlobal('localStorage', {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  });

  const { createRoot } = await import('react-dom/client');
  const { default: ThemeStudio } = loadComponent('../src/components/ThemeStudio.tsx', import.meta.url);
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const root = createRoot(host);
  const click = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  try {
    await act(async () => root.render(createElement(ThemeStudio)));
    await act(async () => click(host.querySelector('[data-testid="studio-template-save"]')));
    const input = host.querySelector('[data-testid="studio-template-name"]');
    assert.ok(input, 'ad alanı açılır');
    const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set;
    await act(async () => {
      setter.call(input, 'Okyanus 30');
      input.dispatchEvent(new win.Event('input', { bubbles: true }));
    });
    await act(async () => input.closest('form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true })));

    const templates = JSON.parse(store.get(CUSTOM_THEME_TEMPLATES_KEY));
    assert.equal(templates.length, 1);
    assert.equal(templates[0].name, 'Okyanus 30');
    assert.equal(templates[0].config.radius, 30);
    assert.match(host.textContent, /Okyanus 30/);

    // Başka bir hazır temaya geç, sonra şablona tıklayınca ayarlar geri gelir.
    await act(async () => click(host.querySelector('[data-studio-preset="zen-aurora"]')));
    assert.equal(JSON.parse(store.get('ritim-custom-theme')).radius, 24);
    const apply = host.querySelector(`[data-studio-template="${templates[0].id}"] .theme-studio-preset-btn`);
    await act(async () => click(apply));
    assert.equal(JSON.parse(store.get('ritim-custom-theme')).radius, 30);

    await act(async () => click(host.querySelector(`[data-studio-template="${templates[0].id}"] .theme-studio-template-delete`)));
    assert.deepEqual(JSON.parse(store.get(CUSTOM_THEME_TEMPLATES_KEY)), []);
    assert.equal(host.querySelector('[data-studio-template]'), null);
  } finally {
    await act(async () => root.unmount());
    for (const [key, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
    await win.happyDOM.close();
  }
});

test('ped: ışık noktaları araç çubuklarının üstünde (alt-ortadaki nokta çubuğun altında kalıp tutulamaz olmaz)', () => {
  const css = readFileSync(new URL('../src/theme-studio.css', import.meta.url), 'utf8');
  const z = (selector) => {
    const block = css.match(new RegExp(`(^|\n)${selector.replace(/[.]/g, '[.]')} \{([^}]*)\}`))?.[2] ?? '';
    return Number(block.match(/z-index:\s*(\d+)/)?.[1]);
  };
  const orb = z('.theme-studio-orb');
  assert.ok(orb > z('.theme-studio-pad-actions'), 'nokta > alt araç çubuğu');
  assert.ok(orb > z('.theme-studio-pad-modes'), 'nokta > mod seçici');
  assert.ok(z('.theme-studio-orb.is-selected') > orb, 'seçili nokta en üstte');
});

test('rotateStops: saat yönünde döndürür, ters açıyla geri döner, ped sınırlarına sıkıştırır', async () => {
  const { rotateStops } = await import('../src/lib/custom-theme.ts');
  const stops = [
    { id: 'a', color: '#10b981', x: 50, y: 20, strength: 40 },
    { id: 'b', color: '#3b82f6', x: 70, y: 50 },
  ];
  const r90 = rotateStops(stops, 90);
  assert.deepEqual(r90.map(({ x, y }) => [x, y]), [[80, 50], [50, 70]], 'üst → sağ, sağ → alt (saat yönü)');
  assert.equal(r90[0].strength, 40, 'renk/yoğunluk korunur');
  assert.deepEqual(rotateStops(r90, -90).map(({ x, y }) => [x, y]), [[50, 20], [70, 50]]);
  assert.deepEqual(rotateStops(stops, 360).map(({ x, y }) => [x, y]), [[50, 20], [70, 50]]);
  const corner = rotateStops([{ id: 'c', color: '#ffffff', x: 96, y: 94 }], 45)[0];
  assert.ok(corner.x >= 4 && corner.x <= 96 && corner.y >= 6 && corner.y <= 94, 'görünür alanda kalır');
});

test('ThemeStudio: Mesh modunda kadranı çevirmek ışıkları döndürür, aynı açıya dönünce konumlar geri gelir, depoya bırakınca yazılır', async () => {
  const win = new Window({ url: 'http://localhost/' });
  const saved = new Map();
  const setGlobal = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  for (const key of ['HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'PointerEvent'])
    setGlobal(key, win[key]);
  setGlobal('getComputedStyle', win.getComputedStyle.bind(win));
  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('requestAnimationFrame', win.requestAnimationFrame.bind(win));
  setGlobal('cancelAnimationFrame', win.cancelAnimationFrame.bind(win));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const store = new Map();
  store.set('ritim-custom-theme', JSON.stringify({
    ...STUDIO_PRESETS[0].config,
    ambientMode: 'mesh',
    angle: 0,
    stops: [
      { id: 'a', color: '#10b981', x: 50, y: 20 },
      { id: 'b', color: '#3b82f6', x: 70, y: 50 },
    ],
  }));
  let writes = 0;
  setGlobal('localStorage', {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { writes++; store.set(k, String(v)); },
    removeItem: (k) => store.delete(k),
  });

  const { createRoot } = await import('react-dom/client');
  const { default: ThemeStudio } = loadComponent('../src/components/ThemeStudio.tsx', import.meta.url);
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const root = createRoot(host);
  const orbPos = () => [...host.querySelectorAll('.theme-studio-orb')].map((o) => [o.style.left, o.style.top]);
  try {
    await act(async () => root.render(createElement(ThemeStudio)));
    const dial = host.querySelector('[data-testid="studio-angle-dial"]');
    dial.getBoundingClientRect = () => ({ left: 0, top: 0, width: 40, height: 40, right: 40, bottom: 40 });
    const fire = (type, x, y) => dial.dispatchEvent(new win.PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1 }));
    const flush = () => new Promise((r) => win.requestAnimationFrame(() => r()));

    await act(async () => fire('pointerdown', 20, 0)); // ibre yukarı = 0°
    const startWrites = writes;
    await act(async () => { fire('pointermove', 40, 20); await flush(); }); // sağ = 90°
    assert.deepEqual(orbPos(), [['80%', '50%'], ['50%', '70%']], '90° döndürünce ışıklar saat yönünde döner');
    assert.match(host.textContent, /90°/);
    await act(async () => { fire('pointermove', 20, 0); await flush(); }); // tekrar 0°
    assert.deepEqual(orbPos(), [['50%', '20%'], ['70%', '50%']], 'başlangıç açısına dönünce konumlar aynen geri gelir');
    await act(async () => { fire('pointermove', 20, 40); await flush(); }); // aşağı = 180°
    assert.equal(writes, startWrites, 'sürüklerken depoya yazılmaz');
    await act(async () => fire('pointerup', 20, 40));
    assert.equal(writes, startWrites + 1, 'bırakınca tek yazım');
    const stored = JSON.parse(store.get('ritim-custom-theme'));
    assert.equal(stored.angle, 180);
    assert.deepEqual(stored.stops.map((st) => [st.x, st.y]), [[50, 80], [30, 50]]);

    // Klavye: Mesh'te ok tuşu 15° döndürür.
    await act(async () => dial.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    assert.equal(JSON.parse(store.get('ritim-custom-theme')).angle, 195);
  } finally {
    await act(async () => root.unmount());
    for (const [key, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
    await win.happyDOM.close();
  }
});
