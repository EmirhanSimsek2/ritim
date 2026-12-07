import {
  COURSE_PHOTO_ID_RE,
  MAX_PHOTO_CAPTION,
  type CoursePhoto,
} from '../src/lib/course-photos.ts';
import { COURSE_ID_RE } from '../src/lib/academics.ts';
import { dateSchema } from '../src/lib/model.ts';
import { registerMcpTool } from './mcp.ts';
import {
  r2ClassAKey,
  releaseUsage,
  reserveR2ClassA,
  reserveR2ClassB,
  USAGE_BUDGET,
} from './usage-budget.ts';

export interface CoursePhotosEnv {
  DB: D1Database;
  MEDIA?: R2Bucket;
}

const MB = 1024 * 1024;
const MAX_PHOTO_BYTES = 10 * MB;
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
// MCP görsel içeriği base64 ile yanıta gömülür; istemcilerin görsel sınırını (~5 MB) aşan dosya istenmez.
const MAX_MCP_IMAGE_BYTES = 5 * MB;
const LIST_PAGE = 500;
const ITEM_ROUTE = /^\/api\/course-photos\/([a-z0-9-]{8,64})(\/file)?$/;

type Row = {
  id: string;
  course_id: string;
  term_id: string;
  week: number;
  taken_date: string;
  taken_at: number;
  r2_key: string;
  mime: string;
  bytes: number;
  caption: string;
  created_at: number;
};

const asPhoto = (row: Row): CoursePhoto => ({
  id: row.id,
  courseId: row.course_id,
  termId: row.term_id,
  week: row.week,
  takenDate: row.taken_date,
  takenAt: row.taken_at,
  mime: row.mime as CoursePhoto['mime'],
  bytes: row.bytes,
  caption: row.caption,
  createdAt: row.created_at,
});

const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff' },
  });

const fail = (status: number, code: string, error: string) => json({ error, code }, status);

const startsWith = (b: Uint8Array, sig: number[], at = 0) =>
  b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);

function imageMagicOk(mime: string, b: Uint8Array): boolean {
  if (mime === 'image/jpeg') return startsWith(b, [0xff, 0xd8, 0xff]);
  if (mime === 'image/png') return startsWith(b, [0x89, 0x50, 0x4e, 0x47]);
  if (mime === 'image/webp') {
    return (
      startsWith(b, [0x52, 0x49, 0x46, 0x46]) &&
      startsWith(b, [0x57, 0x45, 0x42, 0x50], 8)
    );
  }
  return false;
}

function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

