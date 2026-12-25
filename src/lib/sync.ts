// §7.3 — Outbox senkronizasyon motoru: notlar, medya ve envanter çevrimdışı yazılır, buradan sırayla gönderilir.
// Tetikleyiciler: açılış, `online` olayı, 30 sn aralık. Hata durumunda üstel geri çekilme; 409'da çakışma kullanıcıya bırakılır
// (veri silinmez); 401'de oturum yenilenene kadar kuyruk bekler. `PUT /api/state` bu motorun kapsamı dışındadır.
import { localDelete, localGet, localPut, localUpdate } from './local-db.ts';
import { createApiInventoryClient, type InventoryClient } from './inventory-api.ts';
import { inventoryItemSchema, type InventoryItem } from './inventory.ts';
import { deleteMedia, uploadMedia } from './media.ts';
import { createApiNotesClient, requestJson, type NotesClient, type NotesFetcher } from './notes-api.ts';
import { storedNoteSchema, type Note } from './notes.ts';
import {
  cancelQueuedMedia,
  claimOutboxEntry,
  enqueueInventoryDelete,
  enqueueInventoryPut,
  enqueueMediaDelete,
  enqueueNotePut,
  enqueueOutbox,
  getInventorySyncedAt,
  listOutbox,
  mergeServerInventory,
  putLocalInventoryItem,
  pruneUploadedMedia,
  putLocalNote,
  recordNoteSent,
  recoverNoteDrafts,
  removeOutboxEntry,
  saveOutboxEntry,
  unmarkOutboxInFlight,
  updateOutboxEntry,
  type MediaBlobRecord,
  type NoteRecord,
  type OutboxEntry,
} from './outbox.ts';

const TEXT = {
  copySuffix: ' (kopya)',
  blobMissing: 'Yerel dosya bulunamadı.',
  pullError: 'Notlar çekilemedi.',
  inventoryPullError: 'Envanter çekilemedi.',
  invalidResponse: 'Sunucudan geçerli bir yanıt alınamadı.',
};

export const SYNC_INTERVAL_MS = 30_000;
export const BACKOFF_BASE_MS = 2_000;
export const BACKOFF_MAX_MS = 5 * 60_000;
const CURSOR_KEY = 'notes-cursor';
const OUTBOX_LOCK = 'ritim-outbox';
/** Another tab may be uploading a large file: give up waiting and let the next interval try again. */
const LOCK_WAIT_MS = 15_000;
const MAX_PULL_PAGES = 1000;

/** 1. denemeden sonra base, sonra iki katı… `max` ile sınırlı. */
export function backoffDelay(attempts: number, base = BACKOFF_BASE_MS, max = BACKOFF_MAX_MS): number {
  return Math.min(max, base * 2 ** Math.max(0, attempts - 1));
}

// ---- Sayfalı çekme (since + afterId bileşik imleci) ----
export interface PullCursor {
  since: number;
  afterId: string | null;
}

export async function getPullCursor(): Promise<PullCursor> {
  const rec = await localGet<{ since?: number; afterId?: string | null }>('state-cache', CURSOR_KEY);
  const since = typeof rec?.since === 'number' && Number.isSafeInteger(rec.since) && rec.since >= 0 ? rec.since : 0;
  return { since, afterId: typeof rec?.afterId === 'string' && rec.afterId ? rec.afterId : null };
}

function saveCursor(c: PullCursor) {
  return localPut('state-cache', { key: CURSOR_KEY, since: c.since, afterId: c.afterId });
}

export type PullResult = { ok: true; pulled: number } | { ok: false; status?: number; error: string };

/**
 * İmleçten sonra değişen notları çeker. Aynı `updated_at`'e sahip 500+ not atlanmasın diye imleç her sayfada
 * `since` + son not kimliği (`afterId`) ile ilerler ve her sayfadan sonra kalıcı yazılır (yarıda kesilirse kaldığı yerden sürer).
 * Gönderilmemiş yerel değişikliği olan (`dirty`) notların üzerine yazılmaz.
 */
