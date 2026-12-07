import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker from '../worker/index.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { memoryR2 } from './helpers/memory-r2.mjs';

const VALID_KEY = 'synthetic-test-key-with-sufficient-length-32-chars';
const KEY_HASH = createHash('sha256').update(VALID_KEY).digest('hex');
const NOTE = 'note-ai-1';
const AUDIO = 'audio-ai-0001';

const makeNote = (id) => ({
  id, version: 1, createdAt: 1000, updatedAt: 1000, kind: 'note', title: 'Başlık',
  doc: { type: 'doc', content: [] }, text: '', space: null, inbox: true, tags: [],
  stage: null, priority: null, pinned: false, archived: false, bom: [], links: [], media: [],
  drawing: null,
});

const webm = (size = 64) => {
  const out = new Uint8Array(size);
  out.set([0x1a, 0x45, 0xdf, 0xa3]);
  return out;
};

function fakeAI(handlers = {}) {
  const calls = [];
  return {
    calls,
    async run(model, input) {
      calls.push({ model, input });
      if (handlers[model]) return handlers[model](input);
      if (model === '@cf/openai/whisper-large-v3-turbo') return { text: ' Merhaba dünya ' };
      return { response: '- Birinci\n* İkinci\n3. Üçüncü\n- Dördüncü' };
    },
  };
}

async function setup({ ai, withMedia = true } = {}) {
  const db = sqliteD1();
  const r2 = memoryR2();
  const env = {
    DB: db.DB, LOGIN_KEY_HASH: KEY_HASH,
    ASSETS: { fetch() { throw Error('Unexpected asset request'); } },
    ...(withMedia ? { MEDIA: r2.bucket } : {}),
    ...(ai ? { AI: ai } : {}),
  };
  const raw = (path, { method = 'POST', body, cookie, headers = {} } = {}) => {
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
  const upload = (id, mime, body, kind = 'audio') =>
    raw(`/api/media/${id}?note=${NOTE}&kind=${kind}`, {
      method: 'PUT', cookie, body, headers: { 'Content-Type': mime },
    });
  return { env, raw, cookie, upload };
}

test('Yazıya dök: 401 oturumsuz', async () => {
  const t = await setup({ ai: fakeAI() });
  assert.equal((await t.raw(`/api/media/${AUDIO}/transcribe`)).status, 401);
});

test('Yazıya dök: AI binding yoksa 501 ai_unavailable', async () => {
  const t = await setup();
  const res = await t.raw(`/api/media/${AUDIO}/transcribe`, { cookie: t.cookie });
  assert.equal(res.status, 501);
  assert.equal((await res.json()).code, 'ai_unavailable');
});

test('Yazıya dök: başarılı akış — Whisper + Llama, akışla base64 doğru kodlanır ve en çok 3 madde döner', async () => {
  const ai = fakeAI();
  const t = await setup({ ai });
  const payload = webm(70_001);
  for (let i = 4; i < payload.length; i++) payload[i] = (i * 31) % 256;
  assert.equal((await t.upload(AUDIO, 'audio/webm', payload)).status, 200);
  const res = await t.raw(`/api/media/${AUDIO}/transcribe?lang=tr`, { cookie: t.cookie });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.transcript, 'Merhaba dünya');
  assert.deepEqual(data.summary, ['Birinci', 'İkinci', 'Üçüncü']);
  assert.equal(ai.calls.length, 2);
  assert.equal(ai.calls[0].model, '@cf/openai/whisper-large-v3-turbo');
  assert.equal(typeof ai.calls[0].input.audio, 'string');
  assert.deepEqual(new Uint8Array(Buffer.from(ai.calls[0].input.audio, 'base64')), payload);
  assert.equal(ai.calls[1].model, '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  assert.match(ai.calls[1].input.messages[0].content, /Türkçe/);
});

test('Yazıya dök: Llama özet hatası başarılı Whisper transkriptini düşürmez', async () => {
  const ai = fakeAI({
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast': () => {
      throw new Error('llama transient failure');
    },
  });
  const t = await setup({ ai });
  await t.upload(AUDIO, 'audio/webm', webm());
  const res = await t.raw(`/api/media/${AUDIO}/transcribe?lang=tr`, { cookie: t.cookie });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(data, { ok: true, transcript: 'Merhaba dünya', summary: [] });
});

