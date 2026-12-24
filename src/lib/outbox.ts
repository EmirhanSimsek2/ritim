// §7.3 — Outbox kuyruğu yardımcıları. Yalnızca IndexedDB katmanına (`local-db.ts`) bağlıdır;
// `media.ts` (kuyruğa alma) ve `sync.ts` (gönderme) bu dosyayı paylaşır, böylece döngüsel içe aktarma olmaz.
import { localClear, localDelete, localGet, localGetAll, localPut, localUpdate, type OutboxKind } from './local-db.ts';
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
  /** Set while a tab is sending this job: other tabs must queue a new job instead of changing this one. */
  sendingAt?: number;
}

/** A sending mark older than this belongs to a tab that was closed mid-request. */
const SENDING_STALE_MS = 60_000;
/** Uploaded files are kept on the device only up to this total (oldest go first). */
export const UPLOADED_MEDIA_KEEP_BYTES = 50 * 1024 * 1024;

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

/** May this queued job still be changed in place? Not once it was sent, or while any tab is sending it. */
function isUntouched(entry: OutboxEntry, now = Date.now()): boolean {
  return (
    entry.status === 'pending' &&
    entry.attempts === 0 &&
    !(entry.seq !== undefined && inFlightOutboxSeqs.has(entry.seq)) &&
    !(entry.sendingAt !== undefined && now - entry.sendingAt < SENDING_STALE_MS)
  );
}

/** Marks a job as being sent and returns its latest stored form; null if it is gone or no longer pending. */
export async function claimOutboxEntry(seq: number, now = Date.now()): Promise<OutboxEntry | null> {
  markOutboxInFlight(seq);
  let claimed: OutboxEntry | null = null;
  await localUpdate<OutboxEntry>('outbox', seq, (current) => {
    if (!current || current.status !== 'pending') return undefined;
    claimed = { ...current, sendingAt: now };
    return claimed;
  });
  if (!claimed) unmarkOutboxInFlight(seq);
  return claimed;
}

/** Changes a stored job only if it still exists (another tab may have finished it), so it never comes back. */
export function updateOutboxEntry(seq: number, patch: Partial<OutboxEntry>): Promise<boolean> {
  return localUpdate<OutboxEntry>('outbox', seq, (current) => {
    if (!current) return undefined;
    const next = { ...current, ...patch };
    if (next.sendingAt === undefined) delete next.sendingAt;
    return next;
  });
}

// ---- Versions of notes the queue has sent ----
// A note edited while its earlier edit was still queued keeps the old version number in memory. Once the queue has
// sent that edit, `resolveSentBase` turns the old number into the version our own write produced (no false conflict).
type NoteSentListener = (note: Note) => void;
const sentVersions = new Map<string, number>();
const noteSentListeners = new Set<NoteSentListener>();

export function recordNoteSent(id: string, from: number, note: Note, latest: boolean): void {
  sentVersions.set(`${id}:${from}`, note.version);
  if (latest) for (const fn of noteSentListeners) fn(note);
}
export function resolveSentBase(id: string, version: number): number {
  let base = version;
  for (let next = sentVersions.get(`${id}:${base}`); next !== undefined && next > base; next = sentVersions.get(`${id}:${base}`))
    base = next;
  return base;
}
/** Calls `fn` with the server version of a note whose last queued edit has just been sent. */
export function onQueuedNoteSent(fn: NoteSentListener): () => void {
  noteSentListeners.add(fn);
  return () => noteSentListeners.delete(fn);
}

