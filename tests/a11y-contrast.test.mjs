import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadComponent } from './helpers/load-tsx.mjs';
import { mountInDom } from './helpers/happy-dom-root.mjs';

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg, bg) {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function readCss(rel) {
  return readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
}

function extractRule(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `CSS kuralı bulunamadı: ${selector}`);
  return match[1];
}

function extractColorProp(ruleBody, prop) {
  const match = ruleBody.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*(#[0-9a-fA-F]{3,6}|var\\(--[a-z-]+\\))`));
  assert.ok(match, `${prop} özelliği bulunamadı: ${ruleBody}`);
  return match[1];
}

test('globals.css: .error-banner tehlike değişkenini kullanır ve reduced-motion sözde öğeleri kapsar', () => {
  const globals = readCss('globals.css');
  const palettes = readCss('palettes.css');

  const banner = extractRule(globals, '.error-banner');
  const fg = extractColorProp(banner, 'color');
  const bg = extractColorProp(banner, 'background');
  assert.equal(fg, 'var(--danger-text)');

  const dangerMatch = palettes.match(/:root\{[^}]*--danger-text:(#[0-9a-fA-F]{3,6})/);
  assert.ok(dangerMatch, 'palettes.css içinde --danger-text tanımlı olmalı');
  assert.ok(
    contrastRatio(dangerMatch[1], bg) >= 4.5,
    `.error-banner kontrastı >= 4.5 olmalı (${contrastRatio(dangerMatch[1], bg).toFixed(2)})`,
  );

  assert.match(
    globals,
    /@media\(prefers-reduced-motion:reduce\)\{\*,\*::before,\*::after\{animation:none!important;transition:none!important\}\}/,
  );
});

test('glass.css: etkin sekme öğesi tüm 7 palet × açık/koyu kombinasyonda >= 4.5 kontrastlı vurgu çiftini kullanır', () => {
  const glass = readCss('glass.css');
  const palettes = readCss('palettes.css');
  const activeRule = extractRule(glass, ':root[data-palette][data-style=glass] .sidebar .nav-item.active');

  assert.equal(extractColorProp(activeRule, 'background'), 'var(--green)');
  assert.equal(extractColorProp(activeRule, 'color'), 'var(--accent-ink)');

  // palettes.css'teki tüm 14 palet × tema tanımında --green / --accent-ink kontrastını doğrula.
  const blocks = [...palettes.matchAll(/:root\[data-palette[^\]]*\](?:\[data-theme=dark\])?\{([^}]*)\}/g)];
  assert.equal(blocks.length, 14, '7 palet × 2 tema = 14 palet tanımı bekleniyor');
  for (const [header, body] of blocks) {
    const green = body.match(/--green:(#[0-9a-fA-F]{3,6})/)?.[1];
    const ink = body.match(/--accent-ink:(#[0-9a-fA-F]{3,6})/)?.[1];
    assert.ok(green && ink, `Eksik değişken: ${header}`);
    const ratio = contrastRatio(ink, green);
    assert.ok(ratio >= 4.5, `${header.slice(0, 48)} kontrast yetersiz: ${ratio.toFixed(2)}`);
  }
});

test('habits.css: açık tema rozet ve takvim hücreleri WCAG AA (>= 4.5) kontrastını sağlar', () => {
  const habits = readCss('habits.css');
  const selectors = [
    '.habit-comeback',
    '.habit-log-tag',
    '.habit-log-tag.minimum',
    '.habit-log-tag.missed',
    '.habit-log-tag.skip',
    '.habit-calendar .done span',
    '.habit-calendar .minimum span',
    '.habit-calendar .missed span',
    '.habit-calendar .skip span',
  ];
  for (const selector of selectors) {
    const body = extractRule(habits, selector);
    const fg = extractColorProp(body, 'color');
    const bg = extractColorProp(body, 'background');
    const ratio = contrastRatio(fg, bg);
    assert.ok(
      ratio >= 4.5,
      `${selector} (${fg} / ${bg}) kontrastı >= 4.5 olmalı, bulunan: ${ratio.toFixed(2)}`,
    );
  }
});

test('arama kapsayıcıları klavye odağını :focus-within ile görünür kılar', () => {
  const inventoryCss = readCss('inventory.css');
  const quickCss = readCss('quick-capture.css');
  assert.match(inventoryCss, /\.inventory-catmove-search:focus-within\s*\{[^}]*outline\s*:/);
  assert.match(quickCss, /\.command-search-row:focus-within\s*\{[^}]*outline\s*:/);
});

test('ImportControl gizli dosya girdisi Tab sırasına girmez', async () => {
  const { default: ImportControl } = await loadComponent('../src/ImportControl.tsx', import.meta.url);
  const html = renderToStaticMarkup(createElement(ImportControl, { onImported: () => {} }));
  const inputTag = html.match(/<input[^>]*type="file"[^>]*>/)?.[0];
  assert.ok(inputTag, 'Dosya girdisi bulunamadı');
  assert.match(inputTag, /tabindex="-1"/i);
  assert.match(inputTag, /aria-hidden="true"/i);
});

test('NoteAttachments görsel önizleme diyalogu odağı içeri alır, Tab ile hapseder, Esc ile kapanıp odağı geri verir', async () => {
  const { default: NoteAttachments } = loadComponent('../src/notes/NoteAttachments.tsx', import.meta.url);
  const image = { id: '01234567-89ab-cdef-0123-456789abcdef', kind: 'image', mime: 'image/webp', bytes: 2048, name: 'devre.webp', createdAt: 1 };
  const dom = await mountInDom(NoteAttachments, {
    note: { id: 'note-1', media: [image] }, onAttachMedia: async () => true, onRemoveMedia: async () => true,
  });
  try {
    const { win, host } = dom;
    const thumb = host.querySelector('.note-attachment-thumb-btn');
    thumb.focus();
    await dom.click(thumb);
    // The preview is rendered in the body, outside the scrolling note panel.
    const dialog = win.document.querySelector('[role="dialog"][aria-modal="true"]');
    assert.ok(dialog, 'önizleme diyaloğu açılmalı');
    assert.equal(dialog.parentElement, win.document.body, 'önizleme not panelinin dışında açılmalı');
    const close = dialog.querySelector('button.icon-button');
    assert.equal(win.document.activeElement, close, 'açılışta odak kapat düğmesine gelmeli');

    // Son odaklanabilir öğeden Tab → diyalogdaki ilk öğeye döner (dışarı kaçmaz).
    await dom.key(close, 'Tab');
    assert.ok(dialog.contains(win.document.activeElement), 'Tab odağı diyalog içinde tutmalı');
    assert.notEqual(win.document.activeElement, close);

    await dom.key(win.document.activeElement, 'Escape');
    assert.equal(win.document.querySelector('[role="dialog"]'), null, 'Esc diyaloğu kapatmalı');
    assert.equal(win.document.activeElement, host.querySelector('.note-attachment-thumb-btn'), 'odak açan düğmeye dönmeli');
  } finally {
    await dom.cleanup();
  }
});
