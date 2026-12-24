// §7.2 — Yerel IndexedDB katmanı (`ritim-local`). Bağımlılıksız, sürümlü şema.
// Her erişim `safe()` üzerinden geçer: IDB yoksa/bozuksa/dolmuşsa ekran düşmez, bellek-içi yedeğe geçilir.

export const DB_NAME = 'ritim-local';
export const DB_VERSION = 2;

export type StoreName = 'state-cache' | 'notes' | 'scenes' | 'media-blobs' | 'outbox' | 'inventory';
export type OutboxKind =
  | 'note-put'
  | 'note-delete'
  | 'media-put'
  | 'media-delete'
  | 'transcribe'
  | 'inventory-put'
  | 'inventory-delete';

interface StoreDef {
  keyPath: string;
  autoIncrement: boolean;
  indexes: { name: string; keyPath: string }[];
}

// Depo tanımları tek yerde: upgrade adımları, şema doğrulaması ve bellek yedeği bunu kullanır.
export const STORE_DEFS: Record<StoreName, StoreDef> = {
  'state-cache': { keyPath: 'key', autoIncrement: false, indexes: [] },
  notes: { keyPath: 'id', autoIncrement: false, indexes: [{ name: 'by-updated', keyPath: 'updatedAt' }] },
  scenes: { keyPath: 'id', autoIncrement: false, indexes: [] },
  'media-blobs': { keyPath: 'id', autoIncrement: false, indexes: [] },
  outbox: { keyPath: 'seq', autoIncrement: true, indexes: [] },
  inventory: { keyPath: 'id', autoIncrement: false, indexes: [{ name: 'by-updated', keyPath: 'updatedAt' }] },
};
const STORE_NAMES = Object.keys(STORE_DEFS) as StoreName[];
const V1_STORES: StoreName[] = ['state-cache', 'notes', 'scenes', 'media-blobs', 'outbox'];

function createStore(db: IDBDatabase, tx: IDBTransaction | null, name: StoreName) {
  const def = STORE_DEFS[name];
  const store = db.objectStoreNames.contains(name)
    ? tx!.objectStore(name)
    : db.createObjectStore(name, { keyPath: def.keyPath, autoIncrement: def.autoIncrement });
  for (const ix of def.indexes) if (!store.indexNames.contains(ix.name)) store.createIndex(ix.name, ix.keyPath);
}

// Sıralı upgrade adımları: UPGRADES[i], (i+1). sürüme geçiş. Yeni şema = yeni adım + DB_VERSION artışı.
const UPGRADES: ((db: IDBDatabase, tx: IDBTransaction) => void)[] = [
  (db, tx) => {
    for (const name of V1_STORES) createStore(db, tx, name);
  },
  (db, tx) => {
    createStore(db, tx, 'inventory');
  },
];

// ---- Durum ----
type Warning = { kind: 'unavailable' | 'rebuilt' | 'quota' | 'version'; message: string };
type Listener = (w: Warning) => void;

let dbPromise: Promise<IDBDatabase> | null = null;
let memoryMode = false;
let warned = false;
let recoveredNotes: unknown[] = [];
const listeners = new Set<Listener>();
const memory = new Map<StoreName, Map<IDBValidKey, unknown>>();
let memorySeq = 0;
/** Memory mode is retried after this long (a full disk or a dropped connection is often temporary). */
export const MEMORY_RETRY_MS = 30_000;
let memoryRetryAt = 0;
let recovering: Promise<boolean> | null = null;
/**
 * Çıkıştan sonra mühürlenir: uçuştaki ya da geç kalan bir yazma (durum önbelleği, senkron) silinen veritabanını
 * önceki kullanıcının verisiyle yeniden oluşturmasın. Yeni oturum `unsealLocalDb()` ile açar; sayfa yenilemesi de sıfırlar.
 */
let sealed = false;

const MESSAGES: Record<Warning['kind'], string> = {
  unavailable: 'Yerel depolama kullanılamıyor (özel mod olabilir). Değişiklikler yalnızca bu sekme açıkken saklanır.',
  rebuilt: 'Yerel veritabanı bozulmuştu ve yeniden kuruldu. Kurtarılan notları yedek olarak indirebilirsin.',
  quota: 'Cihaz depolama alanı doldu. Değişiklikler yalnızca bu sekme açıkken saklanır.',
  version: 'Yerel veritabanı daha yeni bir sürümden. Değişiklikler yalnızca bu sekme açıkken saklanır.',
};

