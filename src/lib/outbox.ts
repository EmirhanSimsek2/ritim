// §7.3 — Outbox kuyruğu yardımcıları. Yalnızca IndexedDB katmanına (`local-db.ts`) bağlıdır;
// `media.ts` (kuyruğa alma) ve `sync.ts` (gönderme) bu dosyayı paylaşır, böylece döngüsel içe aktarma olmaz.
import { localClear, localDelete, localGet, localGetAll, localPut, type OutboxKind } from './local-db.ts';
import type { InventoryItem } from './inventory.ts';
import type { Note } from './notes.ts';

export type OutboxStatus = 'pending' | 'conflict' | 'failed';

export interface OutboxEntry {
  seq?: number;
  kind: OutboxKind;
  noteId: string | null;
  mediaId: string | null;
  inventoryId?: string | null;
  payload: Record<string, unknown>;
  createdAt: number;
  attempts: number;
  nextAt: number;
  status: OutboxStatus;
  error?: string;
  serverNote?: Note | null;
  serverItem?: InventoryItem | null;
}

export interface InventoryRecord {
  id: string;
  updatedAt: number;
  dirty: boolean;
  item: InventoryItem;
}

const INVENTORY_SYNCED_KEY = 'inventory-synced';
const NOTES_CURSOR_KEY = 'notes-cursor';

// HTTP uçuştaki outbox işleri yerinde ezilip iptal edilmesin diye takip edilir.
const inFlightOutboxSeqs = new Set<number>();
export function markOutboxInFlight(seq: number): void {
  inFlightOutboxSeqs.add(seq);
}
export function unmarkOutboxInFlight(seq: number): void {
  inFlightOutboxSeqs.delete(seq);
}

// Çevrimiçi doğrudan envanter yazımları sürerken eşzamanlı pullInventory() eski yanıtla ezmesin diye takip edilir.
const activeDirectInventory = new Map<string, number>();
export function beginDirectInventoryWrite(id: string): void {
  activeDirectInventory.set(id, (activeDirectInventory.get(id) ?? 0) + 1);
}
export function endDirectInventoryWrite(id: string): void {
  const n = (activeDirectInventory.get(id) ?? 0) - 1;
  if (n <= 0) activeDirectInventory.delete(id);
  else activeDirectInventory.set(id, n);
}

/** Yedek geri yüklemesi onaylandıktan sonra içe aktarma öncesi yerel kuyruk ve önbelleği temizler. */
export async function clearLocalSyncedData(): Promise<void> {
  await Promise.all([
    localClear('outbox'),
    localClear('notes'),
    localClear('inventory'),
    localDelete('state-cache', NOTES_CURSOR_KEY),
    localDelete('state-cache', INVENTORY_SYNCED_KEY),
  ]);
}

export interface MediaBlobRecord {
  id: string;
  blob: Blob;
  mime: string;
  name: string;
  kind: 'audio' | 'image' | 'pdf';
  noteId: string;
  createdAt: number;
  uploaded: boolean;
}

export interface NoteRecord {
  id: string;
  updatedAt: number;
  dirty: boolean;
  note: Note;
}

export async function listOutbox(): Promise<OutboxEntry[]> {
  const all = await localGetAll<OutboxEntry>('outbox');
  return all.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
}

export async function enqueueOutbox(
  entry: Pick<OutboxEntry, 'kind' | 'payload'> &
    Partial<Pick<OutboxEntry, 'noteId' | 'mediaId' | 'inventoryId'>>,
  now = Date.now(),
): Promise<number> {
  const full: OutboxEntry = {
    kind: entry.kind,
    payload: entry.payload,
    noteId: entry.noteId ?? null,
    mediaId: entry.mediaId ?? null,
    inventoryId: entry.inventoryId ?? null,
    createdAt: now,
    attempts: 0,
    nextAt: 0,
    status: 'pending',
  };
  return (await localPut('outbox', full as unknown as Record<string, unknown>)) as number;
}

export function saveOutboxEntry(entry: OutboxEntry): Promise<unknown> {
  return localPut('outbox', entry as unknown as Record<string, unknown>);
}

export function removeOutboxEntry(seq: number): Promise<void> {
  return localDelete('outbox', seq);
}

