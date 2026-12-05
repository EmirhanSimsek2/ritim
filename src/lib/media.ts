import { noteMediaSchema, type Note } from './notes.ts';
import type { NotesFetcher } from './notes-api.ts';
import { cancelQueuedMedia, enqueueMediaPut } from './outbox.ts';

export type MediaKind = Note['media'][number]['kind'];
export type NoteMediaItem = Note['media'][number];

const MB = 1024 * 1024;

// §2.3 sunucu sınırları ve §5.2 görsel küçültme hedefleri.
export const MAX_MEDIA_PER_NOTE = 50;
export const MAX_IMAGE_EDGE = 2560;
export const IMAGE_QUALITY = 0.85;
export const MEDIA_ID_RE = /^[a-z0-9-]{8,64}$/;

export const MEDIA_LIMITS: Record<MediaKind, number> = {
  audio: 25 * MB,
  image: 10 * MB,
  pdf: 20 * MB,
};

export const ALLOWED_MEDIA_MIME: Record<string, MediaKind> = {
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

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'bmp',
  'heic',
  'heif',
  'avif',
]);

const DEFAULT_UPLOAD_TIMEOUT_MS = 60_000;
const DEFAULT_DELETE_TIMEOUT_MS = 15_000;

const TEXT = {
  unsupportedFile: 'Yalnızca fotoğraf (JPEG, PNG, WebP) ve PDF dosyaları eklenebilir.',
  unsupportedMime: 'Bu dosya türü desteklenmiyor.',
  emptyFile: 'Boş dosya yüklenemez.',
  invalidPdf: 'Seçilen dosya geçerli bir PDF belgesi değil.',
  fileReadError: 'Dosya okunamadı. Yeniden seçmeyi dene.',
  imageDecodeError: 'Fotoğraf okunamadı. Başka bir görsel dene.',
  imageConvertError: 'Fotoğraf desteklenen biçime (JPEG/WebP) dönüştürülemedi.',
  tooLarge: (kind: MediaKind) => {
    const mb = Math.round(MEDIA_LIMITS[kind] / MB);
    if (kind === 'image') return `Görsel en fazla ${mb} MB olabilir.`;
    if (kind === 'pdf') return `PDF dosyası en fazla ${mb} MB olabilir.`;
    return `Ses kaydı en fazla ${mb} MB olabilir.`;
  },
  invalidId: 'Geçersiz medya kimliği.',
  invalidNote: 'Not kimliği eksik veya geçersiz.',
  uploadError: 'Dosya yüklenemedi.',
  deleteError: 'Ek silinemedi.',
  mediaUnavailable: 'Medya depolama bu kurulumda etkin değil.',
  sessionExpired: 'Oturumun sona erdi. Yeniden giriş yap.',
  serverError: 'Sunucuya şu anda ulaşılamıyor. Biraz sonra yeniden dene.',
  networkError: 'Bağlantını kontrol edip yeniden dene.',
  timeoutError: 'Yükleme zaman aşımına uğradı. Bağlantını kontrol edip yeniden dene.',
  invalidResponse: 'Sunucudan geçerli bir yanıt alınamadı.',
  defaultNames: {
    image: 'fotograf.jpg',
    pdf: 'belge.pdf',
    audio: 'ses-notu.webm',
  } as Record<MediaKind, string>,
};

export function baseMimeType(mime: string): string {
  return mime.split(';')[0].trim().toLowerCase();
}

export function isValidMediaId(id: string): boolean {
  return MEDIA_ID_RE.test(id);
}

export function generateMediaId(): string {
  return crypto.randomUUID().toLowerCase();
}

export function isAllowedMediaMime(mime: string, kind: MediaKind): boolean {
  return ALLOWED_MEDIA_MIME[baseMimeType(mime)] === kind;
}

export function mediaUrl(id: string): string | null {
  if (!isValidMediaId(id)) return null;
  return `/api/media/${encodeURIComponent(id)}`;
}

export function formatMediaBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < MB) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / MB;
  return `${mb.toFixed(mb >= 10 ? 0 : 1).replace('.', ',')} MB`;
}

