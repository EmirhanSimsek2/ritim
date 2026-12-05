// §10 Faz B: masaüstü yardımcısının renkleri src/palettes.css ile aynı kalmalı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  generate,
  parsePalettes,
  PALETTE_IDS,
  DESKTOP_COLOR_VARS,
} from '../scripts/gen-desktop-palette.mjs';

const cssPath = new URL('../src/palettes.css', import.meta.url);
const headerPath = new URL('../desktop/quick-note/palette.gen.h', import.meta.url);

test('palette.gen.h src/palettes.css ile güncel', () => {
  const current = readFileSync(headerPath, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(current, generate(cssPath), 'node scripts/gen-desktop-palette.mjs çalıştır');
});

test('her palet açık/koyu için tüm renkleri 6 haneli hex olarak üretir', () => {
  const palettes = parsePalettes(readFileSync(cssPath, 'utf8'));
  assert.deepEqual(palettes.map((p) => p.id), PALETTE_IDS);
  for (const p of palettes) {
    for (const mode of ['light', 'dark']) {
      for (const name of DESKTOP_COLOR_VARS) {
        assert.match(p[mode][name], /^[0-9a-f]{6}$/, `${p.id} ${mode} --${name}`);
      }
    }
  }
});

test('CSS kademesi: palet koyu kuralı taban koyuyu, taban koyu palet açığı ezer', () => {
  const css = [
    ':root[data-palette]{--bg:#111;--paper:#222;--ink:#333;--muted:#444;--line:#555;--green:#666;--accent-ink:#777;--field-bg:#888;--accent-line:#999}',
    ':root[data-palette][data-theme=dark]{--bg:#000;--ink:#fff}',
    ':root[data-palette=ocean]{--green:#0af;--bg:#abc}',
    ':root[data-palette=ocean][data-theme=dark]{--green:#08c}',
  ].join('\n');
  const byId = Object.fromEntries(parsePalettes(css).map((p) => [p.id, p]));
  assert.equal(byId.forest.light.bg, '111111');
  assert.equal(byId.forest.dark.bg, '000000');
  assert.equal(byId.ocean.light.bg, 'aabbcc');
  assert.equal(byId.ocean.light.green, '00aaff');
  // Okyanusun koyu kuralında --bg yok: taban koyu (#000) okyanus açığı (#abc) ezer.
  assert.equal(byId.ocean.dark.bg, '000000');
  assert.equal(byId.ocean.dark.green, '0088cc');
  assert.equal(byId.ocean.dark.ink, 'ffffff');
  assert.equal(byId.amber.dark.paper, '222222');
});

test('eksik renk anlaşılır hatayla durur', () => {
  assert.throws(() => parsePalettes(':root[data-palette]{--bg:#111;--ink:#222}'), /--paper/);
});
