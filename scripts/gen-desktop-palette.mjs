// §10 Faz B: src/palettes.css → desktop/quick-note/palette.gen.h
// Masaüstü yardımcısının renkleri elle kopyalanmaz; tek doğruluk kaynağı uygulamanın palet dosyasıdır.
// Kullanım: node scripts/gen-desktop-palette.mjs          (dosyayı yazar)
//           node scripts/gen-desktop-palette.mjs --check  (güncel değilse 1 ile çıkar)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const DESKTOP_COLOR_VARS = [
  'bg', 'paper', 'ink', 'muted', 'line', 'green', 'accent-ink', 'field-bg', 'accent-line',
];
// theme.tsx ile aynı sıra; ilk eleman `:root[data-palette]` taban kuralıdır.
export const PALETTE_IDS = ['forest', 'ocean', 'lavender', 'amber', 'vscode', 'youtube', 'night'];

const RULE_RE = /:root\[data-palette(?:=([a-z]+))?\](\[data-theme=dark\])?\{([^}]*)\}/g;

function expandHex(value) {
  const hex = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(hex)) return hex.slice(1).split('').map((c) => c + c).join('');
  if (/^#[0-9a-f]{6}$/.test(hex)) return hex.slice(1);
  return null;
}

function parseDecls(body) {
  const out = {};
  for (const decl of body.split(';')) {
    const m = /^\s*--([a-z-]+)\s*:\s*(.+?)\s*$/.exec(decl);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

/** CSS kademesini taklit eder: palet koyu = taban açık < palet açık < taban koyu < palet koyu (özgüllük sırası). */
export function parsePalettes(css) {
  const rules = {};
  for (const [, id = 'forest', dark, body] of css.matchAll(RULE_RE)) {
    const decls = parseDecls(body);
    if (!('bg' in decls || 'ink' in decls || 'green' in decls)) continue;
    rules[`${id}:${dark ? 'dark' : 'light'}`] = { ...(rules[`${id}:${dark ? 'dark' : 'light'}`] ?? {}), ...decls };
  }
  const base = { light: rules['forest:light'] ?? {}, dark: rules['forest:dark'] ?? {} };
  return PALETTE_IDS.map((id) => {
    const own = { light: rules[`${id}:light`] ?? {}, dark: rules[`${id}:dark`] ?? {} };
    const light = { ...base.light, ...own.light };
    const dark = { ...base.light, ...own.light, ...base.dark, ...own.dark };
    const pick = (set, mode) =>
      Object.fromEntries(
        DESKTOP_COLOR_VARS.map((name) => {
          const hex = expandHex(set[name] ?? '');
          if (!hex) throw Error(`palettes.css: ${id} ${mode} --${name} bulunamadı veya hex değil`);
          return [name, hex];
        }),
      );
    return { id, light: pick(light, 'light'), dark: pick(dark, 'dark') };
  });
}

export function renderHeader(palettes) {
  const cName = (name) => name.replace(/-/g, '_');
  const row = (colors) =>
    '{ ' + DESKTOP_COLOR_VARS.map((name) => `0x${colors[name]}`).join(', ') + ' }';
  return [
    '/* Bu dosya scripts/gen-desktop-palette.mjs tarafından src/palettes.css\'ten üretilir. Elle düzenleme. */',
    '#ifndef RITIM_PALETTE_GEN_H',
    '#define RITIM_PALETTE_GEN_H',
    '',
    '/* Renkler 0xRRGGBB; COLORREF için RGBHEX() kullanılır. */',
    `typedef struct { unsigned int ${DESKTOP_COLOR_VARS.map(cName).join(', ')}; } RitimColors;`,
    'typedef struct { const wchar_t *id; RitimColors light; RitimColors dark; } RitimPalette;',
    '',
    'static const RitimPalette RITIM_PALETTES[] = {',
    ...palettes.map((p) => `  { L"${p.id}", ${row(p.light)}, ${row(p.dark)} },`),
    '};',
    `#define RITIM_PALETTE_COUNT ${palettes.length}`,
    '',
    '#endif',
    '',
  ].join('\n');
}

export function generate(cssPath) {
  return renderHeader(parsePalettes(readFileSync(cssPath, 'utf8')));
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const css = new URL('../src/palettes.css', import.meta.url);
  const header = new URL('../desktop/quick-note/palette.gen.h', import.meta.url);
  const next = generate(css);
  let current = '';
  try {
    current = readFileSync(header, 'utf8').replace(/\r\n/g, '\n');
  } catch {}
  if (process.argv.includes('--check')) {
    if (current !== next) {
      console.error('palette.gen.h güncel değil: node scripts/gen-desktop-palette.mjs çalıştır.');
      process.exit(1);
    }
  } else if (current !== next) {
    writeFileSync(header, next);
    console.log('palette.gen.h güncellendi.');
  }
}
