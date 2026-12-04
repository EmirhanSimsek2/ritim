import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker from '../worker/index.ts';
import { sqliteD1 } from './helpers/sqlite-d1.mjs';
import { prepareImport, parseBackupInventory } from '../src/lib/import-backup.ts';
import { initialState, stateSchema } from '../src/lib/model.ts';

const VALID_KEY = 'synthetic-test-key-with-sufficient-length-32-chars';
const KEY_HASH = createHash('sha256').update(VALID_KEY).digest('hex');

const makeItem = (id, patch = {}) => ({
  id, name: 'Arduino Uno', category: 'Mikrodenetleyici', spec: 'ATmega328P',
  quantity: 3, createdAt: 1000, updatedAt: 1000, version: 1, ...patch,
});

function setup() {
  const db = sqliteD1();
  const env = { DB: db.DB, LOGIN_KEY_HASH: KEY_HASH, ASSETS: { fetch() { throw Error('Unexpected asset request'); } } };
  async function call(path, { method = 'GET', body, cookie, origin = 'https://ritim.test' } = {}) {
    const headers = { 'CF-Connecting-IP': '203.0.113.10' };
    if (origin !== null) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await worker.fetch(new Request('https://ritim.test' + path, {
      method, headers,
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    }), env);
    return { status: response.status, data: await response.json() };
  }
  async function login() {
    const response = await worker.fetch(new Request('https://ritim.test/api/login', {
      method: 'POST', headers: { Origin: 'https://ritim.test', 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: VALID_KEY }),
    }), env);
    return response.headers.get('Set-Cookie').split(';')[0];
  }
  return { ...db, call, login };
}

test('Envanter uçları: 401 oturumsuz, 403 yabancı Origin', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    for (const [path, method] of [
      ['/api/inventory', 'GET'], ['/api/inventory/p1', 'PUT'], ['/api/inventory/p1?baseVersion=1', 'DELETE'],
    ]) {
      const res = await t.call(path, { method, body: method === 'PUT' ? {} : undefined });
      assert.equal(res.status, 401, `${method} ${path}`);
    }
    const body = { baseVersion: 0, item: makeItem('p1') };
    assert.equal((await t.call('/api/inventory/p1', { method: 'PUT', cookie, body, origin: 'https://evil.test' })).status, 403);
    assert.equal((await t.call('/api/inventory/p1', { method: 'PUT', cookie, body, origin: null })).status, 403);
    assert.equal((await t.call('/api/inventory/p1?baseVersion=1', { method: 'DELETE', cookie, origin: 'https://evil.test' })).status, 403);
    assert.deepEqual((await t.call('/api/inventory', { cookie })).data.items, []);
  } finally { t.close(); }
});

test('Envanter uçları: ekleme, sürüm artışı ve listeleme', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const put = (id, baseVersion, item) => t.call('/api/inventory/' + id, { method: 'PUT', cookie, body: { baseVersion, item } });
    const created = await put('p1', 0, makeItem('p1'));
    assert.equal(created.status, 200);
    assert.equal(created.data.version, 1);
    const updated = await put('p1', 1, makeItem('p1', { quantity: 7 }));
    assert.equal(updated.status, 200);
    assert.equal(updated.data.version, 2);
    const list = (await t.call('/api/inventory', { cookie })).data.items;
    assert.equal(list.length, 1);
    assert.equal(list[0].quantity, 7);
    assert.equal(list[0].version, 2);
    assert.equal(list[0].updatedAt, updated.data.updatedAt);
    // İstemcinin gönderdiği sürüm/zaman yok sayılır: sütunlar tek doğruluk kaynağıdır.
    const forged = await put('p2', 0, makeItem('p2', { version: 99, updatedAt: 5 }));
    assert.equal(forged.data.version, 1);
    const p2 = (await t.call('/api/inventory', { cookie })).data.items.find((i) => i.id === 'p2');
    assert.equal(p2.version, 1);
    assert.notEqual(p2.updatedAt, 5);
  } finally { t.close(); }
});

