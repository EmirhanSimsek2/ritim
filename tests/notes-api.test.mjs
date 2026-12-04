import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker from '../worker/index.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { memoryR2 } from './helpers/memory-r2.mjs';

const VALID_KEY = 'synthetic-test-key-with-sufficient-length-32-chars';
const KEY_HASH = createHash('sha256').update(VALID_KEY).digest('hex');

const makeNote = (id, patch = {}) => ({
  id, version: 1, createdAt: 1000, updatedAt: 1000, kind: 'note', title: 'Başlık',
  doc: { type: 'doc', content: [] }, text: '', space: null, inbox: true, tags: [],
  stage: null, priority: null, pinned: false, archived: false, bom: [], links: [], media: [],
  drawing: null, ...patch,
});

function setup() {
  const db = sqliteD1();
  const r2 = memoryR2();
  const env = {
    DB: db.DB, MEDIA: r2.bucket, LOGIN_KEY_HASH: KEY_HASH,
    ASSETS: { fetch() { throw Error('Unexpected asset request'); } },
  };
  async function call(path, { method = 'GET', body, cookie, origin = 'https://ritim.test' } = {}) {
    const headers = { 'CF-Connecting-IP': '203.0.113.10' };
    if (origin !== null) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await worker.fetch(
      new Request('https://ritim.test' + path, {
        method, headers,
        ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
      }),
      env,
    );
    return { status: response.status, data: await response.json() };
  }
  async function login() {
    const response = await worker.fetch(new Request('https://ritim.test/api/login', {
      method: 'POST', headers: { Origin: 'https://ritim.test', 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: VALID_KEY }),
    }), env);
    return response.headers.get('Set-Cookie').split(';')[0];
  }
  return { ...db, r2, call, login };
}

test('Not uçları: 401 oturumsuz, 403 yabancı Origin', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    for (const [path, method] of [
      ['/api/notes', 'GET'], ['/api/notes/n1/scene', 'GET'], ['/api/notes/n1', 'PUT'], ['/api/notes/n1?baseVersion=1', 'DELETE'],
    ]) {
      const res = await t.call(path, { method, body: method === 'PUT' ? {} : undefined });
      assert.equal(res.status, 401, `${method} ${path}`);
    }
    const body = { baseVersion: 0, note: makeNote('n1') };
    assert.equal((await t.call('/api/notes/n1', { method: 'PUT', cookie, body, origin: 'https://evil.test' })).status, 403);
    assert.equal((await t.call('/api/notes/n1', { method: 'PUT', cookie, body, origin: null })).status, 403);
    assert.equal((await t.call('/api/notes/n1?baseVersion=1', { method: 'DELETE', cookie, origin: 'https://evil.test' })).status, 403);
    assert.deepEqual((await t.call('/api/notes', { cookie })).data.notes, []);
  } finally { t.close(); }
});

test('Not uçları: ekleme, sürüm artışı, 409 güncel notu döner ve veriyi ezmez', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const put = (id, baseVersion, note, scene) =>
      t.call('/api/notes/' + id, { method: 'PUT', cookie, body: { baseVersion, note, ...(scene === undefined ? {} : { scene }) } });
    const created = await put('n1', 0, makeNote('n1', { title: 'İlk' }), { elements: [1] });
    assert.equal(created.status, 200);
    assert.equal(created.data.version, 1);
    // baseVersion=0 yalnız yoksa ekler.
    const dup = await put('n1', 0, makeNote('n1', { title: 'Kopya' }));
    assert.equal(dup.status, 409);
    assert.equal(dup.data.code, 'version_conflict');
    assert.equal(dup.data.note.title, 'İlk');
    const second = await put('n1', 1, makeNote('n1', { title: 'İkinci' }));
    assert.equal(second.data.version, 2);
    // Sahne gönderilmediyse korunur.
    assert.deepEqual((await t.call('/api/notes/n1/scene', { cookie })).data.scene, { elements: [1] });
    // Bayat sürüm 409 + sunucudaki not; veri değişmez.
    const stale = await put('n1', 1, makeNote('n1', { title: 'Bayat' }));
    assert.equal(stale.status, 409);
    assert.equal(stale.data.note.version, 2);
    assert.equal(stale.data.note.title, 'İkinci');
    // Sahne yeniden yazılabilir; null temizler.
    assert.equal((await put('n1', 2, makeNote('n1'), { elements: [2] })).data.version, 3);
    assert.deepEqual((await t.call('/api/notes/n1/scene', { cookie })).data.scene, { elements: [2] });
    assert.equal((await put('n1', 3, makeNote('n1'), null)).data.version, 4);
    assert.equal((await t.call('/api/notes/n1/scene', { cookie })).data.scene, null);
    // Var olmayan not için baseVersion>0 → 409 (note: null).
    const ghost = await put('ghost', 3, makeNote('ghost'));
    assert.equal(ghost.status, 409);
    assert.equal(ghost.data.note, null);
    assert.equal((await t.call('/api/notes/yok/scene', { cookie })).status, 404);
    const listed = (await t.call('/api/notes', { cookie })).data;
    assert.equal(listed.notes.length, 1);
    assert.equal(listed.notes[0].version, 4);
    assert.equal('scene' in listed.notes[0], false);
  } finally { t.close(); }
});

