import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import * as localDb from '../src/lib/local-db.ts';
import * as outbox from '../src/lib/outbox.ts';
import { createEmptyNote } from '../src/lib/notes-api.ts';
import { createOfflineInventoryClient } from '../src/lib/inventory-offline.ts';
import { BACKOFF_BASE_MS, createSyncEngine, pullInventory } from '../src/lib/sync.ts';

beforeEach(() => {
  localDb.resetLocalDbForTests();
  globalThis.indexedDB = new IDBFactory();
});

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const mkItem = (id, extra = {}) => ({
  id,
  name: `Parça ${id}`,
  category: 'Direnç',
  spec: '10 kΩ',
  quantity: 5,
  createdAt: 100,
  updatedAt: 100,
  version: 1,
  ...extra,
});

const mkNote = (id, extra = {}) => ({ ...createEmptyNote({ id, now: 100 }), ...extra });

// Sahte Worker: notlar + envanter (409 sürüm kilidi, lose-response, 401, 503, offline).
function fakeServer() {
  const s = {
    notes: new Map(),
    inventory: new Map(),
    calls: [],
    mode: 'ok', // ok | offline | 401 | 503 | 400 | lose-response
    clock: 5000,
  };
  s.fetch = async (input, init = {}) => {
    const url = new URL(input, 'http://x');
    const method = init.method ?? 'GET';
    s.calls.push(`${method} ${url.pathname}${url.search}`);
    if (s.mode === 'offline') throw new TypeError('network');
    if (s.mode === '401') return json({ error: 'Oturum yok' }, 401);
    if (s.mode === '503') return json({ error: 'Kapalı' }, 503);
    if (s.mode === '400') return json({ error: 'Geçersiz istek' }, 400);

    if (url.pathname === '/api/notes' && method === 'GET') {
      return json({ notes: [...s.notes.values()], more: false, cursor: s.clock, cursorId: null });
    }
    const noteMatch = url.pathname.match(/^\/api\/notes\/([^/]+)$/);
    if (noteMatch && method === 'PUT') {
      const { baseVersion, note } = JSON.parse(init.body);
      const existing = s.notes.get(note.id);
      const current = existing ? existing.version : 0;
      if (current !== baseVersion) return json({ error: 'çakışma', note: existing ?? null }, 409);
      const saved = { ...note, version: current + 1, updatedAt: ++s.clock };
      s.notes.set(note.id, saved);
      return json({ version: saved.version, updatedAt: saved.updatedAt });
    }

    if (url.pathname === '/api/inventory' && method === 'GET') {
      return json({ items: [...s.inventory.values()] });
    }
    const invMatch = url.pathname.match(/^\/api\/inventory\/([^/]+)$/);
    if (invMatch && method === 'PUT') {
      const { baseVersion, item } = JSON.parse(init.body);
      const existing = s.inventory.get(item.id);
      const current = existing ? existing.version : 0;
      if (current !== baseVersion) {
        return json(
          { error: 'Parça başka bir cihazda değişti. Güncel sürüm yüklendi.', item: existing ?? null },
          409,
        );
      }
      const saved = { ...item, version: current + 1, updatedAt: ++s.clock };
      s.inventory.set(item.id, saved);
      if (s.mode === 'lose-response') {
        s.mode = 'ok';
        throw new TypeError('yanıt kayboldu');
      }
      return json({ version: saved.version, updatedAt: saved.updatedAt });
    }
    if (invMatch && method === 'DELETE') {
      const existing = s.inventory.get(invMatch[1]);
      if (!existing) return json({ error: 'Parça bulunamadı.' }, 404);
      const base = Number(url.searchParams.get('baseVersion'));
      if (existing.version !== base) {
        return json(
          { error: 'Parça başka bir cihazda değişti. Güncel sürüm yüklendi.', item: existing },
          409,
        );
      }
      s.inventory.delete(invMatch[1]);
      return json({ ok: true });
    }
    return json({ error: 'bilinmiyor' }, 404);
  };
  return s;
}

function setup(server = fakeServer()) {
  const clock = { t: 1_000 };
  const net = { online: true };
  const engine = createSyncEngine({
    fetch: server.fetch,
    now: () => clock.t,
    isOnline: () => net.online,
    newId: () => 'inv-kopya-1',
    syncInventory: true,
  });
  const client = createOfflineInventoryClient({
    fetch: server.fetch,
    sync: engine,
    isOnline: () => net.online,
    now: () => clock.t,
    timeoutMs: 0,
  });
  return { server, clock, net, engine, client };
}