function fileExtension(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

// §5.2: Kamera veya dosya seçiciden gelen dosyayı görsel veya PDF olarak sınıflandırır.
// image/svg+xml güvenlik ve sunucu beyaz listesi gereği bilinçli olarak reddedilir.
export function detectAttachmentKind(file: {
  type?: string;
  name?: string;
}): 'image' | 'pdf' | null {
  const mime = baseMimeType(file.type ?? '');
  if (mime === 'application/pdf') return 'pdf';
  if (mime === 'image/svg+xml') return null;
  if (mime.startsWith('image/')) return 'image';
  if (mime !== '' && mime !== 'application/octet-stream') return null;

  const ext = fileExtension(file.name ?? '');
  if (ext === 'pdf') return 'pdf';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  return null;
}

function mimeExtension(mime: string): string | null {
  switch (baseMimeType(mime)) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'application/pdf':
      return 'pdf';
    default:
      return null;
  }
}

export function sanitizeMediaName(rawName: string, kind: MediaKind, outputMime?: string): string {
  const leaf = rawName.split(/[\\/]/).pop() ?? '';
  const cleaned = Array.from(leaf)
    .filter((ch) => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127)
    .join('')
    .trim();

  let name = cleaned || TEXT.defaultNames[kind];
  const wantedExt = outputMime ? mimeExtension(outputMime) : null;
  if (wantedExt) {
    const dot = name.lastIndexOf('.');
    const currentExt = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
    const sameJpeg =
      wantedExt === 'jpg' && (currentExt === 'jpg' || currentExt === 'jpeg');
    if (!sameJpeg && currentExt !== wantedExt) {
      const stem = dot > 0 ? name.slice(0, dot) : name;
      name = `${stem || 'dosya'}.${wantedExt}`;
    }
  }

  if (name.length <= 120) return name;
  const dot = name.lastIndexOf('.');
  if (dot > 0 && name.length - dot <= 10) {
    const ext = name.slice(dot);
    return `${name.slice(0, 120 - ext.length)}${ext}`;
  }
  return name.slice(0, 120);
}

// §5.2: En uzun kenarı maxEdge (2560 px) değerine orantılı küçültür.
export function computeTargetDimensions(
  width: number,
  height: number,
  maxEdge = MAX_IMAGE_EDGE,
): { width: number; height: number; resized: boolean } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxEdge) {
    return { width: safeW, height: safeH, resized: false };
  }
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    resized: true,
  };
}

export function hasPdfHeader(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 // F
  );
}

export interface DecodedImage {
  width: number;
  height: number;
  source: CanvasImageSource;
  close?: () => void;
}

export interface PrepareAttachmentOptions {
  maxEdge?: number;
  quality?: number;
  decodeImage?: (blob: Blob) => Promise<DecodedImage>;
  encodeImage?: (
    decoded: DecodedImage,
    width: number,
    height: number,
    mime: 'image/webp' | 'image/jpeg',
    quality: number,
  ) => Promise<Blob | null>;
}

export type PrepareAttachmentResult =
  | {
      ok: true;
      kind: 'image' | 'pdf';
      blob: Blob;
      mime: string;
      name: string;
      resized: boolean;
    }
  | { ok: false; error: string };

