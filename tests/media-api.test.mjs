import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker from '../worker/index.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { memoryR2 } from './helpers/memory-r2.mjs';

const VALID_KEY = 'synthetic-test-key-with-sufficient-length-32-chars';
const KEY_HASH = createHash('sha256').update(VALID_KEY).digest('hex');
const NOTE = 'note-media-1';

const makeNote = (id) => ({
  id, version: 1, createdAt: 1000, updatedAt: 1000, kind: 'note', title: 'Başlık',
  doc: { type: 'doc', content: [] }, text: '', space: null, inbox: true, tags: [],
  stage: null, priority: null, pinned: false, archived: false, bom: [], links: [], media: [],
  drawing: null,
});

const MAGIC = {
  'audio/webm': [0x1a, 0x45, 0xdf, 0xa3],
  'audio/ogg': [...Buffer.from('OggS')],
  'audio/mp4': [0, 0, 0, 0x20, ...Buffer.from('ftyp')],
  'audio/mpeg': [...Buffer.from('ID3')],
  'audio/wav': [...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WAVE')],
  'image/jpeg': [0xff, 0xd8, 0xff, 0xe0],
  'image/png': [0x89, 0x50, 0x4e, 0x47],
  'image/webp': [...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBP')],
  'application/pdf': [...Buffer.from('%PDF-1.7')],
};
const sample = (mime, size = 64) => {
  const out = new Uint8Array(size);
  out.set(MAGIC[mime]);
  for (let i = MAGIC[mime].length; i < size; i++) out[i] = i % 251;
  return out;
};

function setup({ withMedia = true } = {}) {
  const db = sqliteD1();
  const r2 = memoryR2();
  const env = {
    DB: db.DB, LOGIN_KEY_HASH: KEY_HASH,
    ASSETS: { fetch() { throw Error('Unexpected asset request'); } },
    ...(withMedia ? { MEDIA: r2.bucket } : {}),
  };
  async function raw(path, { method = 'GET', body, cookie, origin = 'https://ritim.test', headers = {} } = {}) {
    const h = { 'CF-Connecting-IP': '203.0.113.10', ...headers };
    if (origin !== null) h.Origin = origin;
    if (cookie) h.Cookie = cookie;
    return worker.fetch(new Request('https://ritim.test' + path, { method, headers: h, body }), env);
  }
  async function login() {
    const response = await worker.fetch(new Request('https://ritim.test/api/login', {
      method: 'POST', headers: { Origin: 'https://ritim.test', 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: VALID_KEY }),
    }), env);
    return response.headers.get('Set-Cookie').split(';')[0];
  }
  async function withNote(cookie, id = NOTE) {
    const res = await raw(`/api/notes/${id}`, {
      method: 'PUT', cookie, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseVersion: 0, note: makeNote(id) }),
    });
    assert.equal(res.status, 200);
  }
  const upload = (cookie, id, mime, body, query = {}) => {
    const kind = mime.split('/')[0] === 'application' ? 'pdf' : mime.split('/')[0];
    const q = new URLSearchParams({ note: NOTE, kind, ...query });
    return raw(`/api/media/${id}?${q}`, { method: 'PUT', cookie, body, headers: { 'Content-Type': mime } });
  };
  return { ...db, r2, env, raw, login, withNote, upload };
}

test('Medya: 401 oturumsuz, 403 yabancı Origin', async () => {
  const t = setup();
  assert.equal((await t.raw('/api/media/abcdefgh')).status, 401);
  const cookie = await t.login();
  const res = await t.raw('/api/media/abcdefgh?note=x&kind=audio', {
    method: 'PUT', cookie, origin: 'https://evil.test', body: sample('audio/webm'),
    headers: { 'Content-Type': 'audio/webm' },
  });
  assert.equal(res.status, 403);
  assert.equal(t.r2.calls.put, 0);
});

test('Medya: MEDIA binding yoksa 503 media_unavailable', async () => {
  const t = setup({ withMedia: false });
  const cookie = await t.login();
  for (const method of ['GET', 'DELETE']) {
    const res = await t.raw('/api/media/abcdefgh', { method, cookie });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).code, 'media_unavailable');
  }
  const res = await t.upload(cookie, 'abcdefgh', 'audio/webm', sample('audio/webm'));
  assert.equal(res.status, 503);
  // Metin notları çalışmaya devam eder.
  await t.withNote(cookie);
});