/** Tek seferlik uyarı aboneliği; dönüş değeri abonelikten çıkar. */
export function onLocalDbWarning(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function warnOnce(kind: Warning['kind']) {
  if (warned) return;
  warned = true;
  for (const fn of listeners) fn({ kind, message: MESSAGES[kind] });
}

export function isLocalDbMemoryMode(): boolean {
  return memoryMode;
}

function errName(e: unknown): string {
  return typeof e === 'object' && e !== null && 'name' in e ? String((e as { name: unknown }).name) : '';
}

const SCHEMA_ERRORS = new Set(['NotFoundError', 'SchemaError']);
// A connection the browser closed behind our back (iOS Safari does this in the background): reopen before giving up.
const RECONNECT_ERRORS = new Set(['InvalidStateError', 'UnknownError']);
const MEMORY_ERRORS = new Set(['VersionError', 'QuotaExceededError', 'InvalidStateError', 'SecurityError', 'UnknownError', 'NoIndexedDB']);

function memStore(name: StoreName) {
  let m = memory.get(name);
  if (!m) memory.set(name, (m = new Map()));
  return m;
}

function switchToMemory(kind: Warning['kind']) {
  memoryMode = true;
  memoryRetryAt = Date.now() + MEMORY_RETRY_MS;
  closeDb();
  warnOnce(kind);
}

/**
 * Moves everything written in memory back to disk and leaves memory mode. Memory `seq` values start far above any
 * automatic one (`memKey`), so an outbox job keeps its key and can never point at a different job on disk.
 */
async function leaveMemoryMode(): Promise<boolean> {
  try {
    const db = await getDb();
    const rows = STORE_NAMES.flatMap((name) => [...memStore(name).values()].map((value) => ({ name, value })));
    if (rows.length) {
      const tx = db.transaction(STORE_NAMES, 'readwrite');
      const finished = done<void>(tx, null);
      for (const { name, value } of rows) tx.objectStore(name).put(value);
      await finished;
    }
    memory.clear();
    memoryMode = false;
    warned = false;
    return true;
  } catch {
    memoryRetryAt = Date.now() + MEMORY_RETRY_MS;
    closeDb();
    return false;
  }
}

function closeDb() {
  const p = dbPromise;
  dbPromise = null;
  p?.then((db) => db.close()).catch(() => {});
}

// ---- Açma ve doğrulama ----
function getFactory(): IDBFactory {
  const f = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  if (!f) throw new DOMException('IndexedDB yok', 'NoIndexedDB');
  return f;
}

function verifySchema(db: IDBDatabase) {
  for (const name of STORE_NAMES) {
    if (!db.objectStoreNames.contains(name)) throw new DOMException(`Eksik depo: ${name}`, 'NotFoundError');
    const def = STORE_DEFS[name];
    if (def.indexes.length === 0) continue;
    const tx = db.transaction(name, 'readonly');
    for (const ix of def.indexes) {
      if (!tx.objectStore(name).indexNames.contains(ix.name)) throw new DOMException(`Eksik indeks: ${ix.name}`, 'SchemaError');
    }
  }
}

// Yükseltmeyi başka bir sekmenin açık bağlantısı engellerse bu kadar beklenir. Güncel sekmeler
// `onversionchange` ile bağlantıyı hemen kapattığından engel genelde anlıktır; hemen reddetmek
// kalıcı bellek moduna (yeniden yüklemede kaybolan yazmalara) düşürürdü.
export const OPEN_BLOCKED_TIMEOUT_MS = 5000;

function openRaw(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = getFactory().open(DB_NAME, DB_VERSION);
    } catch (e) {
      reject(e);
      return;
    }
    let settled = false;
    let blockedTimer: ReturnType<typeof setTimeout> | undefined;
    const fail = (e: unknown) => {
      if (blockedTimer) clearTimeout(blockedTimer);
      if (settled) return;
      settled = true;
      reject(e);
    };
    req.onupgradeneeded = (ev) => {
      const tx = req.transaction!;
      for (let v = ev.oldVersion; v < DB_VERSION; v++) UPGRADES[v](req.result, tx);
    };
    req.onblocked = () => {
      if (blockedTimer || settled) return;
      blockedTimer = setTimeout(() => fail(new DOMException('Açma engellendi', 'InvalidStateError')), OPEN_BLOCKED_TIMEOUT_MS);
    };
    req.onerror = () => fail(req.error ?? new DOMException('Açılamadı', 'UnknownError'));
    req.onsuccess = () => {
      if (blockedTimer) clearTimeout(blockedTimer);
      const db = req.result;
      // Zaman aşımından sonra geç gelen bağlantı kullanılmaz; açık kalıp sonraki yükseltmeleri engellemesin.
      if (settled) {
        db.close();
        return;
      }
      settled = true;
      db.onversionchange = () => {
        db.close();
        if (dbPromise) dbPromise = null;
      };
      try {
        verifySchema(db);
        resolve(db);
      } catch (e) {
        db.close();
        reject(e);
      }
    };
  });
}

function getDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = openRaw();
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

function deleteRaw(): Promise<void> {
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = getFactory().deleteDatabase(DB_NAME);
    } catch (e) {
      reject(e);
      return;
    }
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

/** Bozuk şemada: notları best-effort yedekle, veritabanını sil, sıfırdan kur. */
async function rebuild(): Promise<void> {
  closeDb();
  try {
    const raw = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = getFactory().open(DB_NAME);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    try {
      if (raw.objectStoreNames.contains('notes')) {
        recoveredNotes = await new Promise<unknown[]>((resolve, reject) => {
          const r = raw.transaction('notes', 'readonly').objectStore('notes').getAll();
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => reject(r.error);
        });
      }
    } finally {
      raw.close();
    }
  } catch {
    // Yedek alınamadıysa yine de yeniden kur.
  }
  await deleteRaw();
}

/** Yeniden kurulumda kurtarılan notlar (JSON olarak indirilebilir). */
export function getRecoveredNotes(): unknown[] {
  return recoveredNotes.slice();
}

export function recoveredNotesJson(): string {
  return JSON.stringify({ app: 'ritim', kind: 'notes-recovery', notes: recoveredNotes }, null, 2);
}

// ---- safe() ----
/**
 * Her sorgu buradan geçer. `run` gerçek IDB işlemi, `mem` aynı işin bellek-içi karşılığıdır.
 * Şema hatasında bir kez yeniden kurar; kurtarılamayan IDB hatasında bellek moduna düşer ve bir kez uyarır.
 * Tanınmayan hatalar (programlama hatası) maskelenmeden fırlatılır.
 */
export async function safe<T>(run: (db: IDBDatabase) => Promise<T>, mem: () => T): Promise<T> {
  if (memoryMode && !sealed && Date.now() >= memoryRetryAt)
    await (recovering ??= leaveMemoryMode().finally(() => {
      recovering = null;
    }));
  else if (recovering) await recovering;
  if (memoryMode) return mem();
  let rebuilt = false, reconnected = false;
  for (;;) {
    try {
      return await run(await getDb());
    } catch (e) {
      const name = errName(e);
      if (RECONNECT_ERRORS.has(name) && !reconnected) {
        reconnected = true;
        closeDb();
        continue;
      }
      if (SCHEMA_ERRORS.has(name) && !rebuilt) {
        rebuilt = true;
        try {
          await rebuild();
          warnOnce('rebuilt');
          continue;
        } catch {
          switchToMemory('unavailable');
          return mem();
        }
      }
      if (SCHEMA_ERRORS.has(name) || MEMORY_ERRORS.has(name)) {
        switchToMemory(
          name === 'QuotaExceededError' ? 'quota' : name === 'VersionError' ? 'version' : 'unavailable',
        );
        return mem();
      }
      throw e;
    }
  }
}

// ---- Genel erişim API'si ----
function done<T>(tx: IDBTransaction, req: IDBRequest<T> | null): Promise<T> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req ? req.result : (undefined as T));
    tx.onabort = () => reject(tx.error ?? new DOMException('İşlem iptal', 'UnknownError'));
    tx.onerror = () => reject(tx.error ?? req?.error);
  });
}

function memKey(store: StoreName, value: Record<string, unknown>): IDBValidKey {
  const def = STORE_DEFS[store];
  if (def.autoIncrement && value[def.keyPath] === undefined) {
    memorySeq = Math.max(memorySeq + 1, Date.now() * 1000);
    value[def.keyPath] = memorySeq;
  }
  return value[def.keyPath] as IDBValidKey;
}

