import type { Note } from './notes.ts';

// JSON yedeği için tüm notları (sahne dahil) sunucudan toplar (§3.1). Medya ikilileri dahil değildir.
export const EXPORT_MEDIA_WARNING = 'Ses/fotoğraf/PDF dosyaları yedeğe dahil değil.';

type Fetcher = (path: string) => Promise<unknown>;

async function getJson(path: string): Promise<unknown> {
  const response = await fetch(path);
  if (!response.ok) throw Error('Notlar yedeğe eklenemedi.');
  return response.json();
}

export async function collectBackupNotes(get: Fetcher = getJson): Promise<(Note & { scene: unknown })[]> {
  const notes: Note[] = [];
  let since = 0;
  for (let page = 0; page < 1000; page++) {
    const data = (await get('/api/notes?since=' + since)) as { notes: Note[]; more: boolean; cursor: number };
    notes.push(...data.notes);
    if (!data.more) break;
    since = data.cursor;
  }
  const result: (Note & { scene: unknown })[] = [];
  for (const note of notes) {
    const data = (await get(`/api/notes/${encodeURIComponent(note.id)}/scene`)) as { scene: unknown };
    result.push({ ...note, scene: data.scene ?? null });
  }
  return result;
}