test('Medya: tüm izinli MIME türleri yüklenir ve okunur; parametreli MIME kabul', async () => {
  const t = setup();
  const cookie = await t.login();
  await t.withNote(cookie);
  let n = 0;
  for (const mime of Object.keys(MAGIC)) {
    const id = `media-${String(++n).padStart(4, '0')}`;
    const data = sample(mime);
    const sent = mime === 'audio/webm' ? 'audio/webm;codecs=opus' : mime;
    const res = await t.upload(cookie, id, sent, data, { name: 'Toplantı kaydı (1).bin' });
    assert.equal(res.status, 200, mime);
    const got = await t.raw(`/api/media/${id}`, { cookie });
    assert.equal(got.status, 200);
    assert.equal(got.headers.get('Content-Type'), mime);
    assert.equal(got.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(got.headers.get('Cache-Control'), 'private, max-age=31536000, immutable');
    assert.match(got.headers.get('Content-Disposition'), /^inline; filename\*=UTF-8''Toplant%C4%B1/);
    assert.ok(!got.headers.get('Content-Disposition').includes('('));
    assert.deepEqual(new Uint8Array(await got.arrayBuffer()), data);
    if (mime === 'application/pdf') assert.equal(got.headers.get('Content-Security-Policy'), 'sandbox');
    else assert.equal(got.headers.get('Content-Security-Policy'), null);
  }
});

test('Medya: beyaz liste dışı MIME ve magic uyuşmazlığı 415', async () => {
  const t = setup();
  const cookie = await t.login();
  await t.withNote(cookie);
  const svg = await t.raw(`/api/media/abcdefgh?note=${NOTE}&kind=image`, {
    method: 'PUT', cookie, body: '<svg/>', headers: { 'Content-Type': 'image/svg+xml' },
  });
  assert.equal(svg.status, 415);
  // MIME png ama gövde jpeg
  const mismatch = await t.upload(cookie, 'abcdefgh', 'image/png', sample('image/jpeg'));
  assert.equal(mismatch.status, 415);
  assert.equal((await mismatch.json()).code, 'content_mismatch');
  // kind ile MIME uyuşmuyor
  const kindMismatch = await t.raw(`/api/media/abcdefgh?note=${NOTE}&kind=pdf`, {
    method: 'PUT', cookie, body: sample('image/png'), headers: { 'Content-Type': 'image/png' },
  });
  assert.equal(kindMismatch.status, 415);
  // RIFF var ama WEBP yerine WAVE
  assert.equal((await t.upload(cookie, 'abcdefgh', 'image/webp', sample('audio/wav'))).status, 415);
  assert.equal(t.r2.calls.put, 0);
});

test('Medya: geçersiz id/kind/not 400, olmayan not 404', async () => {
  const t = setup();
  const cookie = await t.login();
  await t.withNote(cookie);
  for (const id of ['short', 'UPPERCASE1', 'a'.repeat(65)])
    assert.equal((await t.upload(cookie, id, 'audio/webm', sample('audio/webm'))).status, 400, id);
  const badKind = await t.raw(`/api/media/abcdefgh?note=${NOTE}&kind=video`, {
    method: 'PUT', cookie, body: sample('audio/webm'), headers: { 'Content-Type': 'audio/webm' },
  });
  assert.equal(badKind.status, 400);
  const noNote = await t.raw('/api/media/abcdefgh?kind=audio', {
    method: 'PUT', cookie, body: sample('audio/webm'), headers: { 'Content-Type': 'audio/webm' },
  });
  assert.equal(noNote.status, 400);
  const missing = await t.raw('/api/media/abcdefgh?note=yok-boyle-not&kind=audio', {
    method: 'PUT', cookie, body: sample('audio/webm'), headers: { 'Content-Type': 'audio/webm' },
  });
  assert.equal(missing.status, 404);
  assert.equal(t.r2.calls.put, 0);
});

test('Medya: boyut sınırları 413 (görsel 10 MB, ses 25 MB, PDF 20 MB)', async () => {
  const t = setup();
  const cookie = await t.login();
  await t.withNote(cookie);
  const MB = 1024 * 1024;
  for (const [mime, limit] of [['image/png', 10 * MB], ['audio/webm', 25 * MB], ['application/pdf', 20 * MB]]) {
    const over = await t.upload(cookie, 'abcdefgh', mime, sample(mime, limit + 1));
    assert.equal(over.status, 413, mime);
  }
  assert.equal(t.r2.calls.put, 0);
  // Sınırdaki dosya kabul edilir.
  assert.equal((await t.upload(cookie, 'abcdefgh', 'image/png', sample('image/png', 10 * MB))).status, 200);
});

test('Medya: aynı id idempotent (aynı boyut 200), farklı içerik 409 ve üzerine yazmaz', async () => {
  const t = setup();
  const cookie = await t.login();
  await t.withNote(cookie);
  const first = sample('audio/webm', 100);
  assert.equal((await t.upload(cookie, 'abcdefgh', 'audio/webm', first)).status, 200);
  assert.equal(t.r2.calls.put, 1);
  assert.equal((await t.upload(cookie, 'abcdefgh', 'audio/webm', first)).status, 200);
  assert.equal(t.r2.calls.put, 1);
  const other = await t.upload(cookie, 'abcdefgh', 'audio/webm', sample('audio/webm', 200));
  assert.equal(other.status, 409);
  const got = await t.raw('/api/media/abcdefgh', { cookie });
  assert.deepEqual(new Uint8Array(await got.arrayBuffer()), first);
});

test('Medya: Range istekleri 206/416', async () => {
  const t = setup();
  const cookie = await t.login();
  await t.withNote(cookie);
  const data = sample('audio/ogg', 1000);
  await t.upload(cookie, 'abcdefgh', 'audio/ogg', data);
  const range = async (value) => t.raw('/api/media/abcdefgh', { cookie, headers: { Range: value } });

  let res = await range('bytes=10-19');
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('Content-Range'), 'bytes 10-19/1000');
  assert.equal(res.headers.get('Content-Length'), '10');
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), data.slice(10, 20));

  res = await range('bytes=990-');
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('Content-Range'), 'bytes 990-999/1000');

  res = await range('bytes=-5');
  assert.equal(res.status, 206);
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), data.slice(995));

  res = await range('bytes=900-5000'); // uç kırpılır
  assert.equal(res.headers.get('Content-Range'), 'bytes 900-999/1000');

  res = await range('bytes=1000-');
  assert.equal(res.status, 416);
  assert.equal(res.headers.get('Content-Range'), 'bytes */1000');
  assert.equal((await range('bytes=20-10')).status, 416);

  const full = await t.raw('/api/media/abcdefgh', { cookie });
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('Accept-Ranges'), 'bytes');
});

