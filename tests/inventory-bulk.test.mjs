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
import {
  InventoryAiError,
  MAX_PDF_BYTES,
  normalizeProductUrl,
  inventoryPrompt,
  parseAiItems,
  recognizeInventory,
  urlRetrievalFailed,
} from '../src/lib/inventory-ai.ts';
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

const geminiReply = (text, extra = {}) => ({ candidates: [{ content: { parts: [{ text }] }, ...extra }] });
function recorder(body) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { calls, fetchFn };
}

test('normalizeProductUrl: şemasız bağlantıya https eklenir; http(s) dışı, boşluklu ve alan adsız reddedilir', () => {
  assert.equal(normalizeProductUrl('  robotistan.com/arduino-nano '), 'https://robotistan.com/arduino-nano');
  assert.equal(normalizeProductUrl('http://ornek.com.tr/urun?id=5'), 'http://ornek.com.tr/urun?id=5');
  assert.equal(normalizeProductUrl('javascript:alert(1)'), null);
  assert.equal(normalizeProductUrl('ftp://ornek.com/x'), null);
  assert.equal(normalizeProductUrl('iki kelime.com'), null);
  assert.equal(normalizeProductUrl('localhost'), null);
  assert.equal(normalizeProductUrl(''), null);
  assert.equal(normalizeProductUrl('https://a.com/' + 'x'.repeat(2100)), null);
});

test('recognizeInventory PDF: Gemini\'ye application/pdf satır içi gider; Groq ve büyük dosya istek atmadan reddedilir', async () => {
  const { calls, fetchFn } = recorder(geminiReply('{"items":[{"name":"ESP32","spec":"DevKit","category":"Mikrodenetleyici","quantity":3}]}'));
  const pdf = new Blob(['%PDF-1.4 fatura'], { type: 'application/pdf' });
  const rows = await recognizeInventory({ pdf }, { provider: 'gemini', key: 'g-key' }, fetchFn);
  assert.deepEqual(rows, [{ name: 'ESP32', spec: 'DevKit', category: 'Mikrodenetleyici', quantity: 3 }]);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.contents[0].parts[1].inline_data.mime_type, 'application/pdf');
  assert.match(body.contents[0].parts[0].text, /PDF belgesindeki/);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.equal(body.tools, undefined);
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'g-key');

  await assert.rejects(recognizeInventory({ pdf }, { provider: 'groq', key: 'k' }, fetchFn), { code: 'unsupported' });
  const big = new Blob([new Uint8Array(MAX_PDF_BYTES + 1)], { type: 'application/pdf' });
  await assert.rejects(recognizeInventory({ pdf: big }, { provider: 'gemini', key: 'k' }, fetchFn), { code: 'too_large' });
  await assert.rejects(
    recognizeInventory({ pdf: new Blob(['x'], { type: 'text/plain' }) }, { provider: 'gemini', key: 'k' }, fetchFn),
    { code: 'unsupported' },
  );
  assert.equal(calls.length, 1, 'reddedilen girdiler sağlayıcıya gitmez');
});

