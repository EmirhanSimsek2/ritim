import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildAmbientBackground,
  computeCustomThemeVars,
  contrastRatio,
  DEFAULT_CUSTOM_THEME,
  generateHarmoniousStops,
  normalizeCustomTheme,
  pickContrastInk,
  STUDIO_PRESETS,
} from '../src/lib/custom-theme.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

test('normalizeCustomTheme: geçersiz değerleri ve sınır aşan sayıları güvenle düzeltir', () => {
  const clean = normalizeCustomTheme({
    enabled: true,
    stops: [
      { id: 'a', color: '#10B981', x: -50, y: 150 },
      { id: 'b', color: 'not-a-color', x: 50, y: 50 },
      { id: 'c', color: '#3b82f6', x: 80, y: 20 },
      { id: 'd', color: '#f43f5e', x: 10, y: 90 },
      { id: 'e', color: '#ffffff', x: 50, y: 50 },
    ],
    ambientMode: 'aurora',
    ambientOpacity: 180,
    angle: -10,
    accent: '#ef4444',
    bg: 'bad',
    paper: '#111111',
    glassOpacity: 5,
    glassBlur: 99,
    radius: 2,
    grain: 200,
  });

  assert.equal(clean.enabled, true);
  assert.equal(clean.stops.length, 3); // en fazla 3 geçerli nokta
  assert.equal(clean.stops[0].color, '#10b981');
  assert.equal(clean.stops[0].x, 0);
  assert.equal(clean.stops[0].y, 100);
  assert.equal(clean.ambientOpacity, 100);
  assert.equal(clean.angle, 0);
  assert.equal(clean.accent, '#ef4444');
  assert.equal(clean.bg, null);
  assert.equal(clean.paper, '#111111');
  assert.equal(clean.glassOpacity, 25);
  assert.equal(clean.glassBlur, 40);
  assert.equal(clean.radius, 8);
  assert.equal(clean.grain, 100);
});

test('pickContrastInk ve computeCustomThemeVars: tüm vurgu renklerinde WCAG AA >= 4.5 kontrastı sağlar', () => {
  for (const hex of ['#facc15', '#10b981', '#1e3a8a', '#f43f5e', '#f8fafc', '#0f172a', '#8b5cf6']) {
    const ink = pickContrastInk(hex);
    assert.ok(contrastRatio(hex, ink) >= 4.5, `${hex} üzerinde ${ink} kontrastı >= 4.5 olmalı`);
  }

  assert.deepEqual(computeCustomThemeVars(DEFAULT_CUSTOM_THEME), {});

  const vars = computeCustomThemeVars({
    ...STUDIO_PRESETS[0].config,
    accent: null,
    accentFromOrb: true,
  });
  assert.equal(vars['--green'], '#10b981');
  assert.equal(vars['--accent-ink'], pickContrastInk('#10b981'));
  assert.match(vars['--custom-ambient-bg'], /radial-gradient/);
  assert.equal(vars['--custom-glass-opacity'], '54%');
  assert.equal(vars['--custom-glass-blur'], '24px');
  assert.equal(vars['--custom-radius'], '24px');
});

