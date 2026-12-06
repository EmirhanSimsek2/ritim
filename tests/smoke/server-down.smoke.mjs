// Smoke testi: tarayıcı çevrimiçiyken sunucu 5xx dönerse önbellekten açılır ve "Çevrimdışı" yerine
// "Sunucuya ulaşılamıyor" denir (sorun kullanıcının ağında değil, sunucudadır).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { mountPreview } from './harness.mjs';

async function seedStateCache(idb, record) {
  const db = await new Promise((res, rej) => {
    // Uygulamanın v2 şeması: eksik depo olursa local-db veritabanını yeniden kurar ve önbellek silinir.
    const req = idb.open('ritim-local', 2);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('state-cache', { keyPath: 'key' });
      d.createObjectStore('notes', { keyPath: 'id' }).createIndex('by-updated', 'updatedAt');
      d.createObjectStore('scenes', { keyPath: 'id' });
      d.createObjectStore('media-blobs', { keyPath: 'id' });
      d.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
      d.createObjectStore('inventory', { keyPath: 'id' }).createIndex('by-updated', 'updatedAt');
    };
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
  await new Promise((res, rej) => {
    const tx = db.transaction('state-cache', 'readwrite');
    tx.objectStore('state-cache').put(record);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  db.close();
}

test('sunucu 503 dönerken önbellekten açılır; bant ve durum "Sunucuya ulaşılamıyor" der', async () => {
  const idb = new IDBFactory();
  await seedStateCache(idb, {
    key: 'tracker-state',
    revision: 3,
    syncedAt: Date.now() - 60_000,
    data: {
      schema: 1,
      startedOn: '2026-09-01',
      entries: [],
      days: {},
      habits: [],
      habitDays: {},
      jars: [],
      projectSpaces: [],
      activities: ['Yürüyüş'],
      goals: { from: '', studyTotal: null, courseHours: {}, pages: null, sleepHours: null },
      exams: [],
      timer: null,
    },
  });
  Object.defineProperty(globalThis, 'indexedDB', { value: idb, configurable: true, writable: true });

  const app = await mountPreview('http://localhost/', '[data-testid="offline-banner"]', {
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: 'Sunucu hatası' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      }),
  });
  try {
    assert.equal(app.win.navigator.onLine, true, 'test tarayıcıyı çevrimiçi varsaymalı');
    const banner = app.root.querySelector('[data-testid="offline-banner"]');
    assert.ok(banner, `önbellek bandı görünmedi; istekler: ${app.fetchCalls.join(', ')}`);
    assert.match(banner.textContent, /Sunucuya ulaşılamıyor — son senkron:/);
    assert.doesNotMatch(banner.textContent, /Çevrimdışı —/);
    const status = app.root.querySelector('.sync-status');
    assert.match(status.textContent, /Sunucuya ulaşılamıyor/);
    assert.ok(app.fetchCalls.some((url) => url.includes('/api/state')), 'durum sunucudan istenmeli');
    assert.equal(app.root.querySelector('[data-testid="error-boundary"]'), null);
  } finally {
    await app.cleanup();
  }
});
