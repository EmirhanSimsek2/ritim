export const SHOW_HABITS_KEY = 'ritim-show-habits';
export const SHOW_LOW_STOCK_KEY = 'ritim-show-low-stock';
export const SHOW_NOTIFICATIONS_KEY = 'ritim-show-notifications';

export interface PrefStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function defaultStorage(): PrefStorage | null {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

/** Alışkanlıklar sekmesi varsayılan olarak menüde gizlidir (veri silinmez; Ayarlar'dan açılır). */
export function readShowHabits(storage: PrefStorage | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(SHOW_HABITS_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeShowHabits(show: boolean, storage: PrefStorage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(SHOW_HABITS_KEY, show ? '1' : '0');
  } catch {
    // Depolama kısıtında sessizce bellek durumuna düşülür.
  }
}

/** Günüm ekranındaki Azalan parçalar kartı varsayılan olarak açıktır; Ayarlar'dan gizlenebilir. */
export function readShowLowStock(storage: PrefStorage | null = defaultStorage()): boolean {
  if (!storage) return true;
  try {
    return storage.getItem(SHOW_LOW_STOCK_KEY) !== '0';
  } catch {
    return true;
  }
}

export function writeShowLowStock(show: boolean, storage: PrefStorage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(SHOW_LOW_STOCK_KEY, show ? '1' : '0');
  } catch {
    // Depolama kısıtında sessizce bellek durumuna düşülür.
  }
}

/** v3.1 Paket 2: Bildirim Merkezi varsayılan açıktır; kapatılınca zil ve Günüm uyarı bantları gizlenir. */
export function readShowNotifications(storage: PrefStorage | null = defaultStorage()): boolean {
  if (!storage) return true;
  try {
    return storage.getItem(SHOW_NOTIFICATIONS_KEY) !== '0';
  } catch {
    return true;
  }
}

export function writeShowNotifications(show: boolean, storage: PrefStorage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(SHOW_NOTIFICATIONS_KEY, show ? '1' : '0');
  } catch {
    // Depolama kısıtında sessizce bellek durumuna düşülür.
  }
}

export const MAIN_TABS_KEY = 'ritim-main-tabs';
/** Tabs kept in the bottom bar (and the floating menu); everything else opens from "More". */
export const DEFAULT_MAIN_TABS: readonly string[] = ['today', 'planner', 'focus', 'notes'];
export const MAIN_TAB_CHOICES: readonly string[] = ['planner', 'focus', 'habits', 'review', 'courses', 'goals', 'notes', 'inventory', 'projects'];
export const MAX_MAIN_TABS = 4;

/** "Today" always comes first; unknown and repeated ids are dropped. */
export function normalizeMainTabs(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_MAIN_TABS];
  const chosen = MAIN_TAB_CHOICES.filter((id) => raw.includes(id));
  return ['today', ...chosen.slice(0, MAX_MAIN_TABS - 1)];
}

export function readMainTabs(storage: PrefStorage | null = defaultStorage()): string[] {
  try {
    return normalizeMainTabs(JSON.parse(storage?.getItem(MAIN_TABS_KEY) ?? 'null'));
  } catch {
    return [...DEFAULT_MAIN_TABS];
  }
}

export function writeMainTabs(tabs: readonly string[], storage: PrefStorage | null = defaultStorage()): void {
  try {
    storage?.setItem(MAIN_TABS_KEY, JSON.stringify(tabs));
  } catch {
    // Without storage the choice lasts until the page is closed.
  }
}

export const TODAY_MORE_KEY = 'ritim-today-more';

/** Are the extra cards at the bottom of "Today" open? Closed until the user opens them once. */
export function readTodayMore(storage: PrefStorage | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(TODAY_MORE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeTodayMore(open: boolean, storage: PrefStorage | null = defaultStorage()): void {
  try {
    storage?.setItem(TODAY_MORE_KEY, open ? '1' : '0');
  } catch {
    // Without storage the cards close again with the page.
  }
}