test('çevrimdışı okuma önbelleği: çevrimiçi yükleme önbelleği doldurur, çevrimdışı veya 503\'te önbellekten döner', async () => {
  const { server, net, client } = setup();
  server.inventory.set('inv-1', mkItem('inv-1', { name: 'ESP32', quantity: 2 }));
  server.inventory.set('inv-2', mkItem('inv-2', { name: 'LED', quantity: 30 }));

  const onlineList = await client.list();
  assert.equal(onlineList.length, 2);
  assert.equal((await client.readCache()).fromCache, false);

  // Çevrimdışı: ağ çağrısı yapmadan önbellekten döner.
  net.online = false;
  const beforeCalls = server.calls.length;
  const offlineList = await client.list();
  assert.equal(server.calls.length, beforeCalls, 'çevrimdışıyken ağa çıkılmamalı');
  assert.deepEqual(offlineList.map((i) => i.id).sort(), ['inv-1', 'inv-2']);
  assert.equal((await client.readCache()).fromCache, true);

  // Çevrimiçi görünüp 503 alırsa yine önbellekten döner.
  net.online = true;
  server.mode = '503';
  const fallbackList = await client.list();
  assert.equal(fallbackList.length, 2);
  assert.equal((await client.readCache()).fromCache, true);

  // 401 oturum hatasında önbelleğe sessizce düşmez, hatayı fırlatır.
  server.mode = '401';
  await assert.rejects(() => client.list(), /Oturum yok/);
});

test('önbellek yoksa çevrimdışı list() hata verir; boş envanter senkron olduysa [] önbellekten döner', async () => {
  const { server, net, client } = setup();
  net.online = false;
  await assert.rejects(() => client.list(), /önbelleği yok/);

  net.online = true;
  assert.deepEqual(await client.list(), []);
  net.online = false;
  assert.deepEqual(await client.list(), []);
  assert.equal((await client.readCache()).fromCache, true);
  assert.equal(server.calls.filter((c) => c === 'GET /api/inventory').length, 1);
});

test('envanter değişiklikleri notlarla aynı outbox üzerinden sırayla senkron edilir', async () => {
  const { server, net, engine, client } = setup();
  server.inventory.set('inv-edit', mkItem('inv-edit', { name: 'MOSFET', quantity: 4, version: 2 }));
  server.inventory.set('inv-del', mkItem('inv-del', { name: 'Kablo', quantity: 1, version: 1 }));
  await client.list();

  net.online = false;
  await outbox.enqueueNotePut(mkNote('note-1', { title: 'Devre notu' }), 0);
  const added = await client.save(mkItem('inv-new', { name: 'Sensör DHT22', quantity: 3 }), 0);
  assert.equal(added.ok, true);
  assert.equal(added.queued, true);
  const edited = await client.save(mkItem('inv-edit', { name: 'MOSFET', quantity: 9, version: 2 }), 2);
  assert.equal(edited.ok, true);
  assert.equal(edited.queued, true);
  const removed = await client.remove('inv-del', 1);
  assert.equal(removed.ok, true);
  assert.equal(removed.queued, true);

  // Aynı outbox deposunda not + envanter sırayla bekler.
  const queued = await outbox.listOutbox();
  assert.deepEqual(
    queued.map((e) => e.kind),
    ['note-put', 'inventory-put', 'inventory-put', 'inventory-delete'],
  );
  // Yerel önbellek çevrimdışı değişiklikleri anında yansıtır.
  const cachedOffline = await client.list();
  assert.deepEqual(cachedOffline.map((i) => i.id).sort(), ['inv-edit', 'inv-new']);
  assert.equal(cachedOffline.find((i) => i.id === 'inv-edit').quantity, 9);

  // Çevrimiçi olunca tek motor notu da envanteri de gönderir.
  net.online = true;
  const res = await engine.flush({ force: true });
  assert.equal(res.sent, 4);
  assert.equal(res.remaining, 0);
  assert.equal(res.stoppedBy, null);
  assert.equal(server.notes.get('note-1').title, 'Devre notu');
  assert.equal(server.inventory.get('inv-new').version, 1);
  assert.equal(server.inventory.get('inv-edit').version, 3);
  assert.equal(server.inventory.get('inv-edit').quantity, 9);
  assert.equal(server.inventory.has('inv-del'), false);

  const localEdit = await outbox.getLocalInventoryItem('inv-edit');
  assert.equal(localEdit.dirty, false);
  assert.equal(localEdit.item.version, 3);
});

