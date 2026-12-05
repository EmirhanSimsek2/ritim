// §11.4: yedek hatırlatıcısı — cihaz-yerel kayıt, 14 gün eşiği, 7 gün erteleme ve çizim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BACKUP_REMIND_DAYS,
  backupAgeDays,
  markBackup,
  readBackupInfo,
  shouldRemindBackup,
  snoozeBackup,
} from '../src/lib/backup-reminder.ts';
import { loadComponent } from './helpers/load-tsx.mjs';

const { default: BackupReminder, BackupStatusLine } = loadComponent(
  '../src/components/BackupReminder.tsx',
  import.meta.url,
);

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 1, 9);

function memoryStore() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    map,
  };
}

test('yeni cihaz hemen uyarılmaz; hiç yedek yoksa ilk görülmeden 14 gün sonra hatırlatır', () => {
  const store = memoryStore();
  const first = readBackupInfo(T0, store);
  assert.deepEqual(first, { lastAt: null, firstSeenAt: T0, snoozeUntil: 0 });
  assert.equal(shouldRemindBackup(first, T0 + 13 * DAY), false);
  // İlk görülme anı ikinci okumada değişmez.
  const later = readBackupInfo(T0 + BACKUP_REMIND_DAYS * DAY, store);
  assert.equal(later.firstSeenAt, T0);
  assert.equal(shouldRemindBackup(later, T0 + BACKUP_REMIND_DAYS * DAY), true);
});

test('yedek alınınca sayaç sıfırlanır, erteleme temizlenir; 14 gün sonra yeniden hatırlatır', () => {
  const store = memoryStore();
  readBackupInfo(T0, store);
  snoozeBackup(T0, store);
  const marked = markBackup(T0 + DAY, store);
  assert.equal(marked.lastAt, T0 + DAY);
  assert.equal(marked.snoozeUntil, 0);
  const info = readBackupInfo(T0 + 2 * DAY, store);
  assert.equal(info.lastAt, T0 + DAY);
  assert.equal(shouldRemindBackup(info, T0 + 14 * DAY), false);
  assert.equal(shouldRemindBackup(info, T0 + 15 * DAY), true);
});

test('"Sonra hatırlat" 7 gün susturur', () => {
  const store = memoryStore();
  readBackupInfo(T0, store);
  const now = T0 + 20 * DAY;
  const until = snoozeBackup(now, store);
  assert.equal(until, now + 7 * DAY);
  const info = readBackupInfo(now, store);
  assert.equal(shouldRemindBackup(info, now + 6 * DAY), false);
  assert.equal(shouldRemindBackup(info, now + 7 * DAY), true);
});

test('bozuk ya da gelecekteki kayıtlar güvenle ele alınır; depolama hatası uygulamayı durdurmaz', () => {
  const store = memoryStore();
  store.setItem('ritim-last-backup-at', 'abc');
  store.setItem('ritim-backup-first-seen', String(T0 + 99 * DAY));
  const info = readBackupInfo(T0, store);
  assert.equal(info.lastAt, null);
  assert.equal(info.firstSeenAt, T0);
  assert.equal(backupAgeDays(T0 + DAY, T0), 0);
  assert.equal(backupAgeDays(T0, T0 + 3 * DAY + 5), 3);
  assert.equal(backupAgeDays(null, T0), null);

  const broken = {
    getItem: () => {
      throw new Error('erişim yok');
    },
    setItem: () => {
      throw new Error('kota');
    },
  };
  assert.doesNotThrow(() => readBackupInfo(T0, broken));
  assert.doesNotThrow(() => markBackup(T0, broken));
  assert.doesNotThrow(() => snoozeBackup(T0, broken));
});

test('Ayarlar satırı: hiç / bugün / X gün önce; eskiyse vurgulanır', () => {
  const html = (props) => renderToStaticMarkup(createElement(BackupStatusLine, { now: T0, ...props }));
  assert.match(html({ lastAt: null, stale: false }), /Bu cihazdan henüz yedek alınmadı/);
  assert.match(html({ lastAt: T0 - 3600_000, stale: false }), /bugün/);
  const old = html({ lastAt: T0 - 20 * DAY, stale: true });
  assert.match(old, /20 gün önce/);
  assert.match(old, /backup-stale/);
});

test('hatırlatma bandı gün sayısını, "Şimdi yedekle" ve erteleme düğmesini gösterir', () => {
  const html = renderToStaticMarkup(
    createElement(BackupReminder, { lastAt: T0 - 16 * DAY, now: T0, onBackup: () => {}, onSnooze: () => {} }),
  );
  assert.match(html, /data-testid="backup-reminder"/);
  assert.match(html, /Son yedeğin 16 gün önce/);
  assert.match(html, /Şimdi yedekle/);
  assert.match(html, /aria-label="Sonra hatırlat \(7 gün\)"/);
  const never = renderToStaticMarkup(
    createElement(BackupReminder, { lastAt: null, now: T0, onBackup: () => {}, onSnooze: () => {} }),
  );
  assert.match(never, /henüz yedek almadın/);
});