export async function pullNotes(fetcher: NotesFetcher, options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<PullResult> {
  let cursor = await getPullCursor();
  let pulled = 0;
  try {
    for (let page = 0; page < MAX_PULL_PAGES; page++) {
      const path =
        cursor.afterId === null
          ? `/api/notes?since=${cursor.since}`
          : `/api/notes?since=${cursor.since}&afterId=${encodeURIComponent(cursor.afterId)}`;
      const { ok, status, body } = await requestJson(
        fetcher,
        path,
        { cache: 'no-store', signal: options.signal },
        TEXT.pullError,
        options.timeoutMs ?? 15_000,
      );
      if (!ok) return { ok: false, status, error: String(body.error ?? TEXT.pullError) };
      if (!Array.isArray(body.notes)) return { ok: false, error: `${TEXT.pullError} ${TEXT.invalidResponse}` };
      const next = body.cursor;
      if (typeof next !== 'number' || !Number.isSafeInteger(next) || next < 0) {
        return { ok: false, error: `${TEXT.pullError} ${TEXT.invalidResponse}` };
      }
      for (const raw of body.notes) {
        const parsed = storedNoteSchema.safeParse(raw);
        if (!parsed.success) continue;
        const local = await localGet<NoteRecord>('notes', parsed.data.id);
        if (local?.dirty) continue;
        await putLocalNote(parsed.data, false);
        pulled++;
      }
      cursor = { since: next, afterId: typeof body.cursorId === 'string' && body.cursorId ? body.cursorId : null };
      await saveCursor(cursor);
      if (!body.more) break;
    }
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : TEXT.pullError };
  }
  return { ok: true, pulled };
}

/** Sunucudaki tam envanter listesini çeker ve yerel önbellekle (dirty/kuyruk korunarak) birleştirir. */
export async function pullInventory(
  fetcher: NotesFetcher,
  options: { timeoutMs?: number; signal?: AbortSignal; now?: () => number } = {},
): Promise<PullResult> {
  try {
    const { ok, status, body } = await requestJson(
      fetcher,
      '/api/inventory',
      { cache: 'no-store', signal: options.signal },
      TEXT.inventoryPullError,
      options.timeoutMs ?? 15_000,
    );
    if (!ok) return { ok: false, status, error: String(body.error ?? TEXT.inventoryPullError) };
    if (!Array.isArray(body.items)) {
      return { ok: false, error: `${TEXT.inventoryPullError} ${TEXT.invalidResponse}` };
    }
    const items: InventoryItem[] = [];
    for (const raw of body.items) {
      const parsed = inventoryItemSchema.safeParse(raw);
      if (parsed.success) items.push(parsed.data);
    }
    await mergeServerInventory(items, (options.now ?? Date.now)());
    return { ok: true, pulled: items.length };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : TEXT.inventoryPullError };
  }
}

// ---- Motor ----
export interface SyncStatus {
  pending: number;
  conflicts: number;
  failed: number;
  paused: boolean;
}

/** Kalıcı hata alan (`failed`) kuyruk işi; Ayarlar'da gösterilir. Yalnızca ek işleri atılabilir. */
export interface SyncFailure {
  seq: number;
  kind: OutboxEntry['kind'];
  label: string;
  error: string;
  discardable: boolean;
}

/** Çakışma (`conflict`) nedeniyle bekleyen not işi; Ayarlar'da çözülür. */
export interface NoteConflict {
  seq: number;
  kind: 'note-put' | 'note-delete';
  localTitle: string;
  serverTitle: string | null;
  error: string;
}

export interface FlushResult {
  sent: number;
  remaining: number;
  stoppedBy: 'retry' | 'auth' | 'offline' | null;
}

export type ConflictChoice = 'server' | 'copy' | 'local';

export interface SyncOptions {
  fetch?: NotesFetcher;
  now?: () => number;
  intervalMs?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  isOnline?: () => boolean;
  newId?: () => string;
  syncInventory?: boolean;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
}

