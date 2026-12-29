// v3.1 Paket 2: Bildirim Merkezi — saf toplayıcı, öncelik sırası, cihaz tercihleri ve panel çizimi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildNotifications,
  defaultCategoryPrefs,
  dismissNotifications,
  examLevel,
  readCategoryPrefs,
  readDismissed,
  visibleNotifications,
  writeCategoryPrefs,
  NOTIF_DISMISSED_KEY,
} from '../src/lib/notifications.ts';
import { readShowNotifications, writeShowNotifications, SHOW_NOTIFICATIONS_KEY } from '../src/lib/nav-prefs.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: NotificationCenter } = loadComponent('../src/components/NotificationCenter.tsx', import.meta.url);

function memoryStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), map };
}

const EMPTY = {
  mailSuggestions: [],
  upcomingExams: [],
  readingStatus: null,
  backup: { due: false, days: null },
  sync: { failed: 0, error: false },
  staleProjects: [],
  lowStockCount: 0,
};

test('boş durumda bildirim yok', () => {
  assert.deepEqual(buildNotifications(EMPTY), []);
});

test('mail: acil öneriler tek tek, diğerleri tek özet satırı; acil olmayan yalnızca bilgi', () => {
  const list = buildNotifications({
    ...EMPTY,
    mailSuggestions: [
      { id: 'a', urgency: 'high', title: 'DE vize ertelendi' },
      { id: 'b', urgency: 'normal', title: 'Duyuru' },
      { id: 'c', urgency: 'normal', title: 'Duyuru 2' },
    ],
  });
  assert.deepEqual(
    list.map((n) => [n.id, n.level, n.title.key]),
    [
      ['mail:a', 'urgent', 'notif.mailUrgent'],
      ['mail:pending:2', 'info', 'notif.mailPending'],
    ],
  );
  assert.equal(list[0].detail, 'DE vize ertelendi');
  assert.deepEqual(list[0].actions[0].action, { kind: 'navigate', tab: 'courses', suggestionId: 'a' });
  assert.deepEqual(list[1].actions[0].action, { kind: 'navigate', tab: 'courses' });
  assert.deepEqual(list[1].title.params, { count: 2 });
});

test('sınav: 0/1 gün acil, 2–3 uyarı, 4–7 bilgi; 7 gün ötesi ve geçmiş gösterilmez', () => {
  assert.equal(examLevel(0), 'urgent');
  assert.equal(examLevel(1), 'urgent');
  assert.equal(examLevel(3), 'warning');
  assert.equal(examLevel(4), 'info');
  const list = buildNotifications({
    ...EMPTY,
    upcomingExams: [
      { id: 'e0', label: 'Final', courseName: 'Digital Electronics', daysLeft: 0 },
      { id: 'e1', label: 'Quiz', courseName: 'Calculus', daysLeft: 1 },
      { id: 'e5', label: 'Lab', courseName: 'Circuits', daysLeft: 5 },
      { id: 'e9', label: 'Uzak', courseName: 'X', daysLeft: 9 },
      { id: 'eNeg', label: 'Geçti', courseName: 'X', daysLeft: -1 },
    ],
  });
  assert.deepEqual(
    list.map((n) => [n.id, n.level, n.title.key]),
    [
      ['exam:e0:0', 'urgent', 'notif.examToday'],
      ['exam:e1:1', 'urgent', 'notif.examTomorrow'],
      ['exam:e5:5', 'info', 'notif.examInDays'],
    ],
  );
  assert.equal(list[0].detail, 'Digital Electronics · Final');
  assert.deepEqual(list[2].title.params, { count: 5 });
});