test('recognizeInventory bağlantı: url_context aracı, JSON yanıt türü yok, metindeki JSON ayıklanır; açılamayan sayfa anlaşılır hata', async () => {
  const ok = recorder(
    geminiReply('Sayfadaki ürün:\n```json\n{"items":[{"name":"HC-SR04","spec":"","category":"Sensör","quantity":1}]}\n```', {
      urlContextMetadata: { urlMetadata: [{ retrievedUrl: 'https://ornek.com/hc', urlRetrievalStatus: 'URL_RETRIEVAL_STATUS_SUCCESS' }] },
    }),
  );
  const rows = await recognizeInventory({ url: 'ornek.com/hc-sr04' }, { provider: 'gemini', key: 'g-key' }, ok.fetchFn);
  assert.equal(rows[0].name, 'HC-SR04');
  const body = JSON.parse(ok.calls[0].init.body);
  assert.deepEqual(body.tools, [{ url_context: {} }]);
  assert.equal(body.generationConfig.responseMimeType, undefined);
  assert.match(body.contents[0].parts[0].text, /https:\/\/ornek\.com\/hc-sr04/);
  assert.doesNotMatch(ok.calls[0].url, /g-key/);

  const blocked = recorder(
    geminiReply('{"items":[]}', { url_context_metadata: { url_metadata: [{ url_retrieval_status: 'URL_RETRIEVAL_STATUS_ERROR' }] } }),
  );
  await assert.rejects(recognizeInventory({ url: 'https://ornek.com/sepet' }, { provider: 'gemini', key: 'k' }, blocked.fetchFn), (err) => {
    assert.equal(err.code, 'failed');
    assert.match(err.message, /Sayfa açılamadı/);
    return true;
  });

  const none = recorder({});
  await assert.rejects(recognizeInventory({ url: 'https://ornek.com' }, { provider: 'groq', key: 'k' }, none.fetchFn), { code: 'unsupported' });
  await assert.rejects(recognizeInventory({ url: 'bu bir link değil' }, { provider: 'gemini', key: 'k' }, none.fetchFn), { code: 'unsupported' });
  assert.equal(none.calls.length, 0);

  assert.equal(urlRetrievalFailed(geminiReply('x')), false, 'meta veri yoksa engel sayılmaz');
  assert.equal(
    urlRetrievalFailed(geminiReply('x', { urlContextMetadata: { urlMetadata: [{ urlRetrievalStatus: 'URL_RETRIEVAL_STATUS_UNSAFE' }] } })),
    true,
  );
});

test('InventoryBulkAdd: Gemini ile PDF kabul edilir ve bağlantı sekmesi çalışır; Groq ile yalnızca görsel, bağlantı yönlendirmesi', () => {
  const { default: InventoryBulkAdd } = loadComponent('../src/inventory/InventoryBulkAdd.tsx', import.meta.url);
  const render = (provider, initialTab) =>
    renderToStaticMarkup(
      createElement(InventoryBulkAdd, {
        items: [],
        categories: ['Diğer'],
        busy: false,
        error: '',
        aiConfig: provider ? { provider, key: 'k' } : null,
        initialTab,
        onSubmit: () => {},
        onClose: () => {},
      }),
    );
  assert.match(render('gemini', 'photo'), /accept="image\/\*,application\/pdf"/);
  assert.match(render('gemini', 'photo'), /Fotoğraf ya da PDF fatura seç/);
  assert.match(render('groq', 'photo'), /accept="image\/\*"/);
  assert.match(render('gemini', 'list'), /data-bulk-tab="link"/);

  const link = render('gemini', 'link');
  assert.match(link, /data-testid="bulk-link-input"/);
  assert.match(link, /type="url"/);
  assert.match(link, /data-testid="bulk-link-run"[^>]*disabled=""|disabled=""[^>]*data-testid="bulk-link-run"/, 'boş bağlantıda düğme kapalı');
  // Sayfayı Worker getirdiği için bağlantı artık Groq anahtarıyla da çalışır.
  assert.match(render('groq', 'link'), /data-testid="bulk-link-input"/);
  assert.match(render('groq', 'link'), /sayfayı Ritim getirir/);
  assert.match(render(null, 'link'), /data-testid="bulk-no-key"/);
});

