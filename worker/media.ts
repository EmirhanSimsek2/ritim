// Medya uçları (§2.3). Notlardan farklı olarak ikili akış döndürdüğü için doğrudan Response üretir.
export interface MediaEnv {
  DB: D1Database;
  MEDIA?: R2Bucket;
}

type Kind = 'audio' | 'image' | 'pdf';
const MB = 1024 * 1024;
const LIMITS: Record<Kind, number> = { audio: 25 * MB, image: 10 * MB, pdf: 20 * MB };
const MIME_KIND: Record<string, Kind> = {
  'audio/webm': 'audio',
  'audio/ogg': 'audio',
  'audio/mp4': 'audio',
  'audio/mpeg': 'audio',
  'audio/wav': 'audio',
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'application/pdf': 'pdf',
};
const ROUTE = /^\/api\/media\/([^/]*)$/;
const ID = /^[a-z0-9-]{8,64}$/;

const json = (status: number, code: string, error: string, extra: HeadersInit = {}) =>
  Response.json(
    { error, code },
    {
      status,
      headers: { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff', ...extra },
    },
  );

const startsWith = (b: Uint8Array, sig: number[], at = 0) =>
  b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);
const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

// Magic number kontrolü: bildirilen MIME ile ilk baytlar uyuşmalı.
function magicOk(mime: string, b: Uint8Array): boolean {
  switch (mime) {
    case 'audio/webm':
      return startsWith(b, [0x1a, 0x45, 0xdf, 0xa3]);
    case 'audio/ogg':
      return startsWith(b, ascii('OggS'));
    case 'audio/mp4':
      return startsWith(b, ascii('ftyp'), 4);
    case 'audio/mpeg':
      return startsWith(b, ascii('ID3')) || (b.length > 1 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    case 'audio/wav':
      return startsWith(b, ascii('RIFF')) && startsWith(b, ascii('WAVE'), 8);
    case 'image/jpeg':
      return startsWith(b, [0xff, 0xd8, 0xff]);
    case 'image/png':
      return startsWith(b, [0x89, 0x50, 0x4e, 0x47]);
    case 'image/webp':
      return startsWith(b, ascii('RIFF')) && startsWith(b, ascii('WEBP'), 8);
    case 'application/pdf':
      return startsWith(b, ascii('%PDF'));
    default:
      return false;
  }
}

// Başlıkta güvenli dosya adı (RFC 5987); denetim karakterleri atılır, 100 karakterle sınırlanır.
function disposition(name: string | null): string | undefined {
  const clean = Array.from(name ?? '')
    .filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)
    .join('')
    .trim()
    .slice(0, 100);
  if (!clean) return undefined;
  const enc = encodeURIComponent(clean).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `inline; filename*=UTF-8''${enc}`;
}

type Row = { id: string; note_id: string; kind: string; mime: string; bytes: number };

