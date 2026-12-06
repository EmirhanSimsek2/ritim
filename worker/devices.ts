import { buildQuickTextNote } from '../src/lib/notes.ts';
import { digest, randomHex } from './crypto.ts';
import { releaseUsage, reserveUsage } from './usage-budget.ts';

// §10: Masaüstü Hızlı Not yardımcısı.
// - /api/devices*  → oturum çereziyle: cihaz bağla (anahtar yalnızca bir kez döner), listele, kaldır.
// - /api/quick-notes → cihaz anahtarıyla (Authorization: Bearer): yalnızca yeni Hızlı Not ekler.
// Yanıt biçimi notes.ts ile aynı: { status, ...gövde }; index.ts `reply()` ile gönderir.
export interface DevicesEnv {
  DB: D1Database;
}
export type DevicesResult = { status: number; [key: string]: unknown };

export const MAX_DEVICES = 10;
export const QUICK_NOTES_PER_DAY = 500;
export const MAX_QUICK_TEXT = 20_000;
const MAX_NAME = 60;
const MAX_BODY_BYTES = 100_000;
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const BEARER_RE = /^Bearer ([a-f0-9]{64})$/;
const DEVICE_ROUTE = /^\/api\/devices\/([A-Za-z0-9_-]{1,100})$/;

const MAX_FAILED_AUTH_PER_WINDOW = 20;
const AUTH_WINDOW_MS = 15 * 60_000;

const duplicate = (id: string): DevicesResult => ({ status: 200, ok: true, id, duplicate: true });
const fail = (status: number, code: string, error: string): DevicesResult => ({ status, error, code });
const unauthorized = () =>
  fail(
    401,
    'device_unauthorized',
    'Cihaz bağlantısı geçersiz. Ritim ayarlarından yeni bir bağlantı kodu oluştur.',
  );

/** Günlük hızlı not sayacı anahtarı (UTC günü), ör. `qn:2026-12-05`. */
export const quickNoteKey = (now = Date.now()) => `qn:${new Date(now).toISOString().slice(0, 10)}`;

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return null;
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

type DeviceRow = { id: string; name: string; created_at: number; last_used_at: number | null };
const asDevice = (row: DeviceRow) => ({
  id: row.id,
  name: row.name,
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at,
});

async function listDevices(env: DevicesEnv): Promise<DevicesResult> {
  const { results } = await env.DB.prepare(
    'SELECT id,name,created_at,last_used_at FROM device_tokens ORDER BY created_at,id',
  ).all<DeviceRow>();
  return { status: 200, devices: results.map(asDevice) };
}

async function createDevice(request: Request, env: DevicesEnv): Promise<DevicesResult> {
  const data = await readJson(request);
  if (!data) return fail(400, 'invalid_request', 'İstek biçimini kontrol et.');
  const name = typeof data.name === 'string' ? data.name.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > MAX_NAME)
    return fail(400, 'invalid_name', `Cihaz adı 1-${MAX_NAME} karakter olmalı.`);
  const id = crypto.randomUUID();
  const token = randomHex(32);
  const now = Date.now();
  // Sınır kontrolü ve ekleme tek atomik SQL: aynı anda iki istek 10 sınırını aşamaz.
  const result = await env.DB.prepare(
    'INSERT INTO device_tokens(id,token_hash,name,created_at) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM device_tokens)<?',
  )
    .bind(id, await digest(token), name, now, MAX_DEVICES)
    .run();
  if (!result.meta.changes)
    return fail(
      409,
      'device_limit',
      `En çok ${MAX_DEVICES} cihaz bağlanabilir. Kullanmadığın bir cihazı kaldırıp yeniden dene.`,
    );
  return {
    status: 200,
    device: asDevice({ id, name, created_at: now, last_used_at: null }),
    token,
  };
}

async function removeDevice(id: string, env: DevicesEnv): Promise<DevicesResult> {
  const result = await env.DB.prepare('DELETE FROM device_tokens WHERE id=?').bind(id).run();
  if (!result.meta.changes) return fail(404, 'not_found', 'Cihaz bulunamadı.');
  return { status: 200, ok: true };
}

export async function devicesRequest(
  request: Request,
  path: string,
  env: DevicesEnv,
): Promise<DevicesResult | null> {
  if (path === '/api/devices') {
    if (request.method === 'GET') return listDevices(env);
    if (request.method === 'POST') return createDevice(request, env);
    return null;
  }
  const match = DEVICE_ROUTE.exec(path);
  if (match && request.method === 'DELETE') return removeDevice(match[1], env);
  return null;
}