test('çevrimdışı aynı parçada ardışık düzenlemeler tek PUT\'a birleşir; gönderilmemiş yeni parçayı silmek kuyruğu iptal eder', async () => {
  const { server, net, engine, client } = setup();
  net.online = false;

  // Yeni parça ekle + adedini iki kez güncelle → tek inventory-put (baseVersion=0, son adet).
  await client.save(mkItem('inv-coalesce', { quantity: 1 }), 0);
  await client.save(mkItem('inv-coalesce', { quantity: 4 }), 1);
  await client.save(mkItem('inv-coalesce', { quantity: 7 }), 1);

  // Yeni parça ekle + hemen sil → sunucuya hiç gitmeden iptal.
  await client.save(mkItem('inv-cancel', { quantity: 2 }), 0);
  await client.remove('inv-cancel', 1);

  const queued = await outbox.listOutbox();
  assert.equal(queued.length, 1);
  assert.equal(queued[0].inventoryId, 'inv-coalesce');
  assert.equal(queued[0].payload.baseVersion, 0);
  assert.equal(queued[0].payload.item.quantity, 7);

  net.online = true;
  const res = await engine.flush({ force: true });
  assert.equal(res.sent, 1);
  assert.equal(server.inventory.get('inv-coalesce').quantity, 7);
  assert.equal(server.inventory.get('inv-coalesce').version, 1);
  assert.equal(server.inventory.has('inv-cancel'), false);
  assert.equal(
    server.calls.filter((c) => c.includes('inv-cancel')).length,
    0,
    'gönderilmeden silinen parça için ağ isteği yapılmamalı',
  );
});

test('çevrimiçi 409 akışı korunur: kuyruğa alınmaz, sunucu kaydı döner ve yerel önbellek güncellenir', async () => {
  const { server, client } = setup();
  server.inventory.set('inv-409', mkItem('inv-409', { name: 'Sunucu sürümü', quantity: 12, version: 5 }));

  const saveRes = await client.save(mkItem('inv-409', { name: 'Eski sürüm', quantity: 3, version: 2 }), 2);
  assert.equal(saveRes.ok, false);
  assert.equal(saveRes.conflict, true);
  assert.equal(saveRes.serverItem.version, 5);
  assert.equal((await outbox.listOutbox()).length, 0, 'çevrimiçi 409 kuyruğa alınmamalı');
  assert.equal((await outbox.getLocalInventoryItem('inv-409')).item.version, 5);

  const delRes = await client.remove('inv-409', 2);
  assert.equal(delRes.ok, false);
  assert.equal(delRes.conflict, true);
  assert.equal(delRes.serverItem.version, 5);
  assert.equal((await outbox.listOutbox()).length, 0);

  // Kalıcı 400 hatası da kuyruğa alınmaz.
  server.mode = '400';
  const bad = await client.save(mkItem('inv-bad'), 0);
  assert.equal(bad.ok, false);
  assert.equal(bad.conflict, false);
  assert.equal((await outbox.listOutbox()).length, 0);
});