async function put(request: Request, id: string, url: URL, env: MediaEnv, bucket: R2Bucket) {
  const noteId = url.searchParams.get('note') ?? '';
  const kind = url.searchParams.get('kind') as Kind | null;
  if (!noteId || noteId.length > 100) return json(400, 'invalid_note', 'Not kimliği eksik veya geçersiz.');
  if (kind !== 'audio' && kind !== 'image' && kind !== 'pdf')
    return json(400, 'invalid_kind', 'Geçersiz medya türü.');
  const mime = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (MIME_KIND[mime] !== kind)
    return json(415, 'unsupported_type', 'Bu dosya türü desteklenmiyor.');
  const limit = LIMITS[kind];
  if (Number(request.headers.get('content-length') ?? 0) > limit)
    return json(413, 'too_large', 'Dosya çok büyük.');
  const buf = new Uint8Array(await request.arrayBuffer());
  if (buf.byteLength > limit) return json(413, 'too_large', 'Dosya çok büyük.');
  if (!buf.byteLength || !magicOk(mime, buf))
    return json(415, 'content_mismatch', 'Dosya içeriği bildirilen türle uyuşmuyor.');

  const note = await env.DB.prepare('SELECT 1 AS ok FROM notes WHERE id=?').bind(noteId).first();
  if (!note) return json(404, 'not_found', 'Not bulunamadı.');
  const existing = await env.DB.prepare('SELECT id,note_id,kind,mime,bytes FROM media WHERE id=?')
    .bind(id)
    .first<Row>();
  if (existing) {
    // Yeniden deneme idempotent: aynı not ve boyut → 200; farklıysa üzerine yazma.
    if (existing.note_id === noteId && existing.bytes === buf.byteLength)
      return Response.json({ ok: true, id, bytes: existing.bytes }, { headers: { 'Cache-Control': 'no-store, private' } });
    return json(409, 'media_exists', 'Bu kimlikle başka bir medya zaten var.');
  }
  await bucket.put(id, buf, {
    httpMetadata: { contentType: mime, contentDisposition: disposition(url.searchParams.get('name')) },
  });
  try {
    await env.DB.prepare('INSERT INTO media(id,note_id,kind,mime,bytes,created_at) VALUES(?,?,?,?,?,?)')
      .bind(id, noteId, kind, mime, buf.byteLength, Date.now())
      .run();
  } catch (error) {
    await bucket.delete(id); // D1 başarısızsa yetim nesne bırakma
    throw error;
  }
  return Response.json({ ok: true, id, bytes: buf.byteLength }, { headers: { 'Cache-Control': 'no-store, private' } });
}

// `bytes=a-b`, `bytes=a-`, `bytes=-n`; çoklu aralık desteklenmez (tam gövde döner). 'invalid' → 416.
function parseRange(header: string | null, size: number) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return header.includes(',') ? null : 'invalid';
  let start: number, end: number;
  if (m[1] === '') {
    const n = Number(m[2]);
    if (n === 0) return 'invalid';
    start = Math.max(size - n, 0);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

async function get(request: Request, id: string, env: MediaEnv, bucket: R2Bucket) {
  const row = await env.DB.prepare('SELECT id,note_id,kind,mime,bytes FROM media WHERE id=?')
    .bind(id)
    .first<Row>();
  if (!row) return json(404, 'not_found', 'Medya bulunamadı.');
  const range = parseRange(request.headers.get('range'), row.bytes);
  if (range === 'invalid')
    return json(416, 'invalid_range', 'Geçersiz aralık.', { 'Content-Range': `bytes */${row.bytes}` });
  const object = await bucket.get(
    id,
    range ? { range: { offset: range.start, length: range.end - range.start + 1 } } : undefined,
  );
  if (!object) return json(404, 'not_found', 'Medya bulunamadı.');
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('Content-Type', row.mime);
  headers.set('Cache-Control', 'private, max-age=31536000, immutable');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Accept-Ranges', 'bytes');
  if (row.kind === 'pdf' || row.mime === 'image/svg+xml')
    headers.set('Content-Security-Policy', 'sandbox');
  if (range) {
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${row.bytes}`);
    headers.set('Content-Length', String(range.end - range.start + 1));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set('Content-Length', String(row.bytes));
  return new Response(object.body, { status: 200, headers });
}

async function remove(id: string, env: MediaEnv, bucket: R2Bucket) {
  const result = await env.DB.prepare('DELETE FROM media WHERE id=?').bind(id).run();
  if (!result.meta.changes) return json(404, 'not_found', 'Medya bulunamadı.');
  await bucket.delete(id);
  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store, private' } });
}

export async function mediaRequest(
  request: Request,
  path: string,
  env: MediaEnv,
): Promise<Response | null> {
  const match = ROUTE.exec(path);
  if (!match) return null;
  const method = request.method;
  if (method !== 'PUT' && method !== 'GET' && method !== 'DELETE') return null;
  if (!env.MEDIA) return json(503, 'media_unavailable', 'Medya depolama bu kurulumda etkin değil.');
  const id = match[1];
  if (!ID.test(id)) return json(400, 'invalid_id', 'Geçersiz medya kimliği.');
  const url = new URL(request.url);
  if (method === 'PUT') return put(request, id, url, env, env.MEDIA);
  if (method === 'GET') return get(request, id, env, env.MEDIA);
  return remove(id, env, env.MEDIA);
}