test('okuma, yedek, senkron ve atölye; öncelik urgent → warning → info, eşitlikte kategori sırası', () => {
  const list = buildNotifications({
    ...EMPTY,
    mailSuggestions: [{ id: 'n', urgency: 'normal', title: 'x' }],
    readingStatus: 'missed',
    backup: { due: true, days: 16 },
    sync: { failed: 2, error: true },
    staleProjects: [{ id: 'p1', name: 'Sera', days: 9 }],
    lowStockCount: 3,
  });
  assert.deepEqual(
    list.map((n) => `${n.level}:${n.id}`),
    [
      'urgent:sync:failed:2',
      'warning:reading:missed',
      'warning:backup:due',
      'warning:sync:error',
      'info:mail:pending:1',
      'info:stale:p1',
      'info:lowstock:3',
    ],
  );
  const backup = list.find((n) => n.id === 'backup:due');
  assert.deepEqual(backup.title, { key: 'backup.remindDays', params: { count: 16 } });
  assert.deepEqual(
    backup.actions.map((a) => a.action.kind),
    ['backup', 'snoozeBackup'],
  );
  assert.deepEqual(list.find((n) => n.id === 'stale:p1').title.params, { name: 'Sera', count: 9 });
  assert.equal(
    buildNotifications({ ...EMPTY, backup: { due: true, days: null } })[0].title.key,
    'backup.remindNever',
  );
  assert.equal(buildNotifications({ ...EMPTY, readingStatus: 'progress' }).length, 0);
});

test('readShowNotifications: varsayılan açık, "0" kapalı, depolama yok/erişim hatası → açık', () => {
  assert.equal(readShowNotifications(memoryStore()), true);
  assert.equal(readShowNotifications(memoryStore({ [SHOW_NOTIFICATIONS_KEY]: '0' })), false);
  assert.equal(readShowNotifications(memoryStore({ [SHOW_NOTIFICATIONS_KEY]: '1' })), true);
  assert.equal(readShowNotifications(null), true);
  assert.equal(
    readShowNotifications({ getItem() { throw Error('blocked'); }, setItem() {} }),
    true,
  );
  const store = memoryStore();
  writeShowNotifications(false, store);
  assert.equal(store.map.get(SHOW_NOTIFICATIONS_KEY), '0');
  assert.equal(readShowNotifications(store), false);
  writeShowNotifications(true, store);
  assert.equal(readShowNotifications(store), true);
});

test('"bugün gösterme": yalnızca bugünün kayıtları okunur, gün dönünce düşer; bozuk kayıt boş sayılır', () => {
  const store = memoryStore({
    [NOTIF_DISMISSED_KEY]: JSON.stringify({ 'exam:e1:1': '2026-12-08', 'reading:missed': '2026-12-09' }),
  });
  assert.deepEqual(readDismissed('2026-12-09', store), { 'reading:missed': '2026-12-09' });
  const next = dismissNotifications(['backup:due'], '2026-12-09', readDismissed('2026-12-09', store), store);
  assert.deepEqual(next, { 'reading:missed': '2026-12-09', 'backup:due': '2026-12-09' });
  assert.deepEqual(JSON.parse(store.map.get(NOTIF_DISMISSED_KEY)), next);
  assert.deepEqual(readDismissed('2026-12-10', store), {});
  assert.deepEqual(readDismissed('2026-12-09', memoryStore({ [NOTIF_DISMISSED_KEY]: '{bozuk' })), {});
  assert.deepEqual(readDismissed('2026-12-09', memoryStore({ [NOTIF_DISMISSED_KEY]: '[1,2]' })), {});
});

test('kategori tercihleri: varsayılan hepsi açık, yalnızca açık false kapatır; görünür liste filtreler', () => {
  assert.deepEqual(readCategoryPrefs(memoryStore()), defaultCategoryPrefs());
  const store = memoryStore();
  writeCategoryPrefs({ ...defaultCategoryPrefs(), workshop: false, mail: 'evet' }, store);
  const prefs = readCategoryPrefs(store);
  assert.equal(prefs.workshop, false);
  assert.equal(prefs.mail, true);
  assert.deepEqual(readCategoryPrefs(memoryStore({ 'ritim-notif-categories': 'bozuk' })), defaultCategoryPrefs());

  const list = buildNotifications({ ...EMPTY, readingStatus: 'missed', lowStockCount: 2 });
  const today = '2026-12-09';
  assert.deepEqual(
    visibleNotifications(list, {}, prefs, today).map((n) => n.id),
    ['reading:missed'],
  );
  assert.deepEqual(visibleNotifications(list, { 'reading:missed': today }, defaultCategoryPrefs(), today).map((n) => n.id), [
    'lowstock:2',
  ]);
  // Dünkü susturma bugün geçerli değil.
  assert.equal(
    visibleNotifications(list, { 'reading:missed': '2026-12-08' }, defaultCategoryPrefs(), today).length,
    2,
  );
});

