// Gerileme testleri: outbox uçuş yarışı, rebase güncelliği, çakışma kopyası medya sırası, direct/pull yarışı ve çıkış mühürleme.
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {
  deleteLocalDb,
  localGet,
  localGetAll,
  localPut,
  resetLocalDbForTests,
} from '../src/lib/local-db.ts';
import {
  enqueueInventoryDelete,
  enqueueInventoryPut,
  enqueueMediaPut,
  enqueueNotePut,
  getLocalInventoryItem,
  listOutbox,
  mergeServerInventory,
  putLocalInventoryItem,
} from '../src/lib/outbox.ts';
import { createOfflineInventoryClient } from '../src/lib/inventory-offline.ts';
import { createSyncEngine } from '../src/lib/sync.ts';

const item = (id, patch = {}) => ({
  id,
  name: 'ESP32',
  category: 'Mikrodenetleyici',
  spec: 'DevKit',
  quantity: 5,
  createdAt: 1000,
  updatedAt: 1000,
  version: 1,
  ...patch,
});

const note = (id, patch = {}) => ({
  id,
  version: 1,
  createdAt: 1000,
  updatedAt: 1000,
  kind: 'note',
  title: 'Taslak',
  doc: { type: 'doc', content: [] },
  text: 'İçerik',
  space: null,
  inbox: true,
  tags: [],
  stage: null,
  priority: null,
  pinned: false,
  archived: false,
  bom: [],
  links: [],
  media: [],
  drawing: null,
  ...patch,
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test.beforeEach(async () => {
  await deleteLocalDb();
  resetLocalDbForTests();
});

test('Uçuş halindeki inventory-put sırasında yeni düzenleme yerinde ezilip silinmez, rebase ile sıraya girer', async () => {
  const firstPut = deferred();
  const requests = [];
  const engine = createSyncEngine({
    syncInventory: true,
    fetch: async (input, init = {}) => {
      const url = String(input);
      const method = init.method ?? 'GET';
      const body = init.body ? JSON.parse(String(init.body)) : null;
      requests.push({ method, url, body });
      if (method === 'PUT' && url === '/api/inventory/p1' && body.item.quantity === 5) {
        await firstPut.promise;
        return Response.json({ version: 2, updatedAt: 2000 });
      }
      if (method === 'PUT' && url === '/api/inventory/p1' && body.item.quantity === 6) {
        assert.equal(body.baseVersion, 2, 'ikinci PUT güncel sürüm (2) üstüne rebase edilmiş olmalı');
        return Response.json({ version: 3, updatedAt: 3000 });
      }
      if (url.startsWith('/api/notes')) return Response.json({ notes: [], more: false, cursor: 0, cursorId: null });
      if (url === '/api/inventory') return Response.json({ items: [item('p1', { quantity: 6, version: 3, updatedAt: 3000 })] });
      throw Error(`Unexpected ${method} ${url}`);
    },
  });

  await enqueueInventoryPut(item('p1', { quantity: 5, version: 1 }), 1);
  const flushing = engine.flush({ force: true });
  // İlk PUT HTTP'de beklerken kullanıcı adedi 6'ya çıkarıyor.
  await new Promise((r) => setTimeout(r, 15));
  await enqueueInventoryPut(item('p1', { quantity: 6, version: 1 }), 1);

  firstPut.resolve();
  await flushing;

  // Kuyrukta qty=6 işi kaybolmamış olmalı; ikinci flush onu baseVersion=2 ile sunucuya yazmalı.
  const remaining = await listOutbox();
  assert.equal(remaining.length, 1, 'qty=6 işi kuyrukta korunmalı');
  assert.equal(remaining[0].payload.item.quantity, 6);
  assert.equal(remaining[0].payload.baseVersion, 2);

  await engine.flush({ force: true });
  const local = await getLocalInventoryItem('p1');
  assert.equal(local?.item.quantity, 6);
  assert.equal(local?.item.version, 3);
});

test('Uçuş halindeki baseVersion=0 ekleme sırasında silme çağrısı eklemeyi iptal etmez, DELETE kuyruklar', async () => {
  const firstPut = deferred();
  const calls = [];
  const engine = createSyncEngine({
    syncInventory: true,
    fetch: async (input, init = {}) => {
      const url = String(input);
      const method = init.method ?? 'GET';
      calls.push({ method, url });
      if (method === 'PUT' && url === '/api/inventory/p-new') {
        await firstPut.promise;
        return Response.json({ version: 1, updatedAt: 2000 });
      }
      if (method === 'DELETE' && url === '/api/inventory/p-new?baseVersion=1') {
        return Response.json({ ok: true });
      }
      if (url.startsWith('/api/notes')) return Response.json({ notes: [], more: false, cursor: 0, cursorId: null });
      if (url === '/api/inventory') return Response.json({ items: [] });
      throw Error(`Unexpected ${method} ${url}`);
    },
  });

  await enqueueInventoryPut(item('p-new', { version: 1 }), 0);
  const flushing = engine.flush({ force: true });
  await new Promise((r) => setTimeout(r, 15));
  await enqueueInventoryDelete('p-new', 1);

  firstPut.resolve();
  await flushing;

  // Parça yerel önbellekte dirilmemeli ve silme işi kuyrukta baseVersion=1 ile durmalı.
  assert.equal(await getLocalInventoryItem('p-new'), undefined, 'silinen parça yerelde dirilmemeli');
  const remaining = await listOutbox();
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].kind, 'inventory-delete');
  assert.equal(remaining[0].payload.baseVersion, 1);

  await engine.flush({ force: true });
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.url === '/api/inventory/p-new?baseVersion=1'));
});