test('outbox senkronunda 409: çakışan parça park edilir, diğer parça ve not gider; "server" ve "local" çözümü çalışır', async () => {
  const { server, net, engine, client } = setup();
  server.inventory.set('inv-c1', mkItem('inv-c1', { name: 'Direnç', quantity: 10, version: 1 }));
  server.inventory.set('inv-c2', mkItem('inv-c2', { name: 'Kondansatör', quantity: 2, version: 1 }));
  await client.list();

  // Çevrimdışıyken iki parça ve bir not değiştirilir; bu arada başka cihaz inv-c1'i version 3 yapar.
  net.online = false;
  await client.save(mkItem('inv-c1', { name: 'Direnç', quantity: 25, version: 1 }), 1);
  await client.save(mkItem('inv-c2', { name: 'Kondansatör', quantity: 8, version: 1 }), 1);
  await outbox.enqueueNotePut(mkNote('note-ok', { title: 'Sorunsuz not' }), 0);

  server.inventory.set('inv-c1', mkItem('inv-c1', { name: 'Direnç', quantity: 15, version: 3 }));
  net.online = true;
  const res = await engine.flush({ force: true });
  assert.equal(res.sent, 2, 'diğer parça ve not bloke olmadan gider');
  assert.equal(server.inventory.get('inv-c2').quantity, 8);
  assert.ok(server.notes.has('note-ok'));

  const snap = await client.readCache();
  assert.equal(snap.conflicts.length, 1);
  assert.equal(snap.conflicts[0].itemId, 'inv-c1');
  assert.equal(snap.conflicts[0].localItem.quantity, 25);
  assert.equal(snap.conflicts[0].serverItem.quantity, 15);

  // "Benimkini uygula" (local): güncel sunucu sürümü (3) üstüne yeniden kuyruğa alınır ve senkron olur.
  assert.equal(await client.resolveConflict(snap.conflicts[0].seq, 'local'), true);
  await engine.flush({ force: true });
  assert.equal(server.inventory.get('inv-c1').quantity, 25);
  assert.equal(server.inventory.get('inv-c1').version, 4);
  assert.equal((await client.readCache()).conflicts.length, 0);

  // İkinci çakışma senaryosu: "Sunucudakini al" (server).
  net.online = false;
  await client.save(mkItem('inv-c1', { name: 'Direnç', quantity: 99, version: 4 }), 4);
  server.inventory.set('inv-c1', mkItem('inv-c1', { name: 'Direnç', quantity: 40, version: 6 }));
  net.online = true;
  await engine.flush({ force: true });
  const snap2 = await client.readCache();
  assert.equal(snap2.conflicts.length, 1);
  assert.equal(await client.resolveConflict(snap2.conflicts[0].seq, 'server'), true);
  assert.equal((await outbox.getLocalInventoryItem('inv-c1')).item.quantity, 40);
  assert.equal((await outbox.getLocalInventoryItem('inv-c1')).dirty, false);
  assert.equal((await outbox.listOutbox()).length, 0);
});

test('outbox senkronunda 409 "copy" ve silme çakışması veri kaybetmez', async () => {
  const { server, net, engine, client } = setup();
  server.inventory.set('inv-copy', mkItem('inv-copy', { name: 'STM32', quantity: 1, version: 1 }));
  server.inventory.set('inv-del409', mkItem('inv-del409', { name: 'Role', quantity: 3, version: 1 }));
  await client.list();

  net.online = false;
  await client.save(mkItem('inv-copy', { name: 'STM32', quantity: 6, version: 1 }), 1);
  await client.remove('inv-del409', 1);

  server.inventory.set('inv-copy', mkItem('inv-copy', { name: 'STM32', quantity: 2, version: 3 }));
  server.inventory.set('inv-del409', mkItem('inv-del409', { name: 'Role', quantity: 7, version: 2 }));
  net.online = true;
  await engine.flush({ force: true });

  const conflicts = (await outbox.listOutbox()).filter((e) => e.status === 'conflict');
  assert.equal(conflicts.length, 2);

  assert.equal(await engine.resolveConflict(conflicts[0].seq, 'copy'), true);
  assert.equal(await engine.resolveConflict(conflicts[1].seq, 'local'), true);
  await engine.flush({ force: true });

  assert.equal(server.inventory.get('inv-copy').quantity, 2);
  assert.equal(server.inventory.get('inv-kopya-1').name, 'STM32 (kopya)');
  assert.equal(server.inventory.get('inv-kopya-1').quantity, 6);
  assert.equal(server.inventory.has('inv-del409'), false, 'silme çakışmasında local seçilince güncel sürüm silinir');
});

test('çevrimdışı düzenlenip sonra silinen parçanın çakışması "bu cihazda: silindi" olarak gösterilir', async () => {
  const { server, net, engine, client } = setup();
  server.inventory.set('inv-ed', mkItem('inv-ed', { name: 'Röle', quantity: 3, version: 1 }));
  await client.list();

  net.online = false;
  await client.save(mkItem('inv-ed', { name: 'Röle', quantity: 9, version: 1 }), 1);
  await client.remove('inv-ed', 1);

  server.inventory.set('inv-ed', mkItem('inv-ed', { name: 'Röle', quantity: 4, version: 2 }));
  net.online = true;
  await engine.flush({ force: true });

  const snap = await client.readCache();
  assert.ok(snap.conflicts.length >= 1, 'çakışma listelenmeli');
  for (const conflict of snap.conflicts) {
    assert.equal(conflict.itemId, 'inv-ed');
    assert.equal(conflict.localItem, null, 'yerelde son işlem silme: eski PUT adedi gösterilmemeli');
    assert.equal(conflict.serverItem.quantity, 4);
  }
});