export function localGet<T = unknown>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
  if (sealed) return Promise.resolve(undefined);
  return safe(
    (db) => {
      const tx = db.transaction(store, 'readonly');
      return done<T | undefined>(tx, tx.objectStore(store).get(key));
    },
    () => {
      const v = memStore(store).get(key);
      return v === undefined ? undefined : (structuredClone(v) as T);
    },
  );
}

export function localGetAll<T = unknown>(store: StoreName): Promise<T[]> {
  if (sealed) return Promise.resolve([]);
  return safe(
    (db) => {
      const tx = db.transaction(store, 'readonly');
      return done<T[]>(tx, tx.objectStore(store).getAll());
    },
    () =>
      [...memStore(store).entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([, v]) => structuredClone(v) as T),
  );
}

/** Kaydı yazar; `outbox` için `seq` yoksa otomatik atanır ve anahtar döner. */
export function localPut(store: StoreName, value: Record<string, unknown>): Promise<IDBValidKey> {
  if (sealed) return Promise.resolve((value[STORE_DEFS[store].keyPath] as IDBValidKey | undefined) ?? 0);
  return safe(
    (db) => {
      const tx = db.transaction(store, 'readwrite');
      return done<IDBValidKey>(tx, tx.objectStore(store).put(value));
    },
    () => {
      const copy = structuredClone(value);
      const key = memKey(store, copy);
      memStore(store).set(key, copy);
      return key;
    },
  );
}

/**
 * Reads, changes and writes one record in a single transaction, so two tabs cannot overwrite each other.
 * `change` returns the new record, `null` to delete it or `undefined` to leave it as it is.
 */
export function localUpdate<T>(
  store: StoreName,
  key: IDBValidKey,
  change: (current: T | undefined) => T | null | undefined,
): Promise<boolean> {
  if (sealed) return Promise.resolve(false);
  return safe(
    async (db) => {
      const tx = db.transaction(store, 'readwrite');
      const target = tx.objectStore(store);
      let changed = false;
      const read = target.get(key);
      read.onsuccess = () => {
        const next = change(read.result as T | undefined);
        if (next === undefined) return;
        changed = true;
        if (next === null) target.delete(key);
        else target.put(next);
      };
      await done<void>(tx, null);
      return changed;
    },
    () => {
      const current = memStore(store).get(key);
      const next = change(current === undefined ? undefined : (structuredClone(current) as T));
      if (next === undefined) return false;
      if (next === null) memStore(store).delete(key);
      else memStore(store).set(key, structuredClone(next));
      return true;
    },
  );
}

export function localDelete(store: StoreName, key: IDBValidKey): Promise<void> {
  if (sealed) return Promise.resolve();
  return safe(
    (db) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).delete(key);
      return done<void>(tx, null);
    },
    () => {
      memStore(store).delete(key);
    },
  );
}

export function localClear(store: StoreName): Promise<void> {
  if (sealed) return Promise.resolve();
  return safe(
    (db) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).clear();
      return done<void>(tx, null);
    },
    () => {
      memStore(store).clear();
    },
  );
}

/** Gönderilmemiş outbox işi sayısı (çıkışta uyarı için). */
export async function countPendingOutbox(): Promise<number> {
  return (await localGetAll('outbox')).length;
}

/** Çıkışta çağrılır: bağlantıyı kapatır, bellek yedeğini temizler, veritabanını siler. Asla fırlatmaz. */
export async function deleteLocalDb(): Promise<void> {
  sealed = true;
  closeDb();
  memory.clear();
  memorySeq = 0;
  recoveredNotes = [];
  try {
    await deleteRaw();
  } catch {
    // IDB yok / engelli: silinecek bir şey yok.
  }
}

/** Yeni oturum başlarken çağrılır (Tracker): çıkışta konan yazma mührünü kaldırır. */
export function unsealLocalDb(): void {
  sealed = false;
}

/** Yalnızca testler için: tüm modül durumunu sıfırlar (veritabanını silmez). */
export function resetLocalDbForTests(): void {
  sealed = false;
  closeDb();
  memoryMode = false;
  memoryRetryAt = 0;
  recovering = null;
  warned = false;
  recoveredNotes = [];
  memory.clear();
  memorySeq = 0;
  listeners.clear();
}
