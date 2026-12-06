// §7.3 + §9.2 — Envanter için çevrimdışı okuma önbelleği ve outbox tabanlı yazma uyarlayıcısı.
// Çevrimiçiyken doğrudan API + 409 akışı korunur; çevrimdışı/geçici hatada değişiklikler
// notlarla aynı outbox kuyruğuna yazılır ve SyncEngine üzerinden sırayla senkron edilir.
import {
  createApiInventoryClient,
  type InventoryCacheSnapshot,
  type InventoryClient,
  type InventoryConflict,
} from './inventory-api.ts';
import { inventoryItemSchema, type InventoryItem } from './inventory.ts';
import type { NotesFetcher } from './notes-api.ts';
import {
  beginDirectInventoryWrite,
  deleteLocalInventoryItem,
  endDirectInventoryWrite,
  enqueueInventoryDelete,
  enqueueInventoryPut,
  getInventorySyncedAt,
  hasQueuedInventory,
  listInventoryOutbox,
  listLocalInventory,
  mergeServerInventory,
  putLocalInventoryItem,
} from './outbox.ts';
import type { SyncEngine } from './sync.ts';

const TEXT = {
  invalidVersion: 'Geçersiz parça sürümü.',
  invalidItem: 'Parçayı kontrol et.',
  conflict: 'Parça başka bir cihazda değişti.',
  offlineEmpty: 'Çevrimdışısın ve bu cihazda kayıtlı envanter önbelleği yok.',
};

export interface OfflineInventoryOptions {
  api?: InventoryClient;
  fetch?: NotesFetcher;
  sync?: Pick<SyncEngine, 'flush' | 'resolveConflict' | 'subscribe'>;
  isOnline?: () => boolean;
  now?: () => number;
  timeoutMs?: number;
}

function shouldQueueStatus(status: number | undefined): boolean {
  return status === undefined || status === 401 || status === 408 || status === 429 || status >= 500;
}