test('Envanter uçları: baseVersion=0 yalnız yoksa ekler; eski sürüm 409 ve güncel kaydı döner', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const put = (id, baseVersion, item) => t.call('/api/inventory/' + id, { method: 'PUT', cookie, body: { baseVersion, item } });
    assert.equal((await put('p1', 0, makeItem('p1', { name: 'İlk' }))).status, 200);
    const dup = await put('p1', 0, makeItem('p1', { name: 'Kopya' }));
    assert.equal(dup.status, 409);
    assert.equal(dup.data.code, 'version_conflict');
    assert.equal(dup.data.item.name, 'İlk');
    assert.equal((await put('p1', 1, makeItem('p1', { name: 'İkinci' }))).status, 200);
    const stale = await put('p1', 1, makeItem('p1', { name: 'Eski sürümden' }));
    assert.equal(stale.status, 409);
    assert.equal(stale.data.item.name, 'İkinci');
    assert.equal(stale.data.item.version, 2);
    // Var olmayan kayda sürümle güncelleme de 409 (item: null).
    const missing = await put('yok', 3, makeItem('yok'));
    assert.equal(missing.status, 409);
    assert.equal(missing.data.item, null);
    assert.equal((await t.call('/api/inventory', { cookie })).data.items[0].name, 'İkinci');
  } finally { t.close(); }
});

test('Envanter uçları: geçersiz istekler 400/413 ve veri yazılmaz', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const send = (path, body) => t.call(path, { method: 'PUT', cookie, body });
    assert.equal((await send('/api/inventory/p1', '{bozuk')).data.code, 'invalid_json');
    assert.equal((await send('/api/inventory/p1', '[]')).data.code, 'invalid_request');
    assert.equal((await send('/api/inventory/p1', { item: makeItem('p1') })).data.code, 'invalid_version');
    assert.equal((await send('/api/inventory/p1', { baseVersion: -1, item: makeItem('p1') })).data.code, 'invalid_version');
    assert.equal((await send('/api/inventory/p1', { baseVersion: 0, item: makeItem('p1', { quantity: -1 }) })).data.code, 'invalid_item');
    assert.equal((await send('/api/inventory/p1', { baseVersion: 0, item: makeItem('p1', { name: '' }) })).data.code, 'invalid_item');
    assert.equal((await send('/api/inventory/p1', { baseVersion: 0, item: makeItem('p9') })).data.code, 'id_mismatch');
    assert.equal((await send('/api/inventory/p1', { baseVersion: 0, item: makeItem('p1', { spec: 'x'.repeat(30000) }) })).status, 413);
    assert.deepEqual((await t.call('/api/inventory', { cookie })).data.items, []);
    assert.equal((await t.call('/api/inventory/p1', { method: 'POST', cookie, body: {} })).status, 404);
    assert.equal((await t.call('/api/inventory/' + 'a'.repeat(101), { method: 'PUT', cookie, body: {} })).status, 404);
  } finally { t.close(); }
});

test('Envanter uçları: DELETE sürüm kilidi, 404 ve geçersiz sürüm', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const put = (id, baseVersion, item) => t.call('/api/inventory/' + id, { method: 'PUT', cookie, body: { baseVersion, item } });
    const del = (path) => t.call(path, { method: 'DELETE', cookie });
    await put('p1', 0, makeItem('p1'));
    await put('p1', 1, makeItem('p1', { quantity: 9 }));
    assert.equal((await del('/api/inventory/p1')).data.code, 'invalid_version');
    assert.equal((await del('/api/inventory/p1?baseVersion=0')).data.code, 'invalid_version');
    assert.equal((await del('/api/inventory/p1?baseVersion=abc')).data.code, 'invalid_version');
    const stale = await del('/api/inventory/p1?baseVersion=1');
    assert.equal(stale.status, 409);
    assert.equal(stale.data.item.quantity, 9);
    assert.equal((await t.call('/api/inventory', { cookie })).data.items.length, 1);
    assert.equal((await del('/api/inventory/p1?baseVersion=2')).status, 200);
    assert.equal((await del('/api/inventory/p1?baseVersion=2')).status, 404);
    assert.deepEqual((await t.call('/api/inventory', { cookie })).data.items, []);
  } finally { t.close(); }
});

