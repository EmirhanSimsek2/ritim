import type { MessageKey } from '../i18n/index.ts';
import type { ReadingGoalStatus } from './goals.ts';
import { defaultStorage, type PrefStorage } from './nav-prefs.ts';
import type { SettingsGroupId } from './settings-target.ts';

/**
 * v3.1 Paket 2 — Uygulama içi Bildirim Merkezi (saf toplayıcı).
 * Yeni API veya D1 tablosu yok: eldeki durumdan deterministik bir liste üretir. "Bugün gösterme" ve kategori
 * tercihleri yalnızca bu cihazda (localStorage) tutulur.
 */

export const NOTIFICATION_CATEGORIES = ['mail', 'exams', 'reading', 'backup', 'sync', 'workshop'] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];
export type NotificationLevel = 'urgent' | 'warning' | 'info';
export type NotificationTab = 'courses' | 'projects' | 'inventory' | 'settings';

export type NotificationAction =
  | { kind: 'navigate'; tab: NotificationTab; settingsGroup?: SettingsGroupId; suggestionId?: string }
  | { kind: 'reading' }
  | { kind: 'backup' }
  | { kind: 'snoozeBackup' };

export type NotificationText = { key: MessageKey; params?: Record<string, string | number> };

export interface AppNotification {
  id: string;
  category: NotificationCategory;
  level: NotificationLevel;
  title: NotificationText;
  /** Kullanıcı verisinden gelen ham metin (ders/sınav/mail başlığı); çevrilmez. */
  detail?: string;
  actions: { label: MessageKey; action: NotificationAction }[];
}

export interface NotificationInput {
  /** Pending suggestions without the ones whose day has passed. */
  mailSuggestions: readonly { id: string; urgency: string; title: string }[];
  /** `upcomingExamsWithin(..., 7)` çıktısı + ders adı. */
  upcomingExams: readonly { id: string; label: string; courseName: string; daysLeft: number }[];
  readingStatus: ReadingGoalStatus | null;
  backup: { due: boolean; days: number | null };
  sync: { failed: number; noteConflicts?: number; error: boolean };
  staleProjects: readonly { id: string; name: string; days: number }[];
  lowStockCount: number;
  /** v3.1 Paket 4: etkin mail-ingest anahtarı 48 saattir istek almadı. */
  mailSilent?: boolean;
}

const LEVEL_ORDER: Record<NotificationLevel, number> = { urgent: 0, warning: 1, info: 2 };

export function examLevel(daysLeft: number): NotificationLevel {
  if (daysLeft <= 1) return 'urgent';
  if (daysLeft <= 3) return 'warning';
  return 'info';
}

export function buildNotifications(input: NotificationInput): AppNotification[] {
  const list: AppNotification[] = [];
  const goCourses = { label: 'notif.goCourses' as const, action: { kind: 'navigate', tab: 'courses' } as const };

  // 1. Mail: acil öneriler tek tek, diğerleri tek özet satırında.
  const urgentMail = input.mailSuggestions.filter((s) => s.urgency === 'high');
  const otherMail = input.mailSuggestions.length - urgentMail.length;
  for (const s of urgentMail) {
    list.push({
      id: `mail:${s.id}`,
      category: 'mail',
      level: 'urgent',
      title: { key: 'notif.mailUrgent' },
      detail: s.title,
      actions: [{ label: 'notif.goSuggestion', action: { kind: 'navigate', tab: 'courses', suggestionId: s.id } }],
    });
  }
  if (otherMail > 0) {
    list.push({
      id: `mail:pending:${otherMail}`,
      category: 'mail',
      level: 'info',
      title: { key: 'notif.mailPending', params: { count: otherMail } },
      actions: [goCourses],
    });
  }

  if (input.mailSilent) {
    list.push({
      id: 'mail:silent',
      category: 'mail',
      level: 'warning',
      title: { key: 'notif.mailSilent' },
      actions: [{ label: 'notif.goMailSettings', action: { kind: 'navigate', tab: 'settings', settingsGroup: 'connections' } }],
    });
  }

  // 2. Sınavlar: 0 / 1 / 2–3 / 4–7 gün.
  for (const exam of input.upcomingExams) {
    if (exam.daysLeft < 0 || exam.daysLeft > 7) continue;
    const title: NotificationText =
      exam.daysLeft === 0
        ? { key: 'notif.examToday' }
        : exam.daysLeft === 1
          ? { key: 'notif.examTomorrow' }
          : { key: 'notif.examInDays', params: { count: exam.daysLeft } };
    list.push({
      id: `exam:${exam.id}:${exam.daysLeft}`,
      category: 'exams',
      level: examLevel(exam.daysLeft),
      title,
      detail: [exam.courseName, exam.label].filter(Boolean).join(' · '),
      actions: [goCourses],
    });
  }

  // 3. Okuma: hatırlatma saatinden sonra bugün kayıt yok.
  if (input.readingStatus === 'missed') {
    list.push({
      id: 'reading:missed',
      category: 'reading',
      level: 'warning',
      title: { key: 'notif.readingMissed' },
      actions: [{ label: 'notif.logReading', action: { kind: 'reading' } }],
    });
  }

  // 4. Yedek: 14+ gün (ertelenmemişse).
  if (input.backup.due) {
    list.push({
      id: 'backup:due',
      category: 'backup',
      level: 'warning',
      title:
        input.backup.days === null
          ? { key: 'backup.remindNever' }
          : { key: 'backup.remindDays', params: { count: input.backup.days } },
      actions: [
        { label: 'backup.now', action: { kind: 'backup' } },
        { label: 'backup.later', action: { kind: 'snoozeBackup' } },
      ],
    });
  }

  // 5. Senkron: kalıcı hatalı kuyruk işleri, not çakışmaları ve son kaydın sunucuya ulaşmaması.
  const goSync = { label: 'notif.goSettings' as const, action: { kind: 'navigate', tab: 'settings' } as const };
  if (input.sync.failed > 0) {
    list.push({
      id: `sync:failed:${input.sync.failed}`,
      category: 'sync',
      level: 'urgent',
      title: { key: 'notif.syncFailed', params: { count: input.sync.failed } },
      actions: [goSync],
    });
  }
  const noteConflicts = input.sync.noteConflicts ?? 0;
  if (noteConflicts > 0) {
    list.push({
      id: `sync:note-conflicts:${noteConflicts}`,
      category: 'sync',
      level: 'urgent',
      title: { key: 'notif.noteConflicts', params: { count: noteConflicts } },
      actions: [goSync],
    });
  }
  if (input.sync.error) {
    list.push({ id: 'sync:error', category: 'sync', level: 'warning', title: { key: 'notif.syncError' }, actions: [goSync] });
  }

  // 6. Atölye: 7+ gündür dokunulmayan aktif projeler ve azalan parçalar.
  for (const project of input.staleProjects) {
    list.push({
      id: `stale:${project.id}`,
      category: 'workshop',
      level: 'info',
      title: { key: 'notif.staleProject', params: { name: project.name, count: project.days } },
      actions: [{ label: 'notif.goProjects', action: { kind: 'navigate', tab: 'projects' } }],
    });
  }
  if (input.lowStockCount > 0) {
    list.push({
      id: `lowstock:${input.lowStockCount}`,
      category: 'workshop',
      level: 'info',
      title: { key: 'notif.lowStock', params: { count: input.lowStockCount } },
      actions: [{ label: 'notif.goInventory', action: { kind: 'navigate', tab: 'inventory' } }],
    });
  }

  // Öncelik: urgent → warning → info; eşitlikte üretim sırası (kategori sırası) korunur.
  return list
    .map((n, index) => ({ n, index }))
    .sort((a, b) => LEVEL_ORDER[a.n.level] - LEVEL_ORDER[b.n.level] || a.index - b.index)
    .map(({ n }) => n);
}

