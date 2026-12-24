import { createNoteSchema, noteSchema, type Note } from '../src/lib/notes.ts';
import { resolveCourses } from '../src/lib/academics.ts';
import { COURSES } from '../src/lib/model.ts';
import { NOTE_BODY_MAX_BYTES, NOTE_SCENE_MAX_BYTES } from '../src/lib/limits.ts';

// Not uçları (§2.2). Yanıt biçimi import.ts ile aynı: { status, ...gövde }; index.ts `reply()` ile gönderir.
export interface NotesEnv {
  DB: D1Database;
  MEDIA?: R2Bucket;
}
export type NotesResult = { status: number; [key: string]: unknown };

const PAGE = 500;
const ROUTE = /^\/api\/notes\/([A-Za-z0-9_-]{1,100})(\/scene)?$/;

const fail = (status: number, code: string, error: string, extra: object = {}): NotesResult => ({
  status,
  error,
  code,
  ...extra,
});
const bytes = (text: string) => new TextEncoder().encode(text).byteLength;

type Row = { id: string; payload: string; version: number; updated_at: number; archived: number };

async function current(env: NotesEnv, id: string): Promise<Note | null> {
  const row = await env.DB.prepare(
    'SELECT id,payload,version,updated_at,archived FROM notes WHERE id=?',
  )
    .bind(id)
    .first<Row>();
  return row ? asNote(row) : null;
}
// Sürümün tek doğruluk kaynağı sütunlardır; payload içindeki kopya her zaman onlarla eşitlenir.
const asNote = (row: Row): Note => ({
  ...JSON.parse(row.payload),
  version: row.version,
  updatedAt: row.updated_at,
  archived: !!row.archived,
});

async function readBody(request: Request) {
  if (Number(request.headers.get('content-length') ?? 0) > NOTE_BODY_MAX_BYTES) return null;
  const text = await request.text();
  return bytes(text) > NOTE_BODY_MAX_BYTES ? null : text;
}

async function list(url: URL, env: NotesEnv): Promise<NotesResult> {
  const param = url.searchParams.get('since');
  const since = param === null ? 0 : Number(param);
  if (param === '' || !Number.isSafeInteger(since) || since < 0)
    return fail(400, 'invalid_since', 'Geçersiz zaman damgası.');
  const afterId = url.searchParams.get('afterId');
  if (afterId !== null && (param === null || afterId.length === 0 || afterId.length > 100))
    return fail(400, 'invalid_cursor', 'Geçersiz sayfalama imleci.');
  const { results } =
    afterId === null
      ? await env.DB.prepare(
          'SELECT id,payload,version,updated_at,archived FROM notes WHERE updated_at>? ORDER BY updated_at,id LIMIT ?',
        )
          .bind(since, PAGE + 1)
          .all<Row>()
      : await env.DB.prepare(
          'SELECT id,payload,version,updated_at,archived FROM notes WHERE updated_at>=? AND (updated_at>? OR id>?) ORDER BY updated_at,id LIMIT ?',
        )
          .bind(since, since, afterId, PAGE + 1)
          .all<Row>();
  let rows = results;
  const more = rows.length > PAGE;
  if (more) {
    rows = rows.slice(0, PAGE);
    // Yalnızca ?since kullanan istemciler için küçük grupları sayfa sınırında bölme;
    // tüm sayfa aynı updated_at'teyse bileşik (cursor, cursorId) imleci devam eder.
    const last = rows[rows.length - 1].updated_at;
    const kept = rows.filter((r) => r.updated_at < last);
    if (kept.length) rows = kept;
  }
  const tail = rows.length ? rows[rows.length - 1] : null;
  return {
    status: 200,
    notes: rows.map(asNote),
    more,
    cursor: tail ? tail.updated_at : since,
    cursorId: tail ? tail.id : afterId,
  };
}

async function scene(id: string, env: NotesEnv): Promise<NotesResult> {
  const row = await env.DB.prepare('SELECT scene FROM notes WHERE id=?')
    .bind(id)
    .first<{ scene: string | null }>();
  if (!row) return fail(404, 'not_found', 'Not bulunamadı.');
  return { status: 200, scene: row.scene === null ? null : JSON.parse(row.scene) };
}

