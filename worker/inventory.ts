import { inventoryItemSchema, MAX_INVENTORY_ITEMS, type InventoryItem } from '../src/lib/inventory.ts';

// Envanter uçları (§9.2). Yanıt biçimi notes.ts ile aynı: { status, ...gövde }; index.ts `reply()` ile gönderir.
export interface InventoryEnv {
  DB: D1Database;
}
export type InventoryResult = { status: number; [key: string]: unknown };

const MAX_BODY_BYTES = 20_000;
const ROUTE = /^\/api\/inventory\/([A-Za-z0-9_-]{1,100})$/;

const fail = (status: number, code: string, error: string, extra: object = {}): InventoryResult => ({
  status,
  error,
  code,
  ...extra,
});

type Row = { payload: string; version: number; updated_at: number };
// Sürümün tek doğruluk kaynağı sütunlardır; payload içindeki kopya her zaman onlarla eşitlenir.
const asItem = (row: Row): InventoryItem => ({
  ...JSON.parse(row.payload),
  version: row.version,
  updatedAt: row.updated_at,
});

async function current(env: InventoryEnv, id: string): Promise<InventoryItem | null> {
  const row = await env.DB.prepare('SELECT payload,version,updated_at FROM inventory WHERE id=?')
    .bind(id)
    .first<Row>();
  return row ? asItem(row) : null;
}

async function list(env: InventoryEnv): Promise<InventoryResult> {
  const { results } = await env.DB.prepare(
    'SELECT payload,version,updated_at FROM inventory ORDER BY updated_at DESC,id LIMIT ?',
  )
    .bind(MAX_INVENTORY_ITEMS)
    .all<Row>();
  return { status: 200, items: results.map(asItem) };
}

async function put(request: Request, id: string, env: InventoryEnv): Promise<InventoryResult> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES)
    return fail(413, 'too_large', 'İstek çok büyük.');
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES)
    return fail(413, 'too_large', 'İstek çok büyük.');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail(400, 'invalid_json', 'İstek biçimini kontrol et.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return fail(400, 'invalid_request', 'İstek biçimini kontrol et.');
  const data = raw as { baseVersion?: unknown; item?: unknown };
  const base = data.baseVersion;
  if (typeof base !== 'number' || !Number.isSafeInteger(base) || base < 0)
    return fail(400, 'invalid_version', 'Geçersiz parça sürümü.');
  const parsed = inventoryItemSchema.safeParse(data.item);
  if (!parsed.success)
    return fail(400, 'invalid_item', parsed.error.issues[0]?.message ?? 'Parçayı kontrol et.');
  if (parsed.data.id !== id) return fail(400, 'id_mismatch', 'Parça kimliği adresle uyuşmuyor.');
  const version = base + 1,
    updatedAt = Date.now();
  const item: InventoryItem = { ...parsed.data, version, updatedAt };
  const payload = JSON.stringify(item);
  // base === 0 için üst sınır ve ekleme tek atomik SQL: eşzamanlı istekler MAX_INVENTORY_ITEMS'i aşamaz.
  const result =
    base === 0
      ? await env.DB.prepare(
          'INSERT INTO inventory(id,version,updated_at,payload) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM inventory)<? ON CONFLICT(id) DO NOTHING',
        )
          .bind(id, version, updatedAt, payload, MAX_INVENTORY_ITEMS)
          .run()
      : await env.DB.prepare('UPDATE inventory SET version=?,updated_at=?,payload=? WHERE id=? AND version=?')
          .bind(version, updatedAt, payload, id, base)
          .run();
  if (!result.meta.changes) {
    const existing = await current(env, id);
    if (base === 0 && !existing)
      return fail(400, 'inventory_full', `Envanter en fazla ${MAX_INVENTORY_ITEMS} parça tutar.`);
    return fail(409, 'version_conflict', 'Parça başka bir cihazda değişti. Güncel sürüm yüklendi.', {
      item: existing,
    });
  }
  return { status: 200, version, updatedAt };
}

async function remove(url: URL, id: string, env: InventoryEnv): Promise<InventoryResult> {
  const param = url.searchParams.get('baseVersion');
  const base = param === null || param === '' ? NaN : Number(param);
  if (!Number.isSafeInteger(base) || base < 1) return fail(400, 'invalid_version', 'Geçersiz parça sürümü.');
  if (!(await current(env, id))) return fail(404, 'not_found', 'Parça bulunamadı.');
  const result = await env.DB.prepare('DELETE FROM inventory WHERE id=? AND version=?').bind(id, base).run();
  if (!result.meta.changes)
    return fail(409, 'version_conflict', 'Parça başka bir cihazda değişti. Güncel sürüm yüklendi.', {
      item: await current(env, id),
    });
  return { status: 200, ok: true };
}

export async function inventoryRequest(
  request: Request,
  path: string,
  env: InventoryEnv,
): Promise<InventoryResult | null> {
  const method = request.method;
  if (path === '/api/inventory') return method === 'GET' ? list(env) : null;
  const match = ROUTE.exec(path);
  if (!match) return null;
  const id = match[1];
  if (method === 'PUT') return put(request, id, env);
  if (method === 'DELETE') return remove(new URL(request.url), id, env);
  return null;
}