async function listPhotos(url: URL, env: CoursePhotosEnv): Promise<Response> {
  const courseId = url.searchParams.get('courseId')?.trim() || '';
  const weekParam = url.searchParams.get('week');
  const week = weekParam ? Number(weekParam) : null;
  // Sayfa başına en çok LIST_PAGE kayıt; fazlası `nextOffset` ile istenir (eskiden 500'den sonrası sessizce düşüyordu).
  const offsetRaw = Number(url.searchParams.get('offset') ?? 0);
  const offset = Number.isSafeInteger(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0;
  let rows: Row[];
  if (courseId && week && Number.isInteger(week)) {
    rows = (
      await env.DB.prepare(
        'SELECT * FROM course_photos WHERE course_id=? AND week=? ORDER BY taken_date DESC, taken_at DESC, id LIMIT ? OFFSET ?',
      )
        .bind(courseId, week, LIST_PAGE, offset)
        .all<Row>()
    ).results;
  } else if (courseId) {
    rows = (
      await env.DB.prepare(
        'SELECT * FROM course_photos WHERE course_id=? ORDER BY week DESC, taken_date DESC, taken_at DESC, id LIMIT ? OFFSET ?',
      )
        .bind(courseId, LIST_PAGE, offset)
        .all<Row>()
    ).results;
  } else {
    rows = (
      await env.DB.prepare(
        'SELECT * FROM course_photos ORDER BY taken_date DESC, taken_at DESC, id LIMIT ? OFFSET ?',
      )
        .bind(LIST_PAGE, offset)
        .all<Row>()
    ).results;
  }
  return json({
    photos: rows.map(asPhoto),
    ...(rows.length === LIST_PAGE ? { nextOffset: offset + LIST_PAGE } : {}),
  });
}

async function uploadPhoto(request: Request, url: URL, env: CoursePhotosEnv): Promise<Response> {
  if (!env.MEDIA) {
    return fail(503, 'media_unavailable', 'Medya depolama bu kurulumda etkin değil.');
  }
  const mime = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_MIMES.has(mime)) {
    return fail(415, 'unsupported_media', 'Yalnızca JPEG, PNG veya WebP fotoğraf yüklenebilir.');
  }
  const id = (url.searchParams.get('id') || crypto.randomUUID()).toLowerCase();
  if (!COURSE_PHOTO_ID_RE.test(id)) return fail(400, 'invalid_id', 'Geçersiz fotoğraf kimliği.');

  const courseId = (url.searchParams.get('courseId') ?? '').trim();
  const termId = (url.searchParams.get('termId') ?? 'fall-2026').trim();
  const week = Number(url.searchParams.get('week') ?? 1);
  const takenDate = (url.searchParams.get('takenDate') ?? '').trim();
  const takenAtRaw = Number(url.searchParams.get('takenAt') ?? Date.now());
  const caption = (url.searchParams.get('caption') ?? '').trim().slice(0, MAX_PHOTO_CAPTION);

  // courseId R2 anahtarına girer: "/" veya ".." ile başka klasöre yazılamasın (ders kimliği biçimi).
  if (!COURSE_ID_RE.test(courseId)) return fail(400, 'invalid_course', 'Bilinmeyen ders.');
  if (!termId || termId.length > 60) return fail(400, 'invalid_term', 'Geçersiz dönem.');
  if (!Number.isInteger(week) || week < 1 || week > 30) {
    return fail(400, 'invalid_week', 'Hafta 1 ile 30 arasında olmalı.');
  }
  if (!dateSchema.safeParse(takenDate).success) {
    return fail(400, 'invalid_date', 'Geçerli bir tarih gir.');
  }
  const takenAt = Number.isSafeInteger(takenAtRaw) && takenAtRaw > 0 ? takenAtRaw : Date.now();

  if (Number(request.headers.get('content-length') ?? 0) > MAX_PHOTO_BYTES) {
    return fail(413, 'too_large', 'Görsel en fazla 10 MB olabilir.');
  }
  const buf = new Uint8Array(await request.arrayBuffer());
  if (buf.byteLength === 0) return fail(400, 'empty_file', 'Boş dosya yüklenemez.');
  if (buf.byteLength > MAX_PHOTO_BYTES) return fail(413, 'too_large', 'Görsel en fazla 10 MB olabilir.');
  if (!imageMagicOk(mime, buf)) {
    return fail(415, 'unsupported_media', 'Fotoğraf biçimi dosya içeriğiyle uyuşmuyor.');
  }

  // İstemci kimliği hazırlarken üretir ve yeniden denemede aynısını yollar: yanıtı kaybolan
  // başarılı bir yükleme ikinci kez R2'ye yazılmaz, aynı kayıt geri döner.
  const existing = await env.DB.prepare('SELECT * FROM course_photos WHERE id=?').bind(id).first<Row>();
  if (existing) {
    if (existing.course_id === courseId && existing.week === week) return json({ photo: asPhoto(existing) });
    return fail(409, 'duplicate_photo', 'Bu fotoğraf kimliği zaten kayıtlı.');
  }

  // Mevcut media + course_photos toplam depo kontrolü (9 GB ücretsiz R2 tavanı)
  const used = await env.DB.prepare(
    'SELECT COALESCE((SELECT SUM(bytes) FROM media), 0) + COALESCE((SELECT SUM(bytes) FROM course_photos), 0) AS total',
  ).first<{ total: number }>();
  if (Number(used?.total ?? 0) + buf.byteLength > USAGE_BUDGET.storageBytes) {
    return fail(507, 'storage_budget', 'Ücretsiz depolama sınırına (9 GB) ulaşıldı.');
  }
  if (!(await reserveR2ClassA(env.DB))) {
    return fail(429, 'r2_budget', 'Bu ayın ücretsiz dosya işlemi sınırına ulaşıldı; ay başında sıfırlanır.');
  }

  const ext = mime === 'image/webp' ? 'webp' : mime === 'image/png' ? 'png' : 'jpg';
  const r2Key = `course-photos/${courseId}/w${week}/${id}.${ext}`;
  const now = Date.now();

  // Bu kimliğe ait D1 kaydı yok: anahtarda kalmış bir nesne ancak yarım kalmış önceki denemeden
  // gelebilir, üzerine yazmak güvenlidir (onlyIf burada başarılı yeniden denemeyi 409'a çeviriyordu).
  try {
    await env.MEDIA.put(r2Key, buf, { httpMetadata: { contentType: mime } });
  } catch {
    await releaseUsage(env.DB, r2ClassAKey(now), 1);
    return fail(502, 'upload_failed', 'Fotoğraf yüklenemedi.');
  }

  const dropObject = async () => {
    try {
      await env.MEDIA!.delete(r2Key);
    } catch {
      // en iyi çaba
    }
  };

  let insert: D1Result;
  try {
    insert = await env.DB.prepare(
      `INSERT INTO course_photos(id,course_id,term_id,week,taken_date,taken_at,r2_key,mime,bytes,caption,created_at)
       SELECT ?,?,?,?,?,?,?,?,?,?,?
       WHERE COALESCE((SELECT SUM(bytes) FROM media), 0) + COALESCE((SELECT SUM(bytes) FROM course_photos), 0) + ? <= ?
       ON CONFLICT(id) DO NOTHING`,
    )
      .bind(
        id,
        courseId,
        termId,
        week,
        takenDate,
        takenAt,
        r2Key,
        mime,
        buf.byteLength,
        caption,
        now,
        buf.byteLength,
        USAGE_BUDGET.storageBytes,
      )
      .run();
  } catch {
    // D1 geçici hatası: R2'de sahipsiz nesne bırakma; istemci aynı kimlikle yeniden dener.
    // Yazımın gerçekten olmadığı doğrulanamazsa nesne silinmez (sahipsiz nesne veri kaybından iyidir).
    try {
      const committed = await env.DB.prepare('SELECT 1 AS ok FROM course_photos WHERE id=?').bind(id).first();
      if (!committed) await dropObject();
    } catch {
      // D1 hâlâ erişilemez: dokunma.
    }
    return fail(503, 'upload_failed', 'Fotoğraf kaydedilemedi; tekrar dene.');
  }

  if (!insert.meta.changes) {
    // Aynı kimlikle eşzamanlı bir istek önce yazdıysa nesne artık onun: silme, kaydı döndür.
    const raced = await env.DB.prepare('SELECT * FROM course_photos WHERE id=?').bind(id).first<Row>();
    if (raced?.r2_key === r2Key) return json({ photo: asPhoto(raced) });
    await dropObject();
    if (raced) return fail(409, 'duplicate_photo', 'Bu fotoğraf kimliği zaten kayıtlı.');
    return fail(507, 'storage_budget', 'Ücretsiz depolama sınırına (9 GB) ulaşıldı.');
  }

  return json({
    photo: asPhoto({
      id,
      course_id: courseId,
      term_id: termId,
      week,
      taken_date: takenDate,
      taken_at: takenAt,
      r2_key: r2Key,
      mime,
      bytes: buf.byteLength,
      caption,
      created_at: now,
    }),
  });
}