test('Envanter uçları: GET en fazla 5000 parça döner, dolu envanter yeni parçayı reddeder', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    const insert = t.sqlite.prepare('INSERT INTO inventory(id,version,updated_at,payload) VALUES(?,?,?,?)');
    t.sqlite.exec('BEGIN');
    for (let i = 0; i < 5005; i++) insert.run('b' + i, 1, 1000 + i, JSON.stringify(makeItem('b' + i)));
    t.sqlite.exec('COMMIT');
    const items = (await t.call('/api/inventory', { cookie })).data.items;
    assert.equal(items.length, 5000);
    t.sqlite.exec('DELETE FROM inventory WHERE rowid>5000');
    const full = await t.call('/api/inventory/yeni', { method: 'PUT', cookie, body: { baseVersion: 0, item: makeItem('yeni') } });
    assert.equal(full.status, 400);
    assert.equal(full.data.code, 'inventory_full');
    // Var olan parça yine güncellenebilir.
    const again = await t.call('/api/inventory/b0', { method: 'PUT', cookie, body: { baseVersion: 1, item: makeItem('b0', { quantity: 2 }) } });
    assert.equal(again.status, 200);
  } finally { t.close(); }
});

async function runImport(t, cookie, inventory, extra = {}) {
  const prepared = prepareImport(stateSchema.parse(initialState()), extra.revision ?? 0, [], inventory);
  const post = (path, body) => t.call(path, { method: 'POST', cookie, body });
  const begin = await post('/api/import/begin', prepared.begin);
  assert.equal(begin.status, 200);
  const base = '/api/import/' + begin.data.id;
  for (const batch of prepared.inventory) assert.equal((await post(base + '/inventory', batch)).status, 200);
  return post(base + '/commit', {});
}

test('Yedek: içe aktarım envanteri geri yükler, envantersiz eski yedek canlı envantere dokunmaz', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    await t.call('/api/state', { cookie }); // tracker_meta satırını oluşturur
    await t.call('/api/inventory/live', { method: 'PUT', cookie, body: { baseVersion: 0, item: makeItem('live', { name: 'Canlı' }) } });

    // Envanteri olmayan eski yedek: begin'de `inventory` alanı yok.
    const prepared = prepareImport(stateSchema.parse(initialState()), 0);
    assert.equal(prepared.begin.inventoryPresent, false);
    const { inventory: _omit, inventoryPresent: _flag, ...legacyBegin } = prepared.begin;
    const begin = await t.call('/api/import/begin', { method: 'POST', cookie, body: legacyBegin });
    assert.equal(begin.status, 200);
    const done = await t.call('/api/import/' + begin.data.id + '/commit', { method: 'POST', cookie, body: {} });
    assert.equal(done.status, 200);
    assert.deepEqual((await t.call('/api/inventory', { cookie })).data.items.map((i) => i.name), ['Canlı']);

    // Envanterli yedek: canlı envanterin yerini alır, sürüm/zaman korunur.
    const restored = [makeItem('r1', { name: 'Geri', version: 4, updatedAt: 4242 }), makeItem('r2', { quantity: 0 })];
    const result = await runImport(t, cookie, restored, { revision: done.data.revision });
    assert.equal(result.status, 200);
    const items = (await t.call('/api/inventory', { cookie })).data.items;
    assert.deepEqual(items.map((i) => i.id).sort(), ['r1', 'r2']);
    const r1 = items.find((i) => i.id === 'r1');
    assert.equal(r1.version, 4);
    assert.equal(r1.updatedAt, 4242);
    // Geri yüklenen parça sürümüyle güncellenebilir (409 olmaz).
    const next = await t.call('/api/inventory/r1', { method: 'PUT', cookie, body: { baseVersion: 4, item: makeItem('r1', { quantity: 8 }) } });
    assert.equal(next.status, 200);
    assert.equal(t.sqlite.prepare('SELECT COUNT(*) AS n FROM import_inventory').get().n, 0);
  } finally { t.close(); }
});

