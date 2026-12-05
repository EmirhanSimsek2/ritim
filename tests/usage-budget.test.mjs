// Ücretsiz kota koruması (worker/usage-budget.ts): sınır doluysa R2/AI'ya hiç gidilmez, silme her zaman serbest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker from '../worker/index.ts';
import {
  USAGE_BUDGET,
  aiKey,
  estimateTranscribeNeurons,
  r2ClassAKey,
  r2ClassBKey,
  releaseUsage,
  reserveUsage,
} from '../worker/usage-budget.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { memoryR2 } from './helpers/memory-r2.mjs';

const VALID_KEY = 'synthetic-test-key-with-sufficient-length-32-chars';
const KEY_HASH = createHash('sha256').update(VALID_KEY).digest('hex');
const NOTE = 'note-budget-1';

const makeNote = (id) => ({
  id, version: 1, createdAt: 1000, updatedAt: 1000, kind: 'note', title: 'Başlık',
  doc: { type: 'doc', content: [] }, text: '', space: null, inbox: true, tags: [],
  stage: null, priority: null, pinned: false, archived: false, bom: [], links: [], media: [],
  drawing: null,
});
const png = (size = 64) => { const b = new Uint8Array(size); b.set([0x89, 0x50, 0x4e, 0x47]); return b; };
const webm = (size = 64) => { const b = new Uint8Array(size); b.set([0x1a, 0x45, 0xdf, 0xa3]); return b; };

async function setup() {
  const db = sqliteD1();
  const r2 = memoryR2();
  const aiCalls = [];
  const env = {
    DB: db.DB, LOGIN_KEY_HASH: KEY_HASH, MEDIA: r2.bucket,
    ASSETS: { fetch() { throw Error('Unexpected asset request'); } },
    AI: { async run(model) { aiCalls.push(model); return model.includes('whisper') ? { text: 'Merhaba' } : { response: '- Özet' }; } },
  };
  const raw = (path, { method = 'GET', body, cookie, headers = {} } = {}) => {
    const h = { 'CF-Connecting-IP': '203.0.113.10', Origin: 'https://ritim.test', ...headers };
    if (cookie) h.Cookie = cookie;
    return worker.fetch(new Request('https://ritim.test' + path, { method, headers: h, body }), env);
  };
  const login = await worker.fetch(new Request('https://ritim.test/api/login', {
    method: 'POST', headers: { Origin: 'https://ritim.test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: VALID_KEY }),
  }), env);
  const cookie = login.headers.get('Set-Cookie').split(';')[0];
  const note = await raw(`/api/notes/${NOTE}`, {
    method: 'PUT', cookie, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseVersion: 0, note: makeNote(NOTE) }),
  });
  assert.equal(note.status, 200);
  const upload = (id, mime, body, kind) =>
    raw(`/api/media/${id}?note=${NOTE}&kind=${kind}`, { method: 'PUT', cookie, body, headers: { 'Content-Type': mime } });
  const setCounter = (key, amount) =>
    env.DB.prepare('INSERT INTO usage_counters(key,amount) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET amount=excluded.amount')
      .bind(key, amount).run();
  const counter = async (key) =>
    (await env.DB.prepare('SELECT amount FROM usage_counters WHERE key=?').bind(key).first())?.amount ?? 0;
  return { env, r2, raw, cookie, upload, setCounter, counter, aiCalls };
}

test('Sayaç: sınıra kadar pay ayırır, aşacak isteği hiç yazmadan reddeder; geri verme sıfırın altına inmez', async () => {
  const { env } = await setup();
  for (let i = 0; i < 3; i++) assert.equal(await reserveUsage(env.DB, 'deneme', 1, 3), true);
  assert.equal(await reserveUsage(env.DB, 'deneme', 1, 3), false);
  assert.equal(await reserveUsage(env.DB, 'yeni', 5, 3), false, 'tek seferde sınırı aşan pay reddedilir');
  const amount = async (k) => (await env.DB.prepare('SELECT amount FROM usage_counters WHERE key=?').bind(k).first())?.amount;
  assert.equal(await amount('deneme'), 3);
  assert.equal(await amount('yeni'), undefined);
  await releaseUsage(env.DB, 'deneme', 10);
  assert.equal(await amount('deneme'), 0);
});

test('Anahtarlar: R2 aylık, AI günlük; ay/gün değişince sayaç sıfırdan başlar', () => {
  const dec = Date.UTC(2026, 11, 31, 23, 0), jan = Date.UTC(2027, 0, 1, 1, 0);
  assert.equal(r2ClassAKey(dec), 'r2a:2026-12');
  assert.equal(r2ClassAKey(jan), 'r2a:2027-01');
  assert.equal(r2ClassBKey(jan), 'r2b:2027-01');
  assert.equal(aiKey(dec), 'ai:2026-12-31');
  assert.ok(USAGE_BUDGET.storageBytes < 10 * 1024 ** 3);
  assert.ok(USAGE_BUDGET.r2ClassAPerMonth < 1_000_000 && USAGE_BUDGET.r2ClassBPerMonth < 10_000_000);
  assert.ok(USAGE_BUDGET.aiNeuronsPerDay < 10_000);
});

test('Yükleme: başarılı yükleme A sınıfı sayacını artırır; görüntüleme B sınıfını artırır', async () => {
  const t = await setup();
  assert.equal((await t.upload('img-budget-01', 'image/png', png(), 'image')).status, 200);
  assert.equal(await t.counter(r2ClassAKey()), 1);
  assert.equal((await t.raw('/api/media/img-budget-01', { cookie: t.cookie })).status, 200);
  assert.equal(await t.counter(r2ClassBKey()), 1);
});