test('resolveConflict("copy"): medya yüklemesi yeni kopya nottan SONRA sıraya girer (404 olmaz)', async () => {
  const order = [];
  const engine = createSyncEngine({
    newId: () => 'note-copy-1',
    fetch: async (input, init = {}) => {
      const url = String(input);
      const method = init.method ?? 'GET';
      if (method === 'PUT' && url === '/api/notes/n1') {
        return Response.json(
          { error: 'Çakışma', code: 'version_conflict', note: note('n1', { version: 2, title: 'Sunucu' }) },
          { status: 409 },
        );
      }
      if (method === 'PUT' && url.startsWith('/api/notes/note-copy-1')) {
        order.push('note-copy');
        return Response.json({ version: 1, updatedAt: 5000 });
      }
      if (method === 'PUT' && url.startsWith('/api/media/media-12345')) {
        order.push(`media:${new URL(url, 'https://t.test').searchParams.get('note')}`);
        return Response.json({ ok: true, id: 'media-12345', bytes: 4 });
      }
      if (url.startsWith('/api/notes')) return Response.json({ notes: [], more: false, cursor: 0, cursorId: null });
      throw Error(`Unexpected ${method} ${url}`);
    },
  });

  // Önce note-put (seq 1) sonra media-put (seq 2). note-put 409 alınca media-put bekler.
  const putSeq = await enqueueNotePut(note('n1', { version: 1, title: 'Yerel' }), 1);
  await enqueueMediaPut({
    id: 'media-12345',
    noteId: 'n1',
    kind: 'image',
    blob: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }),
    mime: 'image/png',
    name: 'ek.png',
    createdAt: 1000,
  });

  await engine.flush({ force: true });
  const ok = await engine.resolveConflict(putSeq, 'copy');
  assert.equal(ok, true);

  const queued = await listOutbox();
  const noteIdx = queued.findIndex((e) => e.kind === 'note-put' && e.noteId === 'note-copy-1');
  const mediaIdx = queued.findIndex((e) => e.kind === 'media-put' && e.mediaId === 'media-12345');
  assert.ok(noteIdx >= 0 && mediaIdx > noteIdx, 'media-put, kopya note-put sonrasına sıralanmalı');

  await engine.flush({ force: true });
  assert.deepEqual(order, ['note-copy', 'media:note-copy-1']);
});

test('Doğrudan api.save() sürerken gelen eski mergeServerInventory yeni parçayı silmez ve sürümü düşürmez', async () => {
  const saveGate = deferred();
  const client = createOfflineInventoryClient({
    isOnline: () => true,
    api: {
      async list() {
        return [];
      },
      async save(it, base) {
        await saveGate.promise;
        return { ok: true, item: { ...it, version: base + 1, updatedAt: 5000 } };
      },
      async remove() {
        return { ok: true };
      },
    },
  });

  // Mevcut v2 öğesini daha eski v1 sunucu yanıtı ezmemeli.
  await putLocalInventoryItem(item('p-ver', { quantity: 9, version: 2 }), false);
  await mergeServerInventory([item('p-ver', { quantity: 1, version: 1 })]);
  assert.equal((await getLocalInventoryItem('p-ver'))?.item.version, 2, 'eski sunucu sürümü yeniyi ezmemeli');

  // Doğrudan oluşturma (p-race) HTTP'deyken mergeServerInventory p-race olmadan gelirse onu silmemeli.
  const saving = client.save(item('p-race', { quantity: 3, version: 1 }), 0);
  await new Promise((r) => setTimeout(r, 10));
  const mergeAfterSave = async () => {
    saveGate.resolve();
    const res = await saving;
    assert.equal(res.ok, true);
  };
  await mergeAfterSave();
  // p-race artık local'de v1; eski bir list yanıtı (p-race yok) onu silerse veri görünmez olur — aktif yazma sırasında koruma testi:
  const saveGate2 = deferred();
  const client2 = createOfflineInventoryClient({
    isOnline: () => true,
    api: {
      async list() { return []; },
      async save(it, base) {
        await saveGate2.promise;
        return { ok: true, item: { ...it, version: base + 1, updatedAt: 6000 } };
      },
      async remove() { return { ok: true }; },
    },
  });
  await putLocalInventoryItem(item('p-inflight', { quantity: 2, version: 1 }), false);
  const inflightSave = client2.save(item('p-inflight', { quantity: 8, version: 1 }), 1);
  await new Promise((r) => setTimeout(r, 10));
  // Doğrudan yazma sürerken sunucu listesi p-inflight'ı içermeden dönerse yerelden silinmemeli!
  await mergeServerInventory([]);
  assert.ok(await getLocalInventoryItem('p-inflight'), 'aktif doğrudan yazması olan parça merge sırasında silinmemeli');
  saveGate2.resolve();
  await inflightSave;
});

test('deleteLocalDb mühürlemesi localGet ve localGetAll okumalarını da engeller (IDB yeniden açılmaz)', async () => {
  await localPut('state-cache', { key: 'k1', v: 1 });
  assert.ok(await localGet('state-cache', 'k1'));

  await deleteLocalDb();
  const realOpen = globalThis.indexedDB.open.bind(globalThis.indexedDB);
  let openCalls = 0;
  globalThis.indexedDB.open = (...args) => {
    openCalls += 1;
    return realOpen(...args);
  };
  try {
    assert.equal(await localGet('state-cache', 'k1'), undefined);
    assert.deepEqual(await localGetAll('outbox'), []);
    assert.equal(openCalls, 0, 'mühürlü durumda localGet/localGetAll veritabanını yeniden açmamalı');
  } finally {
    globalThis.indexedDB.open = realOpen;
  }
});
