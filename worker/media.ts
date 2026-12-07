// Medya uçları (§2.3). Notlardan farklı olarak ikili akış döndürdüğü için doğrudan Response üretir.
import { aiResponseText, TEXT_MODEL } from './ai-models.ts';
import {
  aiKey,
  estimateTranscribeNeurons,
  releaseUsage,
  reserveR2ClassA,
  reserveR2ClassB,
  reserveUsage,
  r2ClassAKey,
  storageAllows,
  USAGE_BUDGET,
} from './usage-budget.ts';
export interface MediaEnv {
  DB: D1Database;
  MEDIA?: R2Bucket;
  AI?: Ai;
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
const BUDGET_TEXT = {
  storage: 'Ücretsiz depolama sınırına (9 GB) ulaşıldı. Yeni dosya eklemek için eski ekleri sil.',
  r2Month: 'Bu ayın ücretsiz dosya işlemi sınırına ulaşıldı; ay başında sıfırlanır.',
  aiDay: 'Bugünün ücretsiz yazıya dökme sınırına ulaşıldı; yarın yeniden dene.',
};
const ROUTE = /^\/api\/media\/([^/]*)$/;
const ID = /^[a-z0-9-]{8,64}$/;

const okJson = (data: unknown) =>
  Response.json(data, {
    headers: { 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff' },
  });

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
      return okJson({ ok: true, id, bytes: existing.bytes });
    return json(409, 'media_exists', 'Bu kimlikle başka bir medya zaten var.');
  }
  const now = Date.now();
  // Ücretsiz kota koruması (usage-budget.ts): sınır doluysa R2'ye hiç gidilmez.
  if (!(await storageAllows(env.DB, buf.byteLength)))
    return json(507, 'storage_budget', BUDGET_TEXT.storage);
  if (!(await reserveR2ClassA(env.DB, now))) return json(429, 'r2_budget', BUDGET_TEXT.r2Month);
  let putResult: R2Object | null;
  try {
    // Koşullu put: eşzamanlı yarışta mevcut R2 nesnesinin üzerine yazılmasını engeller.
    putResult = await bucket.put(id, buf, {
      onlyIf: { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: mime, contentDisposition: disposition(url.searchParams.get('name')) },
    });
  } catch (error) {
    await releaseUsage(env.DB, r2ClassAKey(now), 1);
    throw error;
  }
  if (putResult === null) {
    const raced = await env.DB.prepare('SELECT id,note_id,kind,mime,bytes FROM media WHERE id=?')
      .bind(id)
      .first<Row>();
    if (raced && raced.note_id === noteId && raced.bytes === buf.byteLength)
      return okJson({ ok: true, id, bytes: raced.bytes });
    return json(409, 'media_exists', 'Bu kimlikle başka bir medya zaten var.');
  }
  let insertResult: D1Result;
  try {
    insertResult = await env.DB.prepare(
      'INSERT INTO media(id,note_id,kind,mime,bytes,created_at) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM notes WHERE id=?) AND (SELECT COALESCE(SUM(bytes),0) FROM media)+?<=? ON CONFLICT(id) DO NOTHING',
    )
      .bind(id, noteId, kind, mime, buf.byteLength, now, noteId, buf.byteLength, USAGE_BUDGET.storageBytes)
      .run();
  } catch (error) {
    const raced = await env.DB.prepare('SELECT 1 AS ok FROM media WHERE id=?').bind(id).first();
    if (!raced) await bucket.delete(id).catch(() => {}); // Yalnız D1'de kayıtlı değilse yeni yazılanı temizle
    throw error;
  }
  if (!insertResult.meta.changes) {
    const raced = await env.DB.prepare('SELECT id,note_id,kind,mime,bytes FROM media WHERE id=?')
      .bind(id)
      .first<Row>();
    if (raced) {
      if (raced.note_id === noteId && raced.bytes === buf.byteLength)
        return okJson({ ok: true, id, bytes: raced.bytes });
      return json(409, 'media_exists', 'Bu kimlikle başka bir medya zaten var.');
    }
    await bucket.delete(id).catch(() => {});
    const stillNote = await env.DB.prepare('SELECT 1 AS ok FROM notes WHERE id=?').bind(noteId).first();
    if (!stillNote) return json(404, 'not_found', 'Not bulunamadı.');
    return json(507, 'storage_budget', BUDGET_TEXT.storage);
  }
  return okJson({ ok: true, id, bytes: buf.byteLength });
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
  if (!(await reserveR2ClassB(env.DB))) return json(429, 'r2_budget', BUDGET_TEXT.r2Month);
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
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Frame-Options', 'DENY');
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
  try {
    await bucket.delete(id);
  } catch {
    // D1 silmesi kalıcı oldu; geçici R2 hatasında 503 döndürme.
  }
  return okJson({ ok: true });
}

