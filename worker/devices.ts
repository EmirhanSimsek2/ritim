import { activeCourses, resolveCourses } from '../src/lib/academics.ts';
import { initialState, type ProjectSpace, type TrackerState } from '../src/lib/model.ts';
import { buildQuickTextNote, type Note } from '../src/lib/notes.ts';
import { digest, randomHex } from './crypto.ts';
import { releaseUsage, reserveUsage } from './usage-budget.ts';

// §10 + v3 Faz 3: Kapsamlı cihaz anahtarları.
// - /api/devices*  → oturum çereziyle: cihaz/anahtar oluştur (bir kez döner), listele, kaldır.
// - /api/quick-notes, /mcp, /api/sleep-sync → Authorization: Bearer ile yalnızca izinli kapsamda çalışır.
// - /api/calendar/<anahtar>.ics → takvim uygulamaları başlık gönderemez; anahtar adreste gelir (`calendar-feed.ts`).
export interface DevicesEnv {
  DB: D1Database;
}
export type DevicesResult = { status: number; [key: string]: unknown };

export const DEVICE_SCOPES = ['quick-note', 'mcp-read', 'mcp-append', 'mcp-delete', 'sleep-sync', 'mail-ingest', 'calendar-read'] as const;
export type DeviceScope = (typeof DEVICE_SCOPES)[number];
const SCOPE_SET = new Set<string>(DEVICE_SCOPES);

export const MAX_DEVICES = 10;
export const QUICK_NOTES_PER_DAY = 500;
export const MAX_QUICK_TEXT = 20_000;
const MAX_NAME = 60;
const MAX_BODY_BYTES = 100_000;
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
export const BEARER_RE = /^Bearer ([a-f0-9]{64})$/;
const DEVICE_ROUTE = /^\/api\/devices\/([A-Za-z0-9_-]{1,100})$/;

const MAX_FAILED_AUTH_PER_WINDOW = 20;
const AUTH_WINDOW_MS = 15 * 60_000;

const duplicate = (id: string): DevicesResult => ({ status: 200, ok: true, id, duplicate: true });
const fail = (status: number, code: string, error: string): DevicesResult => ({ status, error, code });
const unauthorized = (): { status: number; code: string; error: string } => ({
  status: 401,
  code: 'device_unauthorized',
  error: 'Cihaz bağlantısı geçersiz. Ritim ayarlarından yeni bir bağlantı kodu oluştur.',
});

/** Günlük hızlı not sayacı anahtarı (UTC günü), ör. `qn:2026-12-05`. */
export const quickNoteKey = (now = Date.now()) => `qn:${new Date(now).toISOString().slice(0, 10)}`;

export function parseScopes(raw: string | null | undefined): DeviceScope[] {
  if (!raw) return ['quick-note'];
  const list = raw
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s): s is DeviceScope => SCOPE_SET.has(s));
  return list.length ? Array.from(new Set(list)) : ['quick-note'];
}

export function normalizeRequestedScopes(input: unknown): DeviceScope[] | null {
  if (input === undefined) return ['quick-note'];
  if (!Array.isArray(input) || input.length === 0 || input.length > DEVICE_SCOPES.length) return null;
  const out: DeviceScope[] = [];
  for (const item of input) {
    if (typeof item !== 'string' || !SCOPE_SET.has(item)) return null;
    if (!out.includes(item as DeviceScope)) out.push(item as DeviceScope);
  }
  return out;
}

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

type DeviceRow = {
  id: string;
  name: string;
  scopes: string;
  created_at: number;
  last_used_at: number | null;
};

const asDevice = (row: DeviceRow) => ({
  id: row.id,
  name: row.name,
  scopes: parseScopes(row.scopes),
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at,
});

async function listDevices(env: DevicesEnv): Promise<DevicesResult> {
  const { results } = await env.DB.prepare(
    'SELECT id,name,scopes,created_at,last_used_at FROM device_tokens ORDER BY created_at,id',
  ).all<DeviceRow>();
  return { status: 200, devices: results.map(asDevice) };
}