type Outcome = 'done' | 'retry' | 'auth' | 'conflict' | 'failed';

function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/**
 * Yanıtı kaybolan (zaman aşımı) ama sunucuda uygulanmış PUT'un yeniden denemesi 409 döner; içerik aynıysa başarı sayılır.
 * Deneme sayısına bakılmaz: doğrudan istek zaman aşımına uğrayıp kuyruğa ilk kez (`attempts === 0`) düşen iş de
 * sunucuda uygulanmış olabilir. Sunucudaki sürüm tam olarak bizim yazdığımızsa ortada çakışma yoktur.
 */
export function sameContent(a: Note, b: Note): boolean {
  return canon({ ...a, version: 0, updatedAt: 0 }) === canon({ ...b, version: 0, updatedAt: 0 });
}

function sameInventoryContent(a: InventoryItem, b: InventoryItem): boolean {
  return canon({ ...a, version: 0, updatedAt: 0 }) === canon({ ...b, version: 0, updatedAt: 0 });
}

function entityKey(entry: OutboxEntry): string | null {
  if (entry.noteId) return `note:${entry.noteId}`;
  if (entry.inventoryId) return `inv:${entry.inventoryId}`;
  return null;
}

/** Ek işleri notun kendisinden bağımsızdır: kalıcı hata alan bir ek, aynı notun sonraki kayıtlarını bekletmez. */
function isMediaEntry(entry: OutboxEntry): boolean {
  return entry.kind === 'media-put' || entry.kind === 'media-delete';
}

function transient(status: number | undefined): boolean {
  return status === undefined || status >= 500 || status === 408 || status === 429;
}