async function put(request: Request, id: string, env: NotesEnv): Promise<NotesResult> {
  const text = await readBody(request);
  if (text === null) return fail(413, 'too_large', 'İstek çok büyük.');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail(400, 'invalid_json', 'İstek biçimini kontrol et.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return fail(400, 'invalid_request', 'İstek biçimini kontrol et.');
  const data = raw as { baseVersion?: unknown; note?: unknown; scene?: unknown };
  const base = data.baseVersion;
  if (typeof base !== 'number' || !Number.isSafeInteger(base) || base < 0)
    return fail(400, 'invalid_version', 'Geçersiz not sürümü.');
  let schema = noteSchema;
  const candidateSpace = (data.note as { space?: { type?: unknown; id?: unknown } } | null)?.space;
  if (
    candidateSpace &&
    candidateSpace.type === 'course' &&
    typeof candidateSpace.id === 'string' &&
    !COURSES.some((course) => course.id === candidateSpace.id)
  ) {
    const meta = await env.DB.prepare("SELECT config FROM tracker_meta WHERE id='owner'")
      .first<{ config: string }>();
    if (meta) {
      const dynamicIds = resolveCourses(JSON.parse(meta.config)).map((course) => course.id);
      schema = createNoteSchema(dynamicIds);
    }
  }
  const parsed = schema.safeParse(data.note);
  if (!parsed.success)
    return fail(400, 'invalid_note', parsed.error.issues[0]?.message ?? 'Notu kontrol et.');
  if (parsed.data.id !== id)
    return fail(400, 'id_mismatch', 'Not kimliği adresle uyuşmuyor.');
  let sceneJson: string | null = null;
  const hasScene = data.scene !== undefined;
  if (hasScene && data.scene !== null) {
    if (typeof data.scene !== 'object' || Array.isArray(data.scene))
      return fail(400, 'invalid_scene', 'Çizim sahnesi geçersiz.');
    sceneJson = JSON.stringify(data.scene);
    if (bytes(sceneJson) > NOTE_SCENE_MAX_BYTES)
      return fail(413, 'scene_too_large', 'Çizim sahnesi çok büyük.');
  }
  const version = base + 1,
    updatedAt = Date.now();
  const note: Note = { ...parsed.data, version, updatedAt };
  const payload = JSON.stringify(note),
    archived = note.archived ? 1 : 0;
  const result =
    base === 0
      ? await env.DB.prepare(
          'INSERT INTO notes(id,version,updated_at,archived,payload,scene) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING',
        )
          .bind(id, version, updatedAt, archived, payload, sceneJson)
          .run()
      : await env.DB.prepare(
          'UPDATE notes SET version=?,updated_at=?,archived=?,payload=?,scene=CASE WHEN ? THEN ? ELSE scene END WHERE id=? AND version=?',
        )
          .bind(version, updatedAt, archived, payload, hasScene ? 1 : 0, sceneJson, id, base)
          .run();
  if (!result.meta.changes)
    return fail(
      409,
      'version_conflict',
      'Not başka bir cihazda değişti. Güncel sürüm yüklendi.',
      { note: await current(env, id) },
    );
  return { status: 200, version, updatedAt };
}

async function remove(url: URL, id: string, env: NotesEnv): Promise<NotesResult> {
  const param = url.searchParams.get('baseVersion');
  const base = param === null || param === '' ? NaN : Number(param);
  if (!Number.isSafeInteger(base) || base < 1)
    return fail(400, 'invalid_version', 'Geçersiz not sürümü.');
  const existing = await current(env, id);
  if (!existing) return fail(404, 'not_found', 'Not bulunamadı.');
  // Medya satırları yalnızca sürüm hâlâ tutuyorsa silinir; RETURNING id ile TOCTOU yarışı kalmaz.
  const result = await env.DB.batch([
    env.DB.prepare(
      'DELETE FROM media WHERE note_id=? AND EXISTS(SELECT 1 FROM notes WHERE id=? AND version=?) RETURNING id',
    ).bind(id, id, base),
    env.DB.prepare('DELETE FROM notes WHERE id=? AND version=?').bind(id, base),
  ]);
  if (!result[1].meta.changes)
    return fail(
      409,
      'version_conflict',
      'Not başka bir cihazda değişti. Güncel sürüm yüklendi.',
      { note: await current(env, id) },
    );
  const deletedMedia = ((result[0].results ?? []) as { id: string }[]).map((m) => m.id);
  // D1 başarılı olduktan sonra R2 (en çok 1000 anahtar/çağrı); R2 hatası yanıtı 503'e düşürmez.
  if (env.MEDIA && deletedMedia.length) {
    try {
      for (let i = 0; i < deletedMedia.length; i += 1000) {
        await env.MEDIA.delete(deletedMedia.slice(i, i + 1000));
      }
    } catch {
      // D1 zaten tutarlı silindi; geçici R2 hatası 503 döndürmez.
    }
  }
  return { status: 200, ok: true };
}

export async function notesRequest(
  request: Request,
  path: string,
  env: NotesEnv,
): Promise<NotesResult | null> {
  const url = new URL(request.url);
  const method = request.method;
  if (path === '/api/notes') return method === 'GET' ? list(url, env) : null;
  const match = ROUTE.exec(path);
  if (!match) return null;
  const [, id, isScene] = match;
  if (isScene) return method === 'GET' ? scene(id, env) : null;
  if (method === 'PUT') return put(request, id, env);
  if (method === 'DELETE') return remove(url, id, env);
  return null;
}