test('Gemini: kapatılan 2.5 yerine güncel model, sıcaklık varsayılan; 403 SERVICE_DISABLED, 404 ve diğer kodlar anlaşılır', async () => {
  const { calls, fetchFn } = recorder(geminiReply('{"items":[{"name":"LED","quantity":2}]}'));
  const image = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1])], { type: 'image/jpeg' });
  await recognizeInventory({ image }, { provider: 'gemini', key: 'k' }, fetchFn);
  assert.match(calls[0].url, /\/models\/gemini-3\.6-flash:generateContent$/);
  assert.doesNotMatch(calls[0].url, /gemini-2\.5/);
  assert.equal(JSON.parse(calls[0].init.body).generationConfig.temperature, undefined);

  const reply = (status, body) => async () => new Response(body, { status });
  const disabled = JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED' }] } });
  await assert.rejects(recognizeInventory({ image }, { provider: 'gemini', key: 'k' }, reply(403, disabled)), (err) => {
    assert.equal(err.code, 'invalid_key');
    assert.match(err.message, /Gemini API açık değil/);
    return true;
  });
  await assert.rejects(recognizeInventory({ image }, { provider: 'gemini', key: 'k' }, reply(404, 'not found')), (err) => {
    assert.match(err.message, /AI modeli bulunamadı/);
    return true;
  });
  await assert.rejects(recognizeInventory({ image }, { provider: 'gemini', key: 'k' }, reply(500, 'x')), {
    message: 'Ürünler tanınamadı (HTTP 500).',
  });
  await assert.rejects(recognizeInventory({ image }, { provider: 'gemini', key: 'k' }, reply(403, 'forbidden')), { code: 'invalid_key' });
});

test('googleKeyError: Google hata nedenine göre (geçersiz, site kısıtı, sızdırılmış, API kapalı) yönlendirir', async () => {
  const { googleKeyError } = await import('../src/lib/transcribe.ts');
  const { localizeText } = await import('../src/i18n/index.ts');
  const g = (status, reason, message = '') =>
    googleKeyError(status, JSON.stringify({ error: { code: status, message, details: [{ reason }] } }));
  const cases = [
    [g(400, 'API_KEY_INVALID', 'API key not valid. Please pass a valid API key.'), /geçersiz buldu/],
    [g(403, 'API_KEY_HTTP_REFERRER_BLOCKED', 'Requests from referer https://pid.example are blocked.'), /başka bir site/],
    [g(403, 'API_KEY_IOS_APP_BLOCKED'), /başka bir site/],
    [g(403, '', 'Your API key was reported as leaked. Please use another API key.'), /sızdırılmış/],
    [g(403, 'SERVICE_DISABLED'), /Gemini API açık değil/],
  ];
  for (const [message, re] of cases) {
    assert.match(message, re);
    assert.notEqual(localizeText('en', message), message, `İngilizcesi olmalı: ${message}`);
  }
  assert.equal(googleKeyError(403, 'forbidden'), null, 'bilinmeyen neden genel mesaja düşer');
  assert.equal(googleKeyError(500, 'API_KEY_INVALID'), null);

  const reply = async () =>
    new Response(JSON.stringify({ error: { code: 400, message: 'API key not valid.', details: [{ reason: 'API_KEY_INVALID' }] } }), { status: 400 });
  const image = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1])], { type: 'image/jpeg' });
  await assert.rejects(recognizeInventory({ image }, { provider: 'gemini', key: 'k' }, reply), (err) => {
    assert.equal(err.code, 'invalid_key');
    assert.match(err.message, /geçersiz buldu/);
    return true;
  });
});

