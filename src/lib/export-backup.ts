import type { Note } from './notes.ts';
import type { InventoryItem } from './inventory.ts';

// JSON yedeği için tüm notları (sahne dahil) sunucudan toplar (§3.1). Medya ikilileri dahil değildir.
export const EXPORT_MEDIA_WARNING = 'Ses/fotoğraf/PDF dosyaları yedeğe dahil değil.';

type Fetcher = (path: string) => Promise<unknown>;

async function getJson(path: string): Promise<unknown> {
  const response = await fetch(path);
  if (!response.ok) throw Error('Notlar yedeğe eklenemedi.');
  return response.json();
}

// Envanter tek istekte gelir (en fazla 5000 parça, §9.2).
export async function collectBackupInventory(get: Fetcher = getJson): Promise<InventoryItem[]> {
  const data = (await get('/api/inventory')) as { items?: InventoryItem[] };
  return data.items ?? [];
}

export async function collectBackupNotes(get: Fetcher = getJson): Promise<(Note & { scene: unknown })[]> {
  const notes: Note[] = [];
  let since = 0;
  let afterId: string | null = null;
  for (let page = 0; page < 1000; page++) {
    const query =
      afterId === null
        ? `/api/notes?since=${since}`
        : `/api/notes?since=${since}&afterId=${encodeURIComponent(afterId)}`;
    const data = (await get(query)) as {
      notes: Note[];
      more: boolean;
      cursor: number;
      cursorId?: string | null;
    };
    notes.push(...data.notes);
    if (!data.more) break;
    since = data.cursor;
    afterId = data.cursorId ?? null;
  }
  const result: (Note & { scene: unknown })[] = [];
  for (const note of notes) {
    const data = (await get(`/api/notes/${encodeURIComponent(note.id)}/scene`)) as { scene: unknown };
    result.push({ ...note, scene: data.scene ?? null });
  }
  return result;
}
