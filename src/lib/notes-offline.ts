// Notes that work without a connection, on the same outbox as the inventory (see `inventory-offline.ts`).
// Online, requests go straight to the API and the 409 flow is unchanged. Offline or on a temporary failure the edit is
// queued on this device, the caller gets `queued: true` and `SyncEngine` sends it later.
import { createApiNotesClient, type NotesClient, type NotesFetcher } from './notes-api.ts';
import type { Note } from './notes.ts';
import {
  cancelQueuedNewNote,
  enqueueNoteDelete,
  listLocalNotes,
  listOutbox,
  mergeServerNotes,
  onQueuedNoteSent,
  putLocalNote,
  queueNoteEdit,
  resolveSentBase,
  type OutboxEntry,
} from './outbox.ts';
import { localDelete } from './local-db.ts';
import type { SyncEngine } from './sync.ts';

export interface OfflineNotesOptions {
  api?: NotesClient;
  fetch?: NotesFetcher;
  sync?: Pick<SyncEngine, 'flush'>;
  isOnline?: () => boolean;
}

/** The server could not be reached or asked to try later (401: the session ended, the edit waits for the next sign-in). */
function shouldQueue(status: number | undefined): boolean {
  return status === undefined || status === 401 || status === 408 || status === 429 || status >= 500;
}

const isNoteJob = (e: OutboxEntry) => e.kind === 'note-put' || e.kind === 'note-delete';

/** Jobs of one note that are still waiting; empty when an earlier one is stuck on a conflict or a permanent error. */
async function waitingJobs(id: string): Promise<OutboxEntry[]> {
  const mine = (await listOutbox()).filter((e) => e.noteId === id && isNoteJob(e));
  return mine.every((e) => e.status === 'pending') ? mine : [];
}

export function createOfflineNotesClient(options: OfflineNotesOptions = {}): NotesClient {
  const api = options.api ?? createApiNotesClient({ fetch: options.fetch });
  const isOnline = options.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
  let fromCache = false;

  const sendSoon = () => {
    if (isOnline()) void options.sync?.flush();
  };

  async function queue(note: Note, base: number, scene: unknown, mayBeSaved: boolean) {
    const queued: Note = { ...note, version: Math.max(1, base), updatedAt: Date.now() };
    await queueNoteEdit(queued, base, scene, mayBeSaved);
    return { ok: true as const, note: queued, queued: true as const };
  }

  return {
    async list(signal) {
      try {
        const server = await api.list(signal);
        fromCache = false;
        return await mergeServerNotes(server);
      } catch (cause) {
        if (signal?.aborted) throw cause;
        const status = (cause as { status?: number } | null)?.status;
        if (status === 401 || !shouldQueue(status)) throw cause;
        const cached = await listLocalNotes();
        if (!cached.length) throw cause;
        fromCache = true;
        return cached;
      }
    },

    isFromCache: () => fromCache,
    onQueuedSent: onQueuedNoteSent,

    async getScene(id, signal) {
      const queued = (await waitingJobs(id)).filter((e) => e.payload.scene !== undefined);
      if (queued.length) return queued[queued.length - 1].payload.scene;
      return api.getScene(id, signal);
    },

    async save(note, baseVersion, scene) {
      const base = resolveSentBase(note.id, baseVersion);
      if ((await waitingJobs(note.id)).length) {
        const result = await queue(note, base, scene, false);
        sendSoon();
        return result;
      }
      if (!isOnline()) return queue(note, base, scene, false);
      const result = await api.save(note, base, scene);
      if (result.ok) await putLocalNote(result.note, false);
      else if (!result.conflict && shouldQueue(result.status)) return queue(note, base, scene, true);
      return result;
    },

    async remove(id, baseVersion) {
      if (await cancelQueuedNewNote(id)) return { ok: true };
      const base = resolveSentBase(id, baseVersion);
      const waiting = (await waitingJobs(id)).length > 0;
      if (!waiting && isOnline()) {
        const result = await api.remove(id, base);
        if (result.ok) await localDelete('notes', id);
        if (result.ok || result.conflict || !shouldQueue(result.status)) return result;
      }
      await enqueueNoteDelete(id, base);
      await localDelete('notes', id);
      if (waiting) sendSoon();
      return { ok: true };
    },
  };
}