async function createDevice(request: Request, env: DevicesEnv): Promise<DevicesResult> {
  const data = await readJson(request);
  if (!data) return fail(400, 'invalid_request', 'İstek biçimini kontrol et.');
  const name = typeof data.name === 'string' ? data.name.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > MAX_NAME)
    return fail(400, 'invalid_name', `Cihaz adı 1-${MAX_NAME} karakter olmalı.`);
  const scopes = normalizeRequestedScopes(data.scopes);
  if (!scopes) return fail(400, 'invalid_scope', 'Geçersiz anahtar kapsamı.');
  const scopeStr = scopes.join(',');
  const id = crypto.randomUUID();
  const token = randomHex(32);
  const now = Date.now();
  // Sınır kontrolü ve ekleme tek atomik SQL: aynı anda iki istek 10 sınırını aşamaz.
  const result = await env.DB.prepare(
    'INSERT INTO device_tokens(id,token_hash,name,scopes,created_at) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM device_tokens)<?',
  )
    .bind(id, await digest(token), name, scopeStr, now, MAX_DEVICES)
    .run();
  if (!result.meta.changes)
    return fail(
      409,
      'device_limit',
      `En çok ${MAX_DEVICES} cihaz bağlanabilir. Kullanmadığın bir cihazı kaldırıp yeniden dene.`,
    );
  return {
    status: 200,
    device: asDevice({ id, name, scopes: scopeStr, created_at: now, last_used_at: null }),
    token,
  };
}

async function removeDevice(id: string, env: DevicesEnv): Promise<DevicesResult> {
  const result = await env.DB.prepare('DELETE FROM device_tokens WHERE id=?').bind(id).run();
  if (!result.meta.changes) return fail(404, 'not_found', 'Cihaz bulunamadı.');
  return { status: 200, ok: true };
}

// claude.ai Custom Connector (OAuth) erişim anahtarları cihaz listesinde görünmez; kullanıcı
// sızan veya artık kullanılmayan bağlantıları buradan sayıp tek seferde iptal eder.
const OAUTH_ROUTE = '/api/devices/oauth';

async function countOAuthConnections(env: DevicesEnv): Promise<DevicesResult> {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM oauth_tokens WHERE expires_at>?')
    .bind(Date.now())
    .first<{ n: number }>();
  return { status: 200, connections: row?.n ?? 0 };
}

async function revokeOAuthConnections(env: DevicesEnv): Promise<DevicesResult> {
  const [tokens] = await env.DB.batch([
    env.DB.prepare('DELETE FROM oauth_tokens'),
    env.DB.prepare('DELETE FROM oauth_codes'),
  ]);
  return { status: 200, ok: true, revoked: tokens.meta.changes ?? 0 };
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
  if (path === OAUTH_ROUTE) {
    if (request.method === 'GET') return countOAuthConnections(env);
    if (request.method === 'DELETE') return revokeOAuthConnections(env);
    return null;
  }
  const match = DEVICE_ROUTE.exec(path);
  if (match && request.method === 'DELETE') return removeDevice(match[1], env);
  return null;
}

export type DeviceAuthResult =
  | { ok: true; deviceId: string; scopes: DeviceScope[] }
  | { ok: false; status: number; code: string; error: string };

/**
 * Ortak Bearer cihaz anahtarı + kapsam + hız sınırı doğrulaması.
 * Geçerli istekte tek D1 sorgusu kullanır.
 */
