// §7.3 — Outbox kuyruğu yardımcıları. Yalnızca IndexedDB katmanına (`local-db.ts`) bağlıdır;
// `media.ts` (kuyruğa alma) ve `sync.ts` (gönderme) bu dosyayı paylaşır, böylece döngüsel içe aktarma olmaz.
import { localDelete, localGet, localGetAll, localPut, type OutboxKind } from './local-db.ts';
import type { Note } from './notes.ts';

export type OutboxStatus = 'pending' | 'conflict' | 'failed';

export interface OutboxEntry {
  seq?: number;
  kind: OutboxKind;
  noteId: string | null;
  mediaId: string | null;
  payload: Record<string, unknown>;
  createdAt: number;
  attempts: number;
  nextAt: number;
  status: OutboxStatus;
  error?: string;
  serverNote?: Note | null;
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
  entry: Pick<OutboxEntry, 'kind' | 'payload'> & Partial<Pick<OutboxEntry, 'noteId' | 'mediaId'>>,
  now = Date.now(),
): Promise<number> {
  const full: OutboxEntry = {
    kind: entry.kind,
    payload: entry.payload,
    noteId: entry.noteId ?? null,
    mediaId: entry.mediaId ?? null,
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
