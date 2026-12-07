export const SHOW_HABITS_KEY = 'ritim-show-habits';

export interface PrefStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): PrefStorage | null {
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