async function defaultDecodeImage(blob: Blob): Promise<DecodedImage> {
  // createImageBitmap modern tarayıcılarda EXIF yönlendirmesini otomatik düzeltir.
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    return {
      width: bitmap.width,
      height: bitmap.height,
      source: bitmap,
      close: () => bitmap.close(),
    };
  }
  if (typeof Image === 'undefined' || typeof URL === 'undefined') {
    throw Error(TEXT.imageDecodeError);
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(Error(TEXT.imageDecodeError));
      el.src = url;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      source: img,
      close: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

async function defaultEncodeImage(
  decoded: DecodedImage,
  width: number,
  height: number,
  mime: 'image/webp' | 'image/jpeg',
  quality: number,
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  if (mime === 'image/jpeg') {
    // Şeffaf PNG/WebP'den JPEG'e geçerken siyah arka plan yerine beyaz dolgu kullanılır.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(decoded.source, 0, 0, width, height);
  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

// §5.2: Görselleri en uzun kenar 2560 px, WebP/JPEG ≈ 0.85'e küçültür; PDF'leri doğrular.
export async function prepareAttachmentFile(
  file: Blob & { name?: string },
  options: PrepareAttachmentOptions = {},
): Promise<PrepareAttachmentResult> {
  const rawName = typeof file.name === 'string' ? file.name : '';
  const kind = detectAttachmentKind({ type: file.type, name: rawName });
  if (!kind) return { ok: false, error: TEXT.unsupportedFile };
  if (file.size <= 0) return { ok: false, error: TEXT.emptyFile };

  if (kind === 'pdf') {
    if (file.size > MEDIA_LIMITS.pdf) return { ok: false, error: TEXT.tooLarge('pdf') };
    let head: Uint8Array;
    try {
      head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    } catch {
      return { ok: false, error: TEXT.fileReadError };
    }
    if (!hasPdfHeader(head)) return { ok: false, error: TEXT.invalidPdf };
    return {
      ok: true,
      kind: 'pdf',
      blob: file,
      mime: 'application/pdf',
      name: sanitizeMediaName(rawName, 'pdf', 'application/pdf'),
      resized: false,
    };
  }

  const maxEdge = options.maxEdge ?? MAX_IMAGE_EDGE;
  const quality = options.quality ?? IMAGE_QUALITY;
  const decode = options.decodeImage ?? defaultDecodeImage;
  const encode = options.encodeImage ?? defaultEncodeImage;
  const originalMime = baseMimeType(file.type || '');
  const originalAllowed = isAllowedMediaMime(originalMime, 'image');

  let decoded: DecodedImage;
  try {
    decoded = await decode(file);
  } catch {
    return { ok: false, error: TEXT.imageDecodeError };
  }

  try {
    if (decoded.width <= 0 || decoded.height <= 0) {
      return { ok: false, error: TEXT.imageDecodeError };
    }
    const target = computeTargetDimensions(decoded.width, decoded.height, maxEdge);

    // Önce WebP dene (hem şeffaflığı korur hem küçük); tarayıcı WebP üretmezse JPEG'e düş.
    // encode istisna fırlatırsa (canvas/bellek) null sayılır; sonuç aşağıda kullanıcıya hata olarak döner.
    const safeEncode = async (mime: 'image/webp' | 'image/jpeg'): Promise<Blob | null> => {
      try {
        return await encode(decoded, target.width, target.height, mime, quality);
      } catch {
        return null;
      }
    };
    let encoded: Blob | null = await safeEncode('image/webp');
    let encodedMime = encoded ? baseMimeType(encoded.type) : '';
    if (!encoded || encodedMime !== 'image/webp') {
      encoded = await safeEncode('image/jpeg');
      encodedMime = encoded ? baseMimeType(encoded.type) : '';
    }

    const encodedValid =
      encoded !== null &&
      encoded.size > 0 &&
      (encodedMime === 'image/webp' || encodedMime === 'image/jpeg');

    const mustUseEncoded = target.resized || !originalAllowed;
    let outBlob: Blob;
    let outMime: string;
    let resized: boolean;

    if (encodedValid && (mustUseEncoded || encoded!.size < file.size)) {
      outBlob = encoded!;
      outMime = encodedMime;
      resized = target.resized || encoded!.size < file.size || !originalAllowed;
    } else if (!mustUseEncoded && originalAllowed) {
      outBlob = file;
      outMime = originalMime;
      resized = false;
    } else {
      return { ok: false, error: TEXT.imageConvertError };
    }

    if (outBlob.size > MEDIA_LIMITS.image) {
      return { ok: false, error: TEXT.tooLarge('image') };
    }
    return {
      ok: true,
      kind: 'image',
      blob: outBlob,
      mime: outMime,
      name: sanitizeMediaName(rawName, 'image', outMime),
      resized,
    };
  } finally {
    decoded.close?.();
  }
}

function notifySessionExpired() {
  if (typeof window !== 'undefined' && typeof Event !== 'undefined') {
    window.dispatchEvent(new Event('ritim-session-expired'));
  }
}

function parseErrorBody(parsed: unknown): { error: string | null; code?: string } {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: null };
  }
  const obj = parsed as Record<string, unknown>;
  const error = typeof obj.error === 'string' && obj.error.trim() ? obj.error.trim() : null;
  const code = typeof obj.code === 'string' && obj.code.trim() ? obj.code.trim() : undefined;
  return { error, code };
}

// 5xx olsa da yeniden denemesi anlamsız (kalıcı) durumlar: depolama yok veya ücretsiz kota sınırı doldu
// (worker/usage-budget.ts). Bunlar senkron sırasında sonsuz yeniden denemeye dönüşmemeli.
const NON_RETRYABLE_CODES = new Set(['media_unavailable', 'storage_budget', 'r2_budget', 'ai_budget']);

function statusFallback(status: number, fallback: string, code?: string): string {
  if (status === 401) return TEXT.sessionExpired;
  if (status === 503 && code === 'media_unavailable') return TEXT.mediaUnavailable;
  if (status === 413) return `${fallback} Dosya boyutu sınırı aşıyor.`;
  if (status === 415) return TEXT.unsupportedMime;
  if (status >= 500) return `${fallback} ${TEXT.serverError}`;
  return fallback;
}

async function fetchWithTimeout(
  fetcher: NotesFetcher,
  path: string,
  options: RequestInit,
  fallback: string,
  timeoutMs: number,
): Promise<{ response: Response } | { error: string; retryable: boolean }> {
  const external = options.signal;
  const hasTimeout = timeoutMs > 0;
  const controller = external || hasTimeout ? new AbortController() : null;
  const onAbort = () => controller?.abort();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  if (controller) {
    if (external?.aborted) controller.abort();
    else external?.addEventListener('abort', onAbort, { once: true });
    if (hasTimeout) {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }
  }

  try {
    const response = await fetcher(
      path,
      controller ? { ...options, signal: controller.signal } : options,
    );
    return { response };
  } catch {
    if (external?.aborted && !timedOut) {
      return { error: `${fallback} İşlem iptal edildi.`, retryable: false };
    }
    return {
      error: timedOut ? TEXT.timeoutError : `${fallback} ${TEXT.networkError}`,
      retryable: true,
    };
  } finally {
    if (timer !== null) clearTimeout(timer);
    external?.removeEventListener('abort', onAbort);
  }
}

export interface UploadMediaInput {
  id?: string;
  noteId: string;
  kind: MediaKind;
  blob: Blob;
  mime?: string;
  name: string;
  createdAt?: number;
  signal?: AbortSignal;
  fetch?: NotesFetcher;
  timeoutMs?: number;
  /** §7.3: Ağ/oturum/sunucu hatasında dosyayı IndexedDB + outbox'a alıp `queued: true` ile başarılı döner. */
  queueOffline?: boolean;
}

export type UploadMediaResult =
  | { ok: true; item: NoteMediaItem; queued?: true }
  | { ok: false; error: string; code?: string; status?: number; retryable: boolean };

// §2.3 + §5.2 + §5.3 + §7.3: Tüm medya yüklemelerinin (fotoğraf, PDF, ses) ortak tek giriş noktası.
// `queueOffline` açıkken geçici hatalar outbox'a düşer; `src/lib/sync.ts` bu fonksiyonu `queueOffline` olmadan çağırır.
export async function uploadMedia(input: UploadMediaInput): Promise<UploadMediaResult> {
  const id = (input.id ?? generateMediaId()).trim();
  const result = await uploadMediaNow({ ...input, id });
  if (result.ok || !input.queueOffline) return result;
  // Kullanıcı iptali (retryable=false, status yok) ve kalıcı hatalar (4xx) kuyruğa alınmaz.
  if (!(result.retryable || result.status === 401)) return result;
  if (!isValidMediaId(id)) return result;
  try {
    const mime = baseMimeType(input.mime ?? input.blob.type ?? '');
    const name = sanitizeMediaName(input.name, input.kind, mime);
    const createdAt = input.createdAt ?? Date.now();
    await enqueueMediaPut({ id, noteId: input.noteId.trim(), kind: input.kind, blob: input.blob, mime, name, createdAt });
    const item = noteMediaSchema.safeParse({ id, kind: input.kind, mime, bytes: input.blob.size, name, createdAt });
    return item.success ? { ok: true, item: item.data, queued: true } : result;
  } catch {
    return result;
  }
}

async function uploadMediaNow(input: UploadMediaInput): Promise<UploadMediaResult> {
  const id = (input.id ?? generateMediaId()).trim();
  if (!isValidMediaId(id)) {
    return { ok: false, error: TEXT.invalidId, code: 'invalid_id', retryable: false };
  }
  const noteId = input.noteId.trim();
  if (!noteId || noteId.length > 100) {
    return { ok: false, error: TEXT.invalidNote, code: 'invalid_note', retryable: false };
  }

  const rawMime = (input.mime ?? input.blob.type ?? '').trim();
  const normalizedMime = baseMimeType(rawMime);
  if (!isAllowedMediaMime(normalizedMime, input.kind)) {
    return { ok: false, error: TEXT.unsupportedMime, code: 'unsupported_type', retryable: false };
  }
  if (input.blob.size <= 0) {
    return { ok: false, error: TEXT.emptyFile, code: 'empty_file', retryable: false };
  }
  if (input.blob.size > MEDIA_LIMITS[input.kind]) {
    return { ok: false, error: TEXT.tooLarge(input.kind), code: 'too_large', retryable: false };
  }

  const name = sanitizeMediaName(input.name, input.kind, normalizedMime);
  const query = new URLSearchParams({ note: noteId, kind: input.kind, name });
  const fetcher: NotesFetcher = input.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = input.timeoutMs ?? DEFAULT_UPLOAD_TIMEOUT_MS;

  const sent = await fetchWithTimeout(
    fetcher,
    `/api/media/${encodeURIComponent(id)}?${query.toString()}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': rawMime || normalizedMime },
      body: input.blob,
      signal: input.signal,
    },
    TEXT.uploadError,
    timeoutMs,
  );
  if ('error' in sent) {
    return { ok: false, error: sent.error, retryable: sent.retryable };
  }

  const { response } = sent;
  if (response.status === 401) notifySessionExpired();

  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const { error, code } = parseErrorBody(parsed);
    const retryable = response.status >= 500 && !NON_RETRYABLE_CODES.has(code ?? '');
    return {
      ok: false,
      error: error ?? statusFallback(response.status, TEXT.uploadError, code),
      code,
      status: response.status,
      retryable,
    };
  }

  const serverBytes =
    parsed && typeof parsed === 'object' && typeof (parsed as Record<string, unknown>).bytes === 'number'
      ? (parsed as Record<string, unknown>).bytes as number
      : input.blob.size;

  const candidate: NoteMediaItem = {
    id,
    kind: input.kind,
    mime: normalizedMime,
    bytes: serverBytes,
    name,
    createdAt: input.createdAt ?? Date.now(),
  };
  const checked = noteMediaSchema.safeParse(candidate);
  if (!checked.success) {
    return { ok: false, error: TEXT.invalidResponse, retryable: false };
  }
  return { ok: true, item: checked.data };
}

export interface DeleteMediaOptions {
  signal?: AbortSignal;
  fetch?: NotesFetcher;
  timeoutMs?: number;
}

export type DeleteMediaResult =
  | { ok: true }
  | { ok: false; error: string; code?: string; status?: number; retryable: boolean };

export async function deleteMedia(
  id: string,
  options: DeleteMediaOptions = {},
): Promise<DeleteMediaResult> {
  if (!isValidMediaId(id)) {
    return { ok: false, error: TEXT.invalidId, code: 'invalid_id', retryable: false };
  }
  // §7.3: Henüz yüklenmemiş (kuyruktaki) medya için sunucuya gitmeden yerelde iptal et.
  try {
    if (await cancelQueuedMedia(id)) return { ok: true };
  } catch {
    // Yerel depo okunamadıysa sunucu silmesine devam et.
  }
  const fetcher: NotesFetcher = options.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_DELETE_TIMEOUT_MS;

  const sent = await fetchWithTimeout(
    fetcher,
    `/api/media/${encodeURIComponent(id)}`,
    { method: 'DELETE', signal: options.signal },
    TEXT.deleteError,
    timeoutMs,
  );
  if ('error' in sent) {
    return { ok: false, error: sent.error, retryable: sent.retryable };
  }

  const { response } = sent;
  if (response.status === 401) notifySessionExpired();
  // Sunucuda zaten yoksa (404) not meta verisinin temizlenebilmesi için başarılı sayılır.
  if (response.ok || response.status === 404) return { ok: true };

  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  const { error, code } = parseErrorBody(parsed);
  const retryable = response.status >= 500 && !NON_RETRYABLE_CODES.has(code ?? '');
  return {
    ok: false,
    error: error ?? statusFallback(response.status, TEXT.deleteError, code),
    code,
    status: response.status,
    retryable,
  };
}
