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