// ---- Cihaz tercihleri: "bugün gösterme" ve kategori anahtarları ----

export const NOTIF_DISMISSED_KEY = 'ritim-notif-dismissed';
export const NOTIF_CATEGORIES_KEY = 'ritim-notif-categories';
const MAX_DISMISSED = 200;

export type DismissedMap = Record<string, string>;
export type CategoryPrefs = Record<NotificationCategory, boolean>;

/** Yalnızca `today` tarihli susturmaları döndürür; eski günler kendiliğinden düşer. */
export function readDismissed(today: string, storage: PrefStorage | null = defaultStorage()): DismissedMap {
  if (!storage) return {};
  try {
    const raw: unknown = JSON.parse(storage.getItem(NOTIF_DISMISSED_KEY) ?? '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: DismissedMap = {};
    for (const [id, date] of Object.entries(raw as Record<string, unknown>)) {
      if (date === today && id.length <= 200) out[id] = today;
    }
    return out;
  } catch {
    return {};
  }
}

export function dismissNotifications(
  ids: readonly string[],
  today: string,
  current: DismissedMap,
  storage: PrefStorage | null = defaultStorage(),
): DismissedMap {
  const next: DismissedMap = {};
  for (const [id, date] of Object.entries(current)) if (date === today) next[id] = date;
  for (const id of ids) next[id] = today;
  const trimmed = Object.fromEntries(Object.entries(next).slice(-MAX_DISMISSED));
  try {
    storage?.setItem(NOTIF_DISMISSED_KEY, JSON.stringify(trimmed));
  } catch {
    // Depolama kısıtında yalnızca bellekte kalır.
  }
  return trimmed;
}

export function defaultCategoryPrefs(): CategoryPrefs {
  return Object.fromEntries(NOTIFICATION_CATEGORIES.map((c) => [c, true])) as CategoryPrefs;
}

export function readCategoryPrefs(storage: PrefStorage | null = defaultStorage()): CategoryPrefs {
  const prefs = defaultCategoryPrefs();
  if (!storage) return prefs;
  try {
    const raw: unknown = JSON.parse(storage.getItem(NOTIF_CATEGORIES_KEY) ?? '{}');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const c of NOTIFICATION_CATEGORIES) {
        if ((raw as Record<string, unknown>)[c] === false) prefs[c] = false;
      }
    }
  } catch {
    // Bozuk kayıt → hepsi açık.
  }
  return prefs;
}

export function writeCategoryPrefs(prefs: CategoryPrefs, storage: PrefStorage | null = defaultStorage()): void {
  try {
    storage?.setItem(NOTIF_CATEGORIES_KEY, JSON.stringify(prefs));
  } catch {
    // Depolama kısıtında yalnızca bellekte kalır.
  }
}

/** Görünür liste: kategorisi açık ve `today` günü susturulmamış bildirimler (gün dönünce susturma düşer). */
export function visibleNotifications(
  list: readonly AppNotification[],
  dismissed: DismissedMap,
  categories: CategoryPrefs,
  today: string,
): AppNotification[] {
  return list.filter((n) => categories[n.category] !== false && dismissed[n.id] !== today);
}