async function getPhotoFile(id: string, env: CoursePhotosEnv): Promise<Response> {
  if (!env.MEDIA) {
    return fail(503, 'media_unavailable', 'Medya depolama bu kurulumda etkin değil.');
  }
  const row = await env.DB.prepare('SELECT r2_key,mime FROM course_photos WHERE id=?')
    .bind(id)
    .first<{ r2_key: string; mime: string }>();
  if (!row) return fail(404, 'not_found', 'Fotoğraf bulunamadı.');
  if (!(await reserveR2ClassB(env.DB))) {
    return fail(429, 'r2_budget', 'Bu ayın ücretsiz dosya işlemi sınırına ulaşıldı; ay başında sıfırlanır.');
  }
  const obj = await env.MEDIA.get(row.r2_key);
  if (!obj) return fail(404, 'not_found', 'Fotoğraf dosyası depoda bulunamadı.');
  return new Response(obj.body, {
    status: 200,
    headers: {
      'Content-Type': row.mime,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    },
  });
}

async function deletePhoto(id: string, env: CoursePhotosEnv): Promise<Response> {
  const row = await env.DB.prepare('SELECT r2_key FROM course_photos WHERE id=?')
    .bind(id)
    .first<{ r2_key: string }>();
  if (!row) return fail(404, 'not_found', 'Fotoğraf bulunamadı.');
  await env.DB.prepare('DELETE FROM course_photos WHERE id=?').bind(id).run();
  if (env.MEDIA) {
    try {
      await env.MEDIA.delete(row.r2_key);
    } catch {
      // D1 silindikten sonra R2 geçici hatası kullanıcıya 503 olarak dönmez.
    }
  }
  return json({ ok: true });
}