test('Yazıya dök: lang=en İngilizce özet isteği gönderir', async () => {
  const ai = fakeAI();
  const t = await setup({ ai });
  await t.upload(AUDIO, 'audio/webm', webm());
  const res = await t.raw(`/api/media/${AUDIO}/transcribe?lang=en`, { cookie: t.cookie });
  assert.equal(res.status, 200);
  assert.match(ai.calls[1].input.messages[0].content, /English/);
});

test('Yazıya dök: boş transkript özet çağrısı yapmaz', async () => {
  const ai = fakeAI({ '@cf/openai/whisper-large-v3-turbo': () => ({ text: '  ' }) });
  const t = await setup({ ai });
  await t.upload(AUDIO, 'audio/webm', webm());
  const data = await (await t.raw(`/api/media/${AUDIO}/transcribe`, { cookie: t.cookie })).json();
  assert.deepEqual(data, { ok: true, transcript: '', summary: [] });
  assert.equal(ai.calls.length, 1);
});

test('Yazıya dök: kota hatası → 429 ai_quota', async () => {
  const ai = fakeAI({
    '@cf/openai/whisper-large-v3-turbo': () => {
      throw new Error('4006: you have used up your daily free allocation of 10,000 neurons');
    },
  });
  const t = await setup({ ai });
  await t.upload(AUDIO, 'audio/webm', webm());
  const res = await t.raw(`/api/media/${AUDIO}/transcribe`, { cookie: t.cookie });
  assert.equal(res.status, 429);
  assert.equal((await res.json()).code, 'ai_quota');
});

test('Yazıya dök: diğer AI hataları → 502 ai_failed', async () => {
  const ai = fakeAI({
    '@cf/openai/whisper-large-v3-turbo': () => { throw new Error('boom'); },
  });
  const t = await setup({ ai });
  await t.upload(AUDIO, 'audio/webm', webm());
  const res = await t.raw(`/api/media/${AUDIO}/transcribe`, { cookie: t.cookie });
  assert.equal(res.status, 502);
  assert.equal((await res.json()).code, 'ai_failed');
});

test('Yazıya dök: olmayan medya 404, ses olmayan 415, geçersiz kimlik 400', async () => {
  const ai = fakeAI();
  const t = await setup({ ai });
  assert.equal((await t.raw(`/api/media/${AUDIO}/transcribe`, { cookie: t.cookie })).status, 404);
  const png = new Uint8Array(32);
  png.set([0x89, 0x50, 0x4e, 0x47]);
  assert.equal((await t.upload('image-ai-0001', 'image/png', png, 'image')).status, 200);
  assert.equal((await t.raw('/api/media/image-ai-0001/transcribe', { cookie: t.cookie })).status, 415);
  assert.equal((await t.raw('/api/media/BAD/transcribe', { cookie: t.cookie })).status, 400);
  assert.equal(ai.calls.length, 0);
});

test('Yazıya dök: 15 MB üstü kayıt Workers AI için 413 (AI çağrılmaz)', async () => {
  const ai = fakeAI();
  const t = await setup({ ai });
  await t.upload(AUDIO, 'audio/webm', webm());
  await t.env.DB.prepare('UPDATE media SET bytes=? WHERE id=?').bind(16 * 1024 * 1024, AUDIO).run();
  const res = await t.raw(`/api/media/${AUDIO}/transcribe`, { cookie: t.cookie });
  assert.equal(res.status, 413);
  assert.equal(ai.calls.length, 0);
});

test('Yazıya dök: GET yöntemi bu uca düşmez (AI çağrılmaz)', async () => {
  const ai = fakeAI();
  const t = await setup({ ai });
  const res = await t.raw(`/api/media/${AUDIO}/transcribe`, { method: 'GET', cookie: t.cookie });
  assert.notEqual(res.status, 200);
  assert.equal(ai.calls.length, 0);
});