test('Not uçları: doğrulama 400, boyut 413', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const send = (id, body) => t.call('/api/notes/' + id, { method: 'PUT', cookie, body });
    assert.equal((await send('n1', '{bozuk')).status, 400);
    assert.equal((await send('n1', [])).status, 400);
    assert.equal((await send('n1', { baseVersion: -1, note: makeNote('n1') })).status, 400);
    assert.equal((await send('n1', { baseVersion: 'x', note: makeNote('n1') })).status, 400);
    const bad = await send('n1', { baseVersion: 0, note: makeNote('n1', { kind: 'bilinmeyen' }) });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.code, 'invalid_note');
    assert.equal((await send('n1', { baseVersion: 0, note: makeNote('baska') })).data.code, 'id_mismatch');
    assert.equal((await send('n1', { baseVersion: 0, note: makeNote('n1'), scene: [1] })).status, 400);
    assert.equal((await t.call('/api/notes?since=abc', { cookie })).status, 400);
    assert.equal((await t.call('/api/notes/n1?baseVersion=0', { method: 'DELETE', cookie })).status, 400);
    // Sahne 1.5 MB üstü → 413, gövde 1.8 MB üstü → 413.
    const bigScene = await send('n1', { baseVersion: 0, note: makeNote('n1'), scene: { data: 'x'.repeat(1_550_000) } });
    assert.equal(bigScene.status, 413);
    assert.equal(bigScene.data.code, 'scene_too_large');
    const bigBody = await send('n1', { baseVersion: 0, note: makeNote('n1'), scene: { data: 'x'.repeat(1_850_000) } });
    assert.equal(bigBody.status, 413);
    assert.equal(bigBody.data.code, 'too_large');
    assert.deepEqual((await t.call('/api/notes', { cookie })).data.notes, []);
  } finally { t.close(); }
});

test('Not uçları: since süzgeci, arşiv dahil; DELETE sürüm kilidi ve medya/R2 temizliği', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const put = (id, baseVersion, note) => t.call('/api/notes/' + id, { method: 'PUT', cookie, body: { baseVersion, note } });
    await put('a', 0, makeNote('a'));
    await put('b', 0, makeNote('b', { archived: true }));
    t.sqlite.prepare('UPDATE notes SET updated_at=? WHERE id=?').run(100, 'a');
    t.sqlite.prepare('UPDATE notes SET updated_at=? WHERE id=?').run(200, 'b');
    const all = (await t.call('/api/notes', { cookie })).data;
    assert.deepEqual(all.notes.map((n) => n.id), ['a', 'b']);
    assert.equal(all.more, false);
    assert.equal(all.cursor, 200);
    assert.equal(all.notes[1].archived, true);
    assert.deepEqual((await t.call('/api/notes?since=100', { cookie })).data.notes.map((n) => n.id), ['b']);

    t.sqlite.prepare('INSERT INTO media(id,note_id,kind,mime,bytes,created_at) VALUES(?,?,?,?,?,?)').run('media-0001', 'a', 'audio', 'audio/webm', 3, 1);
    t.sqlite.prepare('INSERT INTO media(id,note_id,kind,mime,bytes,created_at) VALUES(?,?,?,?,?,?)').run('media-0002', 'b', 'audio', 'audio/webm', 3, 1);
    await t.r2.bucket.put('media-0001', new Uint8Array([1, 2, 3]));
    await t.r2.bucket.put('media-0002', new Uint8Array([1, 2, 3]));

    const stale = await t.call('/api/notes/a?baseVersion=5', { method: 'DELETE', cookie });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.note.id, 'a');
    assert.equal(t.sqlite.prepare('SELECT COUNT(*) AS n FROM media').get().n, 2);
    assert.equal(t.r2.keys().length, 2);

    assert.equal((await t.call('/api/notes/a?baseVersion=1', { method: 'DELETE', cookie })).status, 200);
    assert.deepEqual(t.sqlite.prepare('SELECT id FROM media').all().map((r) => r.id), ['media-0002']);
    assert.deepEqual(t.r2.keys(), ['media-0002']);
    assert.equal((await t.call('/api/notes/a?baseVersion=1', { method: 'DELETE', cookie })).status, 404);
    assert.deepEqual((await t.call('/api/notes', { cookie })).data.notes.map((n) => n.id), ['b']);
  } finally { t.close(); }
});