/** Yedek geri yüklemesi onaylandıktan sonra içe aktarma öncesi yerel kuyruk ve önbelleği temizler. */
export async function clearLocalSyncedData(): Promise<void> {
  await Promise.all([
    localClear('outbox'),
    localClear('notes'),
    localClear('inventory'),
    localDelete('state-cache', NOTES_CURSOR_KEY),
    localDelete('state-cache', INVENTORY_SYNCED_KEY),
    clearAllNoteDrafts(),
    sentVersions.clear(),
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

/** Notes on this device, without the ones waiting to be deleted. */
export async function listLocalNotes(): Promise<Note[]> {
  const deleted = new Set((await listOutbox()).filter((e) => e.kind === 'note-delete' && e.status === 'pending').map((e) => e.noteId));
  return (await localGetAll<NoteRecord>('notes')).map((row) => row.note).filter((note) => !deleted.has(note.id));
}

/**
 * Stores the full server list on the device and returns it with the edits that are still queued on top.
 * Notes the server no longer has are removed locally; unsent (`dirty`) ones are kept.
 */
export async function mergeServerNotes(server: readonly Note[]): Promise<Note[]> {
  const merged = new Map(server.map((note) => [note.id, note]));
  const local = new Map((await localGetAll<NoteRecord>('notes')).map((row) => [row.id, row]));
  for (const row of local.values())
    if (!row.dirty && !merged.has(row.id)) await localDelete('notes', row.id);
  for (const note of server) {
    const row = local.get(note.id);
    if (!row || (!row.dirty && row.note.version < note.version)) await putLocalNote(note, false);
  }
  // A job stuck on a conflict or an error does not hide the server version (it is resolved in Settings).
  const stuck = new Set<string>();
  for (const e of await listOutbox()) {
    if (!e.noteId || (e.kind !== 'note-put' && e.kind !== 'note-delete')) continue;
    if (e.status !== 'pending') stuck.add(e.noteId);
    if (stuck.has(e.noteId) && merged.has(e.noteId)) continue;
    if (e.kind === 'note-delete') merged.delete(e.noteId);
    else merged.set(e.noteId, e.payload.note as Note);
  }
  return [...merged.values()];
}

export async function enqueueNotePut(note: Note, baseVersion: number, scene?: unknown): Promise<number> {
  await putLocalNote(note, true);
  const payload: Record<string, unknown> = { note, baseVersion };
  if (scene !== undefined) payload.scene = scene;
  return enqueueOutbox({ kind: 'note-put', noteId: note.id, payload });
}

/**
 * Queues an edit of a note. An unsent earlier edit of the same note is replaced in place and keeps its `baseVersion`;
 * otherwise a new job is added and the engine moves it on top of the previous one.
 * `mayBeSaved`: a direct request with this content may have reached the server, so later edits must not replace this job.
 */
export async function queueNoteEdit(
  note: Note,
  baseVersion: number,
  scene?: unknown,
  mayBeSaved = false,
): Promise<number> {
  const mine = (await listOutbox()).filter((e) => e.noteId === note.id && (e.kind === 'note-put' || e.kind === 'note-delete'));
  const last = mine[mine.length - 1];
  if (last?.kind === 'note-put' && last.seq !== undefined) {
    const replaced = await localUpdate<OutboxEntry>('outbox', last.seq, (current) =>
      current && isUntouched(current)
        ? { ...current, payload: { ...current.payload, note, ...(scene !== undefined ? { scene } : {}) } }
        : undefined,
    );
    if (replaced) {
      await putLocalNote(note, true);
      return last.seq;
    }
  }
  const seq = await enqueueNotePut(note, baseVersion, scene);
  if (mayBeSaved) await updateOutboxEntry(seq, { attempts: 1 });
  return seq;
}

/** Drops a note that exists only in the queue (never sent). Returns false if any part of it may be on the server. */
export async function cancelQueuedNewNote(id: string): Promise<boolean> {
  const mine = (await listOutbox()).filter((e) => e.noteId === id);
  const puts = mine.filter((e) => e.kind === 'note-put');
  if (puts.length !== 1 || puts[0].seq === undefined || Number(puts[0].payload.baseVersion) !== 0) return false;
  const removed = await localUpdate<OutboxEntry>('outbox', puts[0].seq, (current) =>
    current && isUntouched(current) ? null : undefined,
  );
  if (!removed) return false;
  for (const e of mine) if (e.kind === 'media-put' && e.mediaId) await cancelQueuedMedia(e.mediaId);
  await localDelete('notes', id);
  return true;
}

// ---- Crash-safe drafts (state-cache, one per note and tab) ----
// Text being typed is written here within a fraction of a second, long before the server accepts it. Each tab holds a
// Web Lock while it lives, so only the drafts of tabs that are gone are recovered.
const DRAFT_PREFIX = 'note-draft:';
const DRAFT_LOCK = 'ritim-draft-tab:';
const TAB_ID = crypto.randomUUID();
interface NoteDraftRecord {
  key: string;
  tab: string;
  note: Note;
  baseVersion: number;
}
const draftKey = (id: string) => `${DRAFT_PREFIX}${id}:${TAB_ID}`;

const webLocks = (): LockManager | undefined => (typeof navigator === 'undefined' ? undefined : navigator.locks);

let holdingTabLock = false;
function holdTabLock(): void {
  if (holdingTabLock) return;
  holdingTabLock = true;
  void webLocks()?.request(DRAFT_LOCK + TAB_ID, () => new Promise<void>(() => {}))?.catch(() => {});
}

export function writeNoteDraft(note: Note, baseVersion: number): Promise<unknown> {
  holdTabLock();
  const record: NoteDraftRecord = { key: draftKey(note.id), tab: TAB_ID, note, baseVersion };
  return localPut('state-cache', record as unknown as Record<string, unknown>).catch(() => {});
}
export function clearNoteDraft(id: string): Promise<void> {
  return localDelete('state-cache', draftKey(id)).catch(() => {});
}
async function listDrafts(): Promise<NoteDraftRecord[]> {
  const rows = await localGetAll<NoteDraftRecord>('state-cache');
  return rows.filter((row) => typeof row.key === 'string' && row.key.startsWith(DRAFT_PREFIX));
}
async function clearAllNoteDrafts(): Promise<void> {
  for (const draft of await listDrafts()) await localDelete('state-cache', draft.key);
}

/** Moves the drafts left by closed or crashed tabs into the queue. Returns how many were recovered. */
export async function recoverNoteDrafts(): Promise<number> {
  const drafts = (await listDrafts()).filter((draft) => draft.tab !== TAB_ID);
  if (!drafts.length) return 0;
  const held = new Set(((await webLocks()?.query())?.held ?? []).map((lock) => lock.name));
  let recovered = 0;
  for (const draft of drafts) {
    if (held.has(DRAFT_LOCK + draft.tab)) continue;
    if (draft.note?.id && Number.isSafeInteger(draft.baseVersion)) {
      await queueNoteEdit(draft.note, draft.baseVersion);
      recovered++;
    }
    await localDelete('state-cache', draft.key);
  }
  return recovered;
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

/** Keeps uploaded copies below `keepBytes`; files still waiting to be sent are never touched. */
export async function pruneUploadedMedia(keepBytes = UPLOADED_MEDIA_KEEP_BYTES): Promise<number> {
  const uploaded = (await localGetAll<MediaBlobRecord>('media-blobs'))
    .filter((rec) => rec.uploaded)
    .sort((a, b) => b.createdAt - a.createdAt);
  let total = 0, removed = 0;
  for (const rec of uploaded) {
    total += rec.blob?.size ?? 0;
    if (total <= keepBytes) continue;
    await localDelete('media-blobs', rec.id);
    removed++;
  }
  return removed;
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
  if (last?.kind === 'inventory-put' && last.seq !== undefined) {
    const replaced = await localUpdate<OutboxEntry>('outbox', last.seq, (current) =>
      current && isUntouched(current) ? { ...current, payload: { ...current.payload, item } } : undefined,
    );
    if (replaced) return last.seq;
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
  const cancelled =
    mine.length === 1 &&
    mine[0].kind === 'inventory-put' &&
    mine[0].seq !== undefined &&
    (await localUpdate<OutboxEntry>('outbox', mine[0].seq, (current) =>
      current && isUntouched(current) ? null : undefined,
    ));
  if (cancelled) {
    const putBase = Number(mine[0].payload.baseVersion);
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
