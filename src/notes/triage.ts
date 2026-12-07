// §11.3 Gelen Kutusu ayıklama: saf mantık (sıra, tuş eşlemesi, not yaması). Arayüz `InboxTriage.tsx`.
import type { Course, ProjectSpace } from '../lib/model.ts';
import { isTrashed, type Note } from '../lib/notes.ts';
import { listSpaces, type ResolvedSpace } from './filter.ts';

export type TriageAction =
  | { type: 'space'; index: number }
  | { type: 'archive' }
  | { type: 'keep' }
  | { type: 'skip' }
  | { type: 'delete' }
  | { type: 'open' }
  | { type: 'close' };

/** Ayıklanacak notlar: arşivde olmayan Gelen Kutusu notları, en eskiden yeniye (yakalandığı sırayla). */
export function triageQueue(notes: readonly Note[]): string[] {
  return notes
    .filter((note) => note.inbox && !note.archived && !isTrashed(note))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .map((note) => note.id);
}

/** Taşınabilecek alanlar: önce dersler, sonra arşivlenmemiş projeler. İlk 9'u 1–9 tuşlarına bağlanır. */
export function triageSpaces(
  projectSpaces: readonly ProjectSpace[],
  allCourses?: readonly Course[],
): ResolvedSpace[] {
  const { courses, projects } = listSpaces(projectSpaces, allCourses);
  return [...courses, ...projects];
}

export const TRIAGE_SPACE_KEYS = 9;

/** Klavye tuşunu eyleme çevirir. Değiştirici tuşlu (Ctrl/Alt/Meta) basışlar tarayıcıya bırakılır. */
export function triageKeyAction(
  key: string,
  spaceCount: number,
  modifiers: { ctrl?: boolean; alt?: boolean; meta?: boolean } = {},
): TriageAction | null {
  if (modifiers.ctrl || modifiers.alt || modifiers.meta) return null;
  if (/^[1-9]$/.test(key)) {
    const index = Number(key) - 1;
    return index < Math.min(spaceCount, TRIAGE_SPACE_KEYS) ? { type: 'space', index } : null;
  }
  switch (key.toLocaleLowerCase('tr')) {
    case 'a':
      return { type: 'archive' };
    case 'k':
      return { type: 'keep' };
    case 's':
    case 'arrowright':
      return { type: 'skip' };
    case 'd':
    case 'delete':
      return { type: 'delete' };
    case 'enter':
      return { type: 'open' };
    case 'escape':
      return { type: 'close' };
    default:
      return null;
  }
}

/** Notu Gelen Kutusu'ndan çıkaran yama. Atla/aç/sil/kapat yama üretmez. */
export function triagePatch(action: TriageAction, spaces: readonly ResolvedSpace[]): Partial<Note> | null {
  if (action.type === 'space') {
    const space = spaces[action.index];
    if (!space) return null;
    return { space: { type: space.type, id: space.id } as Note['space'], inbox: false };
  }
  if (action.type === 'archive') return { archived: true, inbox: false };
  if (action.type === 'keep') return { inbox: false };
  return null;
}

/** Sıradaki geçerli not: `from` konumundan itibaren hâlâ Gelen Kutusu'nda olan ilk not. */
export function nextTriageIndex(queue: readonly string[], from: number, notes: readonly Note[]): number {
  const live = new Map(notes.map((note) => [note.id, note]));
  for (let i = from; i < queue.length; i++) {
    const note = live.get(queue[i]);
    if (note && note.inbox && !note.archived && !isTrashed(note)) return i;
  }
  return -1;
}
