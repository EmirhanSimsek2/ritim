import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  guessCategory,
  normalizeRows,
  parseShoppingList,
  planBulkAdd,
} from '../src/inventory/bulk.ts';
import { InventoryAiError, parseAiItems, recognizeInventory } from '../src/lib/inventory-ai.ts';
import { demoInventory } from '../src/lib/demo.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const LIST = `- 2x Arduino Nano
10 adet 10k direnç
BC547 x5
• 5mm kırmızı LED (20 adet)
100nF kondansatör - 10
HC-SR04 ultrasonik sensör ₺45,90
1. L298N motor sürücü modülü
Jumper kablo erkek-dişi 40 adet
4.7kΩ ¼W direnç 25
ESP32 DevKit 2 tane`;

test('alışveriş listesi: adet, değer, kategori; madde işareti ve fiyat temizlenir', () => {
  const rows = parseShoppingList(LIST);
  const pick = (name) => rows.find((r) => r.name === name);
  assert.deepEqual(pick('Arduino Nano'), { name: 'Arduino Nano', spec: '', category: 'Mikrodenetleyici', quantity: 2 });
  assert.deepEqual(rows[1], { name: 'Direnç', spec: '10k', category: 'Direnç', quantity: 10 });
  assert.equal(pick('BC547').quantity, 5);
  assert.equal(pick('BC547').category, 'Transistör / MOSFET');
  assert.deepEqual(pick('Kırmızı LED'), { name: 'Kırmızı LED', spec: '5mm', category: 'LED', quantity: 20 });
  assert.deepEqual(pick('Kondansatör'), { name: 'Kondansatör', spec: '100nF', category: 'Kondansatör', quantity: 10 });
  assert.equal(pick('HC-SR04 ultrasonik sensör').quantity, 1, 'fiyat adet sanılmaz');
  assert.equal(pick('L298N motor sürücü modülü').category, 'Modül');
  assert.equal(pick('Jumper kablo erkek-dişi').quantity, 40);
  assert.deepEqual(rows.find((r) => r.spec === '4.7kΩ ¼W'), { name: 'Direnç', spec: '4.7kΩ ¼W', category: 'Direnç', quantity: 25 });
  assert.equal(pick('ESP32 DevKit').quantity, 2);
});

test('tek satır virgüllü liste bölünür; model numarası adet sanılmaz; aynı ürünler birleşir', () => {
  assert.deepEqual(
    parseShoppingList('2 Arduino Uno, 5 LED, 10 direnç').map((r) => [r.name, r.quantity]),
    [['Arduino Uno', 2], ['LED', 5], ['Direnç', 10]],
  );
  const models = parseShoppingList('IRF 540\nLM 7805\n5 mm LED');
  assert.deepEqual(models.map((r) => r.quantity), [1, 1, 1]);
  assert.equal(models[2].spec, '5 mm');
  assert.deepEqual(parseShoppingList('3 LED\nled 2'), [{ name: 'LED', spec: '', category: 'LED', quantity: 5 }]);
  assert.deepEqual(parseShoppingList('  \n---\n₺12,50'), []);
  assert.equal(guessCategory('OLED ekran'), 'Modül');
  assert.equal(guessCategory('DHT22 sensör modülü'), 'Sensör');
});

test('normalizeRows: boş ad atılır, bilinmeyen kategori tahmin edilir, adet sınırlanır', () => {
  const rows = normalizeRows([
    { name: ' Arduino Nano ', spec: '', category: 'Bilinmeyen', quantity: '3' },
    { name: '', quantity: 2 },
    { name: 'direnç', spec: '220 Ω', category: 'Direnç', quantity: -4 },
    'çöp',
    { name: 'LED', quantity: 5e9 },
  ]);
  assert.deepEqual(rows, [
    { name: 'Arduino Nano', spec: '', category: 'Mikrodenetleyici', quantity: 3 },
    { name: 'Direnç', spec: '220 Ω', category: 'Direnç', quantity: 1 },
    { name: 'LED', spec: '', category: 'LED', quantity: 1_000_000 },
  ]);
  assert.deepEqual(normalizeRows(null), []);
});

test('planBulkAdd: aynı ad + değerdeki parçayı bulur (Türkçe/boşluk duyarsız), diğerleri yeni', () => {
  const items = demoInventory(1_700_000_000_000);
  const plan = planBulkAdd(
    [
      { name: 'direnc', spec: '10 kΩ ¼W', category: 'Direnç', quantity: 20 },
      { name: 'Direnç', spec: '220 Ω', category: 'Direnç', quantity: 5 },
      { name: 'DHT22', spec: 'Sıcaklık ve nem', category: 'Sensör', quantity: 1 },
    ],
    items,
  );
  assert.equal(plan[0].existing?.id, 'demo-inv-6');
  assert.equal(plan[1].existing, null);
  assert.equal(plan[2].existing?.name, 'DHT22');
});

test('AI yanıtı: kod bloğu ve dizi biçimleri okunur; bozuk yanıt anlaşılır hata verir', () => {
  assert.deepEqual(parseAiItems('```json\n{"items":[{"name":"ESP32","spec":"","category":"Mikrodenetleyici","quantity":2}]}\n```'), [
    { name: 'ESP32', spec: '', category: 'Mikrodenetleyici', quantity: 2 },
  ]);
  assert.equal(parseAiItems('Sonuç: [{"name":"LED","quantity":3}]'.replace('Sonuç: ', '')).length, 1);
  assert.equal(parseAiItems('işte {"items":[{"name":"LED"}]} tamam')[0].name, 'LED');
  assert.throws(() => parseAiItems('anlamadım'), InventoryAiError);
});

test('recognizeInventory: Gemini ve Groq istek biçimi, anahtar başlıkta; 401/429 kodları', async () => {
  const calls = [];
  const okFetch = (body) => async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const image = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])], { type: 'image/jpeg' });

  const gemini = await recognizeInventory(
    { image },
    { provider: 'gemini', key: 'g-key' },
    okFetch({ candidates: [{ content: { parts: [{ text: '{"items":[{"name":"Arduino Uno","spec":"R3","category":"Mikrodenetleyici","quantity":1}]}' }] } }] }),
  );
  assert.equal(gemini[0].name, 'Arduino Uno');
  assert.match(calls[0].url, /generativelanguage\.googleapis\.com/);
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'g-key');
  const gBody = JSON.parse(calls[0].init.body);
  assert.equal(gBody.contents[0].parts[1].inline_data.mime_type, 'image/jpeg');
  assert.doesNotMatch(calls[0].url, /g-key/, 'anahtar URL\'de olmamalı');

  const groq = await recognizeInventory(
    { text: '2 adet ESP32' },
    { provider: 'groq', key: 'q-key' },
    okFetch({ choices: [{ message: { content: '{"items":[{"name":"ESP32","quantity":2}]}' } }] }),
  );
  assert.deepEqual(groq, [{ name: 'ESP32', spec: '', category: 'Mikrodenetleyici', quantity: 2 }]);
  assert.match(calls[1].url, /api\.groq\.com/);
  assert.equal(calls[1].init.headers.Authorization, 'Bearer q-key');
  assert.equal(JSON.parse(calls[1].init.body).response_format.type, 'json_object');

  const fail = (status) => async () => new Response('err', { status });
  await assert.rejects(recognizeInventory({ text: 'x' }, { provider: 'groq', key: 'k' }, fail(401)), { code: 'invalid_key' });
  await assert.rejects(recognizeInventory({ text: 'x' }, { provider: 'groq', key: 'k' }, fail(429)), { code: 'quota' });
  await assert.rejects(
    recognizeInventory({ image: new Blob(['x'], { type: 'image/heic' }) }, { provider: 'gemini', key: 'k' }, fail(200)),
    { code: 'unsupported' },
  );
  assert.deepEqual(await recognizeInventory({ text: '   ' }, { provider: 'groq', key: 'k' }, fail(500)), []);
});

test('InventoryBulkAdd: yapıştırılan liste önizlenir, mevcut parça birleşme rozeti; anahtar yoksa fotoğraf yönlendirmesi', () => {
  const { default: InventoryBulkAdd } = loadComponent('../src/inventory/InventoryBulkAdd.tsx', import.meta.url);
  const items = demoInventory(1_700_000_000_000);
  const html = renderToStaticMarkup(
    createElement(InventoryBulkAdd, {
      items,
      categories: ['Direnç', 'LED', 'Diğer'],
      busy: false,
      error: '',
      aiConfig: { provider: 'groq', key: 'k' },
      initialText: '20 adet 10 kΩ ¼W direnç\n3 adet sarı LED',
      onSubmit: () => {},
      onClose: () => {},
    }),
  );
  assert.match(html, /data-testid="bulk-preview"/);
  assert.match(html, /data-kind="merge"[^>]*>Mevcut 100 → 120/);
  assert.match(html, /data-kind="new"/);
  assert.match(html, /Envantere ekle \(2\)/);
  assert.match(html, /data-testid="bulk-ai-text"/, 'anahtar varken AI ile ayrıştır görünür');

  const noKey = renderToStaticMarkup(
    createElement(InventoryBulkAdd, {
      items,
      categories: ['Diğer'],
      busy: false,
      error: '',
      aiConfig: null,
      onSubmit: () => {},
      onClose: () => {},
    }),
  );
  assert.doesNotMatch(noKey, /data-testid="bulk-ai-text"/);
  assert.match(noKey, /data-testid="bulk-submit" disabled=""|disabled="" data-testid="bulk-submit"/);
});
