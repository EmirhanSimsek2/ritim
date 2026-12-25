import { elapsed, getSleepError, type TrackerState } from './model.ts';
import { importChunks } from './import-chunks.ts';
import { storedNoteSchema, type Note } from './notes.ts';
import { inventoryItemSchema, MAX_INVENTORY_ITEMS, type InventoryItem } from './inventory.ts';
import { IMPORT_BODY_MAX_BYTES, IMPORT_CHUNK_BYTES, NOTE_BODY_MAX_BYTES, NOTE_SCENE_MAX_BYTES, jsonBytes } from './limits.ts';

// Yedekteki not: Note + Excalidraw sahnesi (`scene`). Medya ikilileri yedekte yoktur; yalnızca `media` meta verisi.
export type BackupNote = { note: Note; scene: Record<string, unknown> | null };
// Sahnesi tek parçaya sığmayan not: sahne commit sonrası `PUT /api/notes/:id` ile yazılır.
export type DeferredScene = { note: Note; scene: Record<string, unknown> };

// Yedek dosyasındaki `notes` alanını doğrular. Alan yoksa (eski yedek) boş liste döner.
export function parseBackupNotes(raw: unknown): BackupNote[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw Error('Yedekteki notlar geçerli değil.');
  const seen = new Set<string>();
  return raw.map((item) => {
    const scene = item !== null && typeof item === 'object' ? (item as { scene?: unknown }).scene : undefined;
    const parsed = storedNoteSchema.safeParse(item);
    if (!parsed.success || seen.has(parsed.data.id)) throw Error('Yedekteki notlar geçerli değil.');
    if (scene !== undefined && scene !== null && (typeof scene !== 'object' || Array.isArray(scene)))
      throw Error('Yedekteki çizim sahneleri geçerli değil.');
    seen.add(parsed.data.id);
    return { note: parsed.data, scene: (scene ?? null) as BackupNote['scene'] };
  });
}

// Yedek dosyasındaki `inventory` alanını doğrular. Alan yoksa (envantersiz eski yedek) boş liste döner.
export function parseBackupInventory(raw: unknown): InventoryItem[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_INVENTORY_ITEMS) throw Error('Yedekteki envanter geçerli değil.');
  const seen = new Set<string>();
  return raw.map((item) => {
    const parsed = inventoryItemSchema.safeParse(item);
    if (!parsed.success || seen.has(parsed.data.id)) throw Error('Yedekteki envanter geçerli değil.');
    seen.add(parsed.data.id);
    return parsed.data;
  });
}

// Prepare every batch before beginning a server-side import job.
export function prepareImport(
  incoming: TrackerState,
  revision: number,
  notes: BackupNote[] = [],
  inventory: InventoryItem[] = [],
  // Yedekte `inventory` alanı var mı? Varsa boş olsa bile canlı envanter temizlenir; yoksa (eski yedek) dokunulmaz.
  inventoryPresent: boolean = inventory.length > 0,
) {
  if (new Set(incoming.entries.map((entry) => entry.id)).size !== incoming.entries.length)
    throw Error('Yedekte tekrar eden oturum kimlikleri var.');
  for (const [date, day] of Object.entries(incoming.days)) {
    const error = getSleepError(day, date);
    if (error) throw Error(`Yedekte ${date} gününün uyku kaydı geçersiz. ${error}`);
  }
  const { entries, days, habitDays, ...config } = incoming;
  if (config.timer)
    config.timer = { ...config.timer, accumulated: elapsed(config.timer), runningSince: null };
  const dayRecords = Object.entries(days).map(([date, data]) => ({ date, data }));
  const habitRecords = Object.entries(habitDays).map(([date, data]) => ({ date, data }));
  // Büyük sahneli not ayrı parça olur: sahne kayıttan çıkarılır, commit sonrası ayrıca yazılır.
  const deferredScenes: DeferredScene[] = [], skippedScenes: string[] = [];
  const noteRecords = notes.map(({ note, scene }) => {
    if (scene === null || jsonBytes({ note, scene }) + 2 <= IMPORT_CHUNK_BYTES) return { note, scene };
    if (jsonBytes(scene) <= NOTE_SCENE_MAX_BYTES) deferredScenes.push({ note, scene });
    else skippedScenes.push(note.id);
    return { note, scene: null };
  });
  const begin = {
    revision,
    config,
    entries: entries.length,
    days: dayRecords.length,
    habitDays: habitRecords.length,
    notes: noteRecords.length,
    inventory: inventory.length,
    inventoryPresent: inventoryPresent || inventory.length > 0,
  };
  if (jsonBytes(begin) > IMPORT_BODY_MAX_BYTES)
    throw Error('Yedeğin ayarları tek aktarım sınırını aşıyor. Mevcut kayıtların değiştirilmedi.');
  return {
    begin,
    entries: importChunks(entries),
    days: importChunks(dayRecords),
    habitDays: importChunks(habitRecords),
    // A note that could be saved must also be restorable: one large note becomes its own request.
    notes: importChunks(noteRecords, IMPORT_CHUNK_BYTES, NOTE_BODY_MAX_BYTES),
    inventory: importChunks(inventory),
    deferredScenes,
    skippedScenes,
  };
}
