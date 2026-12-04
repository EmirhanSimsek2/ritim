import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSCRIBE_STORAGE_KEYS,
  TranscribeError,
  clearTranscribeConfig,
  loadTranscribeConfig,
  parseSummaryLines,
  pickTranscribeSource,
  saveTranscribeConfig,
  transcribeWithKey,
} from '../src/lib/transcribe.ts';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    map,
  };
}

const audio = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/webm;codecs=opus' });
const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('sağlayıcı sırası: kullanıcı anahtarı > Workers AI > yok', () => {
  const cfg = { provider: 'groq', key: 'k' };
  assert.equal(pickTranscribeSource(cfg, true), 'user');
  assert.equal(pickTranscribeSource(cfg, false), 'user');
  assert.equal(pickTranscribeSource(null, true), 'workers');
  assert.equal(pickTranscribeSource(null, false), 'none');
});

test('yapılandırma localStorage’a yazılır, okunur ve silinir', () => {
  const storage = memoryStorage();
  assert.equal(loadTranscribeConfig(storage), null);
  assert.equal(saveTranscribeConfig({ provider: 'gemini', key: '  abc  ' }, storage), true);
  assert.deepEqual(loadTranscribeConfig(storage), { provider: 'gemini', key: 'abc' });
  clearTranscribeConfig(storage);
  assert.equal(loadTranscribeConfig(storage), null);
  assert.equal(storage.map.size, 0);
});

test('boş anahtar veya bozuk sağlayıcı kaydedilmez/yok sayılır', () => {
  const storage = memoryStorage();
  assert.equal(saveTranscribeConfig({ provider: 'gemini', key: '   ' }, storage), false);
  assert.equal(saveTranscribeConfig({ provider: 'x', key: 'k' }, storage), false);
  storage.setItem(TRANSCRIBE_STORAGE_KEYS.provider, 'openai');
  storage.setItem(TRANSCRIBE_STORAGE_KEYS.key, 'k');
  assert.equal(loadTranscribeConfig(storage), null);
});

test('Gemini: doğru uç nokta/başlık, yanıt ayrıştırılır', async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return jsonResponse({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ transcript: ' Merhaba ', summary: ['a', 'b', 'c', 'd'] }) }] } }],
    });
  };
  const out = await transcribeWithKey(audio, { provider: 'gemini', key: 'SECRET' }, { fetch });
  assert.deepEqual(out, { transcript: 'Merhaba', summary: ['a', 'b', 'c'] });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /^https:\/\/generativelanguage\.googleapis\.com\//);
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'SECRET');
  assert.doesNotMatch(calls[0].url, /SECRET/);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.contents[0].parts[1].inline_data.mime_type, 'audio/webm');
  assert.equal(body.contents[0].parts[1].inline_data.data, 'AQIDBA==');
});

test('Groq: Whisper sonra Llama özeti; özet hatası transkripti düşürmez', async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/audio/transcriptions')) return jsonResponse({ text: 'Selam dünya' });
    return jsonResponse({ choices: [{ message: { content: '- bir\n2. iki\n\n* üç\n* dört' } }] });
  };
  const out = await transcribeWithKey(audio, { provider: 'groq', key: 'gk' }, { fetch, lang: 'en' });
  assert.deepEqual(out, { transcript: 'Selam dünya', summary: ['bir', 'iki', 'üç'] });
  assert.match(calls[0].url, /^https:\/\/api\.groq\.com\//);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer gk');
  assert.equal(calls[0].init.body.get('language'), 'en');
  assert.match(JSON.parse(calls[1].init.body).messages[0].content, /English/);

  const flaky = async (url) =>
    url.endsWith('/audio/transcriptions') ? jsonResponse({ text: 'Metin' }) : jsonResponse({}, 500);
  assert.deepEqual(await transcribeWithKey(audio, { provider: 'groq', key: 'gk' }, { fetch: flaky }), {
    transcript: 'Metin',
    summary: [],
  });
});

test('hata kodları: anahtar, kota, ağ, büyük dosya', async () => {
  const cfg = { provider: 'groq', key: 'k' };
  const codeOf = (fetch, blob = audio, c = cfg) =>
    transcribeWithKey(blob, c, { fetch }).then(
      () => 'ok',
      (e) => (e instanceof TranscribeError ? e.code : 'other'),
    );
  assert.equal(await codeOf(async () => jsonResponse({}, 401)), 'invalid_key');
  assert.equal(await codeOf(async () => jsonResponse({}, 429)), 'quota');
  assert.equal(await codeOf(async () => jsonResponse({}, 500)), 'failed');
  assert.equal(await codeOf(async () => { throw new TypeError('offline'); }), 'network');
  const big = new Blob([new Uint8Array(15 * 1024 * 1024)], { type: 'audio/webm' });
  let called = false;
  assert.equal(
    await codeOf(async () => { called = true; return jsonResponse({}); }, big, { provider: 'gemini', key: 'k' }),
    'too_large',
  );
  assert.equal(called, false);
});

test('parseSummaryLines madde işaretlerini temizler ve en çok 3 satır döner', () => {
  assert.deepEqual(parseSummaryLines('• a\n- b\n1) c\nd'), ['a', 'b', 'c']);
});
