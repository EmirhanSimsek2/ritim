import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import tr from '../src/i18n/tr.ts';
import en from '../src/i18n/en.ts';
import { INTL_LOCALES, readLocale, translate } from '../src/i18n/index.ts';
import { formatDate } from '../src/lib/model.ts';

test('tr ve en anahtar kümeleri eşit; en değerlerinde Türkçe karakter yok', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(tr).sort());
  for (const [key, value] of Object.entries(en)) {
    assert.doesNotMatch(value, /[çğıöşüİ]/i, `en.${key} Türkçe karakter içeriyor`);
  }
});

test('alan modülleri: tr/ ve en/ dosyaları eşleşir, anahtar çakışması yok, hepsi birleştiricide', async () => {
  const dir = (lang) => new URL(`../src/i18n/${lang}/`, import.meta.url);
  const files = (lang) => readdirSync(dir(lang)).filter((name) => name.endsWith('.ts')).sort();
  assert.deepEqual(files('en'), files('tr'));
  assert.ok(files('tr').length > 1);
  for (const [lang, merged] of [['tr', tr], ['en', en]]) {
    const owner = new Map();
    for (const file of files(lang)) {
      const { default: messages } = await import(new URL(file, dir(lang)));
      for (const key of Object.keys(messages)) {
        assert.ok(!owner.has(key), `${lang}: '${key}' hem ${owner.get(key)} hem ${file} içinde`);
        owner.set(key, file);
      }
      if (lang === 'en') {
        const { default: source } = await import(new URL(file, dir('tr')));
        assert.deepEqual(Object.keys(messages).sort(), Object.keys(source).sort(), `en/${file} ≠ tr/${file}`);
      }
    }
    assert.equal(owner.size, Object.keys(merged).length, `${lang}.ts tüm alan modüllerini birleştirmeli`);
  }
});

test('tr ve en: her anahtarda {param} yer tutucu kümeleri birebir aynı', () => {
  const params = (value) => [...new Set(value.match(/\{[A-Za-z0-9_]+\}/g) ?? [])].sort();
  const mismatches = Object.keys(tr)
    .filter((key) => JSON.stringify(params(tr[key])) !== JSON.stringify(params(en[key] ?? '')))
    .map((key) => `${key}: tr=${params(tr[key]).join(',')} en=${params(en[key] ?? '').join(',')}`);
  assert.deepEqual(mismatches, []);
});

test('translate: parametre doldurur, bilinmeyen parametreyi korur, en seçilebilir', () => {
  assert.equal(translate('tr', 'language.current', { name: 'Türkçe' }), 'Seçili dil: Türkçe');
  assert.equal(translate('en', 'language.current', { name: 'English' }), 'Selected language: English');
  assert.equal(translate('en', 'language.current'), 'Selected language: {name}');
});

test('readLocale: tercih yok / geçersiz / erişim engelli → tr', () => {
  const original = globalThis.localStorage;
  try {
    globalThis.localStorage = { getItem: () => null };
    assert.equal(readLocale(), 'tr');
    globalThis.localStorage = { getItem: () => 'en' };
    assert.equal(readLocale(), 'en');
    globalThis.localStorage = { getItem: () => 'fr' };
    assert.equal(readLocale(), 'tr');
    globalThis.localStorage = { getItem() { throw Error('blocked'); } };
    assert.equal(readLocale(), 'tr');
  } finally {
    if (original === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = original;
  }
});

test('formatDate: varsayılan tr-TR aynen; locale parametresi dili değiştirir', () => {
  assert.equal(formatDate('2026-11-16'), new Date('2026-11-16T12:00:00Z').toLocaleDateString('tr-TR', {
    timeZone: 'Europe/Istanbul', day: 'numeric', month: 'short',
  }));
  assert.match(formatDate('2026-11-16', false, 'tr-TR'), /Kas/);
  assert.match(formatDate('2026-11-16', true, INTL_LOCALES.en), /Monday/);
  assert.match(formatDate('2026-11-16', true), /Pazartesi/);
});

test('theme.js boyamadan önce html lang ayarlar; geçersiz/engelli → tr', () => {
  const source = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8');
  function run(stored, blocked = false) {
    const root = { dataset: {} };
    runInNewContext(source, {
      localStorage: { getItem(key) { if (blocked) throw Error('blocked'); return stored[key] ?? null; } },
      matchMedia: () => ({ matches: false }),
      document: { documentElement: root, readyState: 'complete', querySelector: () => null },
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
    });
    return root.lang;
  }
  assert.equal(run({}), 'tr');
  assert.equal(run({ 'ritim-locale': 'en' }), 'en');
  assert.equal(run({ 'ritim-locale': 'xx' }), 'tr');
  assert.equal(run({}, true), 'tr');
});