export async function coursePhotosRequest(
  request: Request,
  path: string,
  env: CoursePhotosEnv,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (path === '/api/course-photos') {
    if (request.method === 'GET') return listPhotos(url, env);
    if (request.method === 'POST') return uploadPhoto(request, url, env);
    return null;
  }
  const match = ITEM_ROUTE.exec(path);
  if (!match) return null;
  const [, id, fileSuffix] = match;
  if (fileSuffix && request.method === 'GET') return getPhotoFile(id, env);
  if (!fileSuffix && request.method === 'DELETE') return deletePhoto(id, env);
  return null;
}

// --- Faz 4 MCP Araçları: İki Aşamalı Ders Fotoğrafı Erişimi (AI ile konu öğrenme akışı) ---
registerMcpTool({
  name: 'list_course_photos',
  description: 'List lecture board/slide photo metadata grouped by course and academic week (step 1 before get_course_photo).',
  scope: 'mcp-read',
  inputSchema: {
    type: 'object',
    properties: {
      courseId: { type: 'string' },
      week: { type: 'number' },
      limit: { type: 'number', description: 'Max photos to return (1-50, default 20)' },
    },
  },
  handler: async (args, env) => {
    const courseId = typeof args.courseId === 'string' ? args.courseId.trim() : '';
    const week = typeof args.week === 'number' && Number.isInteger(args.week) ? args.week : null;
    const limit = Math.max(1, Math.min(50, Math.floor(typeof args.limit === 'number' ? args.limit : 20)));
    let rows: Row[];
    if (courseId && week) {
      rows = (
        await env.DB.prepare(
          'SELECT * FROM course_photos WHERE course_id=? AND week=? ORDER BY taken_date DESC, taken_at DESC LIMIT ?',
        )
          .bind(courseId, week, limit)
          .all<Row>()
      ).results;
    } else if (courseId) {
      rows = (
        await env.DB.prepare(
          'SELECT * FROM course_photos WHERE course_id=? ORDER BY week DESC, taken_date DESC, taken_at DESC LIMIT ?',
        )
          .bind(courseId, limit)
          .all<Row>()
      ).results;
    } else {
      rows = (
        await env.DB.prepare(
          'SELECT * FROM course_photos ORDER BY taken_date DESC, taken_at DESC LIMIT ?',
        )
          .bind(limit)
          .all<Row>()
      ).results;
    }
    return [
      {
        type: 'text',
        text: JSON.stringify({ count: rows.length, photos: rows.map(asPhoto) }, null, 2),
      },
    ];
  },
});

registerMcpTool({
  name: 'get_course_photo',
  description: 'Fetch a single lecture photo image by id as MCP image content so the AI can read whiteboard notes and explain the topic.',
  scope: 'mcp-read',
  inputSchema: {
    type: 'object',
    properties: { id: { type: 'string' } },
    required: ['id'],
  },
  handler: async (args, env) => {
    if (!env.MEDIA) throw Error('Medya depolama bu kurulumda etkin değil.');
    const id = typeof args.id === 'string' ? args.id.trim().toLowerCase() : '';
    if (!COURSE_PHOTO_ID_RE.test(id)) throw Error('Geçersiz fotoğraf kimliği.');
    const row = await env.DB.prepare('SELECT * FROM course_photos WHERE id=?').bind(id).first<Row>();
    if (!row) throw Error('Fotoğraf bulunamadı.');
    if (row.bytes > MAX_MCP_IMAGE_BYTES) {
      throw Error('Fotoğraf yapay zekâ görsel sınırı (5 MB) için çok büyük; uygulamadan indir.');
    }
    // Web indirmesi gibi bu da bir R2 B sınıfı okumadır: aylık ücretsiz bütçe burada da sayılır.
    if (!(await reserveR2ClassB(env.DB))) {
      throw Error('Bu ayın ücretsiz dosya işlemi sınırına ulaşıldı; ay başında sıfırlanır.');
    }
    const obj = await env.MEDIA.get(row.r2_key);
    if (!obj) throw Error('Fotoğraf dosyası depoda bulunamadı.');
    const bytes = new Uint8Array(await obj.arrayBuffer());
    return [
      {
        type: 'text',
        text: JSON.stringify(asPhoto(row)),
      },
      {
        type: 'image',
        data: bytesToBase64(bytes),
        mimeType: row.mime,
      },
    ];
  },
});
