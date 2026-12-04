import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import * as transcribeMod from '../src/lib/transcribe.ts';
import {
  TRANSCRIBE_SETTINGS_HINT,
  TRANSCRIBE_STORAGE_KEYS,
  TranscribeError,
  audioFileNameForMime,
  clearTranscribeConfig,
  loadTranscribeConfig,
  parseSummaryLines,
  pickTranscribeSource,
  saveTranscribeConfig,
  transcribeMedia,
  transcribeWithKey,
} from '../src/lib/transcribe.ts';

const require = createRequire(import.meta.url);

function loadComponent(relPath, mocks = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(relPath, import.meta.url), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const customRequire = (name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.endsWith('.css')) return {};
    return require(name);
  };
  new Function('require', 'module', 'exports', compiled.outputText)(
    customRequire,
    mod,
    mod.exports,
  );
  return mod.exports;
}

const { default: TranscribeSettings } = loadComponent('../src/components/TranscribeSettings.tsx', {
  '../lib/transcribe': transcribeMod,
});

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
  assert.equal(calls[0].init.body.get('file').name, 'audio.webm');
  assert.equal(calls[0].init.body.get('language'), 'en');
  assert.match(JSON.parse(calls[1].init.body).messages[0].content, /English/);

  const mp4 = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/mp4' });
  await transcribeWithKey(mp4, { provider: 'groq', key: 'gk' }, { fetch });
  assert.equal(calls[2].init.body.get('file').name, 'audio.m4a');

  assert.equal(audioFileNameForMime('audio/ogg;codecs=opus'), 'audio.ogg');
  assert.equal(audioFileNameForMime('audio/mpeg'), 'audio.mp3');
  assert.equal(audioFileNameForMime('audio/wav'), 'audio.wav');
  assert.equal(audioFileNameForMime(''), 'audio.webm');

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
  assert.equal(
    await codeOf(async () =>
      jsonResponse({ error: { details: [{ reason: 'API_KEY_INVALID' }] } }, 400),
    ),
    'invalid_key',
  );
  assert.equal(
    await codeOf(async () =>
      jsonResponse({ error: { message: 'file must be one of the following types' } }, 400),
    ),
    'failed',
  );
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

test('transcribeMedia sağlayıcı sırası: kullanıcı anahtarı > Workers AI > Ayarlar yönlendirmesi', async () => {
  const storage = memoryStorage();
  const calls = [];
  const fetchWorkers = async (url, init) => {
    calls.push({ url, init });
    return jsonResponse({ ok: true, transcript: 'Sunucu metni', summary: ['Madde 1'] });
  };
  const viaWorkers = await transcribeMedia('audio-12345678', { storage, fetch: fetchWorkers });
  assert.deepEqual(viaWorkers, {
    ok: true,
    result: { transcript: 'Sunucu metni', summary: ['Madde 1'] },
  });
  assert.equal(calls[0].url, '/api/media/audio-12345678/transcribe?lang=tr');
  assert.equal(calls[0].init.method, 'POST');

  // Workers AI 501 döndürürse Ayarlar yönlendirmesi döner.
  const unavailable = await transcribeMedia('audio-12345678', {
    storage,
    fetch: async () => jsonResponse({ code: 'ai_unavailable', error: 'yok' }, 501),
  });
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.code, 'unavailable');
  assert.equal(unavailable.workersAiUnavailable, true);
  assert.equal(unavailable.error, TRANSCRIBE_SETTINGS_HINT);

  // workersAiAvailable=false iken ağ isteği yapılmaz.
  let called = false;
  const skipped = await transcribeMedia('audio-12345678', {
    storage,
    workersAiAvailable: false,
    fetch: async () => {
      called = true;
      return jsonResponse({});
    },
  });
  assert.equal(called, false);
  assert.equal(skipped.ok, false);
  assert.equal(skipped.error, TRANSCRIBE_SETTINGS_HINT);

  // Kullanıcı anahtarı varsa Workers AI yerine doğrudan sağlayıcıya gider.
  saveTranscribeConfig({ provider: 'groq', key: 'user-gk' }, storage);
  const userCalls = [];
  const viaUser = await transcribeMedia('audio-12345678', {
    storage,
    mime: 'audio/ogg;codecs=opus',
    fetch: async (url, init) => {
      userCalls.push({ url, init });
      if (url === '/api/media/audio-12345678') {
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'Content-Type': 'audio/ogg' },
        });
      }
      if (url.endsWith('/audio/transcriptions')) return jsonResponse({ text: 'Kullanıcı metni' });
      return jsonResponse({ choices: [{ message: { content: '- Özet' } }] });
    },
  });
  assert.deepEqual(viaUser, {
    ok: true,
    result: { transcript: 'Kullanıcı metni', summary: ['Özet'] },
  });
  assert.equal(userCalls[0].url, '/api/media/audio-12345678');
  assert.match(userCalls[1].url, /^https:\/\/api\.groq\.com\//);
  assert.equal(userCalls[1].init.body.get('file').name, 'audio.ogg');
});

test('TranscribeSettings demo modunda localStorage okumaz ve kontrolleri devre dışı bırakır', () => {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = memoryStorage();
  storage.setItem(TRANSCRIBE_STORAGE_KEYS.provider, 'groq');
  storage.setItem(TRANSCRIBE_STORAGE_KEYS.key, 'real-secret-key');
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  try {
    const demoHtml = renderToStaticMarkup(createElement(TranscribeSettings, { demo: true }));
    assert.match(demoHtml, /önizlemede kapalıdır/);
    assert.doesNotMatch(demoHtml, /kayıtlı bir anahtar var/);
    assert.doesNotMatch(demoHtml, /Anahtarı sil/);
    assert.match(demoHtml, /<select[^>]*disabled/);
    assert.match(demoHtml, /<input[^>]*disabled/);
    assert.match(demoHtml, /<button[^>]*type="button"[^>]*disabled/);

    const realHtml = renderToStaticMarkup(createElement(TranscribeSettings, { demo: false }));
    assert.match(realHtml, /Bu cihazda kayıtlı bir anahtar var/);
    assert.match(realHtml, /type="button"[^>]*>.*Anahtarı sil/);
  } finally {
    if (prevDescriptor) Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    else delete globalThis.localStorage;
  }
});