/** Yerel kopyayı yazar (`dirty` = sunucuya gönderilmemiş değişiklik var). */
export function putLocalNote(note: Note, dirty: boolean): Promise<unknown> {
  const rec: NoteRecord = { id: note.id, updatedAt: note.updatedAt, dirty, note };
  return localPut('notes', rec as unknown as Record<string, unknown>);
}

export async function enqueueNotePut(note: Note, baseVersion: number, scene?: unknown): Promise<number> {
  await putLocalNote(note, true);
  const payload: Record<string, unknown> = { note, baseVersion };
  if (scene !== undefined) payload.scene = scene;
  return enqueueOutbox({ kind: 'note-put', noteId: note.id, payload });
}

export function enqueueNoteDelete(id: string, baseVersion: number): Promise<number> {
  return enqueueOutbox({ kind: 'note-delete', noteId: id, payload: { id, baseVersion } });
}

export interface QueuedMediaInput {
  id: string;
  noteId: string;
  kind: MediaBlobRecord['kind'];
  blob: Blob;
  mime: string;
  name: string;
  createdAt: number;
}

/** İkili veriyi `media-blobs`'a, yükleme işini `outbox`'a yazar (not kaydından önce kuyruğa girmeli: sıra korunur). */
export async function enqueueMediaPut(input: QueuedMediaInput): Promise<number> {
  const rec: MediaBlobRecord = { ...input, uploaded: false };
  await localPut('media-blobs', rec as unknown as Record<string, unknown>);
  return enqueueOutbox({
    kind: 'media-put',
    noteId: input.noteId,
    mediaId: input.id,
    payload: { id: input.id },
  });
}

export function enqueueMediaDelete(id: string, noteId: string | null = null): Promise<number> {
  return enqueueOutbox({ kind: 'media-delete', noteId, mediaId: id, payload: { id } });
}

/**
 * Henüz sunucuya gitmemiş bir medyayı kuyruktan ve yerel depodan kaldırır (ör. not kaydı başarısız olunca yetim kalmasın).
 * Kuyruklanmamış ya da zaten yüklenmiş medya için `false` döner: çağıran sunucudan silmeyi dener.
 */
export async function cancelQueuedMedia(id: string): Promise<boolean> {
  const rec = await localGet<MediaBlobRecord>('media-blobs', id);
  if (!rec || rec.uploaded) return false;
  for (const e of await listOutbox()) {
    if (e.kind === 'media-put' && e.mediaId === id && e.seq !== undefined) await removeOutboxEntry(e.seq);
  }
  await localDelete('media-blobs', id);
  return true;
}

// ---- Envanter yerel önbelleği ve outbox yardımcıları (§7.3 + §9.2) ----

export function putLocalInventoryItem(item: InventoryItem, dirty: boolean): Promise<unknown> {
  const rec: InventoryRecord = { id: item.id, updatedAt: item.updatedAt, dirty, item };
  return localPut('inventory', rec as unknown as Record<string, unknown>);
}

export function getLocalInventoryItem(id: string): Promise<InventoryRecord | undefined> {
  return localGet<InventoryRecord>('inventory', id);
}

export async function listLocalInventory(): Promise<InventoryItem[]> {
  const rows = await localGetAll<InventoryRecord>('inventory');
  return rows.map((row) => row.item);
}

export function deleteLocalInventoryItem(id: string): Promise<void> {
  return localDelete('inventory', id);
}

export async function getInventorySyncedAt(): Promise<number | null> {
  const rec = await localGet<{ syncedAt?: number }>('state-cache', INVENTORY_SYNCED_KEY);
  return typeof rec?.syncedAt === 'number' && Number.isFinite(rec.syncedAt) ? rec.syncedAt : null;
}

export function setInventorySyncedAt(syncedAt: number): Promise<unknown> {
  return localPut('state-cache', { key: INVENTORY_SYNCED_KEY, syncedAt });
}

export async function hasQueuedInventory(id: string): Promise<boolean> {
  return (await listOutbox()).some((e) => e.inventoryId === id);
}

export async function listInventoryOutbox(): Promise<OutboxEntry[]> {
  return (await listOutbox()).filter((e) => e.kind === 'inventory-put' || e.kind === 'inventory-delete');
}

