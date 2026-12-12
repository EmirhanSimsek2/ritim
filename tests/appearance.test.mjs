import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { loadComponent } from './helpers/load-tsx.mjs';
import { mountInDom } from './helpers/happy-dom-root.mjs';

const source = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8');
function bootstrap({ stored = {}, blocked = false, systemDark = false, color = '#0f0f0f' } = {}) {
  const root = { dataset: {} };
  const listeners = [];
  const meta = { color: '#0f0f0f', setAttribute(name, value) { assert.equal(name, 'content'); this.color = value; } };
  const requests = [];
  runInNewContext(source, {
    localStorage: { getItem(key) { if (blocked) throw Error('blocked'); return stored[key] ?? null; } },
    matchMedia: () => ({ matches: systemDark }),
    document: { documentElement: root, readyState: 'loading', querySelector: () => meta, addEventListener(name, callback) { assert.equal(name, 'DOMContentLoaded'); listeners.push(callback); } },
    getComputedStyle: () => ({ getPropertyValue(name) { requests.push(name); return color; } }),
  });
  return { root, meta, requests, ready() { listeners.forEach(callback => callback()); } };
}

test('Tercihsiz açılış Obsidyen/Koyu başlar; pencere rengi vurgu yerine arka plandır', () => {
  const result = bootstrap();
  assert.equal(result.root.dataset.palette, 'youtube');
  assert.equal(result.root.dataset.theme, 'dark');
  result.ready();
  assert.equal(result.meta.color, '#0f0f0f');
  assert.deepEqual(result.requests, ['--bg']);
});

test('Kaydedilmiş palet/açık/sistem seçimleri korunur; CSS hazır olduğunda pencere rengi eşitlenir', () => {
  const light = bootstrap({ stored: { 'ritim-palette': 'ocean', 'ritim-theme': 'light' }, color: '#f2f6fc' });
  assert.equal(light.root.dataset.palette, 'ocean');
  assert.equal(light.root.dataset.theme, 'light');
  assert.equal(light.meta.color, '#0f0f0f');
  light.ready();
  assert.equal(light.meta.color, '#f2f6fc');
  const system = bootstrap({ stored: { 'ritim-palette': 'vscode', 'ritim-theme': 'system' }, systemDark: true, color: '#282c34' });
  system.ready();
  assert.equal(system.root.dataset.theme, 'dark');
  assert.equal(system.meta.color, '#282c34');
});

test('Geçersiz veya erişilemeyen yerel tercihler Obsidyen/Koyu güvenli varsayılanına döner', () => {
  for (const options of [{ blocked: true }, { stored: { 'ritim-palette': 'unknown', 'ritim-theme': 'unknown' } }]) {
    const result = bootstrap(options);
    result.ready();
    assert.equal(result.root.dataset.theme, 'dark');
    assert.equal(result.root.dataset.palette, 'youtube');
  }
});

test('Arayüz stili her zaman Cam: Klasik kaldırıldı, eski kayıtlı "classic" de Cam açılır', () => {
  assert.equal(bootstrap().root.dataset.style, 'glass');
  assert.equal(bootstrap({ blocked: true }).root.dataset.style, 'glass');
  assert.equal(bootstrap({ stored: { 'ritim-style': 'classic' } }).root.dataset.style, 'glass');
  assert.equal(bootstrap({ stored: { 'ritim-style': 'neon' } }).root.dataset.style, 'glass');
});

test('Ayarlar görünüm denetimlerinde stil seçici yok; ThemeControl data-style değerini sabit Cam yazar', async () => {
  const { default: ThemeControl, UI_STYLE } = loadComponent('../src/theme.tsx', import.meta.url);
  assert.equal(UI_STYLE, 'glass');
  const storage = new Map([['ritim-style', 'classic'], ['ritim-palette', 'ocean'], ['ritim-theme', 'light']]);
  const dom = await mountInDom(ThemeControl, {}, { storage });
  try {
    const root = dom.win.document.documentElement;
    assert.equal(root.dataset.style, 'glass', 'eski "classic" kaydı yok sayılıp Cam yazılmalı');
    assert.equal(root.dataset.palette, 'ocean');
    assert.equal(root.dataset.theme, 'light');
    assert.equal(storage.has('ritim-style'), false, 'eski ritim-style kaydı temizlenmeli');
    assert.doesNotMatch(dom.host.innerHTML, /classic|Klasik|data-style/i, 'stil seçici render edilmemeli');
  } finally {
    await dom.cleanup();
  }
});

test('Gece paleti açılışta tanınır ve CSS her iki temada tanımlıdır', () => {
  assert.equal(bootstrap({ stored: { 'ritim-palette': 'night' } }).root.dataset.palette, 'night');
  const css = readFileSync(new URL('../src/palettes.css', import.meta.url), 'utf8');
  assert.match(css, /:root\[data-palette=night\]\{--bg:/);
  assert.match(css, /:root\[data-palette=night\]\[data-theme=dark\]\{--bg:/);
});

test('Cam stili yalnızca data-style=glass altında çalışır ve renkleri palet değişkenlerinden alır', () => {
  const css = readFileSync(new URL('../src/glass.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = css.replace(/@keyframes[^{]+\{(?:[^{}]*\{[^}]*\})*\s*\}/g, '');
  for (const [, selector] of rules.matchAll(/([^{}@]+)\{[^{}]*\}/g)) {
    const s = selector.trim();
    if (!s || s.startsWith('from') || /^\d/.test(s)) continue;
    for (const part of s.split(/,(?![^(]*\))/)) assert.match(part.trim(), /^:root\[data-palette\](\[data-theme=dark\])?\[data-style=glass\]/, part);
  }
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|\bwhite\b|\bblack\b/i);
});

// (home-link-style.test.mjs'ten taşındı)
test('Cam stilinde mobil alt sekme çubuğu ekranın dibine tam oturur (alttan içerik sızmaz)', () => {
  const glass = readFileSync(new URL('../src/glass.css', import.meta.url), 'utf8');
  const mobileBlock = glass.slice(glass.indexOf('@media (max-width: 720px)'));
  assert.match(mobileBlock, /:root\[data-palette\]\[data-style=glass\]\s+\.sidebar\s*\{[^}]*inset:\s*auto\s+0\s+0\s+0/);
  assert.match(mobileBlock, /:root\[data-palette\]\[data-style=glass\]\s+\.sidebar\s*\{[^}]*width:\s*100%/);
});