test('Yedek: `inventory` alanı var ama boşsa canlı envanter temizlenir; alan yoksa korunur', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    await t.call('/api/state', { cookie });
    await t.call('/api/inventory/live', { method: 'PUT', cookie, body: { baseVersion: 0, item: makeItem('live') } });

    // Alan yok (eski yedek): bayrak false, canlı envanter korunur.
    const legacy = prepareImport(stateSchema.parse(initialState()), 0, [], [], false);
    assert.equal(legacy.begin.inventoryPresent, false);
    const kept = await t.call('/api/import/begin', { method: 'POST', cookie, body: legacy.begin });
    const keptDone = await t.call('/api/import/' + kept.data.id + '/commit', { method: 'POST', cookie, body: {} });
    assert.equal(keptDone.status, 200);
    assert.deepEqual((await t.call('/api/inventory', { cookie })).data.items.map((i) => i.id), ['live']);

    // Alan var ve boş (`inventory: []`): 0 parçada da canlı envanter temizlenir.
    const empty = prepareImport(stateSchema.parse(initialState()), keptDone.data.revision, [], [], true);
    assert.equal(empty.begin.inventory, 0);
    assert.equal(empty.begin.inventoryPresent, true);
    const cleared = await t.call('/api/import/begin', { method: 'POST', cookie, body: empty.begin });
    const done = await t.call('/api/import/' + cleared.data.id + '/commit', { method: 'POST', cookie, body: {} });
    assert.equal(done.status, 200);
    assert.deepEqual((await t.call('/api/inventory', { cookie })).data.items, []);
  } finally { t.close(); }
});

test('Parça kimliği rota ile aynı karakter kümesine sınırlı: yedekte ve API’de geçersiz kimlik reddedilir', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    await t.call('/api/state', { cookie });
    assert.throws(() => parseBackupInventory([makeItem('a b')]), /envanter geçerli değil/);
    assert.throws(() => parseBackupInventory([makeItem('a/b')]), /envanter geçerli değil/);
    assert.equal(parseBackupInventory([makeItem('ok_1-A')]).length, 1);
    const begin = await t.call('/api/import/begin', { method: 'POST', cookie, body: { revision: 0, config: prepareImport(stateSchema.parse(initialState()), 0).begin.config, entries: 0, days: 0, inventory: 1 } });
    const bad = await t.call('/api/import/' + begin.data.id + '/inventory', { method: 'POST', cookie, body: [makeItem('a b')] });
    assert.equal(bad.status, 400);
    const put = await t.call('/api/inventory/ab', { method: 'PUT', cookie, body: { baseVersion: 0, item: makeItem('a b') } });
    assert.notEqual(put.status, 200);
  } finally { t.close(); }
});

test('Yedek: envanter parçaları eksikse son onay 409 verir ve canlı envanter korunur', async () => {
  const t = setup();
  try {
    const cookie = await t.login();
    await t.call('/api/state', { cookie });
    await t.call('/api/inventory/live', { method: 'PUT', cookie, body: { baseVersion: 0, item: makeItem('live') } });
    const prepared = prepareImport(stateSchema.parse(initialState()), 0, [], [makeItem('a'), makeItem('b')]);
    const begin = await t.call('/api/import/begin', { method: 'POST', cookie, body: prepared.begin });
    const base = '/api/import/' + begin.data.id;
    await t.call(base + '/inventory', { method: 'POST', cookie, body: [makeItem('a')] });
    // Geçersiz parça içe aktarılamaz (commit işlemi kaydı sildiği için önce denenir).
    const bad = await t.call(base + '/inventory', { method: 'POST', cookie, body: [makeItem('c', { quantity: -5 })] });
    assert.equal(bad.status, 400);
    const result = await t.call(base + '/commit', { method: 'POST', cookie, body: {} });
    assert.equal(result.status, 409);
    assert.deepEqual((await t.call('/api/inventory', { cookie })).data.items.map((i) => i.id), ['live']);
  } finally { t.close(); }
});