test('yanıtı kaybolan envanter PUT yeniden denenince 409 aynı içerikte başarı sayılır', async () => {
  const { server, clock, engine } = setup();
  await outbox.enqueueInventoryPut(mkItem('inv-lost', { name: 'OLED', quantity: 2 }), 0);
  server.mode = 'lose-response';

  let res = await engine.flush({ force: true });
  assert.equal(res.stoppedBy, 'retry');
  clock.t += BACKOFF_BASE_MS;
  res = await engine.flush();
  assert.equal(res.remaining, 0);
  assert.equal(res.stoppedBy, null);
  assert.equal(server.inventory.get('inv-lost').version, 1);
  assert.equal((await outbox.getLocalInventoryItem('inv-lost')).dirty, false);
});

test('doğrudan kayıt sunucuda uygulanıp yanıtı kaybolursa kuyruğa düşen iş sahte 409 üretmez', async () => {
  const { server, engine, client } = setup();
  server.inventory.set('inv-to', mkItem('inv-to', { name: 'Kondansatör', quantity: 3, version: 1 }));
  await client.list();
  server.mode = 'lose-response';
  const saved = await client.save(mkItem('inv-to', { name: 'Kondansatör', quantity: 4, version: 1 }), 1);
  assert.equal(saved.ok, true);
  assert.equal(saved.queued, true, 'yanıt gelmediği için kuyruğa alındı');
  assert.equal(server.inventory.get('inv-to').quantity, 4, 'ama sunucu kaydı uyguladı');
  const [queued] = await outbox.listOutbox();
  assert.equal(queued.attempts, 0);

  const res = await engine.flush({ force: true });
  assert.equal(res.remaining, 0);
  assert.equal((await outbox.listOutbox()).filter((e) => e.status === 'conflict').length, 0);
  const local = await outbox.getLocalInventoryItem('inv-to');
  assert.equal(local.dirty, false);
  assert.equal(local.item.version, 2);
});

test('aynı sürümde farklı içerik yine gerçek çakışmadır', async () => {
  const { server, engine } = setup();
  server.inventory.set('inv-real', mkItem('inv-real', { quantity: 9, version: 2 }));
  await outbox.enqueueInventoryPut(mkItem('inv-real', { quantity: 4, version: 1 }), 1);
  await engine.flush({ force: true });
  assert.equal((await outbox.listOutbox())[0].status, 'conflict');
});

test('pullInventory kuyruktaki silme ve dirty kayıtları ezmez; başka cihazda silinen temiz kaydı kaldırır', async () => {
  const { server, net, client } = setup();
  server.inventory.set('inv-keep', mkItem('inv-keep', { quantity: 5, version: 1 }));
  server.inventory.set('inv-gone', mkItem('inv-gone', { quantity: 1, version: 1 }));
  server.inventory.set('inv-local-del', mkItem('inv-local-del', { quantity: 2, version: 1 }));
  await client.list();

  net.online = false;
  await client.save(mkItem('inv-keep', { quantity: 11, version: 1 }), 1);
  await client.remove('inv-local-del', 1);

  // Başka cihaz inv-gone'u sildi, inv-fresh ekledi; sunucuda inv-local-del hâlâ var.
  server.inventory.delete('inv-gone');
  server.inventory.set('inv-fresh', mkItem('inv-fresh', { quantity: 4, version: 1 }));

  const pulled = await pullInventory(server.fetch);
  assert.equal(pulled.ok, true);
  const local = await outbox.listLocalInventory();
  assert.deepEqual(local.map((i) => i.id).sort(), ['inv-fresh', 'inv-keep']);
  assert.equal(local.find((i) => i.id === 'inv-keep').quantity, 11, 'dirty yerel değer ezilmemeli');
});

test('401 oturum hatasında envanter kuyruğu duraklatılır ve resume() ile gönderilir', async () => {
  const { server, net, engine, client } = setup();
  server.mode = '401';
  const saved = await client.save(mkItem('inv-auth', { quantity: 3 }), 0);
  assert.equal(saved.ok, true);
  assert.equal(saved.queued, true);

  let res = await engine.flush({ force: true });
  assert.equal(res.stoppedBy, 'auth');
  assert.equal(engine.isPaused(), true);

  server.mode = 'ok';
  net.online = true;
  res = await engine.resume();
  assert.equal(res.remaining, 0);
  assert.equal(engine.isPaused(), false);
  assert.equal(server.inventory.get('inv-auth').quantity, 3);
});