test('buildAmbientBackground ve generateHarmoniousStops: mesh/aurora/linear ve uyumlu palet üretir', () => {
  const base = STUDIO_PRESETS[0].config;
  assert.match(buildAmbientBackground({ ...base, ambientMode: 'mesh' }), /radial-gradient\(circle/);
  assert.match(buildAmbientBackground({ ...base, ambientMode: 'aurora' }), /radial-gradient\(ellipse/);
  assert.match(buildAmbientBackground({ ...base, ambientMode: 'linear' }), /linear-gradient\(/);
  assert.equal(buildAmbientBackground({ ...base, ambientOpacity: 0 }), 'none');

  const stops = generateHarmoniousStops(3, 180);
  assert.equal(stops.length, 3);
  for (const s of stops) {
    assert.match(s.color, /^#[0-9a-f]{6}$/);
    assert.ok(s.x >= 0 && s.x <= 100 && s.y >= 0 && s.y <= 100);
  }
});

test('public/theme.js açılışta ritim-custom-theme varsa ilk boyamadan önce uygular', () => {
  const source = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8');
  const applied = {};
  const root = {
    dataset: {},
    style: {
      setProperty(k, v) {
        applied[k] = v;
      },
    },
  };
  const preset = STUDIO_PRESETS[0].config;
  runInNewContext(source, {
    localStorage: {
      getItem(key) {
        if (key === 'ritim-custom-theme') return JSON.stringify(preset);
        return null;
      },
    },
    matchMedia: () => ({ matches: true }),
    document: {
      documentElement: root,
      readyState: 'complete',
      querySelector: () => ({ setAttribute() {} }),
      addEventListener() {},
    },
    getComputedStyle: () => ({ getPropertyValue: () => '#0b1014' }),
  });
  assert.equal(root.dataset.customTheme, '1');
  assert.equal(applied['--green'], '#34d399');
  assert.equal(applied['--bg'], '#0b1014');
  assert.equal(applied['--custom-glass-blur'], '24px');
  assert.match(applied['--custom-ambient-bg'], /radial-gradient/);
});

test('ThemeStudio: etkileşimli gradyan pedi, hazır temalar, renk seçici ve cam ayarlarını render eder; CSS sabit hex içermez', () => {
  const { default: ThemeStudio } = loadComponent('../src/components/ThemeStudio.tsx', import.meta.url);
  const html = renderToStaticMarkup(createElement(ThemeStudio));
  assert.match(html, /data-testid="theme-studio"/);
  assert.match(html, /data-testid="studio-gradient-pad"/);
  assert.match(html, /data-studio-preset="zen-aurora"/);
  assert.match(html, /data-studio-orb="0"/);
  assert.match(html, /data-testid="studio-add-orb"/);
  assert.match(html, /data-testid="studio-harmony-btn"/);
  assert.match(html, /data-testid="studio-orb-custom-color"/);
  assert.match(html, /role="slider"/);

  const css = readFileSync(new URL('../src/theme-studio.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'theme-studio.css sabit hex renk içermemeli');
});

test('ThemeStudio pedi: önizleme katmanları nokta ızgarasıyla aynı background listesinde değil (2. ışık noktası 12 px karolanmaz)', () => {
  const css = readFileSync(new URL('../src/theme-studio.css', import.meta.url), 'utf8');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , body]) => body.includes('--pad-preview'));
  assert.ok(rules.length > 0, '--pad-preview kullanan kural bulunmalı');
  for (const [, selector, body] of rules) {
    const image = body.match(/background-image:\s*([^;]+);/)?.[1].trim();
    assert.equal(image, 'var(--pad-preview, none)', `${selector.trim()}: önizlemeye başka katman eklenmemeli`);
    const size = body.match(/background-size:\s*([^;]+);/)?.[1] ?? '';
    assert.doesNotMatch(size, /,/, `${selector.trim()}: background-size liste olursa katmanlara dönerek tekrarlanır`);
  }
  // Mesh'te 3 ışık noktası = 3 katman; hepsi tek boyut değeriyle tam pedi kaplar.
  const layers = buildAmbientBackground({ ...DEFAULT_CUSTOM_THEME, enabled: true, ambientMode: 'mesh', stops: [
    { id: 'a', color: '#10b981', x: 20, y: 20 },
    { id: 'b', color: '#f43f5e', x: 80, y: 80 },
    { id: 'c', color: '#06b6d4', x: 50, y: 50 },
  ] });
  assert.equal(layers.match(/radial-gradient\(/g)?.length, 3);
});

// Basit CSS özgüllüğü (:is/:where/:not içermeyen seçiciler için yeterli): [id, sınıf/öznitelik/sözde-sınıf, öğe/sözde-öğe]
function specificity(selector) {
  const s = selector.replace(/\[[^\]]*\]/g, ' .attr ');
  const ids = (s.match(/#[\w-]+/g) || []).length;
  const pseudoEl = (s.match(/::[\w-]+/g) || []).length;
  const classes = (s.replace(/::[\w-]+/g, '').match(/\.[\w-]+|:[\w-]+/g) || []).length;
  const elements = (s.replace(/::[\w-]+/g, ' ').replace(/[.:#][\w-]+/g, ' ').match(/(^|[\s>+~])[a-z][\w-]*/gi) || []).length;
  return ids * 10000 + classes * 100 + elements + pseudoEl;
}

function selectorsFor(css, target) {
  return [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)]
    .flatMap(([, sel]) => sel.split(','))
    .map((sel) => sel.replace(/\/\*[\s\S]*?\*\//g, '').trim())
    .filter((sel) => sel.endsWith(target) && !sel.startsWith('@'));
}

test('Tema Stüdyosu ortam ışığı Cam stilindeki ortam lekesi kuralını özgüllükle geçer (ışık noktaları sayfaya ulaşır)', () => {
  const glass = readFileSync(new URL('../src/glass.css', import.meta.url), 'utf8');
  const custom = readFileSync(new URL('../src/custom-theme.css', import.meta.url), 'utf8');
  assert.equal(specificity(":root[data-palette][data-style=glass] .app-shell::before"), 401);
  for (const target of ['.app-shell::before', '.app-shell::after', '.app-shell']) {
    const glassMax = Math.max(...selectorsFor(glass, target).map(specificity));
    const customSel = selectorsFor(custom, target);
    assert.ok(customSel.length > 0, `custom-theme.css ${target} kuralı içermeli`);
    for (const sel of customSel) {
      assert.ok(
        specificity(sel) > glassMax,
        `${sel} (${specificity(sel)}) glass.css ${target} kuralından (${glassMax}) daha özgül olmalı`,
      );
    }
  }
});