test('Depolama sınırı: 9 GB dolacaksa 507 storage_budget, R2\'ye yazılmaz', async () => {
  const t = await setup();
  await t.env.DB.prepare('INSERT INTO media(id,note_id,kind,mime,bytes,created_at) VALUES(?,?,?,?,?,?)')
    .bind('mevcut-buyuk-01', NOTE, 'image', 'image/png', USAGE_BUDGET.storageBytes - 10, 1).run();
  const res = await t.upload('img-budget-02', 'image/png', png(64), 'image');
  assert.equal(res.status, 507);
  assert.equal((await res.json()).code, 'storage_budget');
  assert.equal(t.r2.calls.put, 0);
  assert.equal(await t.counter(r2ClassAKey()), 0, 'reddedilen yükleme A sınıfı payı harcamaz');
});

test('Aylık A sınıfı sınırı: 429 r2_budget, R2\'ye yazılmaz; silme yine çalışır', async () => {
  const t = await setup();
  assert.equal((await t.upload('img-budget-03', 'image/png', png(), 'image')).status, 200);
  await t.setCounter(r2ClassAKey(), USAGE_BUDGET.r2ClassAPerMonth);
  const putsBefore = t.r2.calls.put;
  const res = await t.upload('img-budget-04', 'image/png', png(), 'image');
  assert.equal(res.status, 429);
  assert.equal((await res.json()).code, 'r2_budget');
  assert.equal(t.r2.calls.put, putsBefore);
  assert.equal((await t.raw('/api/media/img-budget-03', { method: 'DELETE', cookie: t.cookie })).status, 200);
});

test('Aylık B sınıfı sınırı: görüntüleme 429 r2_budget, R2\'den okunmaz', async () => {
  const t = await setup();
  assert.equal((await t.upload('img-budget-05', 'image/png', png(), 'image')).status, 200);
  await t.setCounter(r2ClassBKey(), USAGE_BUDGET.r2ClassBPerMonth);
  const getsBefore = t.r2.calls.get;
  const res = await t.raw('/api/media/img-budget-05', { cookie: t.cookie });
  assert.equal(res.status, 429);
  assert.equal(t.r2.calls.get, getsBefore);
});

test('Günlük AI sınırı: yazıya dökme 429 ai_budget; AI ve R2 çağrılmaz, B payı harcanmaz', async () => {
  const t = await setup();
  assert.equal((await t.upload('audio-budget-01', 'audio/webm', webm(), 'audio')).status, 200);
  await t.setCounter(aiKey(), USAGE_BUDGET.aiNeuronsPerDay - 10);
  const getsBefore = t.r2.calls.get;
  const res = await t.raw('/api/media/audio-budget-01/transcribe', { method: 'POST', cookie: t.cookie });
  assert.equal(res.status, 429);
  assert.equal((await res.json()).code, 'ai_budget');
  assert.equal(t.aiCalls.length, 0);
  assert.equal(t.r2.calls.get, getsBefore);
  assert.equal(await t.counter(r2ClassBKey()), 0);
});

test('Yazıya dökme payı kötümser tahminle ayrılır ve ücretsiz günlük kotanın altında kalır', async () => {
  const t = await setup();
  assert.equal((await t.upload('audio-budget-02', 'audio/webm', webm(), 'audio')).status, 200);
  const res = await t.raw('/api/media/audio-budget-02/transcribe', { method: 'POST', cookie: t.cookie });
  assert.equal(res.status, 200);
  assert.equal(await t.counter(aiKey()), estimateTranscribeNeurons(64));
  // 15 MB'lık (Workers AI üst sınırı) bir dosyanın tahmini bile tek başına günlük bütçeye sığar
  assert.ok(estimateTranscribeNeurons(15 * 1024 * 1024) <= USAGE_BUDGET.aiNeuronsPerDay);
  // 1 dakikalık sesli not (32 kbit/s ≈ 240 KB) ≈ 2 dakika sayılır
  assert.equal(estimateTranscribeNeurons(240_000), 2 * 47 + 300);
});

test('İstemci: 507 storage_budget kalıcıdır (senkron sırası sonsuz yeniden denemez), sunucu mesajı gösterilir', async () => {
  const { uploadMedia } = await import('../src/lib/media.ts');
  const fetch = async () => Response.json(
    { error: 'Ücretsiz depolama sınırına (9 GB) ulaşıldı. Yeni dosya eklemek için eski ekleri sil.', code: 'storage_budget' },
    { status: 507 },
  );
  const res = await uploadMedia(
    { id: 'img-budget-99', noteId: NOTE, kind: 'image', mime: 'image/png', name: 'a.png', blob: new Blob([png()], { type: 'image/png' }), fetch },
  );
  assert.equal(res.ok, false);
  assert.equal(res.retryable, false);
  assert.equal(res.code, 'storage_budget');
  assert.match(res.error, /9 GB/);
});

test('Yazıya dökme: R2 nesnesi kayıpsa (AI çağrılmadan) AI payı iade edilir', async () => {
  const t = await setup();
  assert.equal((await t.upload('audio-budget-03', 'audio/webm', webm(), 'audio')).status, 200);
  await t.r2.bucket.delete('audio-budget-03'); // D1 satırı var, R2 nesnesi yok
  const res = await t.raw('/api/media/audio-budget-03/transcribe', { method: 'POST', cookie: t.cookie });
  assert.equal(res.status, 404);
  assert.equal(t.aiCalls.length, 0);
  assert.equal(await t.counter(aiKey()), 0);
});
