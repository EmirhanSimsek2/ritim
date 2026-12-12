import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { SRC_DIR } from './helpers/import-graph.mjs';

// AGENTS.md: yeni stiller yalnızca palet değişkenlerini (--paper, --ink, --green …) kullanır.
// Tek tek dosya adı yerine src/ altındaki TÜM CSS dosyalarını tarar; yeni/bölünmüş dosyalar otomatik kapsanır.
// Aşağıdakiler palet tanımı ya da kuraldan önce yazılmış dosyalardır; burada sabit renk serbesttir.
const LEGACY_COLOR_FILES = new Set([
  'palettes.css', // paletlerin kendisi
  'dark.css',
  'globals.css',
  'habits.css', // açık tema rozet/takvim renkleri; kontrastı a11y-contrast testinde ölçülür
  'plan-results.css',
  'records.css',
  'timeline.css',
  'workspace.css',
]);
// Yalnızca belirli sabit değerlere izin verilen dosyalar.
const ALLOWED_HEX = { 'drawing.css': ['#fff'] }; // SVG çizim zemini her temada beyaz kalır

function cssFiles(dir = SRC_DIR) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(full);
    return entry.name.endsWith('.css') ? [full] : [];
  });
}

const files = cssFiles().map((full) => ({ rel: relative(SRC_DIR, full).replace(/\\/g, '/'), full }));

test('src/ altında CSS dosyaları bulunur (tarama boş geçmez)', () => {
  assert.ok(files.length >= 20, `beklenenden az CSS dosyası: ${files.length}`);
});

test('Palet dışı CSS dosyaları sabit hex veya rgb()/hsl() renk içermez', () => {
  const offenders = [];
  for (const { rel, full } of files) {
    if (LEGACY_COLOR_FILES.has(rel)) continue;
    const css = readFileSync(full, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const allowed = ALLOWED_HEX[rel] ?? [];
    const hex = (css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).filter((h) => !allowed.includes(h.toLowerCase()));
    const fn = css.match(/\b(?:rgb|hsl)a?\(/g) ?? [];
    if (hex.length || fn.length) offenders.push(`${rel}: ${[...hex, ...fn].join(', ')}`);
  }
  assert.deepEqual(offenders, []);
});