/**
 * Sunucudan gelen tam envanter listesini yerel önbellekle birleştirir:
 * - Kuyrukta işlemi bulunan veya `dirty` olan yerel kayıtlar sunucu tarafından ezilmez.
 * - Sunucuda artık olmayan temiz yerel kayıtlar başka cihazda silinmiş sayılır ve kaldırılır.
 */
export async function mergeServerInventory(
  items: readonly InventoryItem[],
  syncedAt = Date.now(),
): Promise<InventoryItem[]> {
  const queuedIds = new Set<string>();
  for (const e of await listOutbox()) {
    if (e.inventoryId) queuedIds.add(e.inventoryId);
  }
  const localRows = await localGetAll<InventoryRecord>('inventory');
  const localById = new Map(localRows.map((row) => [row.id, row]));
  const serverIds = new Set<string>();

  for (const item of items) {
    serverIds.add(item.id);
    if (queuedIds.has(item.id) || activeDirectInventory.has(item.id)) continue;
    const local = localById.get(item.id);
    if (local?.dirty) continue;
    // Gecikmiş pull yanıtı yerel olarak daha yeni bir sürümü geriye çekmesin.
    if (local && local.item.version > item.version) continue;
    await putLocalInventoryItem(item, false);
  }
  for (const row of localRows) {
    if (!serverIds.has(row.id) && !row.dirty && !queuedIds.has(row.id) && !activeDirectInventory.has(row.id)) {
      await localDelete('inventory', row.id);
    }
  }
  await setInventorySyncedAt(syncedAt);
  return listLocalInventory();
}

/**
 * Envanter kaydını yerelde işaretler ve outbox'a ekler.
 * Henüz hiç gönderilmemiş (`attempts === 0`) bekleyen bir `inventory-put` varsa aynı `baseVersion`
 * korunarak payload güncellenir (gereksiz ardışık PUT önlenir; `attempts > 0` ise `lose-response` güvenliği için yeni girdi açılır).
 */
export async function enqueueInventoryPut(
  item: InventoryItem,
  baseVersion: number,
  now = Date.now(),
): Promise<number> {
  await putLocalInventoryItem(item, true);
  const mine = (await listOutbox()).filter((e) => e.inventoryId === item.id);
  const last = mine[mine.length - 1];
  if (
    last &&
    last.kind === 'inventory-put' &&
    last.status === 'pending' &&
    last.attempts === 0 &&
    last.seq !== undefined &&
    !inFlightOutboxSeqs.has(last.seq)
  ) {
    await saveOutboxEntry({ ...last, payload: { ...last.payload, item } });
    return last.seq;
  }
  return enqueueOutbox({ kind: 'inventory-put', inventoryId: item.id, payload: { item, baseVersion } }, now);
}

/**
 * Envanter parçasını yerelden hemen kaldırır ve silme işini outbox'a ekler.
 * Parça henüz hiç sunucuya gönderilmemiş yeni bir kayıt (`baseVersion === 0`, `attempts === 0`) ise
 * bekleyen ekleme iptal edilir ve sunucuya DELETE gönderilmez (`null` döner).
 */
export async function enqueueInventoryDelete(
  id: string,
  baseVersion: number,
  now = Date.now(),
): Promise<number | null> {
  await deleteLocalInventoryItem(id);
  const mine = (await listOutbox()).filter((e) => e.inventoryId === id);
  if (
    mine.length === 1 &&
    mine[0].kind === 'inventory-put' &&
    mine[0].status === 'pending' &&
    mine[0].attempts === 0 &&
    mine[0].seq !== undefined &&
    !inFlightOutboxSeqs.has(mine[0].seq)
  ) {
    const putBase = Number(mine[0].payload.baseVersion);
    await removeOutboxEntry(mine[0].seq);
    if (putBase === 0) return null;
    return enqueueOutbox(
      { kind: 'inventory-delete', inventoryId: id, payload: { id, baseVersion: putBase } },
      now,
    );
  }
  const last = mine[mine.length - 1];
  if (last && last.kind === 'inventory-delete' && last.status === 'pending' && last.seq !== undefined) {
    return last.seq;
  }
  return enqueueOutbox({ kind: 'inventory-delete', inventoryId: id, payload: { id, baseVersion } }, now);
}