export async function authenticateDeviceToken(
  request: Request,
  env: DevicesEnv,
  requiredScope: DeviceScope | readonly DeviceScope[],
  ratePrefix = 'dev',
  /** Key taken from the address instead of the Authorization header (calendar feed only). */
  urlToken?: string,
): Promise<DeviceAuthResult> {
  const now = Date.now();
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  const authBucket = await digest(`${ratePrefix}:${ip}:${Math.floor(now / AUTH_WINDOW_MS)}`);
  const recordFailedAuth = async (): Promise<DeviceAuthResult> => {
    const attempt = await env.DB.prepare(
      'INSERT INTO login_attempts(bucket,attempts,expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts',
    )
      .bind(authBucket, now + AUTH_WINDOW_MS * 2)
      .first<{ attempts: number }>();
    if ((attempt?.attempts ?? 99) > MAX_FAILED_AUTH_PER_WINDOW) {
      return {
        ok: false,
        status: 429,
        code: 'too_many_attempts',
        error: 'Çok sayıda deneme yapıldı. 15 dakika sonra tekrar dene.',
      };
    }
    return { ok: false, ...unauthorized() };
  };

  const token = urlToken ?? BEARER_RE.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) return recordFailedAuth();

  const authRow = await env.DB.prepare(
    'SELECT (SELECT id FROM device_tokens WHERE token_hash=?) AS device_id, (SELECT scopes FROM device_tokens WHERE token_hash=?) AS scopes, COALESCE((SELECT attempts FROM login_attempts WHERE bucket=?), 0) AS failed_attempts',
  )
    .bind(await digest(token), await digest(token), authBucket)
    .first<{ device_id: string | null; scopes: string | null; failed_attempts: number }>();

  if ((authRow?.failed_attempts ?? 0) >= MAX_FAILED_AUTH_PER_WINDOW) {
    return {
      ok: false,
      status: 429,
      code: 'too_many_attempts',
      error: 'Çok sayıda deneme yapıldı. 15 dakika sonra tekrar dene.',
    };
  }
  if (!authRow?.device_id) return recordFailedAuth();

  const scopes = parseScopes(authRow.scopes);
  const needed = Array.isArray(requiredScope) ? requiredScope : [requiredScope];
  if (!needed.some((s) => scopes.includes(s))) {
    return {
      ok: false,
      status: 403,
      code: 'insufficient_scope',
      error: 'Bu cihaz anahtarının bu işlem için yetkisi yok.',
    };
  }
  return { ok: true, deviceId: authRow.device_id, scopes };
}

const SPACE_ID_RE = /^[A-Za-z0-9_-]{1,60}$/;

function parseQuickNoteSpace(raw: unknown): { ok: true; space: Note['space'] } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true, space: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false };
  const obj = raw as { type?: unknown; id?: unknown };
  if (obj.type !== 'project' && obj.type !== 'course') return { ok: false };
  if (typeof obj.id !== 'string' || !SPACE_ID_RE.test(obj.id)) return { ok: false };
  return { ok: true, space: { type: obj.type, id: obj.id } };
}

export async function readConfig(env: DevicesEnv): Promise<Partial<TrackerState>> {
  const row = await env.DB.prepare("SELECT config FROM tracker_meta WHERE id='owner'").first<{
    config: string;
  }>();
  let config: Partial<TrackerState> = initialState();
  if (row?.config) {
    try {
      config = { ...config, ...(JSON.parse(row.config) as Partial<TrackerState>) };
    } catch {
      // bozuk JSON'da varsayılan ders listesine düş
    }
  }
  return config;
}

/** Alan hâlâ varsa (arşivli olsa da) aynen, yoksa `null` (Gelen Kutusu). Notların yazma doğrulamasıyla aynı küme. */
async function existingSpaceOrNull(
  env: DevicesEnv,
  space: NonNullable<Note['space']>,
): Promise<Note['space']> {
  const config = await readConfig(env);
  if (space.type === 'course') {
    return resolveCourses(config as Pick<TrackerState, 'courses'>).some((c) => c.id === space.id) ? space : null;
  }
  const projectSpaces = Array.isArray(config.projectSpaces) ? config.projectSpaces : [];
  return projectSpaces.some((s) => s && s.id === space.id) ? space : null;
}

/**
 * GET /api/quick-notes/spaces → Masaüstü Kıvılcım için aktif proje alanları + ders listesi.
 * Yalnızca `quick-note` kapsamlı cihaz anahtarıyla okunur (tek D1 okuma).
 */