test('Medya: GET/DELETE olmayan kayıt 404; DELETE R2 ve D1 satırını siler', async () => {
  const t = setup();
  const cookie = await t.login();
  await t.withNote(cookie);
  assert.equal((await t.raw('/api/media/abcdefgh', { cookie })).status, 404);
  assert.equal((await t.raw('/api/media/abcdefgh', { method: 'DELETE', cookie })).status, 404);
  await t.upload(cookie, 'abcdefgh', 'image/png', sample('image/png'));
  assert.deepEqual(t.r2.keys(), ['abcdefgh']);
  assert.equal((await t.raw('/api/media/abcdefgh', { method: 'DELETE', cookie })).status, 200);
  assert.deepEqual(t.r2.keys(), []);
  assert.equal((await t.raw('/api/media/abcdefgh', { cookie })).status, 404);
});

test('Medya: not silinince medya da silinir', async () => {
  const t = setup();
  const cookie = await t.login();
  await t.withNote(cookie);
  await t.upload(cookie, 'abcdefgh', 'image/png', sample('image/png'));
  const res = await t.raw(`/api/notes/${NOTE}?baseVersion=1`, { method: 'DELETE', cookie });
  assert.equal(res.status, 200);
  assert.deepEqual(t.r2.keys(), []);
  assert.equal((await t.raw('/api/media/abcdefgh', { cookie })).status, 404);
});
