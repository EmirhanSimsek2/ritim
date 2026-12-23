// §7.3 smoke testi: çevrimdışıyken önbellekten salt-okunur açılış, bant ve devre dışı kontroller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { Window } from 'happy-dom';
import { IDBFactory } from 'fake-indexeddb';
import { teardown, trackReactRoots } from './harness.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check, message, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await sleep(25);
  }
  assert.fail(message);
}

function istanbulToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

async function seedStateCache(idb, record) {
  const db = await new Promise((res, rej) => {
    const req = idb.open('ritim-local', 2);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('state-cache')) d.createObjectStore('state-cache', { keyPath: 'key' });
      if (!d.objectStoreNames.contains('notes')) {
        const s = d.createObjectStore('notes', { keyPath: 'id' });
        s.createIndex('by-updated', 'updatedAt');
      }
      if (!d.objectStoreNames.contains('scenes')) d.createObjectStore('scenes', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('media-blobs')) d.createObjectStore('media-blobs', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
      if (!d.objectStoreNames.contains('inventory')) {
        const s = d.createObjectStore('inventory', { keyPath: 'id' });
        s.createIndex('by-updated', 'updatedAt');
      }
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

test('çevrimdışı salt-okunur önbellek: uygulama state-cache ile açılır, bant görünür ve düzenleme kontrolleri devre dışıdır', async () => {
  const idb = new IDBFactory();
  const todayStr = istanbulToday();
  await seedStateCache(idb, {
    key: 'tracker-state',
    revision: 7,
    syncedAt: Date.now() - 60_000,
    data: {
      schema: 1,
      startedOn: '2026-09-01',
      entries: [
        {
          id: 'offline-entry-1',
          date: todayStr,
          kind: 'study',
          subject: 'de',
          seconds: 2700,
          topic: 'Laplace dönüşümü',
          method: '',
          focus: 4,
          learning: '',
          result: '',
          attempted: null,
          correct: null,
          obstacle: '',
        },
      ],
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

  const win = new Window({ url: 'http://localhost/', width: 1280, height: 900 });
  const root = win.document.createElement('div');
  root.id = 'root';
  win.document.body.appendChild(root);

  const globals = {
    window: win,
    document: win.document,
    location: win.location,
    localStorage: win.localStorage,
    sessionStorage: win.sessionStorage,
    history: win.history,
    indexedDB: idb,
    HTMLElement: win.HTMLElement,
    HTMLInputElement: win.HTMLInputElement,
    HTMLTextAreaElement: win.HTMLTextAreaElement,
    Element: win.Element,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    KeyboardEvent: win.KeyboardEvent,
    FormData: win.FormData,
    MutationObserver: win.MutationObserver,
    getComputedStyle: win.getComputedStyle.bind(win),
    matchMedia: win.matchMedia.bind(win),
    requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  };
  for (const name of ['DOMParser', 'Range', 'Text', 'DocumentFragment', 'Selection', 'ResizeObserver']) {
    if (win[name] !== undefined) globals[name] = win[name];
  }
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  Object.defineProperty(win.navigator, 'onLine', { value: false, configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true });
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;

  const errors = [];
  const fetchCalls = [];
  const originalError = console.error;
  const originalFetch = globalThis.fetch;
  console.error = (...args) => errors.push(args.map(String).join(' '));
  globalThis.fetch = async (input, init = {}) => {
    fetchCalls.push(`${init.method ?? 'GET'} ${String(input)}`);
    throw new TypeError('Failed to fetch');
  };

  try {
    // Kök pencere kapanmadan kaldırılsın diye (bkz. harness.mjs) DOM globallerinden sonra izlenir.
    trackReactRoots();
    const entryUrl = pathToFileURL(resolve('node_modules/.smoke/entry.js')).href;
    await import(entryUrl);

    await waitFor(
      () => root.querySelector('[data-testid="offline-banner"]') && root.querySelector('[data-entry-id="offline-entry-1"]'),
      'Çevrimdışı önbellek ekranı veya bandı açılmadı',
    );
    assert.equal(root.querySelector('[data-testid="error-boundary"]'), null, 'ErrorBoundary yedek ekranı göründü');

    const banner = root.querySelector('[data-testid="offline-banner"]');
    assert.match(banner.textContent, /Çevrimdışı — son senkron:/);
    assert.match(root.textContent, /Laplace dönüşümü/);

    // Günüm sekmesindeki düzenleme kontrolleri devre dışı, gün gezinmesi etkin.
    const findButton = (text) =>
      [...root.querySelectorAll('button')].find((b) => b.textContent.includes(text));
    assert.equal(findButton('Kayıt ekle')?.disabled, true);
    assert.equal(findButton('Günlüğümü doldur')?.disabled, true);
    // The reading box opens the reading form; offline it is plain text.
    assert.ok(root.querySelector('article.stat-card.peach'), 'okuma kutusu düz metin olmalı');
    assert.equal(root.querySelector('button.stat-card'), null);
    assert.equal(root.querySelector('[data-entry-id="offline-entry-1"] .entry-action')?.disabled, true);
    assert.equal(root.querySelector('button[aria-label="Önceki gün"]')?.disabled, false);

    // Gün planı: bant görünür, İş ekle devre dışı, Önceki gün etkin.
    root.querySelector('.nav-item[aria-label="Gün planı"]').click();
    await waitFor(() => findButton('İş ekle'), 'Gün planı açılmadı');
    assert.ok(root.querySelector('[data-testid="offline-banner"]'));
    assert.equal(findButton('İş ekle')?.disabled, true);
    assert.equal(root.querySelector('button[aria-label="Önceki gün"]')?.disabled, false);

    // Odaklan: başlat ve elle kayıt devre dışı.
    root.querySelector('.nav-item[aria-label="Odaklan"]').click();
    await waitFor(() => findButton('Odaklanmaya başla'), 'Odaklan açılmadı');
    assert.ok(root.querySelector('[data-testid="offline-banner"]'));
    assert.equal(findButton('Odaklanmaya başla')?.disabled, true);
    assert.equal(findButton('Elle kayıt ekle')?.disabled, true);

    // Dersler & takvim: tarih ekle devre dışı.
    root.querySelector('.nav-item[aria-label="Dersler & takvim"]').click();
    await waitFor(() => findButton('Tarih ekle'), 'Dersler & takvim açılmadı');
    assert.ok(root.querySelector('[data-testid="offline-banner"]'));
    assert.equal(findButton('Tarih ekle')?.disabled, true);

    // Hedeflerim: hedef düzenle devre dışı.
    root.querySelector('.nav-item[aria-label="Hedeflerim"]').click();
    await waitFor(() => findButton('Hedeflerimi belirle'), 'Hedeflerim açılmadı');
    assert.ok(root.querySelector('[data-testid="offline-banner"]'));
    assert.equal(findButton('Hedeflerimi belirle')?.disabled, true);

    // Hesap ve ayarlar: yazma işlemleri devre dışı.
    root.querySelector('.nav-item[aria-label="Hesap ve ayarlar"]').click();
    await waitFor(() => root.querySelector('[data-settings-group="data"] .settings-group-toggle'), 'Hesap ve ayarlar açılmadı');
    root.querySelector('[data-settings-group="data"] .settings-group-toggle').click();
    await waitFor(() => findButton('Kategorileri düzenle'), 'Veri ve hesap grubu açılmadı');
    assert.ok(root.querySelector('[data-testid="offline-banner"]'));
    assert.equal(findButton('Kategorileri düzenle')?.disabled, true);
    assert.equal(findButton('Yedekten geri yükle')?.disabled, true);
    assert.equal(findButton('Çıkış yap')?.disabled, true);

    // Ayarlar'dan Alışkanlıklar sekmesini açıp çevrimdışı salt-okunur hâlini doğrula.
    const showHabitsBox = root.querySelector('.settings-toggle input[type="checkbox"]');
    assert.ok(showHabitsBox, 'Alışkanlıklar göster/gizle anahtarı görünmedi');
    showHabitsBox.click();
    await waitFor(() => root.querySelector('.nav-item[aria-label="Alışkanlıklar"]'), 'Alışkanlıklar sekmesi geri açılmadı');
    root.querySelector('.nav-item[aria-label="Alışkanlıklar"]').click();
    await waitFor(() => findButton('Alışkanlık ekle'), 'Alışkanlıklar açılmadı');
    assert.ok(root.querySelector('[data-testid="offline-banner"]'));
    assert.equal(findButton('Alışkanlık ekle')?.disabled, true);

    // Envanter sekmesi çevrimdışı yazılabilir: salt-okunur bandı gizlenir.
    root.querySelector('.nav-item[aria-label="Envanter"]').click();
    await waitFor(() => root.querySelector('[data-testid="inventory-view"]'), 'Envanter açılmadı');
    assert.equal(root.querySelector('[data-testid="offline-banner"]'), null);

    assert.equal(
      fetchCalls.some((c) => c.startsWith('PUT /api/state')),
      false,
      `Çevrimdışı salt-okunur oturumda PUT /api/state çağrılmamalı: ${fetchCalls.join(', ')}`,
    );
    assert.deepEqual(errors, [], `konsola hata yazıldı:\n${errors.join('\n')}`);
  } finally {
    await teardown(win);
    console.error = originalError;
    globalThis.fetch = originalFetch;
  }
});