/**
 * POST /api/quick-notes { id, text, capturedAt } → Gelen Kutusu'na Hızlı Not.
 * Not uygulamadaki Hızlı Not ile aynı kurucudan (`buildQuickTextNote`) geçer.
 * Aynı `id` ile tekrar gönderim (çevrimdışı kuyruk, zaman aşımı sonrası yeniden deneme) kopya üretmez: 200 + duplicate.
 */
export async function quickNoteRequest(request: Request, env: DevicesEnv): Promise<DevicesResult> {
  const now = Date.now();
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  const authBucket = await digest(`qn:${ip}:${Math.floor(now / AUTH_WINDOW_MS)}`);
  const recordFailedAuth = async () => {
    const attempt = await env.DB.prepare(
      'INSERT INTO login_attempts(bucket,attempts,expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts',
    )
      .bind(authBucket, now + AUTH_WINDOW_MS * 2)
      .first<{ attempts: number }>();
    if ((attempt?.attempts ?? 99) > MAX_FAILED_AUTH_PER_WINDOW) {
      return fail(429, 'too_many_attempts', 'Çok sayıda deneme yapıldı. 15 dakika sonra tekrar dene.');
    }
    return unauthorized();
  };
  const bearer = BEARER_RE.exec(request.headers.get('authorization') ?? '');
  if (!bearer) return recordFailedAuth();
  // Cihaz doğrulama + başarısız deneme sayacı tek D1 sorgusunda: geçerli istek ek sorgu harcamaz.
  const authRow = await env.DB.prepare(
    'SELECT (SELECT id FROM device_tokens WHERE token_hash=?) AS device_id, COALESCE((SELECT attempts FROM login_attempts WHERE bucket=?), 0) AS failed_attempts',
  )
    .bind(await digest(bearer[1]), authBucket)
    .first<{ device_id: string | null; failed_attempts: number }>();
  if ((authRow?.failed_attempts ?? 0) >= MAX_FAILED_AUTH_PER_WINDOW) {
    return fail(429, 'too_many_attempts', 'Çok sayıda deneme yapıldı. 15 dakika sonra tekrar dene.');
  }
  if (!authRow?.device_id) return recordFailedAuth();
  const device = { id: authRow.device_id };

  const data = await readJson(request);
  if (!data) return fail(400, 'invalid_request', 'İstek biçimini kontrol et.');
  const id = data.id;
  if (typeof id !== 'string' || !ID_RE.test(id))
    return fail(400, 'invalid_id', 'Geçersiz not kimliği.');
  if (typeof data.text !== 'string') return fail(400, 'invalid_text', 'Not metni geçersiz.');
  if (data.text.length > MAX_QUICK_TEXT)
    return fail(413, 'too_large', `Hızlı not en çok ${MAX_QUICK_TEXT} karakter olabilir.`);

  // Gelecek tarih koruması: yazılma zamanı şimdiden ileri olamaz; geçersizse sunucu saati kullanılır.
  const captured = data.capturedAt;
  const createdAt =
    typeof captured === 'number' && Number.isSafeInteger(captured) && captured > 0
      ? Math.min(captured, now)
      : now;
  const note = buildQuickTextNote(data.text, { id, now: createdAt });
  if (!note) return fail(400, 'empty_note', 'Boş not kaydedilemez.');

  // Kimlik yardımcının ürettiği rastgele UUID'dir (122 bit); var olan kimlik = aynı notun yeniden gönderimi.
  // İçerik karşılaştırılmaz: not uygulamada düzenlenmiş olabilir, bu durumda da kopya üretilmemeli.
  const existing = await env.DB.prepare('SELECT 1 AS found FROM notes WHERE id=?').bind(id).first();
  if (existing) return duplicate(id);

  if (!(await reserveUsage(env.DB, quickNoteKey(now), 1, QUICK_NOTES_PER_DAY)))
    return fail(429, 'quick_note_limit', 'Bugünkü hızlı not sınırına ulaşıldı. Yarın yeniden dene.');

  // updatedAt sunucu saatidir: uygulamanın `since` imleci geç gelen çevrimdışı notu da çeker.
  const stored = { ...note, version: 1, updatedAt: now };
  const [insert] = await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO notes(id,version,updated_at,archived,payload,scene) VALUES(?,1,?,0,?,NULL) ON CONFLICT(id) DO NOTHING',
    ).bind(id, now, JSON.stringify(stored)),
    env.DB.prepare('UPDATE device_tokens SET last_used_at=? WHERE id=?').bind(now, device.id),
  ]);
  if (!insert.meta.changes) {
    // Eşzamanlı aynı gönderim araya girdi; pay geri verilir ve sonuç kopya olarak değerlendirilir.
    await releaseUsage(env.DB, quickNoteKey(now), 1);
    return duplicate(id);
  }
  return { status: 200, ok: true, id, version: 1, updatedAt: now };
}
