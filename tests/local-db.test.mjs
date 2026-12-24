import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import * as db from '../src/lib/local-db.ts';

let warnings;

beforeEach(() => {
  db.resetLocalDbForTests();
  globalThis.indexedDB = new IDBFactory();
  warnings = [];
  db.onLocalDbWarning((w) => warnings.push(w));
});

function rawOpen(version, upgrade) {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(db.DB_NAME, version);
    r.onupgradeneeded = () => upgrade(r.result, r.transaction);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

test('şema: tüm depolar kurulur, put/get/getAll/delete çalışır', async () => {
  await db.localPut('notes', { id: 'n1', title: 'a', updatedAt: 1, dirty: true });
  await db.localPut('notes', { id: 'n2', title: 'b', updatedAt: 2, dirty: false });
  assert.equal((await db.localGet('notes', 'n1')).title, 'a');
  assert.equal((await db.localGetAll('notes')).length, 2);
  await db.localDelete('notes', 'n1');
  assert.equal(await db.localGet('notes', 'n1'), undefined);
  for (const s of Object.keys(db.STORE_DEFS)) await db.localGetAll(s);
  assert.equal(db.isLocalDbMemoryMode(), false);
  assert.equal(warnings.length, 0);
});

test('outbox: seq otomatik artar ve sıralı okunur', async () => {
  const a = await db.localPut('outbox', { kind: 'note-put', noteId: 'n1' });
  const b = await db.localPut('outbox', { kind: 'note-delete', noteId: 'n2' });
  assert.ok(b > a);
  assert.deepEqual((await db.localGetAll('outbox')).map((x) => x.kind), ['note-put', 'note-delete']);
  assert.equal(await db.countPendingOutbox(), 2);
});

test('SchemaError/NotFoundError: eksik depo → yedekle, yeniden kur, uyar', async () => {
  const old = await rawOpen(1, (d) => {
    d.createObjectStore('notes', { keyPath: 'id' }); // indeks ve diğer depolar yok
  });
  await new Promise((res) => {
    const tx = old.transaction('notes', 'readwrite');
    tx.objectStore('notes').put({ id: 'eski', title: 'kurtar' });
    tx.oncomplete = res;
  });
  old.close();

  await db.localPut('scenes', { id: 's1' });
  assert.equal(db.isLocalDbMemoryMode(), false);
  assert.equal((await db.localGet('scenes', 's1')).id, 's1');
  assert.deepEqual(warnings.map((w) => w.kind), ['rebuilt']);
  assert.equal(db.getRecoveredNotes()[0].id, 'eski');
  assert.match(db.recoveredNotesJson(), /kurtar/);
});

test('eksik indeks de yeniden kurulumu tetikler', async () => {
  const old = await rawOpen(1, (d) => {
    for (const [name, def] of Object.entries(db.STORE_DEFS)) {
      d.createObjectStore(name, { keyPath: def.keyPath, autoIncrement: def.autoIncrement });
    }
  });
  old.close();
  await db.localPut('notes', { id: 'n', updatedAt: 1 });
  assert.deepEqual(warnings.map((w) => w.kind), ['rebuilt']);
  assert.equal((await db.localGet('notes', 'n')).id, 'n');
});

test('VersionError: daha yeni sürüm → bellek moduna düşer, veri silinmez', async () => {
  const newer = await rawOpen(99, (d) => d.createObjectStore('x'));
  newer.close();
  await db.localPut('notes', { id: 'm1', updatedAt: 1 });
  assert.equal(db.isLocalDbMemoryMode(), true);
  assert.equal((await db.localGet('notes', 'm1')).id, 'm1');
  assert.deepEqual(warnings.map((w) => w.kind), ['version']);
  const still = await rawOpen(99, () => {});
  assert.ok(still.objectStoreNames.contains('x'));
  still.close();
});

test('QuotaExceededError: yazma bellek yedeğine düşer, tek uyarı', async () => {
  const proto = globalThis.IDBObjectStore.prototype;
  const orig = proto.put;
  proto.put = function () {
    throw new DOMException('dolu', 'QuotaExceededError');
  };
  try {
    await db.localPut('notes', { id: 'q1', updatedAt: 1 });
    await db.localPut('notes', { id: 'q2', updatedAt: 2 });
  } finally {
    proto.put = orig;
  }
  assert.equal(db.isLocalDbMemoryMode(), true);
  assert.equal((await db.localGetAll('notes')).length, 2);
  assert.deepEqual(warnings.map((w) => w.kind), ['quota']);
});

test('IndexedDB yok (özel mod): bellek içi çalışır, outbox seq üretir', async () => {
  const saved = globalThis.indexedDB;
  globalThis.indexedDB = undefined;
  try {
    const a = await db.localPut('outbox', { kind: 'media-put' });
    const b = await db.localPut('outbox', { kind: 'media-delete' });
    assert.ok(b > a);
    assert.equal(db.isLocalDbMemoryMode(), true);
    assert.deepEqual(warnings.map((w) => w.kind), ['unavailable']);
    await db.localClear('outbox');
    assert.equal(await db.countPendingOutbox(), 0);
  } finally {
    globalThis.indexedDB = saved;
  }
});

test('tanınmayan hata maskelenmez', async () => {
  await assert.rejects(
    db.safe(
      async () => {
        throw new TypeError('bug');
      },
      () => 1,
    ),
    TypeError,
  );
  assert.equal(db.isLocalDbMemoryMode(), false);
});

test('deleteLocalDb: çıkışta veritabanı ve bellek yedeği silinir', async () => {
  await db.localPut('notes', { id: 'n1', updatedAt: 1 });
  await db.deleteLocalDb();
  const names = (await indexedDB.databases()).map((d) => d.name);
  assert.ok(!names.includes(db.DB_NAME));
  assert.equal(await db.localGet('notes', 'n1'), undefined);
});

test('v1 -> v2 upgrade: mevcut notlar korunur ve inventory deposu uyarısız eklenir', async () => {
  const v1 = await rawOpen(1, (d) => {
    d.createObjectStore('state-cache', { keyPath: 'key' });
    const notes = d.createObjectStore('notes', { keyPath: 'id' });
    notes.createIndex('by-updated', 'updatedAt');
    d.createObjectStore('scenes', { keyPath: 'id' });
    d.createObjectStore('media-blobs', { keyPath: 'id' });
    d.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
  });
  await new Promise((res) => {
    const tx = v1.transaction('notes', 'readwrite');
    tx.objectStore('notes').put({ id: 'eski-not', updatedAt: 42, dirty: false });
    tx.oncomplete = res;
  });
  v1.close();

  await db.localPut('inventory', { id: 'inv-1', updatedAt: 100, dirty: false });
  assert.equal((await db.localGet('notes', 'eski-not')).updatedAt, 42, 'mevcut not korunmalı');
  assert.equal((await db.localGet('inventory', 'inv-1')).id, 'inv-1');
  assert.equal(db.isLocalDbMemoryMode(), false);
  assert.equal(warnings.length, 0, 'temiz sürüm yükseltmesinde uyarı olmamalı');
});

test('yükseltmeyi başka sekme kısa süre engellerse bellek moduna düşülmez, sekme kapanınca açılır', async () => {
  const v1 = await rawOpen(1, (d) => {
    d.createObjectStore('state-cache', { keyPath: 'key' });
    const notes = d.createObjectStore('notes', { keyPath: 'id' });
    notes.createIndex('by-updated', 'updatedAt');
    d.createObjectStore('scenes', { keyPath: 'id' });
    d.createObjectStore('media-blobs', { keyPath: 'id' });
    d.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
  });
  // Eski sekme: versionchange'i duyar ama bağlantıyı biraz geç kapatır → istek önce "blocked" olur.
  let sawVersionChange = false;
  v1.onversionchange = () => {
    sawVersionChange = true;
    setTimeout(() => v1.close(), 50);
  };

  await db.localPut('inventory', { id: 'inv-1', updatedAt: 1, dirty: false });
  assert.equal(sawVersionChange, true);
  assert.equal(db.isLocalDbMemoryMode(), false, 'geçici engel kalıcı bellek moduna düşürmemeli');
  assert.equal((await db.localGet('inventory', 'inv-1')).id, 'inv-1');
  assert.equal(warnings.length, 0);
});

test('çıkış: uçuştaki ve geç kalan yazmalar silinen veritabanını önceki kullanıcının verisiyle yeniden oluşturmaz', async () => {
  await db.localPut('notes', { id: 'n1', title: 'eski', updatedAt: 1, dirty: false });
  const inflight = db.localPut('state-cache', { key: 'tracker-state', data: { gizli: true }, revision: 3, syncedAt: 9 });
  await db.deleteLocalDb();
  await inflight;
  // Çıkıştan sonra gelen yazmalar (geç yanıt, senkron) sessizce yok sayılır.
  await db.localPut('notes', { id: 'n2', title: 'geç', updatedAt: 2, dirty: false });
  await db.localPut('outbox', { kind: 'note-put', payload: {}, status: 'pending' });
  await db.localDelete('notes', 'n1');

  db.unsealLocalDb();
  assert.equal(await db.localGet('state-cache', 'tracker-state'), undefined);
  assert.deepEqual(await db.localGetAll('notes'), []);
  assert.deepEqual(await db.localGetAll('outbox'), []);

  // Yeni oturumda yazma normal çalışır.
  await db.localPut('notes', { id: 'n3', title: 'yeni', updatedAt: 3, dirty: false });
  assert.equal((await db.localGet('notes', 'n3')).title, 'yeni');
});

test('a dropped connection is reopened once instead of falling back to memory', async () => {
  await db.localPut('notes', { id: 'n1', updatedAt: 1 });
  const proto = globalThis.IDBDatabase.prototype;
  const orig = proto.transaction;
  let failed = false;
  proto.transaction = function (...args) {
    if (!failed) {
      failed = true;
      throw new DOMException('closing', 'InvalidStateError');
    }
    return orig.apply(this, args);
  };
  try {
    assert.equal((await db.localGet('notes', 'n1')).id, 'n1');
  } finally {
    proto.transaction = orig;
  }
  assert.equal(failed, true);
  assert.equal(db.isLocalDbMemoryMode(), false);
  assert.equal(warnings.length, 0);
});

test('memory mode ends when the storage works again: the jobs move to disk next to the older ones', async () => {
  const onDisk = await db.localPut('outbox', { kind: 'note-put' });
  const proto = globalThis.IDBObjectStore.prototype;
  const orig = proto.put;
  proto.put = () => {
    throw new DOMException('full', 'QuotaExceededError');
  };
  let inMemory;
  try {
    inMemory = await db.localPut('outbox', { kind: 'media-put' });
  } finally {
    proto.put = orig;
  }
  assert.equal(db.isLocalDbMemoryMode(), true);
  assert.ok(inMemory > onDisk);
  const realNow = Date.now;
  Date.now = () => realNow() + db.MEMORY_RETRY_MS + 1;
  try {
    assert.deepEqual((await db.localGetAll('outbox')).map((job) => job.seq), [onDisk, inMemory]);
  } finally {
    Date.now = realNow;
  }
  assert.equal(db.isLocalDbMemoryMode(), false);
});
