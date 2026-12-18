import { readLocale } from '../i18n/index.ts';
import { demoInventory } from './demo.ts';
import { inventoryItemSchema, type InventoryItem } from './inventory.ts';
import { requestJson, type NotesFetcher } from './notes-api.ts';

// Envanter istemcisi (§9.2): GET/PUT/DELETE /api/inventory; /onizleme için bellek-içi uyarlayıcı.
export type SaveItemResult =
  | { ok: true; item: InventoryItem; queued?: boolean }
  | { ok: false; conflict: true; serverItem: InventoryItem | null; error: string }
  | { ok: false; conflict: false; error: string; status?: number };

export type DeleteItemResult =
  | { ok: true; queued?: boolean }
  | { ok: false; conflict: true; serverItem: InventoryItem | null; error: string }
  | { ok: false; conflict: false; error: string; status?: number };

export interface InventoryConflict {
  seq: number;
  kind: 'inventory-put' | 'inventory-delete';
  itemId: string;
  localItem: InventoryItem | null;
  serverItem: InventoryItem | null;
  error: string;
}

export interface InventoryCacheSnapshot {
  items: InventoryItem[];
  syncedAt: number | null;
  fromCache: boolean;
  pending: number;
  conflicts: InventoryConflict[];
}

export interface InventoryClient {
  list(signal?: AbortSignal): Promise<InventoryItem[]>;
  save(item: InventoryItem, baseVersion: number): Promise<SaveItemResult>;
  remove(id: string, baseVersion: number): Promise<DeleteItemResult>;
  readCache?(): Promise<InventoryCacheSnapshot>;
  resolveConflict?(seq: number, choice: 'server' | 'local'): Promise<boolean>;
  subscribe?(fn: () => void): () => void;
  reset?(): void;
}

const TEXT = {
  loadError: 'Envanter yüklenemedi.',
  saveError: 'Parça kaydedilemedi.',
  deleteError: 'Parça silinemedi.',
  conflict: 'Parça başka bir cihazda değişti. Güncel sürüm yüklendi.',
  invalidResponse: 'Sunucudan geçerli bir yanıt alınamadı. Yeniden dene.',
  notFound: 'Parça bulunamadı.',
  invalidItem: 'Parçayı kontrol et.',
  invalidVersion: 'Geçersiz parça sürümü.',
};

const DEFAULT_TIMEOUT_MS = 15_000;

function parseServerItem(value: unknown): InventoryItem | null {
  const parsed = inventoryItemSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function createApiInventoryClient(options?: {
  fetch?: NotesFetcher;
  timeoutMs?: number;
}): InventoryClient {
  const fetcher: NotesFetcher = options?.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async list(signal) {
      const { status, ok, body } = await requestJson(
        fetcher,
        '/api/inventory',
        { cache: 'no-store', signal },
        TEXT.loadError,
        timeoutMs,
      );
      if (!ok) {
        const err = Error(String(body.error ?? TEXT.loadError)) as Error & { status?: number };
        err.status = status;
        throw err;
      }
      if (!Array.isArray(body.items)) throw Error(`${TEXT.loadError} ${TEXT.invalidResponse}`);
      const items: InventoryItem[] = [];
      for (const raw of body.items) {
        const item = parseServerItem(raw);
        if (item) items.push(item);
      }
      return items;
    },

    async save(item, baseVersion) {
      try {
        const { status, ok, body } = await requestJson(
          fetcher,
          `/api/inventory/${encodeURIComponent(item.id)}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ baseVersion, item }),
          },
          TEXT.saveError,
          timeoutMs,
        );
        if (status === 409) {
          return {
            ok: false,
            conflict: true,
            serverItem: parseServerItem(body.item),
            error: String(body.error ?? TEXT.conflict),
          };
        }
        if (!ok) return { ok: false, conflict: false, error: String(body.error ?? TEXT.saveError), status };
        const { version, updatedAt } = body;
        if (
          typeof version !== 'number' ||
          !Number.isSafeInteger(version) ||
          typeof updatedAt !== 'number' ||
          !Number.isFinite(updatedAt)
        ) {
          return { ok: false, conflict: false, error: `${TEXT.saveError} ${TEXT.invalidResponse}` };
        }
        return { ok: true, item: { ...item, version, updatedAt } };
      } catch (cause) {
        return {
          ok: false,
          conflict: false,
          error: cause instanceof Error ? cause.message : TEXT.saveError,
        };
      }
    },

    async remove(id, baseVersion) {
      try {
        const { status, ok, body } = await requestJson(
          fetcher,
          `/api/inventory/${encodeURIComponent(id)}?baseVersion=${encodeURIComponent(String(baseVersion))}`,
          { method: 'DELETE' },
          TEXT.deleteError,
          timeoutMs,
        );
        if (status === 409) {
          return {
            ok: false,
            conflict: true,
            serverItem: parseServerItem(body.item),
            error: String(body.error ?? TEXT.conflict),
          };
        }
        if (!ok) return { ok: false, conflict: false, error: String(body.error ?? TEXT.deleteError), status };
        return { ok: true };
      } catch (cause) {
        return {
          ok: false,
          conflict: false,
          error: cause instanceof Error ? cause.message : TEXT.deleteError,
        };
      }
    },
  };
}

// /onizleme için bellek-içi uyarlayıcı: ağ çağrısı yapmaz, sürüm kilidi kurallarını sunucuyla aynı uygular.
export function createMemoryInventoryClient(
  seed: () => InventoryItem[] = () => demoInventory(Date.now(), readLocale()),
): InventoryClient {
  const items = new Map<string, InventoryItem>();

  function loadSeed() {
    items.clear();
    for (const item of seed()) items.set(item.id, structuredClone(item));
  }
  loadSeed();

  return {
    async list() {
      return Array.from(items.values(), (item) => structuredClone(item));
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
      const existing = items.get(parsed.data.id) ?? null;
      const stale = baseVersion === 0 ? existing !== null : !existing || existing.version !== baseVersion;
      if (stale) {
        return {
          ok: false,
          conflict: true,
          serverItem: existing ? structuredClone(existing) : null,
          error: TEXT.conflict,
        };
      }
      const saved: InventoryItem = {
        ...structuredClone(parsed.data),
        version: baseVersion + 1,
        updatedAt: Date.now(),
      };
      items.set(saved.id, saved);
      return { ok: true, item: structuredClone(saved) };
    },

    async remove(id, baseVersion) {
      if (!Number.isSafeInteger(baseVersion) || baseVersion < 1) {
        return { ok: false, conflict: false, error: TEXT.invalidVersion };
      }
      const existing = items.get(id) ?? null;
      if (!existing) return { ok: false, conflict: false, error: TEXT.notFound };
      if (existing.version !== baseVersion) {
        return {
          ok: false,
          conflict: true,
          serverItem: structuredClone(existing),
          error: TEXT.conflict,
        };
      }
      items.delete(id);
      return { ok: true };
    },

    reset() {
      loadSeed();
    },
  };
}