test('Çoklu dosya: Gemini tek istekte tüm görseller + PDF, düşük düşünme düzeyi; ayar reddedilirse ayarsız yeniden dener', async () => {
  const { calls, fetchFn } = recorder(geminiReply('{"items":[{"name":"LM555","spec":"DIP8","category":"Diğer","quantity":3}]}'));
  const jpg = (n) => new Blob([new Uint8Array([0xff, 0xd8, 0xff, n])], { type: 'image/jpeg' });
  const pdf = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
  const rows = await recognizeInventory({ files: [jpg(1), jpg(2), pdf] }, { provider: 'gemini', key: 'k' }, fetchFn);
  assert.equal(rows[0].name, 'LM555');
  const body = JSON.parse(calls[0].init.body);
  const parts = body.contents[0].parts;
  assert.equal(parts.length, 4, 'istem + 3 dosya');
  assert.match(parts[0].text, /kaydırılmış ekran görüntüleri/);
  assert.deepEqual(parts.slice(1).map((p) => p.inline_data.mime_type), ['image/jpeg', 'image/jpeg', 'application/pdf']);
  assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: 'low' });
  assert.equal(body.generationConfig.responseMimeType, 'application/json');

  // Tek dosya eski istemleri korur.
  await recognizeInventory({ files: [jpg(3)] }, { provider: 'gemini', key: 'k' }, fetchFn);
  assert.match(JSON.parse(calls[1].init.body).contents[0].parts[0].text, /^Bu fotoğraftaki/);

  const seen = [];
  const thinkingRejected = async (url, init) => {
    seen.push(JSON.parse(init.body));
    if (seen.length === 1)
      return new Response(JSON.stringify({ error: { code: 400, message: 'Invalid JSON payload received. Unknown name "thinkingLevel" at \'generation_config.thinking_config\'' } }), { status: 400 });
    return new Response(JSON.stringify(geminiReply('{"items":[{"name":"LED"}]}')), { status: 200 });
  };
  const retried = await recognizeInventory({ files: [jpg(4)] }, { provider: 'gemini', key: 'k' }, thinkingRejected);
  assert.equal(retried[0].name, 'LED');
  assert.equal(seen.length, 2);
  assert.equal(seen[1].generationConfig.thinkingConfig, undefined);
  assert.equal(seen[1].generationConfig.responseMimeType, 'application/json');

  const otherBad = async () => new Response(JSON.stringify({ error: { message: 'bad request' } }), { status: 400 });
  await assert.rejects(recognizeInventory({ files: [jpg(5)] }, { provider: 'gemini', key: 'k' }, otherBad), { code: 'failed' });
});

test('Çoklu dosya sınırları: Gemini 10 dosya / 14 MB, Groq 5 görsel / 3,5 MB ve PDF yok; Groq tek istekte görselleri gönderir', async () => {
  const none = recorder({});
  const jpg = (size = 4) => new Blob([new Uint8Array(size)], { type: 'image/jpeg' });
  await assert.rejects(recognizeInventory({ files: Array.from({ length: 11 }, () => jpg()) }, { provider: 'gemini', key: 'k' }, none.fetchFn), {
    code: 'too_large',
    message: 'Tek seferde en çok 10 dosya tanınabilir.',
  });
  await assert.rejects(recognizeInventory({ files: Array.from({ length: 6 }, () => jpg()) }, { provider: 'groq', key: 'k' }, none.fetchFn), {
    code: 'too_large',
  });
  await assert.rejects(
    recognizeInventory({ files: [jpg(), new Blob(['%PDF'], { type: 'application/pdf' })] }, { provider: 'groq', key: 'k' }, none.fetchFn),
    { code: 'unsupported' },
  );
  await assert.rejects(recognizeInventory({ files: [jpg(2_000_000), jpg(2_000_000)] }, { provider: 'groq', key: 'k' }, none.fetchFn), {
    message: 'Groq ile fotoğrafların toplamı en fazla ~3,5 MB olabilir.',
  });
  await assert.rejects(
    recognizeInventory({ files: [new Blob(['x'], { type: 'image/heic' }), jpg()] }, { provider: 'gemini', key: 'k' }, none.fetchFn),
    { code: 'unsupported' },
  );
  assert.equal(none.calls.length, 0);
  assert.deepEqual(await recognizeInventory({ files: [] }, { provider: 'gemini', key: 'k' }, none.fetchFn), []);

  const groq = recorder({ choices: [{ message: { content: '{"items":[{"name":"ESP32","quantity":2}]}' } }] });
  await recognizeInventory({ files: [jpg(), jpg(), jpg()] }, { provider: 'groq', key: 'q' }, groq.fetchFn);
  const content = JSON.parse(groq.calls[0].init.body).messages[0].content;
  assert.equal(content.filter((c) => c.type === 'image_url').length, 3);
  assert.match(content[0].text, /tek listede topla/);
});