export async function quickNoteSpacesRequest(
  request: Request,
  env: DevicesEnv,
): Promise<DevicesResult> {
  const auth = await authenticateDeviceToken(request, env, 'quick-note', 'qn');
  if (!auth.ok) return fail(auth.status, auth.code, auth.error);

  const config = await readConfig(env);
  const projectSpaces: ProjectSpace[] = Array.isArray(config.projectSpaces)
    ? config.projectSpaces.filter((s) => s && !s.archived)
    : [];
  const courses = activeCourses(config as Pick<TrackerState, 'courses'>);

  const spaces = [
    ...projectSpaces.map((s) => ({
      type: 'project' as const,
      id: s.id,
      name: s.name,
      code: s.code,
      color: s.color,
    })),
    ...courses.map((c) => ({
      type: 'course' as const,
      id: c.id,
      name: c.name,
      code: c.code,
      color: c.color,
    })),
  ];
  return { status: 200, spaces };
}

/**
 * POST /api/quick-notes { id, text, capturedAt, space? } → Gelen Kutusu'na veya seçili alana Hızlı Not.
 * Not uygulamadaki Hızlı Not ile aynı kurucudan (`buildQuickTextNote`) geçer.
 */
export async function quickNoteRequest(request: Request, env: DevicesEnv): Promise<DevicesResult> {
  const now = Date.now();
  const auth = await authenticateDeviceToken(request, env, 'quick-note', 'qn');
  if (!auth.ok) return fail(auth.status, auth.code, auth.error);
  const device = { id: auth.deviceId };

  const data = await readJson(request);
  if (!data) return fail(400, 'invalid_request', 'İstek biçimini kontrol et.');
  const id = data.id;
  if (typeof id !== 'string' || !ID_RE.test(id))
    return fail(400, 'invalid_id', 'Geçersiz not kimliği.');
  if (typeof data.text !== 'string') return fail(400, 'invalid_text', 'Not metni geçersiz.');
  if (data.text.length > MAX_QUICK_TEXT)
    return fail(413, 'too_large', `Hızlı not en çok ${MAX_QUICK_TEXT} karakter olabilir.`);
  const parsedSpace = parseQuickNoteSpace(data.space);
  if (!parsedSpace.ok) return fail(400, 'invalid_space', 'Geçersiz not alanı.');
  // Masaüstünün önbellekteki (`spaces.json`) alan listesi eskimiş olabilir: artık var olmayan ders/proje alanına
  // giden not Gelen Kutusu'na düşer. Aksi hâlde not "Bilinmeyen ders" yüzünden bir daha düzenlenemezdi.
  const space = parsedSpace.space ? await existingSpaceOrNull(env, parsedSpace.space) : null;

  // Gelecek tarih koruması: yazılma zamanı şimdiden ileri olamaz; geçersizse sunucu saati kullanılır.
  const captured = data.capturedAt;
  const createdAt =
    typeof captured === 'number' && Number.isSafeInteger(captured) && captured > 0
      ? Math.min(captured, now)
      : now;
  const note = buildQuickTextNote(data.text, { id, now: createdAt, space });
  if (!note) return fail(400, 'empty_note', 'Boş not kaydedilemez.');

  const existing = await env.DB.prepare('SELECT 1 AS found FROM notes WHERE id=?').bind(id).first();
  if (existing) return duplicate(id);

  if (!(await reserveUsage(env.DB, quickNoteKey(now), 1, QUICK_NOTES_PER_DAY)))
    return fail(429, 'quick_note_limit', 'Bugünkü hızlı not sınırına ulaşıldı. Yarın yeniden dene.');

  const stored = { ...note, version: 1, updatedAt: now };
  const [insert] = await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO notes(id,version,updated_at,archived,payload,scene) VALUES(?,1,?,0,?,NULL) ON CONFLICT(id) DO NOTHING',
    ).bind(id, now, JSON.stringify(stored)),
    env.DB.prepare('UPDATE device_tokens SET last_used_at=? WHERE id=?').bind(now, device.id),
  ]);
  if (!insert.meta.changes) {
    await releaseUsage(env.DB, quickNoteKey(now), 1);
    return duplicate(id);
  }
  return { status: 200, ok: true, id, version: 1, updatedAt: now };
}