export function createOfflineInventoryClient(options: OfflineInventoryOptions = {}): InventoryClient {
  const api = options.api ?? createApiInventoryClient({ fetch: options.fetch, timeoutMs: options.timeoutMs });
  const sync = options.sync;
  const isOnline = options.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
  const now = options.now ?? (() => Date.now());
  const listeners = new Set<() => void>();
  let lastFromCache = false;

  const emit = () => {
    for (const fn of listeners) fn();
  };

  return {
    async list(signal) {
      if (isOnline()) {
        try {
          const serverItems = await api.list(signal);
          lastFromCache = false;
          return await mergeServerInventory(serverItems, now());
        } catch (cause) {
          if (signal?.aborted) throw cause;
          const status = (cause as { status?: number } | null)?.status;
          if (status === 401) throw cause;
          const [cached, syncedAt] = await Promise.all([listLocalInventory(), getInventorySyncedAt()]);
          if (syncedAt !== null || cached.length > 0) {
            lastFromCache = true;
            return cached;
          }
          throw cause;
        }
      }
      const [cached, syncedAt] = await Promise.all([listLocalInventory(), getInventorySyncedAt()]);
      if (syncedAt !== null || cached.length > 0) {
        lastFromCache = true;
        return cached;
      }
      throw Error(TEXT.offlineEmpty);
    },

    async save(item, baseVersion) {
      if (!Number.isSafeInteger(baseVersion) || baseVersion < 0) {
        return { ok: false, conflict: false, error: TEXT.invalidVersion };
      }
      const parsed = inventoryItemSchema.safeParse(item);
      if (!parsed.success) {
        return {
          ok: false,
          conflict: false,
          error: parsed.error.issues[0]?.message ?? TEXT.invalidItem,
        };
      }
      const queuedItem: InventoryItem = {
        ...parsed.data,
        version: baseVersion === 0 ? 1 : baseVersion,
      };
      if (await hasQueuedInventory(parsed.data.id)) {
        await enqueueInventoryPut(queuedItem, baseVersion, now());
        emit();
        if (isOnline()) void sync?.flush();
        return { ok: true, item: queuedItem, queued: true };
      }
      if (!isOnline()) {
        await enqueueInventoryPut(queuedItem, baseVersion, now());
        emit();
        return { ok: true, item: queuedItem, queued: true };
      }
      beginDirectInventoryWrite(parsed.data.id);
      let res;
      try {
        res = await api.save(parsed.data, baseVersion);
        if (res.ok) {
          await putLocalInventoryItem(res.item, false);
          lastFromCache = false;
          emit();
          return res;
        }
        if (res.conflict) {
          if (res.serverItem) await putLocalInventoryItem(res.serverItem, false);
          else await deleteLocalInventoryItem(parsed.data.id);
          emit();
          return res;
        }
        if (shouldQueueStatus(res.status)) {
          await enqueueInventoryPut(queuedItem, baseVersion, now());
          emit();
          return { ok: true, item: queuedItem, queued: true };
        }
        return res;
      } finally {
        endDirectInventoryWrite(parsed.data.id);
      }
    },

    async remove(id, baseVersion) {
      if (!Number.isSafeInteger(baseVersion) || baseVersion < 1) {
        return { ok: false, conflict: false, error: TEXT.invalidVersion };
      }
      if (await hasQueuedInventory(id)) {
        await enqueueInventoryDelete(id, baseVersion, now());
        emit();
        if (isOnline()) void sync?.flush();
        return { ok: true, queued: true };
      }
      if (!isOnline()) {
        await enqueueInventoryDelete(id, baseVersion, now());
        emit();
        return { ok: true, queued: true };
      }
      beginDirectInventoryWrite(id);
      try {
        const res = await api.remove(id, baseVersion);
        if (res.ok) {
          await deleteLocalInventoryItem(id);
          lastFromCache = false;
          emit();
          return res;
        }
        if (res.conflict) {
          if (res.serverItem) await putLocalInventoryItem(res.serverItem, false);
          else await deleteLocalInventoryItem(id);
          emit();
          return res;
        }
        if (shouldQueueStatus(res.status)) {
          await enqueueInventoryDelete(id, baseVersion, now());
          emit();
          return { ok: true, queued: true };
        }
        if (res.status === 404) {
          await deleteLocalInventoryItem(id);
          emit();
        }
        return res;
      } finally {
        endDirectInventoryWrite(id);
      }
    },

    async readCache(): Promise<InventoryCacheSnapshot> {
      const [items, syncedAt, entries] = await Promise.all([
        listLocalInventory(),
        getInventorySyncedAt(),
        listInventoryOutbox(),
      ]);
      const pending = entries.filter((e) => e.status === 'pending').length;
      const conflicts: InventoryConflict[] = [];
      for (const entry of entries) {
        if (entry.status !== 'conflict' || entry.seq === undefined || !entry.inventoryId) continue;
        const puts = entries.filter((e) => e.inventoryId === entry.inventoryId && e.kind === 'inventory-put');
        const lastPut = puts[puts.length - 1];
        const localItem = lastPut ? (lastPut.payload.item as InventoryItem) : null;
        conflicts.push({
          seq: entry.seq,
          kind: entry.kind as 'inventory-put' | 'inventory-delete',
          itemId: entry.inventoryId,
          localItem,
          serverItem: entry.serverItem ?? null,
          error: entry.error ?? TEXT.conflict,
        });
      }
      return { items, syncedAt, fromCache: lastFromCache, pending, conflicts };
    },

    async resolveConflict(seq, choice) {
      if (!sync) return false;
      const resolved = await sync.resolveConflict(seq, choice);
      if (resolved) {
        emit();
        if (choice === 'local' && isOnline()) void sync.flush({ force: true });
      }
      return resolved;
    },

    subscribe(fn) {
      listeners.add(fn);
      const unsubSync = sync ? sync.subscribe(() => fn()) : null;
      return () => {
        listeners.delete(fn);
        unsubSync?.();
      };
    },
  };
}