// §5.4 (A): Workers AI ile yazıya dökme + kısa özet. Sonuç döndürülür; nota yazmayı istemci
// yapar (not sürüm kilidiyle çakışmamak için sunucu notu sessizce değiştirmez).
const TRANSCRIBE_ROUTE = /^\/api\/media\/([^/]*)\/transcribe$/;
const WHISPER = '@cf/openai/whisper-large-v3-turbo';
// Workers 128 MB bellek sınırında base64 (%33 büyüme) + JSON kopyası OOM yaratmasın diye güvenli tavan.
const WORKERS_AI_MAX_AUDIO_BYTES = 15 * MB;
const B64_CHUNK = 24_576; // 3'ün katı: ara parçalarda '=' dolgusu oluşmaz.

function encodeAlignedBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += B64_CHUNK) {
    out += btoa(String.fromCharCode(...bytes.subarray(i, i + B64_CHUNK)));
  }
  return out;
}

// Akıştan parça parça base64 üretir: ham dosyanın tamamını veya ara binary string'i bellekte tutmaz.
async function readBase64(object: R2ObjectBody, maxBytes: number): Promise<string | null> {
  const reader = object.body.getReader();
  const parts: string[] = [];
  let total = 0;
  let carry = new Uint8Array(0);
  try {
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      const chunk = step.value;
      if (!chunk || chunk.byteLength === 0) continue;
      total += chunk.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      let buf: Uint8Array;
      if (carry.length > 0) {
        buf = new Uint8Array(carry.length + chunk.byteLength);
        buf.set(carry, 0);
        buf.set(chunk, carry.length);
      } else {
        buf = chunk;
      }
      const rem = buf.length % 3;
      const aligned = buf.length - rem;
      if (aligned > 0) parts.push(encodeAlignedBase64(buf.subarray(0, aligned)));
      carry = rem > 0 ? buf.slice(aligned) : new Uint8Array(0);
    }
    if (carry.length > 0) parts.push(btoa(String.fromCharCode(...carry)));
    return parts.join('');
  } finally {
    reader.releaseLock();
  }
}

const isQuotaError = (error: unknown) =>
  /quota|allocation|rate.?limit|too many requests|\b4006\b|\b429\b/i.test(
    error instanceof Error ? error.message : String(error),
  );

const parseSummary = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((line) => line.slice(0, 300));

