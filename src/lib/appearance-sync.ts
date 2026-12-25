import { z } from 'zod';

/**
 * v3.1 Paket 6 — Görünüm tercihlerini hesapla eşitleme.
 * Tema ilk boyamadan önce `public/theme.js` tarafından localStorage'dan okunur (açılışta yanıp sönme olmasın diye);
 * bu yüzden kaynak yine cihazın localStorage'ıdır, `state.appearance` onun hesapta tutulan kopyasıdır.
 * Kural: son değiştiren cihaz kazanır. Uzak kopya bu cihazın son eşitlemesinden yeniyse yerel değerler onunla
 * değiştirilir (önce yerel yedek alınır); yerelde değişiklik varsa hesaba yazılır.
 */

export const APPEARANCE_KEYS = [
  'ritim-theme',
  'ritim-palette',
  'ritim-custom-theme',
  'ritim-custom-theme-templates',
  'ritim-locale',
  'ritim-show-habits',
  'ritim-show-low-stock',
  'ritim-show-notifications',
  'ritim-notif-categories',
  'ritim-rail-courses',
  'ritim.mailGmailAccount',
] as const;
export type AppearanceKey = (typeof APPEARANCE_KEYS)[number];
export type AppearanceValues = Partial<Record<AppearanceKey, string>>;

export const MAX_APPEARANCE_VALUE = 16_000;
export const MAX_APPEARANCE_TOTAL = 40_000;

export const appearanceSchema = z.object({
  values: z
    .partialRecord(z.enum(APPEARANCE_KEYS), z.string().max(MAX_APPEARANCE_VALUE))
    .refine(
      (values) => Object.values(values).reduce((sum, v) => sum + (v?.length ?? 0), 0) <= MAX_APPEARANCE_TOTAL,
      'Görünüm tercihleri çok büyük.',
    ),
  updatedAt: z.number().finite().nonnegative(),
});
export type AppearanceState = z.infer<typeof appearanceSchema>;

/** Bu cihazın son eşitlediği uzak `updatedAt` değeri ve üzerine yazılmadan önceki yerel kopya. */
export const APPEARANCE_MARKER_KEY = 'ritim-appearance-synced-at';
export const APPEARANCE_BACKUP_KEY = 'ritim-appearance-backup';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
function defaultStore(): Store | null {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

export function readLocalAppearance(store: Store | null = defaultStore()): AppearanceValues {
  const values: AppearanceValues = {};
  if (!store) return values;
  for (const key of APPEARANCE_KEYS) {
    try {
      const value = store.getItem(key);
      if (value !== null && value.length <= MAX_APPEARANCE_VALUE) values[key] = value;
    } catch {
      // Erişim engelli depolama: o anahtar yok sayılır.
    }
  }
  return values;
}

/** Uzak değerleri yerelde tam karşılık olarak yazar: uzakta olmayan eşitlenen anahtar silinir. */
export function writeLocalAppearance(values: AppearanceValues, store: Store | null = defaultStore()): void {
  if (!store) return;
  for (const key of APPEARANCE_KEYS) {
    try {
      const value = values[key];
      if (value === undefined) store.removeItem(key);
      else store.setItem(key, value);
    } catch {
      // Depolama kısıtında sessizce geçilir.
    }
  }
}

export function sameAppearance(a: AppearanceValues | undefined, b: AppearanceValues | undefined): boolean {
  return APPEARANCE_KEYS.every((key) => (a?.[key] ?? null) === (b?.[key] ?? null));
}

export function isEmptyAppearance(values: AppearanceValues): boolean {
  return APPEARANCE_KEYS.every((key) => values[key] === undefined);
}

export function readAppearanceMarker(store: Store | null = defaultStore()): number {
  try {
    const n = Number(store?.getItem(APPEARANCE_MARKER_KEY) ?? 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

export function writeAppearanceMarker(updatedAt: number, store: Store | null = defaultStore()): void {
  try {
    store?.setItem(APPEARANCE_MARKER_KEY, String(updatedAt));
  } catch {
    // yok sayılır
  }
}

export type AppearanceDecision =
  | { kind: 'apply'; values: AppearanceValues; updatedAt: number }
  | { kind: 'mark'; updatedAt: number }
  | { kind: 'push'; values: AppearanceValues }
  | { kind: 'none' };

/**
 * Açılışta ne yapılacağı:
 * - Uzak kopya bu cihazın son eşitlemesinden yeni → farklıysa uygula, aynıysa yalnızca işaretle.
 * - Uzak kopya yok → yerelde ayar varsa hesaba yaz (ilk açan cihaz başlatır).
 * - Uzak kopya eski/aynı ama yerel farklı → yerel değişti, hesaba yaz.
 */
export function decideAppearanceSync(
  remote: AppearanceState | undefined,
  local: AppearanceValues,
  marker: number,
): AppearanceDecision {
  if (remote && remote.updatedAt > marker) {
    return sameAppearance(remote.values, local)
      ? { kind: 'mark', updatedAt: remote.updatedAt }
      : { kind: 'apply', values: remote.values, updatedAt: remote.updatedAt };
  }
  if (!remote) return isEmptyAppearance(local) ? { kind: 'none' } : { kind: 'push', values: local };
  return sameAppearance(remote.values, local) ? { kind: 'none' } : { kind: 'push', values: local };
}

/** Uzak değerler uygulanmadan önce bu cihazın görünümünü saklar ("önceki görünüme dön" için). */
export function backupLocalAppearance(values: AppearanceValues, now: number, store: Store | null = defaultStore()): void {
  if (isEmptyAppearance(values)) return;
  try {
    store?.setItem(APPEARANCE_BACKUP_KEY, JSON.stringify({ savedAt: now, values }));
  } catch {
    // Kota dolu olabilir; yedek alınamazsa uygulama yine de devam eder.
  }
}

export function readAppearanceBackup(store: Store | null = defaultStore()): { savedAt: number; values: AppearanceValues } | null {
  try {
    const raw: unknown = JSON.parse(store?.getItem(APPEARANCE_BACKUP_KEY) ?? 'null');
    if (!raw || typeof raw !== 'object') return null;
    const { savedAt, values } = raw as { savedAt?: unknown; values?: unknown };
    const parsed = appearanceSchema.shape.values.safeParse(values);
    if (typeof savedAt !== 'number' || !parsed.success) return null;
    return { savedAt, values: parsed.data };
  } catch {
    return null;
  }
}

export function clearAppearanceBackup(store: Store | null = defaultStore()): void {
  try {
    store?.removeItem(APPEARANCE_BACKUP_KEY);
  } catch {
    // yok sayılır
  }
}
