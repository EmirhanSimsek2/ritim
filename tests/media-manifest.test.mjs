import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker from '../worker/index.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { memoryR2 } from './helpers/memory-r2.mjs';

const VALID_KEY = 'synthetic-test-key-with-sufficient-length-32-chars';
const KEY_HASH = createHash('sha256').update(VALID_KEY).digest('hex');
const ORIGIN = 'https://ritim.test';
const PATH = '/api/backup/media-manifest';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);

const makeNote = (id) => ({
  id, version: 1, createdAt: 1000, updatedAt: 1000, kind: 'note', title: 'Başlık',
  doc: { type: 'doc', content: [] }, text: '', space: null, inbox: true, tags: [],
  stage: null, priority: null, pinned: false, archived: false, bom: [], links: [], media: [],
  drawing: null,
});

function setup() {
  const db = sqliteD1();
  const r2 = memoryR2();
  const env = {
    DB: db.DB, MEDIA: r2.bucket, LOGIN_KEY_HASH: KEY_HASH,
    ASSETS: { fetch() { throw Error('Unexpected asset request'); } },
  };
  const raw = (path, { method = 'GET', body, cookie, headers = {} } = {}) => {
    const h = { 'CF-Connecting-IP': '203.0.113.20', Origin: ORIGIN, ...headers };
    if (cookie) h.Cookie = cookie;
    return worker.fetch(new Request(ORIGIN + path, { method, headers: h, body }), env);
  };
  async function login() {
    const res = await raw('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: VALID_KEY }),
    });
    return res.headers.get('Set-Cookie').split(';')[0];
  }
  return { ...db, r2, env, raw, login };
}

test('Medya manifesti: oturumsuz ve cihaz anahtarıyla 401', async () => {
  const t = setup();
  const anon = await t.raw(PATH);
  assert.equal(anon.status, 401);
  assert.equal((await anon.json()).code, 'session_expired');

  // Okuma kapsamlı cihaz anahtarı bile kabul edilmez: tam medya listesi yalnız oturum çereziyle okunur.
  const cookie = await t.login();
  const created = await t.raw('/api/devices', {
    method: 'POST', cookie, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'MCP', scopes: ['mcp-read'] }),
  });
  const { token } = await created.json();
  assert.match(token, /^[a-f0-9]{64}$/);
  const bearer = await t.raw(PATH, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(bearer.status, 401);

  const forged = await t.raw(PATH, { cookie: 'ritim_session=' + 'a'.repeat(64) });
  assert.equal(forged.status, 401);
});

test('Medya manifesti: boş durumda boş listeler ve sıfır toplam', async () => {
  const t = setup();
  const cookie = await t.login();
  t.resetQueries();
  const res = await t.raw(PATH, { cookie });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'no-store, private');
  const body = await res.json();
  assert.equal(body.version, 1);
  assert.equal(typeof body.generatedAt, 'number');
  assert.deepEqual(body.media, []);
  assert.deepEqual(body.coursePhotos, []);
  assert.deepEqual(body.totals, { media: { count: 0, bytes: 0 }, coursePhotos: { count: 0, bytes: 0 } });
  // Oturum kontrolü (1) + tek batch (1): liste boyutundan bağımsız sabit D1 çağrısı.
  assert.equal(t.metrics.queries, 2);
  assert.equal(t.r2.store.size, 0);
});

test('Medya manifesti: not medyası ve ders fotoğrafları tek yanıtta, indirme yollarıyla', async () => {
  const t = setup();
  const cookie = await t.login();
  const putNote = await t.raw('/api/notes/note-a', {
    method: 'PUT', cookie, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseVersion: 0, note: makeNote('note-a') }),
  });
  assert.equal(putNote.status, 200);
  const pdf = new Uint8Array([...Buffer.from('%PDF-1.7'), 1, 2, 3, 4]);
  const upMedia = await t.raw('/api/media/media-0001?note=note-a&kind=pdf', {
    method: 'PUT', cookie, body: pdf, headers: { 'Content-Type': 'application/pdf' },
  });
  assert.equal(upMedia.status, 200);
  const q = new URLSearchParams({
    id: 'photo-0001', courseId: 'MATH101', termId: 'fall-2026', week: '3', takenDate: '2026-10-01', caption: 'Tahta',
  });
  const upPhoto = await t.raw(`/api/course-photos?${q}`, {
    method: 'POST', cookie, body: JPEG, headers: { 'Content-Type': 'image/jpeg' },
  });
  assert.equal(upPhoto.status, 200);

  const res = await t.raw(PATH, { cookie });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.media.length, 1);
  assert.deepEqual(
    { ...body.media[0], createdAt: 0 },
    { id: 'media-0001', noteId: 'note-a', kind: 'pdf', mime: 'application/pdf', bytes: pdf.byteLength, createdAt: 0, path: '/api/media/media-0001' },
  );
  assert.equal(body.coursePhotos.length, 1);
  const photo = body.coursePhotos[0];
  assert.deepEqual(
    { ...photo, createdAt: 0 },
    {
      id: 'photo-0001', courseId: 'MATH101', termId: 'fall-2026', week: 3, takenDate: '2026-10-01',
      mime: 'image/jpeg', bytes: JPEG.byteLength, caption: 'Tahta', createdAt: 0, path: '/api/course-photos/photo-0001/file',
    },
  );
  assert.equal('r2_key' in photo || 'r2Key' in photo, false, 'iç R2 anahtarı sızmamalı');
  assert.deepEqual(body.totals, {
    media: { count: 1, bytes: pdf.byteLength },
    coursePhotos: { count: 1, bytes: JPEG.byteLength },
  });

  // Listedeki yollar mevcut oturumlu indirme uçlarıyla birebir çalışır.
  const fileA = await t.raw(body.media[0].path, { cookie });
  assert.equal(fileA.status, 200);
  assert.deepEqual(new Uint8Array(await fileA.arrayBuffer()), pdf);
  const fileB = await t.raw(photo.path, { cookie });
  assert.equal(fileB.status, 200);
  assert.deepEqual(new Uint8Array(await fileB.arrayBuffer()), JPEG);
});

test('Medya manifesti: salt-okunur, GET dışı yöntemler 404', async () => {
  const t = setup();
  const cookie = await t.login();
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const res = await t.raw(PATH, { method, cookie, headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 404, method);
  }
});
