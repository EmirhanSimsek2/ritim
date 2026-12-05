// §11.4 Yedek hatırlatıcısı: son JSON yedeğinin zamanı bu cihazın localStorage'ında tutulur.
// Yedek dosyası indirildiği cihazda durduğu için bilgi de cihaza özeldir; sunucuya/yedeğe gitmez.

export const BACKUP_REMIND_DAYS = 14;
export const BACKUP_SNOOZE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

const KEYS = {
  last: 'ritim-last-backup-at',
  firstSeen: 'ritim-backup-first-seen',
  snooze: 'ritim-backup-snooze-until',
} as const;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export type BackupInfo = {
  /** Son başarılı yedek (ms) ya da hiç alınmadıysa null. */
  lastAt: number | null;
  /** Bu cihazda hatırlatıcının ilk görüldüğü an; yeni cihaz hemen uyarılmaz. */
  firstSeenAt: number;
  /** "Sonra hatırlat" ile ertelenen bitiş anı. */
  snoozeUntil: number;
};

function storage(store?: Store | null): Store | null {
  try {
    return store ?? (typeof localStorage === 'undefined' ? null : localStorage);
  } catch {
    return null;
  }
}

function readNumber(store: Store | null, key: string): number | null {
  try {
    const raw = store?.getItem(key);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function write(store: Store | null, key: string, value: number) {
  try {
    store?.setItem(key, String(Math.round(value)));
  } catch {
    // Gizli sekme / dolu depolama: hatırlatıcı yalnızca bu oturumda yanlış olur, uygulama çalışır.
  }
}

/** Kayıtlı bilgiyi okur; ilk kez çağrılınca "ilk görülme" anını yazar. */
export function readBackupInfo(now = Date.now(), store?: Store | null): BackupInfo {
  const s = storage(store);
  let firstSeenAt = readNumber(s, KEYS.firstSeen);
  if (firstSeenAt === null || firstSeenAt > now) {
    firstSeenAt = now;
    write(s, KEYS.firstSeen, now);
  }
  return {
    lastAt: readNumber(s, KEYS.last),
    firstSeenAt,
    snoozeUntil: readNumber(s, KEYS.snooze) ?? 0,
  };
}

/** Başarılı yedekten sonra çağrılır; ertelemeyi de temizler. */
export function markBackup(now = Date.now(), store?: Store | null): BackupInfo {
  const s = storage(store);
  write(s, KEYS.last, now);
  try {
    s?.setItem(KEYS.snooze, '0');
  } catch {
    // yok say
  }
  return { ...readBackupInfo(now, s), lastAt: now, snoozeUntil: 0 };
}

export function snoozeBackup(now = Date.now(), store?: Store | null): number {
  const until = now + BACKUP_SNOOZE_DAYS * DAY_MS;
  write(storage(store), KEYS.snooze, until);
  return until;
}

/** Tam gün olarak yaş; gelecekteki (saat kayması) değerler 0 sayılır. */
export function backupAgeDays(lastAt: number | null, now = Date.now()): number | null {
  if (lastAt === null) return null;
  return Math.max(0, Math.floor((now - lastAt) / DAY_MS));
}

/** Son yedek (yoksa ilk görülme) 14 günden eskiyse ve ertelenmemişse hatırlat. */
export function shouldRemindBackup(info: BackupInfo, now = Date.now()): boolean {
  if (now < info.snoozeUntil) return false;
  const since = info.lastAt ?? info.firstSeenAt;
  return now - since >= BACKUP_REMIND_DAYS * DAY_MS;
}