test('NotificationCenter: liste, seviye, eylemler, gizle düğmesi; boşken boş durum metni', () => {
  const notifications = buildNotifications({
    ...EMPTY,
    mailSuggestions: [{ id: 'a', urgency: 'high', title: 'DE vize ertelendi' }],
    backup: { due: true, days: 20 },
  });
  const props = {
    notifications,
    categories: defaultCategoryPrefs(),
    onToggleCategory() {},
    onAction() {},
    onDismiss() {},
    onDismissAll() {},
    onHideSection() {},
    onClose() {},
  };
  const html = renderToStaticMarkup(createElement(NotificationCenter, props));
  assert.match(html, /role="dialog"/);
  assert.match(html, /data-testid="notification-center"/);
  assert.match(html, /data-level="urgent"[^>]*data-notif-id="mail:a"/);
  assert.match(html, /Acil AGÜ maili/);
  assert.match(html, /DE vize ertelendi/);
  assert.match(html, /Son yedeğin 20 gün önce/);
  assert.match(html, /Şimdi yedekle/);
  assert.match(html, /Bildirim bölümünü gizle/);
  assert.match(html, /Tümünü okundu say/);
  const empty = renderToStaticMarkup(createElement(NotificationCenter, { ...props, notifications: [] }));
  assert.match(empty, /Şu an yeni bildirim yok\./);
  assert.match(empty, /data-testid="notif-mark-all"[^>]*disabled|disabled[^>]*data-testid="notif-mark-all"/);
});

test('not çakışmaları kendi acil bildirimiyle Ayarlar\'a gider; envanter çakışması sayılmaz', async () => {
  const list = buildNotifications({ ...EMPTY, sync: { failed: 0, noteConflicts: 2, error: false } });
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'sync:note-conflicts:2');
  assert.equal(list[0].level, 'urgent');
  assert.equal(list[0].category, 'sync');
  assert.deepEqual(list[0].title, { key: 'notif.noteConflicts', params: { count: 2 } });
  assert.deepEqual(list[0].actions[0].action, { kind: 'navigate', tab: 'settings' });

  // Gerçek outbox'ta yalnızca envanter çakışması varken status.conflicts > 0 olsa da not çakışması 0 sayılır.
  await import('fake-indexeddb/auto');
  const { IDBFactory } = await import('fake-indexeddb');
  const localDb = await import('../src/lib/local-db.ts');
  const outbox = await import('../src/lib/outbox.ts');
  const { createSyncEngine } = await import('../src/lib/sync.ts');
  localDb.resetLocalDbForTests();
  globalThis.indexedDB = new IDBFactory();

  const seq = await outbox.enqueueInventoryPut(
    { id: 'inv-nc-1', name: 'LED', category: 'LED', spec: '', quantity: 1, createdAt: 1, updatedAt: 1, version: 1 },
    1,
  );
  const entry = (await outbox.listOutbox()).find((e) => e.seq === seq);
  await outbox.saveOutboxEntry({ ...entry, status: 'conflict', error: 'conflict' });
  const engine = createSyncEngine();
  assert.equal((await engine.status()).conflicts, 1);
  assert.equal((await engine.noteConflicts()).length, 0);
  const none = buildNotifications({
    ...EMPTY,
    sync: { failed: 0, noteConflicts: (await engine.noteConflicts()).length, error: false },
  });
  assert.deepEqual(none, []);
});