export function createSyncEngine(options: SyncOptions = {}) {
  const fetcher: NotesFetcher = options.fetch ?? ((input, init) => fetch(input, init));
  const client: NotesClient = createApiNotesClient({ fetch: fetcher });
  const invClient: InventoryClient = createApiInventoryClient({ fetch: fetcher });
  const now = options.now ?? (() => Date.now());
  const intervalMs = options.intervalMs ?? SYNC_INTERVAL_MS;
  const base = options.baseDelayMs ?? BACKOFF_BASE_MS;
  const max = options.maxDelayMs ?? BACKOFF_MAX_MS;
  const online = options.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
  const newId = options.newId ?? (() => crypto.randomUUID());
  const syncInventory = options.syncInventory === true;
  const setTimer = options.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const clearTimer = options.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>));

  let paused = false;
  let started = false;
  let timer: unknown = null;
  let inflight: Promise<FlushResult> | null = null;
  const listeners = new Set<(s: SyncStatus) => void>();
  const target = globalThis as unknown as Partial<EventTarget>;

  async function status(): Promise<SyncStatus> {
    const all = await listOutbox();
    return {
      pending: all.filter((e) => e.status === 'pending').length,
      conflicts: all.filter((e) => e.status === 'conflict').length,
      failed: all.filter((e) => e.status === 'failed').length,
      paused,
    };
  }

  async function notify() {
    if (listeners.size === 0) return;
    const s = await status();
    for (const fn of listeners) fn(s);
  }

  async function park(
    entry: OutboxEntry,
    state: 'conflict' | 'failed',
    error: string,
    serverNote?: Note | null,
    serverItem?: InventoryItem | null,
  ) {
    entry.status = state;
    entry.error = error;
    if (serverNote !== undefined) entry.serverNote = serverNote;
    if (serverItem !== undefined) entry.serverItem = serverItem;
    await updateOutboxEntry(entry.seq!, { ...entry, sendingAt: undefined });
  }

  /** Önceki not işlemi başarılı olunca IDB'deki güncel kuyrukta aynı nota ait sonraki işlemlerin `baseVersion`'ını çeker. */
  async function rebase(entries: OutboxEntry[], from: number, noteId: string, version: number): Promise<boolean> {
    const seq = entries[from].seq ?? 0;
    const fresh = await listOutbox();
    let later = false;
    for (const e of fresh) {
      if ((e.seq ?? 0) <= seq) continue;
      if (e.noteId !== noteId || (e.kind !== 'note-put' && e.kind !== 'note-delete') || e.status !== 'pending') continue;
      later = true;
      await setBaseVersion(entries, e, version);
    }
    return later;
  }

  /** Changes only `baseVersion` of the stored job: another tab may be updating its content at the same moment. */
  async function setBaseVersion(entries: OutboxEntry[], entry: OutboxEntry, version: number) {
    await localUpdate<OutboxEntry>('outbox', entry.seq!, (current) =>
      current ? { ...current, payload: { ...current.payload, baseVersion: version } } : undefined,
    );
    const inLoop = entries.find((item) => item.seq === entry.seq);
    if (inLoop) inLoop.payload = { ...inLoop.payload, baseVersion: version };
  }

  /** Önceki envanter işlemi başarılı olunca IDB'deki güncel kuyrukta aynı parçaya ait sonraki işlemlerin `baseVersion`'ını çeker. */
  async function rebaseInventory(
    entries: OutboxEntry[],
    from: number,
    itemId: string,
    version: number,
  ): Promise<boolean> {
    const seq = entries[from].seq ?? 0;
    const fresh = await listOutbox();
    let later = false;
    for (const e of fresh) {
      if ((e.seq ?? 0) <= seq) continue;
      if (
        e.inventoryId !== itemId ||
        (e.kind !== 'inventory-put' && e.kind !== 'inventory-delete') ||
        e.status !== 'pending'
      ) {
        continue;
      }
      later = true;
      await setBaseVersion(entries, e, version);
    }
    return later;
  }

  async function sendNotePut(entries: OutboxEntry[], i: number): Promise<Outcome> {
    const entry = entries[i];
    const note = entry.payload.note as Note;
    const baseVersion = Number(entry.payload.baseVersion);
    const res = await client.save(note, baseVersion, entry.payload.scene);
    if (res.ok) {
      const later = await rebase(entries, i, note.id, res.note.version);
      if (!later) await putLocalNote(res.note, false);
      recordNoteSent(note.id, baseVersion, res.note, !later);
      return 'done';
    }
    if (res.conflict) {
      const sv = res.serverNote;
      if (sv && sv.version === baseVersion + 1 && sameContent(sv, note)) {
        const later = await rebase(entries, i, note.id, sv.version);
        if (!later) await putLocalNote(sv, false);
        recordNoteSent(note.id, baseVersion, sv, !later);
        return 'done';
      }
      await park(entry, 'conflict', res.error, sv);
      return 'conflict';
    }
    if (res.status === 401) return 'auth';
    if (transient(res.status)) return 'retry';
    await park(entry, 'failed', res.error);
    return 'failed';
  }

  async function sendNoteDelete(entry: OutboxEntry): Promise<Outcome> {
    const id = String(entry.payload.id);
    const res = await client.remove(id, Number(entry.payload.baseVersion));
    if (res.ok || (!res.conflict && res.status === 404)) {
      await localDelete('notes', id);
      return 'done';
    }
    if (res.conflict) {
      await park(entry, 'conflict', res.error, res.serverNote);
      return 'conflict';
    }
    if (res.status === 401) return 'auth';
    if (transient(res.status)) return 'retry';
    await park(entry, 'failed', res.error);
    return 'failed';
  }

  async function sendMediaPut(entry: OutboxEntry): Promise<Outcome> {
    const rec = await localGet<MediaBlobRecord>('media-blobs', String(entry.mediaId));
    if (!rec) {
      await park(entry, 'failed', TEXT.blobMissing);
      return 'failed';
    }
    const res = await uploadMedia({
      id: rec.id,
      noteId: rec.noteId,
      kind: rec.kind,
      blob: rec.blob,
      mime: rec.mime,
      name: rec.name,
      createdAt: rec.createdAt,
      fetch: fetcher,
    });
    if (res.ok) {
      // Yükleme sürerken medya silindiyse (deleteMedia → cancelQueuedMedia yerel kaydı kaldırır ve sunucuya
      // gitmez) dosya R2'de yetim kalmasın: sunucudan da silinir, yerel kayıt geri yazılmaz.
      if (!(await localGet<MediaBlobRecord>('media-blobs', rec.id))) {
        const removed = await deleteMedia(rec.id, { fetch: fetcher });
        if (!removed.ok) await enqueueMediaDelete(rec.id, rec.noteId);
        return 'done';
      }
      // Yerel kopya çevrimdışı oynatma için kalır; artık yüklendi, iptal edilemez.
      await localPut('media-blobs', { ...rec, uploaded: true } as unknown as Record<string, unknown>);
      await pruneUploadedMedia();
      return 'done';
    }
    if (res.status === 401) return 'auth';
    if (res.retryable) return 'retry';
    await park(entry, 'failed', res.error);
    return 'failed';
  }

  async function sendMediaDelete(entry: OutboxEntry): Promise<Outcome> {
    const id = String(entry.mediaId);
    const res = await deleteMedia(id, { fetch: fetcher });
    if (res.ok) {
      await localDelete('media-blobs', id);
      return 'done';
    }
    if (res.status === 401) return 'auth';
    if (res.retryable) return 'retry';
    await park(entry, 'failed', res.error);
    return 'failed';
  }

  async function sendInventoryPut(entries: OutboxEntry[], i: number): Promise<Outcome> {
    const entry = entries[i];
    const item = entry.payload.item as InventoryItem;
    const baseVersion = Number(entry.payload.baseVersion);
    const res = await invClient.save(item, baseVersion);
    if (res.ok) {
      const later = await rebaseInventory(entries, i, item.id, res.item.version);
      if (!later) await putLocalInventoryItem(res.item, false);
      return 'done';
    }
    if (res.conflict) {
      const sv = res.serverItem;
      if (sv && sv.version === baseVersion + 1 && sameInventoryContent(sv, item)) {
        const later = await rebaseInventory(entries, i, item.id, sv.version);
        if (!later) await putLocalInventoryItem(sv, false);
        return 'done';
      }
      await park(entry, 'conflict', res.error, undefined, sv);
      return 'conflict';
    }
    if (res.status === 401) return 'auth';
    if (transient(res.status)) return 'retry';
    await park(entry, 'failed', res.error);
    return 'failed';
  }

  async function sendInventoryDelete(entry: OutboxEntry): Promise<Outcome> {
    const id = String(entry.payload.id);
    const res = await invClient.remove(id, Number(entry.payload.baseVersion));
    if (res.ok || (!res.conflict && res.status === 404)) {
      await localDelete('inventory', id);
      return 'done';
    }
    if (res.conflict) {
      await park(entry, 'conflict', res.error, undefined, res.serverItem);
      return 'conflict';
    }
    if (res.status === 401) return 'auth';
    if (transient(res.status)) return 'retry';
    await park(entry, 'failed', res.error);
    return 'failed';
  }

  async function run(force: boolean): Promise<FlushResult> {
    const entries = await listOutbox();
    const blocked = new Set<string>();
    let sent = 0;
    let handledInventory = false;
    let stoppedBy: FlushResult['stoppedBy'] = null;

    if (paused) stoppedBy = 'auth';
    else if (!force && !online()) stoppedBy = 'offline';

    for (let i = 0; i < entries.length && !stoppedBy; i++) {
      let entry = entries[i];
      const key = entityKey(entry);
      if (key && blocked.has(key)) continue;
      if (entry.status !== 'pending') {
        // Aynı notun/parçanın sonraki işlemleri sırayı bozmasın diye bekler; kalıcı hata alan ek hariç.
        if (key && !(entry.status === 'failed' && isMediaEntry(entry))) blocked.add(key);
        continue;
      }
      // Sıra korunur: geri çekilme süresi dolmamış başa takılan iş, arkasındakileri de bekletir.
      if (!force && entry.nextAt > now()) {
        stoppedBy = 'retry';
        break;
      }
      let outcome: Outcome;
      const entrySeq = entry.seq;
      if (entrySeq !== undefined) {
        // The list was read a while ago: send what is stored now, and skip a job another tab has already finished.
        const latest = await claimOutboxEntry(entrySeq);
        if (!latest) continue;
        entry = entries[i] = latest;
      }
      try {
        if (entry.kind === 'note-put') outcome = await sendNotePut(entries, i);
        else if (entry.kind === 'note-delete') outcome = await sendNoteDelete(entry);
        else if (entry.kind === 'media-put') outcome = await sendMediaPut(entry);
        else if (entry.kind === 'media-delete') outcome = await sendMediaDelete(entry);
        else if (entry.kind === 'inventory-put') {
          handledInventory = true;
          outcome = await sendInventoryPut(entries, i);
        } else if (entry.kind === 'inventory-delete') {
          handledInventory = true;
          outcome = await sendInventoryDelete(entry);
        } else {
          await updateOutboxEntry(entry.seq!, { sendingAt: undefined });
          continue;
        } // `transcribe` gibi henüz işleyicisi olmayan türler kuyrukta bekler.
      } catch {
        outcome = 'retry';
      } finally {
        if (entrySeq !== undefined) unmarkOutboxInFlight(entrySeq);
      }

      if (outcome === 'done') {
        await removeOutboxEntry(entry.seq!);
        sent++;
      } else if (outcome === 'retry') {
        entry.attempts += 1;
        entry.nextAt = now() + backoffDelay(entry.attempts, base, max);
        await updateOutboxEntry(entry.seq!, { attempts: entry.attempts, nextAt: entry.nextAt, sendingAt: undefined });
        stoppedBy = 'retry';
      } else if (outcome === 'auth') {
        await updateOutboxEntry(entry.seq!, { sendingAt: undefined });
        paused = true;
        stoppedBy = 'auth';
      } else if (key && !(outcome === 'failed' && isMediaEntry(entry))) {
        blocked.add(key); // conflict | failed (ek hatası notu bekletmez)
      }
    }

    // İmleç yalnızca kuyruk boşken/ilerlemişken çekilir: yerel `dirty` kopyalar sunucudan ezilmesin.
    if (!stoppedBy) {
      const pull = await pullNotes(fetcher);
      if (!pull.ok) {
        if (pull.status === 401) {
          paused = true;
          stoppedBy = 'auth';
        } else stoppedBy = 'retry';
      }
    }
    if (!stoppedBy && (syncInventory || handledInventory || (await getInventorySyncedAt()) !== null)) {
      const invPull = await pullInventory(fetcher, { now });
      if (!invPull.ok) {
        if (invPull.status === 401) {
          paused = true;
          stoppedBy = 'auth';
        } else stoppedBy = 'retry';
      }
    }
    const remaining = (await listOutbox()).length;
    await notify();
    return { sent, remaining, stoppedBy };
  }

  /** Only one tab sends the shared queue at a time (Web Locks); without the API the tab runs on its own as before. */
  async function exclusive(task: () => Promise<FlushResult>): Promise<FlushResult> {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    if (!locks) return task();
    let started = false;
    try {
      return await locks.request(OUTBOX_LOCK, { signal: AbortSignal.timeout(LOCK_WAIT_MS) }, () => {
        started = true;
        return task();
      });
    } catch (cause) {
      if (started) throw cause;
      return { sent: 0, remaining: (await listOutbox()).length, stoppedBy: 'retry' };
    }
  }

  /** Kuyruğu sırayla boşaltır. `force` geri çekilmeyi ve çevrimdışı denetimini atlar (`online` olayı, açılış). */
  function flush(opts: { force?: boolean } = {}): Promise<FlushResult> {
    if (inflight) return inflight;
    inflight = exclusive(() => run(opts.force === true)).finally(() => {
      inflight = null;
    });
    return inflight;
  }

  const onOnline = () => void flush({ force: true });
  const onExpired = () => {
    paused = true;
  };

  return {
    flush,
    status,
    /** Oturum yenilenince çağrılır: bekleyen kuyruğu hemen yeniden dener. */
    resume(): Promise<FlushResult> {
      paused = false;
      return flush({ force: true });
    },
    isPaused: () => paused,
    /** Kalıcı hata alan işler (en eski önce). */
    async failures(): Promise<SyncFailure[]> {
      const out: SyncFailure[] = [];
      for (const e of await listOutbox()) {
        if (e.status !== 'failed' || e.seq === undefined) continue;
        let label = '';
        if (e.kind === 'note-put') label = String((e.payload.note as Note | undefined)?.title ?? '');
        else if (e.kind === 'inventory-put') label = String((e.payload.item as InventoryItem | undefined)?.name ?? '');
        else if (e.kind === 'media-put' && e.mediaId) {
          label = (await localGet<MediaBlobRecord>('media-blobs', e.mediaId))?.name ?? '';
        }
        out.push({ seq: e.seq, kind: e.kind, label, error: e.error ?? '', discardable: isMediaEntry(e) });
      }
      return out;
    },
    /** Çakışma (`conflict`) nedeniyle bekleyen not işleri (en eski önce). */
    async noteConflicts(): Promise<NoteConflict[]> {
      const out: NoteConflict[] = [];
      for (const e of await listOutbox()) {
        if (e.status !== 'conflict' || e.seq === undefined) continue;
        if (e.kind !== 'note-put' && e.kind !== 'note-delete') continue;
        const localTitle =
          e.kind === 'note-put'
            ? String((e.payload.note as Note | undefined)?.title ?? '')
            : ((e.noteId ? (await localGet<NoteRecord>('notes', e.noteId))?.note.title : undefined) ?? '');
        const serverTitle = e.serverNote ? String(e.serverNote.title ?? '') : null;
        out.push({ seq: e.seq, kind: e.kind, localTitle, serverTitle, error: e.error ?? '' });
      }
      return out;
    },
    /** Kalıcı hata alan işleri yeniden kuyruğa koyar ve hemen dener (ör. sunucu sınırı yükseldi, dosya küçültüldü). */
    async retryFailed(): Promise<FlushResult> {
      for (const e of await listOutbox()) {
        if (e.status !== 'failed') continue;
        await saveOutboxEntry({ ...e, status: 'pending', attempts: 0, nextAt: 0, error: undefined });
      }
      return flush({ force: true });
    },
    /** Kalıcı hata alan bir eki kuyruktan ve yerel depodan atar. Not/envanter işleri atılamaz (yerel değişiklik kaybolmasın). */
    async discardFailed(seq: number): Promise<boolean> {
      const entry = (await listOutbox()).find((e) => e.seq === seq);
      if (!entry || entry.status !== 'failed' || !isMediaEntry(entry)) return false;
      if (!(entry.kind === 'media-put' && entry.mediaId && (await cancelQueuedMedia(entry.mediaId)))) {
        await removeOutboxEntry(seq);
      }
      await notify();
      return true;
    },
    subscribe(fn: (s: SyncStatus) => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    start() {
      if (started) return;
      started = true;
      paused = false;
      target.addEventListener?.('online', onOnline);
      target.addEventListener?.('ritim-session-expired', onExpired);
      timer = setTimer(() => void flush(), intervalMs);
      void recoverNoteDrafts()
        .catch(() => 0)
        .then(() => flush({ force: true }));
    },
    stop() {
      if (!started) return;
      started = false;
      target.removeEventListener?.('online', onOnline);
      target.removeEventListener?.('ritim-session-expired', onExpired);
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
    /**
     * §4.4 / §9.2 çakışma akışı:
     * - Notlar: 'server' = sunucudakini al, 'copy' = yerel sürümü yeni not olarak sakla.
     * - Envanter: 'server' = sunucudakini al, 'local' = yerel değişikliği güncel sürüm üstüne uygula,
     *   'copy' = yerel parçayı yeni kayıt olarak sakla. Başarıda `true`.
     */
    async resolveConflict(seq: number, choice: ConflictChoice): Promise<boolean> {
      const entries = await listOutbox();
      const entry = entries.find((e) => e.seq === seq);
      if (!entry || entry.status !== 'conflict') return false;
      if (entry.noteId) {
        if (choice === 'local') return false;
        const noteId = entry.noteId;
        const puts = entries.filter((e) => e.noteId === noteId && e.kind === 'note-put');
        const lastPut = puts[puts.length - 1];
        let copyId: string | null = null;
        if (choice === 'copy' && lastPut) {
          const local = lastPut.payload.note as Note;
          copyId = newId();
          const copy: Note = { ...local, id: copyId, version: 1, title: `${local.title}${TEXT.copySuffix}`.slice(0, 200) };
          await enqueueNotePut(copy, 0, lastPut.payload.scene);
        }
        for (const e of entries) {
          if (e.noteId !== noteId || e.seq === undefined) continue;
          if (e.kind === 'media-put' && copyId) {
            // Kopya, yerel sürümün eklerini taşır: eski düşük seq kaldırılıp kopya nottan SONRA yeniden kuyruklanır (404 olmaz).
            const blob = await localGet<MediaBlobRecord>('media-blobs', String(e.mediaId));
            if (blob) await localPut('media-blobs', { ...blob, noteId: copyId } as unknown as Record<string, unknown>);
            await removeOutboxEntry(e.seq);
            await enqueueOutbox({ kind: 'media-put', noteId: copyId, mediaId: e.mediaId, payload: e.payload }, now());
          } else if (e.kind === 'media-put') {
            await cancelQueuedMedia(String(e.mediaId));
          } else {
            await removeOutboxEntry(e.seq);
          }
        }
        if (entry.serverNote) await putLocalNote(entry.serverNote, false);
        else await localDelete('notes', noteId);
        await notify();
        return true;
      }
      if (entry.inventoryId) {
        const itemId = entry.inventoryId;
        const mine = entries.filter((e) => e.inventoryId === itemId);
        const puts = mine.filter((e) => e.kind === 'inventory-put');
        const lastPut = puts[puts.length - 1];
        const lastEntry = mine[mine.length - 1];
        for (const e of mine) {
          if (e.seq !== undefined) await removeOutboxEntry(e.seq);
        }
        if (choice === 'server') {
          if (entry.serverItem) await putLocalInventoryItem(entry.serverItem, false);
          else await localDelete('inventory', itemId);
        } else if (choice === 'copy') {
          if (lastPut) {
            const local = lastPut.payload.item as InventoryItem;
            const copyId = newId();
            const copy: InventoryItem = {
              ...local,
              id: copyId,
              version: 1,
              updatedAt: now(),
              name: `${local.name}${TEXT.copySuffix}`.slice(0, 120),
            };
            await enqueueInventoryPut(copy, 0, now());
          }
          if (entry.serverItem) await putLocalInventoryItem(entry.serverItem, false);
          else await localDelete('inventory', itemId);
        } else if (choice === 'local') {
          if (lastEntry?.kind === 'inventory-delete') {
            if (entry.serverItem) await enqueueInventoryDelete(itemId, entry.serverItem.version, now());
            else await localDelete('inventory', itemId);
          } else if (lastPut) {
            const local = lastPut.payload.item as InventoryItem;
            const nextBase = entry.serverItem ? entry.serverItem.version : 0;
            await enqueueInventoryPut(
              { ...local, version: Math.max(1, nextBase), updatedAt: now() },
              nextBase,
              now(),
            );
          } else if (entry.serverItem) {
            await putLocalInventoryItem(entry.serverItem, false);
          } else {
            await localDelete('inventory', itemId);
          }
        }
        await notify();
        return true;
      }
      return false;
    },
  };
}

export type SyncEngine = ReturnType<typeof createSyncEngine>;

let shared: SyncEngine | null = null;
/** Uygulama genelinde tek motor (Tracker oturum açıkken `start()` eder). */
export function getSyncEngine(): SyncEngine {
  return (shared ??= createSyncEngine({ syncInventory: true }));
}