test('Not uçları: 500 sayfa sınırı ve imleç, aynı zaman damgası atlanmaz', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const insert = t.sqlite.prepare('INSERT INTO notes(id,version,updated_at,archived,payload) VALUES(?,?,?,?,?)');
    for (let i = 0; i < 502; i++) {
      const id = 'n' + String(i).padStart(4, '0');
      insert.run(id, 1, 1000 + Math.floor(i / 2), 0, JSON.stringify(makeNote(id)));
    }
    const seen = [];
    let since = 0, pages = 0;
    for (;;) {
      const page = (await t.call('/api/notes?since=' + since, { cookie })).data;
      assert.ok(page.notes.length <= 500);
      seen.push(...page.notes.map((n) => n.id));
      pages++;
      if (!page.more) break;
      since = page.cursor;
    }
    assert.equal(pages, 2);
    assert.equal(new Set(seen).size, 502);
  } finally { t.close(); }
});

test('Not uçları: aynı updated_at değerini paylaşan 500+ not bileşik imleçle eksiksiz sayfalanır', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const insert = t.sqlite.prepare('INSERT INTO notes(id,version,updated_at,archived,payload) VALUES(?,?,?,?,?)');
    t.sqlite.exec('BEGIN');
    for (let i = 0; i < 3; i++) {
      const id = 'a' + i;
      insert.run(id, 1, 4000, 0, JSON.stringify(makeNote(id)));
    }
    for (let i = 0; i < 1050; i++) {
      const id = 'b' + String(i).padStart(4, '0');
      insert.run(id, 1, 5000, 0, JSON.stringify(makeNote(id)));
    }
    for (let i = 0; i < 2; i++) {
      const id = 'c' + i;
      insert.run(id, 1, 6000, 0, JSON.stringify(makeNote(id)));
    }
    t.sqlite.exec('COMMIT');

    const seen = [];
    let since = 0, afterId = null, pages = 0;
    for (;;) {
      const query = afterId === null
        ? '/api/notes?since=' + since
        : `/api/notes?since=${since}&afterId=${encodeURIComponent(afterId)}`;
      const res = await t.call(query, { cookie });
      assert.equal(res.status, 200);
      const page = res.data;
      assert.ok(page.notes.length <= 500);
      seen.push(...page.notes.map((n) => n.id));
      pages++;
      if (!page.more) break;
      since = page.cursor;
      afterId = page.cursorId;
      assert.ok(typeof afterId === 'string' && afterId.length > 0);
    }
    assert.equal(pages, 4);
    assert.equal(seen.length, 1055);
    assert.equal(new Set(seen).size, 1055);

    assert.equal((await t.call('/api/notes?afterId=b0000', { cookie })).status, 400);
    assert.equal((await t.call('/api/notes?since=5000&afterId=', { cookie })).status, 400);
    assert.equal((await t.call('/api/notes?since=5000&afterId=' + 'x'.repeat(101), { cookie })).status, 400);
  } finally { t.close(); }
});
