// §7.3 — Mevcut sekmeler için çevrimdışı salt-okunur durum önbelleği (`state-cache`).
// Son başarılı `GET /api/state` yanıtı IndexedDB'de saklanır; çevrimdışı/ağ hatasında buradan okunur.
// `PUT /api/state` ve 409 akışına dokunulmaz; çevrimdışı durum değişikliği kuyruğa alınmaz.
import { localDelete, localGet, localPut } from './local-db.ts';
import { stateSchema, type TrackerState } from './model.ts';

export const STATE_CACHE_KEY = 'tracker-state';
export const CANVAS_GRADES_CACHE_KEY = 'canvas-grades';
const TIME_ZONE = 'Europe/Istanbul';

export interface CachedTrackerState {
  data: TrackerState;
  revision: number;
  syncedAt: number;
}

interface StoredStateRecord {
  key: string;
  data: TrackerState;
  revision: number;
  syncedAt: number;
}

/**
 * Son başarılı durum yanıtını `state-cache` deposuna yazar.
 * Önbellek yazma hatası canlı akışı hiçbir zaman kesmez.
 */
export async function writeStateCache(
  data: TrackerState,
  revision: number,
  syncedAt = Date.now(),
): Promise<boolean> {
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    typeof syncedAt !== 'number' ||
    !Number.isFinite(syncedAt) ||
    syncedAt <= 0
  ) {
    return false;
  }
  try {
    const record: StoredStateRecord = {
      key: STATE_CACHE_KEY,
      data,
      revision,
      syncedAt,
    };
    await localPut('state-cache', record as unknown as Record<string, unknown>);
    return true;
  } catch {
    return false;
  }
}

/**
 * `state-cache` deposundan son geçerli durumu okur ve `stateSchema` ile doğrular.
 * Eksik veya bozuk kayıt varsa `null` döner.
 */
export async function readStateCache(): Promise<CachedTrackerState | null> {
  try {
    const rec = await localGet<Record<string, unknown>>('state-cache', STATE_CACHE_KEY);
    if (!rec || typeof rec !== 'object') return null;
    const revision = rec.revision;
    const syncedAt = rec.syncedAt;
    if (
      typeof revision !== 'number' ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      typeof syncedAt !== 'number' ||
      !Number.isFinite(syncedAt) ||
      syncedAt <= 0
    ) {
      return null;
    }
    const parsed = stateSchema.safeParse(rec.data);
    if (!parsed.success) return null;
    return { data: parsed.data, revision, syncedAt };
  } catch {
    return null;
  }
}

/** Önbelleğe alınmış durumu temizler (`notes-cursor` ve `inventory-synced` anahtarlarına dokunmaz). */
export async function clearStateCache(): Promise<void> {
  try {
    await Promise.all([
      localDelete('state-cache', STATE_CACHE_KEY),
      localDelete('state-cache', CANVAS_GRADES_CACHE_KEY),
    ]);
  } catch {
    // Temizleme hatası akışı kesmez.
  }
}

export function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/**
 * Çevrimdışıyken yalnızca okunabilir olan mevcut sekmeleri ayırt eder.
 * Notlar ve Envanter kendi çevrimdışı outbox senkronizasyonuna sahiptir.
 */
export function isReadOnlyOfflineTab(tab: string): boolean {
  return tab !== 'notes' && tab !== 'inventory';
}

function istanbulDateKey(epochMs: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(epochMs));
}

/** Son senkron zamanını İstanbul saat diliminde biçimlendirir (aynı gün `HH:MM`, diğer gün `4 Ara 14:35`). */
export function formatSyncTime(
  syncedAt: number | null,
  now = Date.now(),
  locale = 'tr-TR',
): string {
  if (syncedAt === null || !Number.isFinite(syncedAt) || syncedAt <= 0) return '';
  const date = new Date(syncedAt);
  if (istanbulDateKey(syncedAt) === istanbulDateKey(now)) {
    return new Intl.DateTimeFormat(locale, {
      timeZone: TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  }
  return new Intl.DateTimeFormat(locale, {
    timeZone: TIME_ZONE,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/** §7.3 band başlığı: "Çevrimdışı — son senkron: <saat>". */
export function formatOfflineBannerTitle(syncedAt: number | null, now = Date.now()): string {
  const time = formatSyncTime(syncedAt, now);
  return time ? `Çevrimdışı — son senkron: ${time}` : 'Çevrimdışı — salt okunur görünüm';
}