test('InventoryBulkAdd fotoğraf sekmesi: çoklu seçim ve "Panodan yapıştır" düğmesi', () => {
  const { default: InventoryBulkAdd } = loadComponent('../src/inventory/InventoryBulkAdd.tsx', import.meta.url);
  const html = renderToStaticMarkup(
    createElement(InventoryBulkAdd, {
      items: [],
      categories: ['Diğer'],
      busy: false,
      error: '',
      aiConfig: { provider: 'gemini', key: 'k' },
      initialTab: 'photo',
      onSubmit: () => {},
      onClose: () => {},
    }),
  );
  assert.match(html, /<input[^>]*type="file"[^>]*multiple/);
  assert.match(html, /data-testid="bulk-paste-btn"[^>]*>.*Panodan yapıştır/);
  assert.match(html, /en çok 10/);
  assert.doesNotMatch(html, /data-testid="bulk-recognize"/, 'dosya yokken Tanı düğmesi yok');
});

test('guessCategory: tek çipler Entegre; çip taşıyan kart Modül, soket Kablo / Konnektör, sıcaklık çipi Sensör kalır', () => {
  for (const name of ['L7805CV regülatör', 'LM555', 'NE555 zamanlayıcı', '74HC595 kaydırma yazmacı', 'LM358 op-amp',
    'ULN2003', 'PC817 optokuplör', 'AMS1117 3.3V', 'CD4017', 'TL431']) {
    assert.equal(guessCategory(name), 'Entegre', name);
  }
  assert.equal(guessCategory('LM2596 Buck Modül'), 'Modül');
  assert.equal(guessCategory('DIP8 entegre soketi'), 'Kablo / Konnektör');
  assert.equal(guessCategory('LM35 sıcaklık sensörü'), 'Sensör');
  assert.equal(guessCategory('ATmega328P mikrodenetleyici'), 'Mikrodenetleyici');
});

test('Hız: AI kısa biçimde ([ad, özellik, kategori, adet]) yanıt verir; nesne biçimi de okunur', async () => {
  assert.match(inventoryPrompt('image'), /\[ad, özellik, kategori, adet\]/);
  assert.doesNotMatch(inventoryPrompt('image'), /"name":""/);
  const rows = parseAiItems('{"items":[["Arduino Mega 2560 R3","","Mikrodenetleyici",1],["Direnç","220 Ω","Direnç","10"],["74HC595N","","",1],["",""],[null],{"name":"LED","quantity":5}]}');
  assert.deepEqual(rows.map((r) => [r.name, r.spec, r.category, r.quantity]), [
    ['Arduino Mega 2560 R3', '', 'Mikrodenetleyici', 1],
    ['Direnç', '220 Ω', 'Direnç', 10],
    ['74HC595N', '', 'Entegre', 1],
    ['LED', '', 'LED', 5],
  ]);
});

test('Hız: hazır metinde (sayfa, liste) Gemini en düşük düşünme düzeyiyle başlar; tanımazsa low, sonra ayarsız dener', async () => {
  const { calls, fetchFn } = recorder(geminiReply('{"items":[["LED","5 mm","LED",5]]}'));
  await recognizeInventory({ text: 'LED 5 adet', pageUrl: 'https://a.example.com/kit' }, { provider: 'gemini', key: 'k' }, fetchFn);
  await recognizeInventory({ text: '5 LED' }, { provider: 'gemini', key: 'k' }, fetchFn);
  for (const call of calls) assert.deepEqual(JSON.parse(call.init.body).generationConfig.thinkingConfig, { thinkingLevel: 'minimal' });

  const seen = [];
  const picky = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push(body.generationConfig.thinkingConfig?.thinkingLevel ?? 'yok');
    if (seen.length < 3)
      return new Response(JSON.stringify({ error: { code: 400, message: 'thinking_level is not supported for this model.' } }), { status: 400 });
    return new Response(JSON.stringify(geminiReply('{"items":[["LED","","LED",2]]}')), { status: 200 });
  };
  const rows = await recognizeInventory({ text: '2 LED' }, { provider: 'gemini', key: 'k' }, picky);
  assert.equal(rows[0].quantity, 2);
  assert.deepEqual(seen, ['minimal', 'low', 'yok']);
});