async function transcribe(request: Request, id: string, env: MediaEnv, bucket: R2Bucket) {
  if (!env.AI) return json(501, 'ai_unavailable', 'Workers AI bu kurulumda etkin değil.');
  const row = await env.DB.prepare('SELECT id,note_id,kind,mime,bytes FROM media WHERE id=?')
    .bind(id)
    .first<Row>();
  if (!row) return json(404, 'not_found', 'Medya bulunamadı.');
  if (row.kind !== 'audio') return json(415, 'unsupported_type', 'Yalnızca ses kayıtları yazıya dökülebilir.');
  if (row.bytes > WORKERS_AI_MAX_AUDIO_BYTES)
    return json(413, 'too_large', 'Workers AI için ses dosyası çok büyük (en fazla 15 MB).');
  // Ücretsiz kota koruması: önce günlük AI payı (kötümser tahmin), sonra R2 okuması.
  // Tek zaman damgası: UTC gece yarısı / ay geçişinde iade aynı anahtara yazılır.
  const now = Date.now();
  const aiBucketKey = aiKey(now);
  const neurons = estimateTranscribeNeurons(row.bytes);
  if (!(await reserveUsage(env.DB, aiBucketKey, neurons, USAGE_BUDGET.aiNeuronsPerDay)))
    return json(429, 'ai_budget', BUDGET_TEXT.aiDay);
  if (!(await reserveR2ClassB(env.DB, now))) {
    await releaseUsage(env.DB, aiBucketKey, neurons);
    return json(429, 'r2_budget', BUDGET_TEXT.r2Month);
  }
  let audioBase64: string | null;
  try {
    const object = await bucket.get(id);
    // AI'ya hiç gidilmeyen erken çıkışlarda AI payı iade edilir (R2 okuması yapıldığı için B payı kalır).
    // AI çağrısı yapılıp hata dönerse iade edilmez: Cloudflare kotayı harcamış olabilir.
    if (!object) {
      await releaseUsage(env.DB, aiBucketKey, neurons);
      return json(404, 'not_found', 'Medya bulunamadı.');
    }
    if (object.size > WORKERS_AI_MAX_AUDIO_BYTES) {
      await object.body.cancel();
      await releaseUsage(env.DB, aiBucketKey, neurons);
      return json(413, 'too_large', 'Workers AI için ses dosyası çok büyük (en fazla 15 MB).');
    }
    audioBase64 = await readBase64(object, WORKERS_AI_MAX_AUDIO_BYTES);
    if (audioBase64 === null) {
      await releaseUsage(env.DB, aiBucketKey, neurons);
      return json(413, 'too_large', 'Workers AI için ses dosyası çok büyük (en fazla 15 MB).');
    }
  } catch (error) {
    await releaseUsage(env.DB, aiBucketKey, neurons);
    throw error;
  }
  const lang = new URL(request.url).searchParams.get('lang') === 'en' ? 'en' : 'tr';
  let transcript = '';
  try {
    const stt = (await env.AI.run(WHISPER, { audio: audioBase64 })) as { text?: string };
    transcript = (stt.text ?? '').trim().slice(0, 50000);
  } catch (error) {
    if (isQuotaError(error)) return json(429, 'ai_quota', 'Workers AI günlük kotası doldu.');
    return json(502, 'ai_failed', 'Yazıya dökme başarısız oldu.');
  }
  let summary: string[] = [];
  if (transcript) {
    try {
      const instruction =
        lang === 'en'
          ? 'Summarize the transcript in 2-3 short bullet points in English. Output only the bullets, one per line.'
          : 'Transkripti 2-3 kısa maddeyle Türkçe özetle. Yalnızca maddeleri, her satıra bir tane yaz.';
      const out = await env.AI.run(TEXT_MODEL as Parameters<Ai['run']>[0], {
        messages: [
          { role: 'system', content: instruction },
          { role: 'user', content: transcript.slice(0, 12000) },
        ],
        max_tokens: 400,
      });
      summary = parseSummary(aiResponseText(out));
    } catch (error) {
      console.warn('transcribe: summary failed', error instanceof Error ? error.message : error);
      // Özet çağrısı başarısız olsa da başarılı Whisper transkripti korunur.
    }
  }
  return okJson({ ok: true, transcript, summary });
}

export async function mediaRequest(
  request: Request,
  path: string,
  env: MediaEnv,
): Promise<Response | null> {
  const tr = TRANSCRIBE_ROUTE.exec(path);
  if (tr) {
    if (request.method !== 'POST') return null;
    if (!env.AI) return json(501, 'ai_unavailable', 'Workers AI bu kurulumda etkin değil.');
    if (!env.MEDIA) return json(503, 'media_unavailable', 'Medya depolama bu kurulumda etkin değil.');
    if (!ID.test(tr[1])) return json(400, 'invalid_id', 'Geçersiz medya kimliği.');
    return transcribe(request, tr[1], env, env.MEDIA);
  }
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
